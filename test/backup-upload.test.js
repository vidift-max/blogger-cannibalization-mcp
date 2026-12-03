import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import archiver from 'archiver';
import {
  readAndValidateBackupZip,
  MAX_ENTRY_BYTES,
  MAX_FILES,
  MAX_UNCOMPRESSED_BYTES,
  MAX_UPLOAD_BYTES
} from '../src/backup-upload.js';

async function createZip(entries) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'backup-upload-test-'));
  const zipPath = path.join(directory, 'fixture.zip');
  const output = createWriteStream(zipPath);
  const archive = archiver('zip', { zlib: { level: 0 } });
  archive.pipe(output);
  for (const entry of entries) {
    archive.append(Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data), {
      name: entry.name
    });
  }
  const closed = once(output, 'close');
  await archive.finalize();
  await closed;
  return { directory, zipPath };
}

test('reads a valid ZIP and reports bounded file and byte counts', async () => {
  const fixture = await createZip([
    { name: 'manifest.json', data: '{"format":"fixture"}' },
    { name: 'database/schema-inventory.json', data: '{"columns":[],"constraints":[]}' }
  ]);
  try {
    const result = await readAndValidateBackupZip(fixture.zipPath);
    assert.equal(result.fileCount, 2);
    assert.equal(result.files.size, 2);
    assert.equal(result.files.get('manifest.json').toString(), '{"format":"fixture"}');
    assert.ok(result.totalUncompressed > 0);
    assert.ok(result.totalUncompressed <= MAX_UNCOMPRESSED_BYTES);
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects ZIP path traversal before accepting an entry', async () => {
  const fixture = await createZip([
    { name: '../outside.json', data: '{}' }
  ]);
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /caminho relativo não permitido/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects absolute ZIP paths', async () => {
  const fixture = await createZip([
    { name: '/outside.json', data: '{}' }
  ]);
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /caminho absoluto não permitido/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects duplicate ZIP entry names', async () => {
  const fixture = await createZip([
    { name: 'same.json', data: '{"first":true}' },
    { name: 'same.json', data: '{"second":true}' }
  ]);
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /caminhos duplicados/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects malformed non-ZIP input', async () => {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'backup-upload-invalid-'));
  const filePath = path.join(directory, 'invalid.zip');
  try {
    await fs.writeFile(filePath, 'not a ZIP archive');
    await assert.rejects(
      () => readAndValidateBackupZip(filePath),
      /ZIP inválido ou ilegível/
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('keeps upload and decompression limits explicit and finite', () => {
  assert.equal(MAX_UPLOAD_BYTES, 64 * 1024 * 1024);
  assert.equal(MAX_UNCOMPRESSED_BYTES, 256 * 1024 * 1024);
  assert.equal(MAX_ENTRY_BYTES, 32 * 1024 * 1024);
  assert.equal(MAX_FILES, 500);
});

test('accepts normal ZIP directory entries while reading their files', async () => {
  const fixture = await createZip([
    { name: 'database/', data: '' },
    { name: 'database/schema-inventory.json', data: '{"columns":[],"constraints":[]}' }
  ]);
  try {
    const result = await readAndValidateBackupZip(fixture.zipPath);
    assert.equal(result.fileCount, 1);
    assert.ok(result.files.has('database/schema-inventory.json'));
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects Windows drive-qualified ZIP paths', async () => {
  const fixture = await createZip([
    { name: 'C:/outside.json', data: '{}' }
  ]);
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /caminho absoluto não permitido/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});
