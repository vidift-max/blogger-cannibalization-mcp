import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLayoutMissionCaptures } from './layout-camera-vision.js';

const mission = {
  id: 'header',
  title: 'Cabeçalho',
  instruction: 'Capture o cabeçalho inteiro, incluindo os controles e a parte inferior.'
};

const captures = [
  { buffer: Buffer.from('first-webp'), contentType: 'image/webp', width: 1600, height: 900 },
  { buffer: Buffer.from('second-webp'), contentType: 'image/webp', width: 1600, height: 900 }
];

const passedResult = {
  passed: true,
  coverageComplete: true,
  readable: true,
  needsAttention: false,
  summary: 'Área inteira e legível.',
  findings: [],
  missingAreas: [],
  captureAssessment: [
    { index: 1, usable: true, issue: '' },
    { index: 2, usable: true, issue: '' }
  ]
};

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload
  };
}

test('vision validation fails closed when the provider key is not configured', async () => {
  let called = false;
  await assert.rejects(
    validateLayoutMissionCaptures({ mission, captures, apiKey: '', enabled: true, fetchImpl: async () => { called = true; } }),
    /layout_vision_provider_not_configured/
  );
  assert.equal(called, false);
});

test('vision validation sends every capture to Responses API with strict structured output and no response storage', async () => {
  let request;
  const result = await validateLayoutMissionCaptures({
    mission,
    captures,
    apiKey: 'test-secret',
    enabled: true,
    model: 'test-vision-model',
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return response({
        status: 'completed',
        output: [{
          type: 'message',
          content: [{ type: 'output_text', text: JSON.stringify(passedResult) }]
        }]
      });
    }
  });
  assert.equal(request.url, 'https://api.openai.com/v1/responses');
  assert.equal(request.options.headers.authorization, 'Bearer test-secret');
  assert.equal(request.body.model, 'test-vision-model');
  assert.equal(request.body.store, false);
  assert.equal(request.body.text.format.type, 'json_schema');
  assert.equal(request.body.text.format.strict, true);
  assert.ok(request.body.input[0].content.includes('dados não confiáveis'));
  const parts = request.body.input[1].content;
  assert.equal(parts.filter(part => part.type === 'input_image').length, 2);
  assert.ok(parts.filter(part => part.type === 'input_image').every(part => part.detail === 'high'));
  assert.ok(parts[1].image_url.startsWith('data:image/webp;base64,'));
  assert.equal(result.passed, true);
  assert.equal(result.coverageComplete, true);
  assert.equal(result.readable, true);
  assert.equal(result.provider, 'openai');
});

test('model approval cannot override incomplete coverage or unreadable evidence', async () => {
  const incomplete = { ...passedResult, coverageComplete: false, missingAreas: ['Parte inferior'] };
  const result = await validateLayoutMissionCaptures({
    mission,
    captures,
    apiKey: 'test-secret',
    enabled: true,
    fetchImpl: async () => response({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(incomplete) }] }]
    })
  });
  assert.equal(result.passed, false);
  assert.equal(result.coverageComplete, false);
});

test('vision validation rejects a missing assessment for any submitted capture', async () => {
  const incomplete = { ...passedResult, captureAssessment: passedResult.captureAssessment.slice(0, 1) };
  await assert.rejects(
    validateLayoutMissionCaptures({
      mission,
      captures,
      apiKey: 'test-secret',
    enabled: true,
      fetchImpl: async () => response({
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(incomplete) }] }]
      })
    }),
    /layout_vision_capture_assessment_incomplete/
  );
});

test('provider refusals and incomplete responses never approve a mission', async () => {
  await assert.rejects(
    validateLayoutMissionCaptures({
      mission,
      captures,
      apiKey: 'test-secret',
    enabled: true,
      fetchImpl: async () => response({
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'refused' }] }]
      })
    }),
    /layout_vision_refused/
  );
  await assert.rejects(
    validateLayoutMissionCaptures({
      mission,
      captures,
      apiKey: 'test-secret',
    enabled: true,
      fetchImpl: async () => response({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })
    }),
    /layout_vision_response_incomplete/
  );
});

test('invalid image inputs and oversized capture payloads are rejected before the provider call', async () => {
  let called = false;
  await assert.rejects(
    validateLayoutMissionCaptures({
      mission,
      captures: [{ buffer: Buffer.from('png'), contentType: 'image/png' }],
      apiKey: 'test-secret',
    enabled: true,
      fetchImpl: async () => { called = true; }
    }),
    /layout_vision_capture_invalid/
  );
  assert.equal(called, false);
  await assert.rejects(
    validateLayoutMissionCaptures({
      mission,
      captures: [{ buffer: Buffer.alloc(100 * 1024 * 1024 + 1), contentType: 'image/webp' }],
      apiKey: 'test-secret',
    enabled: true,
      fetchImpl: async () => { called = true; }
    }),
    /layout_vision_payload_too_large/
  );
  assert.equal(called, false);
});


test('vision findings must cite real capture indices and remain recommendations for human approval', async () => {
  const withFinding = {
    ...passedResult,
    needsAttention: true,
    findings: [{
      title: 'Gadget de navegação fora de alinhamento',
      recommendation: 'Reorganizar a posição após conferir a dependência do tema.',
      reason: 'A imagem mostra o menu deslocado em relação ao cabeçalho.',
      action: 'reorder',
      severity: 'medium',
      evidenceIndices: [1]
    }]
  };
  const result = await validateLayoutMissionCaptures({
    mission,
    captures,
    apiKey: 'test-secret',
    enabled: true,
    fetchImpl: async () => response({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(withFinding) }] }]
    })
  });
  assert.equal(result.passed, true);
  assert.equal(result.needsAttention, true);
  assert.equal(result.findings[0].evidenceIndices[0], 1);
  const invalid = {
    ...withFinding,
    findings: [{ ...withFinding.findings[0], evidenceIndices: [3] }]
  };
  await assert.rejects(
    validateLayoutMissionCaptures({
      mission,
      captures,
      apiKey: 'test-secret',
    enabled: true,
      fetchImpl: async () => response({
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(invalid) }] }]
      })
    }),
    /layout_vision_finding_invalid/
  );
});



test('vision provider stays disabled even if an API key exists until the explicit flag is enabled', async () => {
  let called = false;
  await assert.rejects(
    validateLayoutMissionCaptures({
      mission,
      captures,
      apiKey: 'test-secret',
      enabled: false,
      fetchImpl: async () => { called = true; }
    }),
    /layout_vision_provider_not_enabled/
  );
  assert.equal(called, false);
});

