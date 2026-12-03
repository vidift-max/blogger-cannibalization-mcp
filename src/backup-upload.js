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

  const files = new Map();
  let totalUncompressed = 0;
  let fileCount = 0;
  let entryCount = 0;
  const seenEntries = new Set();

  await new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, strictFileNames: true }, (error, zipFile) => {
      if (error) return reject(new Error('ZIP inválido ou ilegível.'));
      let settled = false;
      const fail = err => {
        if (settled) return;
        settled = true;
        try { zipFile.close(); } catch {}
        reject(err);
      };
      const done = () => {
        if (settled) return;
        settled = true;
        try { zipFile.close(); } catch {}
        resolve();
      };

      zipFile.readEntry();
      zipFile.on('entry', async entry => {
        try {
          const name = normalizeZipPath(entry.fileName);
          entryCount += 1;
          if (entryCount > MAX_FILES) throw new Error('O ZIP excede o limite de 500 entradas.');
          const entryPath = name.endsWith('/') ? name.slice(0, -1) : name;
          if (seenEntries.has(entryPath)) throw new Error('O ZIP contém caminhos duplicados: ' + entryPath);
          seenEntries.add(entryPath);
          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (unixMode === 0o120000) throw new Error('O ZIP contém link simbólico não permitido.');
          if (name.endsWith('/')) return zipFile.readEntry();
          fileCount += 1;
          totalUncompressed += entry.uncompressedSize;
          if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
            throw new Error('O conteúdo descompactado do ZIP excede o limite de 256 MB.');
          }
          const buffer = await readEntry(zipFile, entry);
          if (buffer.length !== entry.uncompressedSize) {
            throw new Error('O tamanho descompactado da entrada não corresponde ao ZIP.');
          }
          files.set(name, buffer);
          zipFile.readEntry();
        } catch (err) {
          fail(err);
        }
      });
      zipFile.on('end', done);
      zipFile.on('error', fail);
    });
  });

  if (!files.size) throw new Error('O ZIP não contém arquivos.');
  return { files, fileCount, totalUncompressed };
}
