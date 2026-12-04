import { createHash } from 'node:crypto';
import { readFileSync, unlinkSync, openSync, readSync, closeSync } from 'node:fs';

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/i;
const SAFE_BACKUP_PATH = /^(?:database\/schema-inventory\.json|database\/tables\/[a-z_][a-z0-9_]*\/part-\d{5}\.json|blogger\/[a-zA-Z0-9_-]+\/(?:articles|pages)\/part-\d{5}\.json)$/i;

function assertSafeBackupPath(name) {
  if (name === 'manifest.json' || SAFE_BACKUP_PATH.test(name)) return;
  throw new Error('Caminho de arquivo não permitido no backup: ' + name);
}

export function quoteSqlIdentifier(value) {
  const name = String(value);
  if (!IDENTIFIER.test(name)) throw new Error('Identificador SQL inválido no backup.');
  return '"' + name.replace(/"/g, '""') + '"';
}

export function orderTablesByForeignKeys(tableNames, constraints) {
  const names = [...new Set(tableNames.map(String))];
  const known = new Set(names);
  const indegree = new Map(names.map(name => [name, 0]));
  const children = new Map(names.map(name => [name, new Set()]));

  for (const constraint of constraints || []) {
    if (constraint.constraint_type !== 'FOREIGN KEY') continue;
    const match = String(constraint.definition || '').match(/REFERENCES\s+(?:(?:"?public"?)\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?\s*\(/i);
    if (!match) throw new Error('Não foi possível interpretar uma dependência FOREIGN KEY do backup.');
    const parent = match[1];
    const child = String(constraint.table_name);
    if (!known.has(parent) || !known.has(child)) {
      throw new Error('A dependência FOREIGN KEY aponta para uma tabela fora do inventário.');
    }
    if (parent === child || children.get(parent).has(child)) continue;
    children.get(parent).add(child);
    indegree.set(child, indegree.get(child) + 1);
  }

  const ready = names.filter(name => indegree.get(name) === 0).sort();
  const ordered = [];
  while (ready.length) {
    const current = ready.shift();
    ordered.push(current);
    for (const child of children.get(current)) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) {
        ready.push(child);
        ready.sort();
      }
    }
  }
  if (ordered.length !== names.length) {
    throw new Error('O grafo de chaves estrangeiras contém ciclo; restauração automática interrompida.');
  }
  return ordered;
}

function validateBloggerPaginationEvidence(evidence, label) {
  if (!evidence || evidence.completed !== true || !Array.isArray(evidence.pages) || evidence.pages.length === 0) {
    throw new Error('Evidência de paginação incompleta para ' + label + '.');
  }
  for (let index = 0; index < evidence.pages.length; index += 1) {
    const page = evidence.pages[index];
    if (!page || page.page !== index + 1 ||
        !Number.isSafeInteger(page.returnedItems) || page.returnedItems < 0 ||
        typeof page.nextPageTokenPresent !== 'boolean') {
      throw new Error('Evidência de página inválida para ' + label + '.');
    }
    const shouldHaveNext = index < evidence.pages.length - 1;
    if (page.nextPageTokenPresent !== shouldHaveNext) {
      throw new Error('Evidência de encerramento da paginação inconsistente para ' + label + '.');
    }
  }
}

function validateBloggerBackup(files, manifest, tableRows) {
  const blogger = manifest.blogger;
  if (!blogger || blogger.completed !== true || !Array.isArray(blogger.blogs) ||
      !Number.isSafeInteger(blogger.registeredBlogs) || blogger.registeredBlogs < 0 ||
      !Number.isSafeInteger(blogger.apiVisibleBlogs) || blogger.apiVisibleBlogs < blogger.registeredBlogs ||
      !Array.isArray(blogger.unregisteredApiBlogIds) ||
      blogger.apiVisibleBlogs !== blogger.registeredBlogs + blogger.unregisteredApiBlogIds.length ||
      blogger.registeredBlogs !== blogger.blogs.length ||
      !Number.isSafeInteger(blogger.articles) || blogger.articles < 0 ||
      !Number.isSafeInteger(blogger.pages) || blogger.pages < 0) {
    throw new Error('Manifesto Blogger incompleto: inventário individual e totais não comprovados.');
  }

  const exporterUserId = String(manifest.exportedByUserId || '');
  const exporterEmail = String(manifest.generatedBy || '').trim().toLowerCase();
  const appUsers = tableRows.get('app_users');
  const registeredBlogRows = tableRows.get('blogs');
  if (!exporterEmail || !Array.isArray(appUsers) || !Array.isArray(registeredBlogRows)) {
    throw new Error('Não foi possível reconciliar o manifesto Blogger com o usuário e a tabela blogs do banco.');
  }
  // Older formatVersion 2 archives may not carry exportedByUserId. In that
  // case the email is accepted only when it resolves to exactly one user row.
  const exporterMatches = appUsers.filter(user =>
    (!exporterUserId || String(user.id) === exporterUserId) &&
    String(user.email || '').trim().toLowerCase() === exporterEmail
  );
  if (exporterMatches.length !== 1) {
    throw new Error('O usuário que gerou o backup não corresponde a um registro único em app_users.');
  }
  const resolvedExporterUserId = String(exporterMatches[0].id);
  const databaseBlogIds = registeredBlogRows
    .filter(blog => String(blog.user_id) === resolvedExporterUserId)
    .map(blog => String(blog.blogger_blog_id || ''));
  if (databaseBlogIds.some(id => !id) || new Set(databaseBlogIds).size !== databaseBlogIds.length) {
    throw new Error('A tabela blogs contém identificadores ausentes ou duplicados para o usuário exportador.');
  }

  const byId = new Map();
  const directoryOwners = new Map();
  const unregisteredIds = new Set();
  for (const value of blogger.unregisteredApiBlogIds) {
    const id = String(value || '');
    if (!id || unregisteredIds.has(id)) throw new Error('Inventário de blogs visíveis sem cadastro contém ID ausente ou duplicado.');
    unregisteredIds.add(id);
  }
  for (const blog of blogger.blogs) {
    const id = String(blog?.blogger_blog_id || '');
    if (!id || byId.has(id) || unregisteredIds.has(id)) throw new Error('Blog ausente, duplicado ou classificado em inventários conflitantes no manifesto Blogger.');
    const directory = id.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!directory) throw new Error('Identificador de blog inválido no manifesto Blogger.');
    const existingOwner = directoryOwners.get(directory);
    if (existingOwner && existingOwner !== id) {
      throw new Error('IDs de blogs diferentes geram o mesmo diretório no backup.');
    }
    directoryOwners.set(directory, id);

    if (blog.status !== 'complete' ||
        !['empty', 'with_content'].includes(blog.result) ||
        !Number.isSafeInteger(blog.articles) || blog.articles < 0 ||
        !Number.isSafeInteger(blog.pages) || blog.pages < 0) {
      throw new Error('O blog ' + id + ' não possui resultado final de exportação comprovado.');
    }
    validateBloggerPaginationEvidence(blog.pagination?.articles, id + ' / artigos');
    validateBloggerPaginationEvidence(blog.pagination?.pages, id + ' / páginas');
    const articleEvidenceCount = blog.pagination.articles.pages.reduce((sum, page) => sum + page.returnedItems, 0);
    const pageEvidenceCount = blog.pagination.pages.pages.reduce((sum, page) => sum + page.returnedItems, 0);
    if (articleEvidenceCount !== blog.articles || pageEvidenceCount !== blog.pages) {
      throw new Error('Contagem da evidência de paginação divergente para ' + id + '.');
    }
    byId.set(id, { blog, directory, articles: 0, pages: 0, postIds: new Set(), pageIds: new Set() });
  }

  const manifestBlogIds = new Set(byId.keys());
  const databaseBlogIdSet = new Set(databaseBlogIds);
  const missingManifestBlogs = databaseBlogIds.filter(id => !manifestBlogIds.has(id));
  const blogsWithoutDatabaseRegistration = [...manifestBlogIds].filter(id => !databaseBlogIdSet.has(id));
  if (missingManifestBlogs.length || blogsWithoutDatabaseRegistration.length) {
    throw new Error(
      'Cobertura Blogger diverge da tabela blogs do usuário exportador. Ausentes no manifesto: ' +
      (missingManifestBlogs.join(', ') || 'nenhum') +
      '. Sem cadastro correspondente: ' +
      (blogsWithoutDatabaseRegistration.join(', ') || 'nenhum') + '.'
    );
  }

  const actualByKind = { articles: 0, pages: 0 };
  const partNumbers = new Map();
  const actualBlogDirectories = new Set();
  let bloggerFilesChecked = 0;
  for (const [name, buffer] of files) {
    if (!name.startsWith('blogger/')) continue;
    const match = name.match(/^blogger\/([a-zA-Z0-9_-]+)\/(articles|pages)\/part-(\d{5})\.json$/);
    if (!match) throw new Error('Arquivo Blogger fora do padrão esperado: ' + name);
    bloggerFilesChecked += 1;
    const [, directory, kind, partText] = match;
    actualBlogDirectories.add(directory);
    const ownerId = directoryOwners.get(directory);
    if (!ownerId) throw new Error('Arquivo Blogger sem blog correspondente no manifesto: ' + name);
    const record = byId.get(ownerId);
    const key = ownerId + ':' + kind;
    if (!partNumbers.has(key)) partNumbers.set(key, []);
    partNumbers.get(key).push(Number(partText));

    let payload;
    try { payload = JSON.parse(buffer.toString('utf8')); }
    catch { throw new Error('JSON Blogger inválido: ' + name); }
    const expectedType = kind === 'articles' ? 'articles' : 'pages';
    if (!payload || payload.type !== expectedType ||
        String(payload.blog?.blogger_blog_id || '') !== ownerId ||
        !Array.isArray(payload.items) ||
        payload.count !== payload.items.length ||
        payload.part !== Number(partText)) {
      throw new Error('Estrutura ou identificação Blogger inválida: ' + name);
    }

    const idSet = kind === 'articles' ? record.postIds : record.pageIds;
    for (const item of payload.items) {
      const expectedItemType = kind === 'articles' ? 'article' : 'page';
      if (!item || item.type !== expectedItemType || typeof item.content_html !== 'string') {
        throw new Error('Registro de conteúdo Blogger inválido em ' + name);
      }
      const contentId = String(kind === 'articles' ? item.blogger_post_id || '' : item.blogger_page_id || '');
      if (!contentId) throw new Error('Conteúdo Blogger sem identificador em ' + name);
      if (idSet.has(contentId)) throw new Error('Conteúdo Blogger duplicado para o blog ' + ownerId + ': ' + contentId);
      idSet.add(contentId);
    }
    record[kind] += payload.items.length;
    actualByKind[kind] += payload.items.length;
    // Release each compressed-archive payload as soon as it has been checked.
    // Keeping every JSON Buffer alive while parsing later Blogger parts caused
    // avoidable peak memory usage on the small Render instance.
    files.delete(name);
  }

  for (const [id, record] of byId) {
    for (const kind of ['articles', 'pages']) {
      const key = id + ':' + kind;
      const numbers = (partNumbers.get(key) || []).sort((a, b) => a - b);
      if (numbers.some((number, index) => number !== index + 1)) {
        throw new Error('Partes Blogger ausentes ou fora de sequência para ' + id + ' / ' + kind + '.');
      }
      if (record[kind] !== record.blog[kind]) {
        throw new Error('Contagem Blogger divergente para ' + id + ' / ' + kind + '.');
      }
    }
    const expectedResult = record.articles + record.pages === 0 ? 'empty' : 'with_content';
    if (record.blog.result !== expectedResult) {
      throw new Error('Resultado Blogger incompatível com o conteúdo exportado para ' + id + '.');
    }
  }

  if (actualByKind.articles !== blogger.articles || actualByKind.pages !== blogger.pages) {
    throw new Error('Totais globais de artigos/páginas Blogger divergentes do conteúdo do ZIP.');
  }
  const coverage = { blogs: byId.size, articles: actualByKind.articles, pages: actualByKind.pages };
  // Keep the established public shape stable; expose file count internally
  // for the admin response without changing deep equality of existing callers.
  Object.defineProperty(coverage, 'files', { value: bloggerFilesChecked, enumerable: false });
  Object.defineProperty(coverage, 'directories', { value: actualBlogDirectories.size, enumerable: false });
  return coverage;
}


