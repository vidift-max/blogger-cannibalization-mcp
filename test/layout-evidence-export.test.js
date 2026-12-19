import test from 'node:test';
import assert from 'node:assert/strict';
import yauzl from 'yauzl';
import { buildEvidenceZip, evidenceZipLimits } from '../public/layout-evidence-export.js';

function readZip(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, decodeStrings: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(error);
      const entries = [];
      zip.on('error', reject);
      zip.on('entry', entry => {
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return reject(streamError);
          const chunks = [];
          stream.on('data', chunk => chunks.push(chunk));
          stream.on('error', reject);
          stream.on('end', () => {
            entries.push({ name: entry.fileName, data: Buffer.concat(chunks).toString('utf8') });
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => resolve(entries));
      zip.readEntry();
    });
  });
}

test('evidence ZIP contains readable UTF-8 manifest and image entries', async () => {
  const zip = await buildEvidenceZip([
    { name: 'manifest.json', data: JSON.stringify({ blogId: 'blog-1', captureRunId: 'run-1' }) },
    { name: 'capturas/cabecalho-1.webp', data: new Uint8Array([0x52, 0x49, 0x46, 0x46]) },
    { name: 'relatorio.txt', data: 'Relatório do Layout — cabeçalho' }
  ], { createdAt: new Date('2026-12-19T12:00:00.000Z') });
  const entries = await readZip(Buffer.from(await zip.arrayBuffer()));
  assert.deepEqual(entries.map(entry => entry.name), [
    'manifest.json', 'capturas/cabecalho-1.webp', 'relatorio.txt'
  ]);
  assert.match(entries[0].data, /"captureRunId":"run-1"/);
  assert.equal(entries[2].data, 'Relatório do Layout — cabeçalho');
});

test('evidence ZIP rejects path traversal, duplicate names and excessive archive size', async () => {
  await assert.rejects(buildEvidenceZip([{ name: '../outside.txt', data: 'x' }]), /Nome de arquivo inválido/);
  await assert.rejects(buildEvidenceZip([
    { name: 'manifest.json', data: '{}' },
    { name: 'manifest.json', data: '{}' }
  ]), /nomes de arquivo duplicados/);
  await assert.rejects(buildEvidenceZip([{ name: 'large.bin', data: new Uint8Array(11) }], { maxBytes: 10 }), /excede o limite de 120 MB/);
});

test('evidence ZIP applies bounded archive and entry counts', () => {
  assert.equal(evidenceZipLimits.maxArchiveBytes, 120 * 1024 * 1024);
  assert.equal(evidenceZipLimits.maxEntries, 1002);
});
