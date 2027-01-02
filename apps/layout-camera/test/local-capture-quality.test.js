import test from 'node:test';
import assert from 'node:assert/strict';
import { assessCaptureQuality } from '../src/local-capture-quality.js';

function pixels(values) {
  const result = new Uint8ClampedArray(values.length * 4);
  values.forEach((value, index) => {
    result[index * 4] = value;
    result[index * 4 + 1] = value;
    result[index * 4 + 2] = value;
    result[index * 4 + 3] = 255;
  });
  return result;
}

test('local preflight reports a readable, varied screenshot without claiming mission approval', () => {
  const result = assessCaptureQuality({
    width: 1600,
    height: 900,
    pixels: pixels([30, 220, 40, 210, 50, 230, 60, 200]),
    fileSize: 300000
  });
  assert.equal(result.usable, true);
  assert.deepEqual(result.warnings, []);
  assert.equal(typeof result.edgeEnergy, 'number');
});

test('local preflight warns about near-black and nearly uniform captures', () => {
  const result = assessCaptureQuality({
    width: 1600,
    height: 900,
    pixels: pixels([0, 0, 1, 0, 0, 0, 1, 0]),
    fileSize: 1000
  });
  assert.equal(result.usable, false);
  assert.ok(result.warnings.includes('imagem muito escura'));
  assert.ok(result.warnings.includes('imagem quase uniforme ou sem conteúdo visível'));
});

test('local preflight warns on inadequate dimensions and unreadable pixel samples', () => {
  const result = assessCaptureQuality({ width: 640, height: 360, pixels: new Uint8ClampedArray(), fileSize: 100 });
  assert.equal(result.usable, false);
  assert.ok(result.warnings.includes('resolução baixa'));
  assert.ok(result.warnings.includes('não foi possível ler os pixels localmente'));
});

test('local preflight is technical only and never returns a mission approval flag', () => {
  const result = assessCaptureQuality({
    width: 1600,
    height: 900,
    pixels: pixels([20, 220, 30, 210]),
    fileSize: 1000
  });
  assert.equal(Object.hasOwn(result, 'approved'), false);
  assert.equal(Object.hasOwn(result, 'coverageComplete'), false);
});