function readPostgresPartIncrementally(filePath, expectedTable, expectedPart, schemaColumns, retainRows) {
  const fd = openSync(filePath, 'r');
  const chunk = Buffer.allocUnsafe(64 * 1024);
  let chunkLength = 0;
  let chunkOffset = 0;
  let eof = false;
  let pushed = null;
  const nextByte = () => {
    if (pushed !== null) { const value = pushed; pushed = null; return value; }
    if (chunkOffset >= chunkLength) {
      chunkLength = readSync(fd, chunk, 0, chunk.length, null);
      chunkOffset = 0;
      if (!chunkLength) { eof = true; return -1; }
    }
    return chunk[chunkOffset++];
  };
  const peekByte = () => {
    const value = nextByte();
    if (value !== -1) pushed = value;
    return value;
  };
  const skipWhitespace = () => {
    while ([9, 10, 13, 32].includes(peekByte())) nextByte();
  };
  const readQuoted = () => {
    const bytes = [];
    let escaped = false;
    const first = nextByte();
    if (first !== 34) throw new Error('JSON inválido: string esperada.');
    bytes.push(first);
    while (true) {
      const value = nextByte();
      if (value === -1) throw new Error('JSON inválido: string incompleta.');
      bytes.push(value);
      if (escaped) escaped = false;
      else if (value === 92) escaped = true;
      else if (value === 34) break;
    }
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  };
  const readRawValue = () => {
    skipWhitespace();
    const first = peekByte();
    if (first === -1) throw new Error('JSON incompleto.');
    if (first === 34) {
      const bytes = [];
      let escaped = false;
      do {
        const value = nextByte();
        if (value === -1) throw new Error('JSON string incompleta.');
        bytes.push(value);
        if (escaped) escaped = false;
        else if (value === 92) escaped = true;
        else if (value === 34 && bytes.length > 1) break;
      } while (true);
      return Buffer.from(bytes).toString('utf8');
    }
    const bytes = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    while (true) {
      const value = peekByte();
      if (value === -1) break;
      if (!inString && depth === 0 && [44, 93, 125, 9, 10, 13, 32].includes(value)) break;
      nextByte();
      bytes.push(value);
      if (inString) {
        if (escaped) escaped = false;
        else if (value === 92) escaped = true;
        else if (value === 34) inString = false;
      } else if (value === 34) inString = true;
      else if (value === 123 || value === 91) depth += 1;
      else if (value === 125 || value === 93) {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (!bytes.length) throw new Error('Valor JSON vazio.');
    return Buffer.from(bytes).toString('utf8');
  };

  let table = null;
  let partNumber = null;
  let declaredRows = null;
  let rowsDataSeen = false;
  let rowCount = 0;
  const rows = [];
  let batch = [];
  const validateBatch = () => {
    if (!batch.length) return;
    assertRowsMatchSchema(new Map([[expectedTable, batch]]), schemaColumns);
    if (retainRows) rows.push(...batch);
    batch = [];
  };

  try {
    skipWhitespace();
    if (nextByte() !== 123) throw new Error('JSON da parte precisa ser um objeto.');
    while (true) {
      skipWhitespace();
      const next = nextByte();
      if (next === 125) break;
      if (next !== 34) throw new Error('Chave JSON inválida.');
      pushed = next;
      const key = readQuoted();
      skipWhitespace();
      if (nextByte() !== 58) throw new Error('Separador JSON inválido.');
      if (key === 'rowsData') {
        if (rowsDataSeen) throw new Error('rowsData duplicado.');
        rowsDataSeen = true;
        skipWhitespace();
        if (nextByte() !== 91) throw new Error('rowsData precisa ser um array.');
        while (true) {
          skipWhitespace();
          const itemStart = peekByte();
          if (itemStart === 93) { nextByte(); break; }
          const row = JSON.parse(readRawValue());
          batch.push(row);
          rowCount += 1;
          if (batch.length >= 10) validateBatch();
          skipWhitespace();
          const separator = nextByte();
          if (separator === 93) break;
          if (separator !== 44) throw new Error('Separador inválido em rowsData.');
        }
      } else {
        const raw = readRawValue();
        if (key === 'table') table = JSON.parse(raw);
        else if (key === 'part') partNumber = JSON.parse(raw);
        else if (key === 'rows') declaredRows = JSON.parse(raw);
      }
      skipWhitespace();
      const separator = nextByte();
      if (separator === 125) break;
      if (separator !== 44) throw new Error('Separador inválido no objeto JSON.');
    }
    validateBatch();
    skipWhitespace();
    if (nextByte() !== -1) throw new Error('Dados extras após o JSON.');
    if (table !== expectedTable || partNumber !== expectedPart ||
        !rowsDataSeen || declaredRows !== rowCount) {
      throw new Error('Estrutura, sequência ou contagem inválida na parte PostgreSQL.');
    }
    return { rowCount, rows };
  } finally {
    closeSync(fd);
  }
}

export function validateBackupEntries(files, { checksumsVerified = false, retainTableRows = true } = {}) {
  if (!(files instanceof Map)) throw new Error('Arquivos do backup inválidos.');
  const manifestBuffer = files.get('manifest.json');
  if (!manifestBuffer) throw new Error('manifest.json ausente.');
  let manifest;
  try { manifest = JSON.parse(manifestBuffer.toString('utf8')); }
  catch { throw new Error('manifest.json inválido.'); }

  if (manifest.format !== 'blogger-admin-data-export' || manifest.formatVersion !== 2) {
    throw new Error('Formato ou versão do backup não suportado.');
  }
  if (!Array.isArray(manifest.checksums) || !Array.isArray(manifest.tables)) {
    throw new Error('Manifesto sem checksums ou inventário de tabelas.');
  }

  const checksums = new Map();
  for (const item of manifest.checksums) {
    if (!item || typeof item.file !== 'string' || !/^[a-f0-9]{64}$/i.test(String(item.sha256 || ''))) {
      throw new Error('Entrada de checksum inválida.');
    }
    assertSafeBackupPath(item.file);
    if (checksums.has(item.file)) throw new Error('Checksum duplicado no manifesto.');
    checksums.set(item.file, String(item.sha256).toLowerCase());
  }

  if (checksums.size !== files.size - 1) {
    throw new Error('O manifesto não cobre todos os arquivos do ZIP.');
  }
  for (const name of checksums.keys()) {
    if (!files.has(name)) throw new Error('Arquivo listado no manifesto não existe no ZIP: ' + name);
  }
  if (!checksumsVerified) {
    for (const [name, buffer] of files) {
      if (name === 'manifest.json') continue;
      const expected = checksums.get(name);
      if (!expected) throw new Error('Arquivo sem checksum no manifesto: ' + name);
      const actual = createHash('sha256').update(buffer).digest('hex');
      if (actual !== expected) throw new Error('Checksum divergente: ' + name);
    }
  }

  const archiveFileNames = [...files.keys()];

  const schemaBuffer = files.get('database/schema-inventory.json');
  if (!schemaBuffer) throw new Error('Inventário do schema ausente.');
  let schema;
  try { schema = JSON.parse(schemaBuffer.toString('utf8')); }
  catch { throw new Error('Inventário do schema inválido.'); }
  if (!Array.isArray(schema.columns) || !Array.isArray(schema.constraints)) {
    throw new Error('Inventário de colunas ou restrições inválido.');
  }

  const tableNames = new Set();
  const tableRows = new Map();
  let totalRows = 0;
  const referencedFiles = new Set(['manifest.json', 'database/schema-inventory.json']);
  for (const table of manifest.tables) {
    if (!table || !IDENTIFIER.test(String(table.name)) || tableNames.has(String(table.name))) {
      throw new Error('Nome de tabela inválido ou duplicado no manifesto.');
    }
    const name = String(table.name);
    tableNames.add(name);
    if (!Number.isSafeInteger(table.rows) || table.rows < 0 || !Array.isArray(table.files)) {
      throw new Error('Contagem ou lista de arquivos inválida para a tabela ' + name);
    }
    const rows = [];
    let rowCount = 0;
    for (let fileIndex = 0; fileIndex < table.files.length; fileIndex += 1) {
      const file = table.files[fileIndex];
      if (referencedFiles.has(file)) throw new Error('Arquivo de tabela duplicado no manifesto.');
      if (typeof file !== 'string') throw new Error('Nome de arquivo de tabela inválido.');
      assertSafeBackupPath(file);
      const expectedPart = fileIndex + 1;
      const partMatch = file.match(/\/part-(\d{5})\.json$/);
      if (!partMatch || Number(partMatch[1]) !== expectedPart) {
        throw new Error('Sequência numérica das partes inválida na tabela ' + name + ': esperado part-' + String(expectedPart).padStart(5, '0') + '.json.');
      }
      referencedFiles.add(file);
      const reference = files.get(file);
      if (!reference) throw new Error('Arquivo de tabela ausente: ' + file);
      // Remove the Map reference before loading exactly one disk-spooled part.
      files.delete(file);
      const spoolPath = reference && typeof reference === 'object' &&
        typeof reference.backupTempPath === 'string' ? reference.backupTempPath : null;
      let parsedPart;
      const retainThisTable = retainTableRows || ['app_users', 'blogs', 'oauth_tokens'].includes(name);
      try {
        if (spoolPath) {
          parsedPart = readPostgresPartIncrementally(spoolPath, name, expectedPart, schema.columns, retainThisTable);
        } else {
          const part = JSON.parse(reference.toString('utf8'));
          if (part.table !== name || part.part !== expectedPart ||
              !Array.isArray(part.rowsData) || part.rows !== part.rowsData.length) {
            throw new Error('Estrutura, sequência ou contagem inválida.');
          }
          assertRowsMatchSchema(new Map([[name, part.rowsData]]), schema.columns);
          parsedPart = { rowCount: part.rowsData.length, rows: retainThisTable ? part.rowsData : [] };
        }
      } catch (error) {
        throw new Error('JSON ou registros inválidos em ' + file + ': ' + error.message);
      } finally {
        if (spoolPath) {
          try { unlinkSync(spoolPath); } catch {}
        }
      }
      rowCount += parsedPart.rowCount;
      if (retainThisTable) rows.push(...parsedPart.rows);
      parsedPart = null;
    }
    if (rowCount !== table.rows) throw new Error('Contagem total divergente na tabela ' + name);
    totalRows += rowCount;
    if (retainTableRows || ['app_users', 'blogs', 'oauth_tokens'].includes(name)) {
      tableRows.set(name, rows);
    }
  }

  const extraTableFiles = archiveFileNames.filter(name =>
    name.startsWith('database/tables/') && !referencedFiles.has(name)
  );
  if (extraTableFiles.length) throw new Error('Existem arquivos de tabela não listados no manifesto.');
  const schemaTables = new Set(schema.columns.map(column => String(column?.table_name || '')));
  for (const table of tableNames) {
    if (!schemaTables.has(table)) throw new Error('Tabela sem definição no inventário do schema: ' + table);
  }
  for (const table of schemaTables) {
    if (!table || !IDENTIFIER.test(table)) throw new Error('Tabela inválida no inventário do schema.');
  }
  const bloggerCoverage = validateBloggerBackup(files, manifest, tableRows);
  return { manifest, schema, tableRows, tableNames: [...tableNames], bloggerCoverage, totalRows };
}

function isSqlValueCompatible(value, column) {
  if (value === null || value === undefined) return true;
  const udt = String(column.udt_name || '').toLowerCase();
  const dataType = String(column.data_type || '').toLowerCase();
  if (!udt && !dataType) return true; // Legacy unit fixtures without type metadata.
  if (udt === 'text' || udt === 'varchar' || udt === 'bpchar' || udt === 'name') return typeof value === 'string';
  if (['int2', 'int4', 'int8'].includes(udt)) {
    return (typeof value === 'number' && Number.isSafeInteger(value)) ||
      (typeof value === 'string' && /^-?\d+$/.test(value));
  }
  if (['numeric', 'float4', 'float8'].includes(udt)) {
    return (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value));
  }
  if (udt === 'bool') return typeof value === 'boolean';
  if (udt === 'json' || udt === 'jsonb') return true;
  if (udt === '_text') return Array.isArray(value) && value.every(item => typeof item === 'string');
  if (udt === 'date' || udt === 'timestamp' || udt === 'timestamptz') {
    return typeof value === 'string' && Number.isFinite(Date.parse(value));
  }
  if (udt === 'bytea') {
    return typeof value === 'string' ||
      (value && value.type === 'Buffer' && Array.isArray(value.data) && value.data.every(Number.isInteger));
  }
  throw new Error('Tipo SQL não suportado na validação do backup: ' + (dataType || udt));
}

export function assertRowsMatchSchema(tableRows, schemaColumns) {
  if (!Array.isArray(schemaColumns)) {
    throw new Error('Inventário de colunas inválido.');
  }
  const columnsByTable = new Map();
  for (const column of schemaColumns) {
    if (!column || typeof column.table_name !== 'string' ||
        typeof column.column_name !== 'string' || !IDENTIFIER.test(column.table_name) ||
        !IDENTIFIER.test(column.column_name)) {
      throw new Error('Definição de coluna inválida no inventário do schema.');
    }
    const table = column.table_name;
    if (!columnsByTable.has(table)) columnsByTable.set(table, new Map());
    const columns = columnsByTable.get(table);
    if (columns.has(column.column_name)) {
      throw new Error('Coluna duplicada no inventário do schema: ' + table + '.' + column.column_name);
    }
    const dataType = String(column.data_type || '').toLowerCase();
    const udtName = String(column.udt_name || '').toLowerCase();
    const expectedUdt = {
      'bigint': 'int8',
      'integer': 'int4',
      'smallint': 'int2',
      'text': 'text',
      'timestamp with time zone': 'timestamptz',
      'timestamp without time zone': 'timestamp',
      'jsonb': 'jsonb',
      'json': 'json',
      'ARRAY': '_text'
    }[column.data_type] || null;
    if (expectedUdt && udtName && expectedUdt !== udtName) {
      throw new Error('Tipo SQL e udt_name incompatíveis no inventário: ' + table + '.' + column.column_name);
    }
    columns.set(column.column_name, {
      nullable: String(column.is_nullable || '').toUpperCase() !== 'NO',
      column
    });
  }
  for (const [table, rows] of tableRows) {
    const expected = columnsByTable.get(table);
    if (!expected) throw new Error('Tabela sem definição de colunas: ' + table);
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error('Linha inválida na tabela ' + table);
      }
      const keys = Object.keys(row);
      if (keys.length !== expected.size || keys.some(key => !expected.has(key))) {
        throw new Error('As colunas da linha não correspondem ao schema: ' + table);
      }
      for (const [column, definition] of expected) {
        if (!definition.nullable && (row[column] === null || row[column] === undefined)) {
          throw new Error('Coluna obrigatória sem valor na tabela ' + table + ': ' + column);
        }
        if (!isSqlValueCompatible(row[column], definition.column)) {
          throw new Error('Valor incompatível com o tipo SQL da coluna ' + table + '.' + column);
        }
      }
    }
  }
}


