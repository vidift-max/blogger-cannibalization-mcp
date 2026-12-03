import { createHash } from 'node:crypto';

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

export function validateBackupEntries(files) {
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
  for (const [name, buffer] of files) {
    if (name === 'manifest.json') continue;
    const expected = checksums.get(name);
    if (!expected) throw new Error('Arquivo sem checksum no manifesto: ' + name);
    const actual = createHash('sha256').update(buffer).digest('hex');
    if (actual !== expected) throw new Error('Checksum divergente: ' + name);
  }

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
    for (const file of table.files) {
      if (referencedFiles.has(file)) throw new Error('Arquivo de tabela duplicado no manifesto.');
      if (typeof file !== 'string') throw new Error('Nome de arquivo de tabela inválido.');
      assertSafeBackupPath(file);
      referencedFiles.add(file);
      const buffer = files.get(file);
      if (!buffer) throw new Error('Arquivo de tabela ausente: ' + file);
      let part;
      try { part = JSON.parse(buffer.toString('utf8')); }
      catch { throw new Error('JSON inválido: ' + file); }
      if (part.table !== name || !Array.isArray(part.rowsData) || part.rows !== part.rowsData.length) {
        throw new Error('Estrutura ou contagem inválida: ' + file);
      }
      rows.push(...part.rowsData);
    }
    if (rows.length !== table.rows) throw new Error('Contagem total divergente na tabela ' + name);
    tableRows.set(name, rows);
  }

  const extraTableFiles = [...files.keys()].filter(name =>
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
  return { manifest, schema, tableRows, tableNames: [...tableNames] };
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
    columns.set(column.column_name, {
      nullable: String(column.is_nullable || '').toUpperCase() !== 'NO'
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
      }
    }
  }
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
