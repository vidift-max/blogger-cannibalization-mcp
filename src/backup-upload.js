import yauzl from 'yauzl';
import { promises as fs } from 'node:fs';

export const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
export const MAX_FILES = 500;
export const MAX_ENTRY_BYTES = 32 * 1024 * 1024;

function normalizeZipPath(name) {
  if (typeof name !== 'string' || !name || name.includes('\\0')) {
    throw new Error('Nome de arquivo ZIP inválido.');
  }
  const normalized = name.replace(/\\/g, '/');
  const pathToValidate = normalized.endsWith('/')
    ? normalized.slice(0, -1)
    : normalized;
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(pathToValidate)) {
    throw new Error('O ZIP contém um caminho absoluto não permitido.');
  }
  const parts = pathToValidate.split('/');
  if (parts.some(part => part === '..' || part === '.')) {
    throw new Error('O ZIP contém um caminho relativo não permitido.');
  }
  if (!pathToValidate || parts.some(part => part.length === 0)) {
    throw new Error('O ZIP contém um caminho vazio ou malformado.');
  }
  return normalized;
}

function readEntry(zipFile, entry) {
  return new Promise((resolve, reject) => {
    if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
      reject(new Error('Uma entrada do ZIP excede o limite de 32 MB.'));
      return;
    }
    zipFile.openReadStream(entry, (error, stream) => {
      if (error) return reject(error);
      const chunks = [];
      let total = 0;
      stream.on('data', chunk => {
        total += chunk.length;
        if (total > MAX_ENTRY_BYTES) {
          stream.destroy(new Error('Uma entrada do ZIP excede o limite de 32 MB.'));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('error', reject);
      stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}

export async function readAndValidateBackupZip(filePath) {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error('O arquivo enviado não é um arquivo regular.');
  if (stat.size > MAX_UPLOAD_BYTES) throw new Error('O ZIP excede o limite de 64 MB.');

  let manifestBuffer = null;
  let totalUncompressed = 0;
  let fileCount = 0;
  const inventory = new Set();

  async function scan(onFile) {
    await new Promise((resolve, reject) => {
      yauzl.open(filePath, { lazyEntries: true, strictFileNames: true }, (error, zipFile) => {
        if (error) return reject(new Error('ZIP inválido ou ilegível.'));
        let settled = false;
        const finish = err => {
          if (settled) return;
          settled = true;
          try { zipFile.close(); } catch {}
          err ? reject(err) : resolve();
        };
        zipFile.on('error', finish);
        zipFile.on('end', () => finish());
        zipFile.on('entry', async entry => {
          try {
            const name = normalizeZipPath(entry.fileName);
            if (name.endsWith('/')) { zipFile.readEntry(); return; }
            if (entry.uncompressedSize > MAX_ENTRY_BYTES) throw new Error('Uma entrada do ZIP excede o limite de 32 MB.');
            entry._zipFile = zipFile;
            await onFile(name, entry);
            zipFile.readEntry();
          } catch (err) { finish(err); }
        });
        zipFile.readEntry();
      });
    });
  }

  // Pass 1: locate and parse only the manifest, regardless of ZIP entry order.
  await scan(async (name, entry) => {
    if (inventory.has(name)) throw new Error('O ZIP contém caminhos duplicados: ' + name);
    inventory.add(name);
    fileCount += 1;
    totalUncompressed += entry.uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) throw new Error('O conteúdo descompactado do ZIP excede o limite de 256 MB.');
    if (name === 'manifest.json') manifestBuffer = await readEntryFromCurrentZip(entry);
  });
  if (!manifestBuffer) throw new Error('manifest.json ausente.');
  let manifest;
  try { manifest = JSON.parse(manifestBuffer.toString('utf8')); }
  catch { throw new Error('manifest.json inválido.'); }
  if (!Array.isArray(manifest.checksums)) throw new Error('Manifesto sem checksums.');
  const checksums = new Map();
  for (const item of manifest.checksums) {
    if (!item || typeof item.file !== 'string' || !/^[a-f0-9]{64}$/i.test(String(item.sha256 || '')) || checksums.has(item.file)) {
      throw new Error('Entrada de checksum inválida ou duplicada.');
    }
    checksums.set(item.file, String(item.sha256).toLowerCase());
  }
  if (checksums.size !== fileCount - 1) throw new Error('O manifesto não cobre todos os arquivos do ZIP.');
  for (const name of inventory) if (name !== 'manifest.json' && !checksums.has(name)) throw new Error('Arquivo sem checksum no manifesto: ' + name);
  for (const name of checksums.keys()) if (!inventory.has(name)) throw new Error('Arquivo listado no manifesto não existe no ZIP: ' + name);

  // Pass 2: hash each original entry, then discard Blogger HTML bodies and
  // retain only the small fields required for structural validation.
  const files = new Map([['manifest.json', manifestBuffer]]);
  const secondSeen = new Set();
  await scan(async (name, entry) => {
    if (secondSeen.has(name)) throw new Error('O ZIP contém caminhos duplicados: ' + name);
    secondSeen.add(name);
    if (name === 'manifest.json') return;
    const buffer = await readEntryFromCurrentZip(entry);
    const expected = checksums.get(name);
    const actual = createHash('sha256').update(buffer).digest('hex');
    if (!expected || actual !== expected) throw new Error('Checksum divergente: ' + name);
    if (name.startsWith('blogger/')) {
      let payload;
      try { payload = JSON.parse(buffer.toString('utf8')); }
      catch { throw new Error('JSON Blogger inválido: ' + name); }
      if (!payload || !Array.isArray(payload.items)) throw new Error('Estrutura Blogger inválida: ' + name);
      const kind = name.includes('/articles/') ? 'article' : 'page';
      const idKey = kind === 'article' ? 'blogger_post_id' : 'blogger_page_id';
      const compact = {
        ...payload,
        items: payload.items.map(item => ({
          type: item?.type,
          content_html: typeof item?.content_html === 'string' ? '' : item?.content_html,
          [idKey]: item?.[idKey]
        }))
      };
      files.set(name, Buffer.from(JSON.stringify(compact)));
    } else {
      files.set(name, buffer);
    }
  });
  if (secondSeen.size !== inventory.size) throw new Error('O conteúdo do ZIP mudou durante a validação.');
  return { files, fileCount, totalUncompressed, checksumsVerified: true };
}

function readEntryFromCurrentZip(entry) {
  return new Promise((resolve, reject) => {
    const zipFile = entry._zipFile;
    if (!zipFile) return reject(new Error('Fluxo ZIP indisponível.'));
    zipFile.openReadStream(entry, (error, stream) => {
      if (error) return reject(error);
      const chunks = [];
      let total = 0;
      stream.on('data', chunk => {
        total += chunk.length;
        if (total > MAX_ENTRY_BYTES) {
          stream.destroy(new Error('Uma entrada do ZIP excede o limite de 32 MB.'));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('error', reject);
      stream.on('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}