/**
 * Confirms that archived OAuth ciphertext can be decrypted with the
 * currently configured application key. Never returns or logs plaintext.
 */
export function validateOAuthTokenDecryption(tableRows, decryptSecret) {
  if (typeof decryptSecret !== 'function') {
    throw new Error('Validador de descriptografia OAuth indisponível.');
  }
  const rows = tableRows instanceof Map ? (tableRows.get('oauth_tokens') || []) : [];
  for (const row of rows) {
    if (!row || typeof row.encrypted_access_token !== 'string' || !row.encrypted_access_token ||
        typeof row.encrypted_refresh_token !== 'string' || !row.encrypted_refresh_token) {
      throw new Error('O backup contém tokens OAuth ausentes ou inválidos.');
    }
    try {
      const accessToken = decryptSecret(row.encrypted_access_token);
      const refreshToken = decryptSecret(row.encrypted_refresh_token);
      if (typeof accessToken !== 'string' || !accessToken ||
          typeof refreshToken !== 'string' || !refreshToken) {
        throw new Error('empty');
      }
    } catch {
      throw new Error('Não foi possível descriptografar os tokens OAuth do backup com a chave atualmente configurada.');
    }
  }
  return { tokenRows: rows.length, decryption: 'passed' };
}


function databaseIdentity(connectionString) {
  let url;
  try { url = new URL(connectionString); } catch { throw new Error('A URL do banco de restauração é inválida.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('A conexão de restauração precisa usar PostgreSQL.');
  }
  return [url.hostname.toLowerCase(), url.port || '5432', decodeURIComponent(url.pathname.slice(1))].join('|');
}

export function assertIsolatedRestoreTarget({ targetUrl, productionUrl, databaseName, confirmedDatabase, confirmEmpty }) {
  if (!targetUrl || !productionUrl) {
    throw new Error('Configure RESTORE_DATABASE_URL e mantenha DATABASE_URL para comparar com a conexão principal.');
  }
  if (databaseIdentity(targetUrl) === databaseIdentity(productionUrl)) {
    throw new Error('A conexão de restauração aponta para o mesmo banco da aplicação. Operação bloqueada.');
  }
  if (!/(?:^|[_-])(restore|test|sandbox|recovery)(?:[_-]|$)/i.test(String(databaseName || ''))) {
    throw new Error('O nome do banco de destino precisa identificar claramente restore, test, sandbox ou recovery.');
  }
  if (confirmedDatabase !== databaseName) {
    throw new Error('A confirmação precisa corresponder exatamente ao nome do banco isolado.');
  }
  if (confirmEmpty !== 'YES') {
    throw new Error('Confirme explicitamente que o banco de destino é vazio e descartável.');
  }
}


export async function runRestoreTransaction(client, operation, { commit = true } = {}) {
  if (!client || typeof client.query !== 'function' || typeof operation !== 'function') {
    throw new Error('Cliente e operação de restauração são obrigatórios.');
  }
  await client.query('BEGIN');
  try {
    const result = await operation();
    await client.query(commit ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  }
}
