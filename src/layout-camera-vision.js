const DEFAULT_MODEL = 'gpt-6.3-astra';
const RESPONSES_URL = 'https://api.openai.com/v1/responses';
const MAX_CAPTURE_BYTES_PER_RUN = 100 * 1024 * 1024;

const resultSchema = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    coverageComplete: { type: 'boolean' },
    readable: { type: 'boolean' },
    summary: { type: 'string' },
    missingAreas: { type: 'array', items: { type: 'string' } },
    captureAssessment: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          usable: { type: 'boolean' },
          issue: { type: 'string' }
        },
        required: ['index', 'usable', 'issue'],
        additionalProperties: false
      }
    }
  },
  required: ['passed', 'coverageComplete', 'readable', 'summary', 'missingAreas', 'captureAssessment'],
  additionalProperties: false
};

function outputTextFromResponse(response) {
  if (typeof response?.output_text === 'string') return response.output_text;
  for (const item of response?.output || []) {
    if (item?.type !== 'message') continue;
    for (const part of item.content || []) {
      if (part?.type === 'refusal') throw new Error('layout_vision_refused');
      if (part?.type === 'output_text' && typeof part.text === 'string') return part.text;
    }
  }
  throw new Error('layout_vision_output_missing');
}

function validateResult(value, captureCount) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.passed !== 'boolean' ||
      typeof value.coverageComplete !== 'boolean' ||
      typeof value.readable !== 'boolean' ||
      typeof value.summary !== 'string' ||
      !Array.isArray(value.missingAreas) ||
      !value.missingAreas.every(item => typeof item === 'string') ||
      !Array.isArray(value.captureAssessment)) {
    throw new Error('layout_vision_result_invalid');
  }
  const seen = new Set();
  for (const item of value.captureAssessment) {
    if (!item || !Number.isInteger(item.index) || item.index < 1 || item.index > captureCount ||
        seen.has(item.index) || typeof item.usable !== 'boolean' || typeof item.issue !== 'string') {
      throw new Error('layout_vision_capture_assessment_invalid');
    }
    seen.add(item.index);
  }
  if (value.captureAssessment.length !== captureCount) {
    throw new Error('layout_vision_capture_assessment_incomplete');
  }
  const coverageComplete = value.coverageComplete === true && value.missingAreas.length === 0;
  const readable = value.readable === true && value.captureAssessment.some(item => item.usable);
  return {
    passed: value.passed === true && coverageComplete && readable,
    coverageComplete,
    readable,
    summary: value.summary.slice(0, 2000),
    missingAreas: value.missingAreas.map(item => item.slice(0, 300)).slice(0, 100),
    captureAssessment: value.captureAssessment.sort((a, b) => a.index - b.index),
    provider: 'openai',
    model: process.env.LAYOUT_CAMERA_VISION_MODEL || DEFAULT_MODEL
  };
}

export async function validateLayoutMissionCaptures({
  mission,
  captures,
  apiKey = process.env.OPENAI_API_KEY,
  model = process.env.LAYOUT_CAMERA_VISION_MODEL || DEFAULT_MODEL,
  fetchImpl = fetch
} = {}) {
  if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new Error('layout_vision_provider_not_configured');
  }
  if (!mission || typeof mission.id !== 'string' || typeof mission.title !== 'string' ||
      typeof mission.instruction !== 'string' || !Array.isArray(captures) || captures.length === 0) {
    throw new Error('layout_vision_mission_or_captures_invalid');
  }
  let totalBytes = 0;
  const imageParts = captures.map((capture, index) => {
    if (!Buffer.isBuffer(capture?.buffer) || capture.buffer.length === 0 ||
        capture.contentType !== 'image/webp') {
      throw new Error('layout_vision_capture_invalid');
    }
    totalBytes += capture.buffer.length;
    if (totalBytes > MAX_CAPTURE_BYTES_PER_RUN) throw new Error('layout_vision_payload_too_large');
    return {
      type: 'input_image',
      image_url: 'data:image/webp;base64,' + capture.buffer.toString('base64'),
      detail: 'original',
      // The position is also stated in the accompanying text; keep the source order.
      _captureIndex: index + 1
    };
  }).map(({ _captureIndex, ...part }) => part);

  const userContent = [
    {
      type: 'input_text',
      text: [
        'Avalie somente a qualidade e a cobertura das capturas desta missão do Blogger.',
        'Não recomende alterações no blog. Não presuma que partes não mostradas foram capturadas.',
        'Considere todas as imagens em conjunto e respeite a ordem informada.',
        'A missão só passa se toda a área pedida estiver coberta e o conteúdo essencial estiver legível.',
        'Se houver dúvida, área cortada, rolagem faltante, texto ilegível ou Gadget parcialmente mostrado, marque como não aprovado e liste o que falta.',
        'Não use conhecimento externo para inferir conteúdo que não aparece nas imagens.',
        'JSON only, according to the required schema.',
        'Missão: ' + mission.title,
        'Instrução: ' + mission.instruction,
        'Quantidade de imagens: ' + captures.length,
        ...captures.map((capture, index) => 'Imagem ' + (index + 1) + ': ' +
          String(capture.width || '?') + ' × ' + String(capture.height || '?') + ' pixels.')
      ].join('\n')
    },
    ...imageParts
  ];

  let response;
  try {
    response = await fetchImpl(RESPONSES_URL, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + apiKey,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model,
        store: false,
        max_output_tokens: 1200,
        input: [
          {
            role: 'system',
            content: 'Você é um verificador conservador de evidências visuais. Não aprove por suposição. Responda conforme o JSON Schema.'
          },
          { role: 'user', content: userContent }
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'layout_capture_validation',
            strict: true,
            schema: resultSchema
          }
        }
      }),
      signal: AbortSignal.timeout(60000)
    });
  } catch {
    throw new Error('layout_vision_provider_request_failed');
  }
  if (!response.ok) {
    throw new Error('layout_vision_provider_http_' + response.status);
  }
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error('layout_vision_provider_response_invalid'); }
  if (payload?.status !== 'completed') {
    throw new Error(payload?.incomplete_details?.reason === 'max_output_tokens'
      ? 'layout_vision_response_incomplete'
      : 'layout_vision_response_not_completed');
  }
  const text = outputTextFromResponse(payload);
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { throw new Error('layout_vision_result_not_json'); }
  return validateResult(parsed, captures.length);
}

export const layoutVisionResultSchema = resultSchema;
