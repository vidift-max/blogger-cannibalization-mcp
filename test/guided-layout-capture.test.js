import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');
const capture = await readFile(new URL('../public/theme-guided-capture.js', import.meta.url), 'utf8');

test('guided Layout capture is unlocked only after the Blogger XML is validated', () => {
  assert.match(html, /blogger-theme:validated/);
  assert.match(html, /detail:\{xml:source\.value,blogId\}/);
  assert.match(capture, /document\.addEventListener\('blogger-theme:validated'/);
  assert.match(capture, /extractBloggerLayoutArchitecture\(xml\)/);
});

test('capture missions have a hard maximum of six images and explicit user confirmation', () => {
  assert.match(capture, /MAX_PER_MISSION = 6/);
  assert.match(html, /data-mission-confirm/);
  assert.match(html, /data-confirm-mission disabled/);
  assert.match(capture, /confirmButton\.disabled = !confirmBox\.checked/);
  assert.match(capture, /if \(!confirmBox\.checked\) return/);
});

test('guided capture offers direct screen sharing and gallery upload fallback', () => {
  assert.match(html, /data-capture-screen/);
  assert.match(html, /data-take-frame/);
  assert.match(html, /data-upload-button/);
  assert.match(capture, /getDisplayMedia/);
  assert.match(capture, /data-upload-capture/);
});

test('capture images are checked, deduplicated and optimized to WebP before persistence', () => {
  assert.match(capture, /image\/webp/);
  assert.match(capture, /MAX_IMAGE_BYTES = 20 \* 1024 \* 1024/);
  assert.match(capture, /imageDigest/);
  assert.match(capture, /seenDigests\.has\(digest\)/);
  assert.match(capture, /persistCapture/);
});

test('correction report is generated automatically and contains text only', () => {
  assert.match(capture, /finishMissions\(\)/);
  assert.match(capture, /buildWrittenGuide\(/);
  assert.match(capture, /Todas as capturas foram concluídas/);
  assert.doesNotMatch(capture, /createElement\(['"]img['"]\).*report/i);
  assert.match(html, /id="guidedLayoutReport"/);
  assert.match(html, /Não serão exibidas imagens ilustrativas ou miniaturas nesta seção/);
});

test('screen indicator is a thin orange frame without shadow or dark overlay', () => {
  assert.match(html, /#guidedCaptureFrame\{position:fixed;inset:0;border:3px solid #f59e0b/);
  assert.match(html, /#guidedLayoutCapture\{[^}]*background:transparent;[^}]*box-shadow:none/s);
  assert.doesNotMatch(html, /#guidedCaptureFrame\{[^}]*box-shadow:/s);
});
