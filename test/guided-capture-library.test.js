import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');
const library = await readFile(new URL('../public/theme-guided-capture-library.js', import.meta.url), 'utf8');

test('approved captures have a customer-facing local gallery', () => {
  assert.match(html, /id="guidedCaptureLibrary"/);
  assert.match(html, /data-saved-capture-list/);
  assert.match(html, /data-refresh-saved-captures/);
  assert.match(html, /theme-guided-capture-library\.js/);
});

test('gallery is scoped to the currently selected blog and only reads approved capture blobs', () => {
  assert.match(library, /window\.__selectedBloggerBlogId/);
  assert.match(library, /item\.blogId === String\(blogId\)/);
  assert.match(library, /item\.blob instanceof Blob/);
  assert.match(library, /getAll\(\)/);
});

test('user can explicitly download or delete an individual saved capture', () => {
  assert.match(library, /download\.download =/);
  assert.match(library, /Baixar imagem/);
  assert.match(library, /Excluir captura/);
  assert.match(library, /store\.delete\(id\)/);
  assert.match(library, /window\.confirm\(/);
});

test('gallery discloses local storage and never uploads images without explicit consent', () => {
  assert.match(html, /ficam guardadas neste navegador e neste dispositivo/);
  assert.match(library, /não foram enviadas para um servidor/);
  assert.match(library, /centralButton\?\.addEventListener\('click', \(\) => syncLocalToCentral/);
  assert.match(library, /window\.confirm\('Enviar '/);
  assert.doesNotMatch(library, /XMLHttpRequest/);
});

test('gallery can initialize the IndexedDB object store without depending on capture order', () => {
  assert.match(library, /onupgradeneeded/);
  assert.match(library, /createObjectStore\(STORE, \{ keyPath: 'id' \}\)/);
});

test('deleting a capture also invalidates the saved mission progress', () => {
  assert.match(library, /deleteCapture\(id, blogId, captureRunId\)/);
  assert.match(library, /progress:' \+ blogId \+ ':' \+ captureRunId/);
  assert.match(library, /O progresso das missões será reiniciado/);
});

test('central gallery exports exactly one selected run with verified private images and a manifest', () => {
  assert.match(library, /async function downloadCentralRunArchive\(blogId, run, captures/);
  assert.match(library, /captureRunId: run\.id/);
  assert.match(library, /\/api\/editorial\/media\/guided-captures\//);
  assert.match(library, /credentials: 'same-origin', cache: 'no-store'/);
  assert.match(library, /const digest = await sha256Blob\(blob\)/);
  assert.match(library, /!\/\^\[a-f0-9\]\{64\}\$\/\.test\(String\(item\.sha256 \|\| ''\)\)/);
  assert.match(library, /name: 'manifest\.json'/);
  assert.match(library, /Baixar pacote da inspeção central/);
  assert.match(library, /Baixar arquivo ZIP agora/);
  assert.match(library, /link\.addEventListener\('click'/);
  assert.match(library, /button\.dataset\.exportRequested = 'true'/);
  assert.match(library, /Nenhuma captura central foi apagada/);
});

test('central deletion requires completed run, requested export and explicit user confirmation', () => {
  assert.match(library, /run\?\.status !== 'completed'/);
  assert.match(library, /button\.dataset\.exportRequested !== 'true'/);
  assert.match(library, /deleteButtonAtStart\.disabled = true/);
  assert.match(library, /staleDownload\.remove\(\)/);
  assert.match(library, /Confirme somente se você já salvou e consegue abrir o arquivo ZIP/);
  assert.match(library, /Excluir imagens centrais após salvar ZIP/);
  assert.match(library, /deleteButton\.disabled = run\.status !== 'completed'/);
});

test('central deletion reports partial failure and refreshes remaining evidence for safe retry', () => {
  assert.match(library, /for \(const item of captures\)/);
  assert.match(library, /guided-captures\/[\s\S]*?\{ method: 'DELETE' \}/);
  assert.match(library, /A exclusão central ficou parcialmente pendente/);
  assert.match(library, /Atualize a galeria e tente novamente para as capturas restantes/);
  assert.match(library, /await loadCentralGallery\(root, blogId, status\)/);
});

test('local inspection ZIP export exposes a visible user-activated download link after async preparation', () => {
  assert.match(library, /async function downloadRunArchive\(blogId, captureRunId/);
  assert.match(library, /link\.dataset\.localRunDownload = 'true'/);
  assert.match(library, /button\.insertAdjacentElement\('afterend', link\)/);
  assert.match(library, /Toque em “Baixar arquivo ZIP agora” para iniciar o download/);
  assert.doesNotMatch(library, /link\.hidden = true;[\s\S]{0,160}link\.click\(\)/);
});
