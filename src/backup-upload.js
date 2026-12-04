import yauzl from 'yauzl';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
export const MAX_FILES = 500;
export const MAX_ENTRY_BYTES = 32 * 1024 * 1024;

const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  return crc >>> 0;
});

function updateCrc32(crc, chunk) {
  for (let index = 0; index < chunk.length; index += 1) {
    crc = CRC32_TABLE[(crc ^ chunk[index]) & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}

function normalizeZipPath(name) {
  if (typeof name !== 'string' || !name || name.includes('\0')) {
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
    if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0) {
      reject(new Error('Tamanho descompactado inválido na entrada do ZIP.'));
      return;
    }
    if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
      reject(new Error('Uma entrada do ZIP excede o limite de 32 MB.'));
      return;
    }
    zipFile.openReadStream(entry, (error, stream) => {
      if (error) return reject(error);
      // Allocate one bounded destination buffer instead of retaining every
      // stream chunk and then duplicating the whole entry with Buffer.concat.
      const buffer = Buffer.allocUnsafe(entry.uncompressedSize);
      let total = 0;
      let crc = 0xffffffff;
      stream.on('data', chunk => {
        if (total + chunk.length > MAX_ENTRY_BYTES || total + chunk.length > buffer.length) {
          stream.destroy(new Error('Tamanho descompactado real excede o tamanho declarado da entrada ZIP.'));
          return;
        }
        crc = updateCrc32(crc, chunk);
        chunk.copy(buffer, total);
        total += chunk.length;
      });
      stream.on('error', reject);
      stream.on('end', () => {
        if (total !== entry.uncompressedSize) {
          reject(new Error('O tamanho descompactado da entrada não corresponde ao ZIP.'));
          return;
        }
        const actualCrc32 = (crc ^ 0xffffffff) >>> 0;
        if (actualCrc32 !== (entry.crc32 >>> 0)) {
          reject(new Error('CRC-32 divergente na entrada do ZIP: ' + entry.fileName));
          return;
        }
        resolve(buffer);
      });
    });
  });
}

async function spoolZipEntry(zipFile, entry, destination) {
  const input = await new Promise((resolve, reject) => {
    zipFile.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream));
  });
  let total = 0;
  let crc = 0xffffffff;
  const hash = createHash('sha256');
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      total += chunk.length;
      if (total > MAX_ENTRY_BYTES || total > entry.uncompressedSize) {
        callback(new Error('Tamanho descompactado real excede o tamanho declarado da entrada ZIP.'));
        return;
      }
      crc = updateCrc32(crc, chunk);
      hash.update(chunk);
      callback(null, chunk);
    }
  });
  await pipeline(input, meter, createWriteStream(destination, { flags: 'wx' }));
  if (total !== entry.uncompressedSize) {
    throw new Error('O tamanho descompactado da entrada não corresponde ao ZIP.');
  }
  if (((crc ^ 0xffffffff) >>> 0) !== (entry.crc32 >>> 0)) {
    throw new Error('CRC-32 divergente na entrada do ZIP: ' + entry.fileName);
  }
  return hash.digest('hex');
}

