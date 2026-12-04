import test from 'node:test';
import { createHash } from 'node:crypto';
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

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Build a minimal stored ZIP without a library that sanitizes malicious names.
function rawZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.data ?? '');
    const checksum = crc32(data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    localParts.push(local, data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt32LE((((entry.mode || 0) << 16) >>> 0), 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const centralOffset = offset;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

async function writeZip(buffer, prefix = 'backup-upload-test-') {
  const directory = await fs.mkdtemp(path.join(tmpdir(), prefix));
  const zipPath = path.join(directory, 'fixture.zip');
  await fs.writeFile(zipPath, buffer);
  return { directory, zipPath };
}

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

test('verifies checksums and retains only Blogger IDs instead of HTML bodies', async () => {
  const bloggerPath = 'blogger/blog-1/articles/part-00001.json';
  const bloggerPayload = Buffer.from(JSON.stringify({
    blog: { blogger_blog_id: 'blog-1' },
    type: 'articles',
    part: 1,
    count: 1,
    items: [{ type: 'article', blogger_post_id: 'post-1', content_html: '<p>Large body</p>' }]
  }));
  const manifest = {
    format: 'blogger-admin-data-export',
    formatVersion: 2,
    checksums: [{
      file: bloggerPath,
      sha256: createHash('sha256').update(bloggerPayload).digest('hex')
    }]
  };
  const fixture = await createZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
    { name: bloggerPath, data: bloggerPayload }
  ]);
  let result;
  try {
    result = await readAndValidateBackupZip(fixture.zipPath);
    assert.equal(result.checksumsVerified, true);
    const compact = JSON.parse(result.files.get(bloggerPath).toString('utf8'));
    assert.equal(compact.items[0].blogger_post_id, 'post-1');
    assert.equal(compact.items[0].content_html, '');
  } finally {
    if (result?.tempDir) await fs.rm(result.tempDir, { recursive: true, force: true });
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('spools PostgreSQL table parts to disk after checksum verification', async () => {
  const tablePath = 'database/tables/analysis_runs/part-00001.json';
  const schemaPath = 'database/schema-inventory.json';
  const tablePayload = Buffer.from(JSON.stringify({ table: 'analysis_runs', part: 1, rows: 1, rowsData: [{ id: 1 }] }));
  const schemaPayload = Buffer.from(JSON.stringify({ columns: [], constraints: [] }));
  const manifest = {
    format: 'blogger-admin-data-export',
    formatVersion: 2,
    tables: [{ name: 'analysis_runs', rows: 1, files: [tablePath] }],
    checksums: [
      { file: schemaPath, sha256: createHash('sha256').update(schemaPayload).digest('hex') },
      { file: tablePath, sha256: createHash('sha256').update(tablePayload).digest('hex') }
    ]
  };
  const fixture = await createZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
    { name: schemaPath, data: schemaPayload },
    { name: tablePath, data: tablePayload }
  ]);
  let result;
  try {
    result = await readAndValidateBackupZip(fixture.zipPath);
    assert.equal(result.checksumsVerified, true);
    const reference = result.files.get(tablePath);
    assert.equal(Buffer.isBuffer(reference), false);
    assert.equal(typeof reference.backupTempPath, 'string');
    assert.equal((await fs.readFile(reference.backupTempPath)).toString(), tablePayload.toString());
  } finally {
    if (result?.tempDir) await fs.rm(result.tempDir, { recursive: true, force: true });
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects a Blogger payload whose original bytes do not match the manifest checksum', async () => {
  const bloggerPath = 'blogger/blog-1/articles/part-00001.json';
  const original = Buffer.from(JSON.stringify({ items: [] }));
  const manifest = {
    checksums: [{
      file: bloggerPath,
      sha256: createHash('sha256').update(original).digest('hex')
    }]
  };
  const fixture = await createZip([
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
    { name: bloggerPath, data: Buffer.from(JSON.stringify({ items: [{ altered: true }] })) }
  ]);
  try {
    await assert.rejects(() => readAndValidateBackupZip(fixture.zipPath), /Checksum divergente/);
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects ZIP path traversal from the original archive entry name', async () => {
  const fixture = await writeZip(rawZip([{ name: 'folder/../outside.json', data: '{}' }]));
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /relative path|caminho relativo não permitido/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects ZIP entry names containing a NUL byte', async () => {
  const fixture = await writeZip(rawZip([{ name: 'folder\\0evil.json', data: '{}' }]));
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /Nome de arquivo ZIP inválido/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects absolute ZIP paths from the original archive entry name', async () => {
  const fixture = await writeZip(rawZip([{ name: '/outside.json', data: '{}' }]));
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /absolute path|caminho absoluto não permitido/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('rejects Windows drive-qualified ZIP paths from the original archive entry name', async () => {
  const fixture = await writeZip(rawZip([{ name: 'C:/outside.json', data: '{}' }]));
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /absolute path|caminho absoluto não permitido/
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

test('rejects ZIP entries whose CRC-32 does not match the central directory', async () => {
  const corrupted = rawZip([{ name: 'manifest.json', data: '{}' }]);
  const nameLength = corrupted.readUInt16LE(26);
  const extraLength = corrupted.readUInt16LE(28);
  corrupted[30 + nameLength + extraLength] ^= 0x01;
  const fixture = await writeZip(corrupted);
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /CRC-32 divergente/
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

test('admin validation mode rejects archives without a checksum manifest before second-pass retention', async () => {
  const fixture = await createZip([
    { name: 'manifest.json', data: '{"format":"blogger-admin-data-export","formatVersion":2}' },
    { name: 'database/schema-inventory.json', data: '{"columns":[],"constraints":[]}' }
  ]);
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath, { requireChecksums: true }),
      /checksums SHA-256/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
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

test('rejects ZIP symbolic-link entries', async () => {
  const fixture = await writeZip(rawZip([
    { name: 'linked-file.json', data: '{}', mode: 0o120777 }
  ]));
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /link simbólico não permitido/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});

test('counts directory entries toward the ZIP entry limit and rejects duplicates', async () => {
  const fixture = await writeZip(rawZip([
    { name: 'folder/', data: '' },
    { name: 'folder/', data: '' }
  ]));
  try {
    await assert.rejects(
      () => readAndValidateBackupZip(fixture.zipPath),
      /caminhos duplicados/
    );
  } finally {
    await fs.rm(fixture.directory, { recursive: true, force: true });
  }
});