export async function readAndValidateBackupZip(filePath, { requireChecksums = false } = {}) {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error('O arquivo enviado não é um arquivo regular.');
  if (stat.size > MAX_UPLOAD_BYTES) throw new Error('O ZIP excede o limite de 64 MB.');

  const inventory = new Set();
  let totalUncompressed = 0;
  let fileCount = 0;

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
        let entryCount = 0;
        const seenEntries = new Set();
        zipFile.on('error', finish);
        zipFile.on('end', () => finish());
        zipFile.on('entry', async entry => {
          try {
            const name = normalizeZipPath(entry.fileName);
            const entryPath = name.endsWith('/') ? name.slice(0, -1) : name;
            entryCount += 1;
            if (entryCount > MAX_FILES) throw new Error('O ZIP excede o limite de 500 entradas.');
            if (seenEntries.has(entryPath)) throw new Error('O ZIP contém caminhos duplicados: ' + entryPath);
            seenEntries.add(entryPath);
            const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
            if (unixMode === 0o120000) throw new Error('O ZIP contém link simbólico não permitido.');
            if (name.endsWith('/')) {
              zipFile.readEntry();
              return;
            }
            if (entry.uncompressedSize > MAX_ENTRY_BYTES) throw new Error('Uma entrada do ZIP excede o limite de 32 MB.');
            await onFile(name, entry, zipFile);
            zipFile.readEntry();
          } catch (err) { finish(err); }
        });
        zipFile.readEntry();
      });
    });
  }

  // First pass: inventory every entry and retain only the manifest bytes.
  let manifestBuffer = null;
  await scan(async (name, entry, zipFile) => {
    if (inventory.has(name)) throw new Error('O ZIP contém caminhos duplicados: ' + name);
    inventory.add(name);
    fileCount += 1;
    totalUncompressed += entry.uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) throw new Error('O conteúdo descompactado do ZIP excede o limite de 256 MB.');
    if (name === 'manifest.json') {
      manifestBuffer = await readEntry(zipFile, entry);
    }
  });

  if (!fileCount) throw new Error('O ZIP não contém arquivos.');
  let manifest = null;
  if (manifestBuffer) {
    try { manifest = JSON.parse(manifestBuffer.toString('utf8')); }
    catch { throw new Error('manifest.json inválido.'); }
  }

  // Keep generic ZIP-reader unit tests useful, but the admin validation route
  // will reject missing manifests or incomplete checksum inventories.
  const hasChecksums = Array.isArray(manifest?.checksums);
  if (requireChecksums && !hasChecksums) {
    throw new Error('O manifesto precisa conter checksums SHA-256 para todas as entradas.');
  }
  const checksums = new Map();
  if (hasChecksums) {
    for (const item of manifest.checksums) {
      if (!item || typeof item.file !== 'string' || !/^[a-f0-9]{64}$/i.test(String(item.sha256 || '')) || checksums.has(item.file)) {
        throw new Error('Entrada de checksum inválida ou duplicada.');
      }
      checksums.set(item.file, String(item.sha256).toLowerCase());
    }
    if (checksums.size !== fileCount - 1) throw new Error('O manifesto não cobre todos os arquivos do ZIP.');
    for (const name of inventory) if (name !== 'manifest.json' && !checksums.has(name)) throw new Error('Arquivo sem checksum no manifesto: ' + name);
    for (const name of checksums.keys()) if (!inventory.has(name)) throw new Error('Arquivo listado no manifesto não existe no ZIP: ' + name);
  }

  // Second pass: verify original bytes and retain only data needed by validators.
  const files = new Map();
  if (manifestBuffer) files.set('manifest.json', manifestBuffer);
  const tempDir = hasChecksums ? await fs.mkdtemp(path.join(tmpdir(), 'blogger-backup-validate-')) : null;
  const secondSeen = new Set();
  try {
  await scan(async (name, entry, zipFile) => {
    if (secondSeen.has(name)) throw new Error('O ZIP contém caminhos duplicados: ' + name);
    secondSeen.add(name);
    if (name.startsWith('database/tables/') && tempDir && hasChecksums) {
      const spoolPath = path.join(tempDir, String(secondSeen.size) + '.json');
      const actual = await spoolZipEntry(zipFile, entry, spoolPath);
      if (actual !== checksums.get(name)) throw new Error('Checksum divergente: ' + name);
      files.set(name, { backupTempPath: spoolPath });
      return;
    }
    const buffer = await readEntry(zipFile, entry);
    if (name === 'manifest.json') {
      if (!manifestBuffer || !buffer.equals(manifestBuffer)) throw new Error('O manifesto mudou durante a validação.');
      return;
    }
    if (!hasChecksums) {
      files.set(name, buffer);
      return;
    }
    const actual = createHash('sha256').update(buffer).digest('hex');
    if (actual !== checksums.get(name)) throw new Error('Checksum divergente: ' + name);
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
  if (secondSeen.size !== inventory.size || [...inventory].some(name => !secondSeen.has(name))) {
    throw new Error('O conteúdo do ZIP mudou durante a validação.');
  }
  return { files, fileCount, totalUncompressed, checksumsVerified: hasChecksums, tempDir };
  } catch (error) {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
    throw error;
  }
}

