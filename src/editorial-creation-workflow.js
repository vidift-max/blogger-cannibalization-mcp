const STAGES = Object.freeze([
  'content_type',
  'html_architecture',
  'research_settings',
  'chatgpt_research',
  'brief_review',
  'claude_production',
  'final_review'
]);

const CONTENT_TYPES = new Set(['article', 'page']);

const asRecord = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

export function createEditorialCreationState(input = {}) {
  const contentType = CONTENT_TYPES.has(input.contentType) ? input.contentType : null;
  return {
    version: 1,
    stage: 'content_type',
    contentType,
    completedStages: [],
    values: {},
    updatedAt: null
  };
}

export function validateEditorialCreationState(input = {}) {
  const state = asRecord(input);
  if (state.version !== 1 || !STAGES.includes(state.stage)) return false;
  if (state.contentType !== null && !CONTENT_TYPES.has(state.contentType)) return false;
  if (!Array.isArray(state.completedStages) ||
      state.completedStages.some(stage => !STAGES.includes(stage)) ||
      new Set(state.completedStages).size !== state.completedStages.length) return false;
  if (state.stage !== 'content_type' && !state.contentType) return false;
  if (state.completedStages.includes('content_type') && !state.contentType) return false;
  return state.values === undefined || (state.values && typeof state.values === 'object' && !Array.isArray(state.values));
}

export function setEditorialContentType(input, contentType) {
  if (!CONTENT_TYPES.has(contentType)) throw new Error('invalid_content_type');
  const state = createEditorialCreationState(input);
  return {
    ...state,
    contentType,
    stage: 'html_architecture',
    completedStages: ['content_type'],
    values: {}
  };
}

export function advanceEditorialCreation(input, evidence = {}) {
  if (!validateEditorialCreationState(input)) throw new Error('invalid_editorial_creation_state');
  const state = { ...input, values: { ...asRecord(input.values) } };
  const index = STAGES.indexOf(state.stage);
  if (index < 0 || index === STAGES.length - 1) throw new Error('editorial_creation_already_at_final_stage');
  if (!state.contentType) throw new Error('content_type_required');
  const requirements = {
    html_architecture: () => Boolean(evidence.architectureVersionId || evidence.architectureSummary),
    research_settings: () => Boolean(evidence.period && evidence.language && evidence.market),
    chatgpt_research: () => Boolean(evidence.chatgptPromptId || evidence.chatgptPrompt),
    brief_review: () => Boolean(evidence.chatgptBrief),
    claude_production: () => Boolean(evidence.claudeDraft),
    final_review: () => Boolean(evidence.finalReview)
  };
  const requirement = requirements[state.stage];
  if (requirement && !requirement()) throw new Error('editorial_creation_stage_evidence_required');
  const nextStage = STAGES[index + 1];
  return {
    ...state,
    stage: nextStage,
    completedStages: [...new Set([...state.completedStages, state.stage])],
    updatedAt: new Date().toISOString()
  };
}

export function returnToEditorialCreationStage(input, stage) {
  if (!validateEditorialCreationState(input)) throw new Error('invalid_editorial_creation_state');
  const targetIndex = STAGES.indexOf(stage);
  const currentIndex = STAGES.indexOf(input.stage);
  if (targetIndex < 0 || targetIndex > currentIndex) throw new Error('invalid_editorial_creation_back_target');
  if (targetIndex > 0 && !input.contentType) throw new Error('content_type_required');
  return {
    ...input,
    stage,
    completedStages: input.completedStages.filter(item => STAGES.indexOf(item) < targetIndex),
    values: { ...asRecord(input.values) },
    updatedAt: new Date().toISOString()
  };
}

export function saveEditorialCreationValue(input, key, value) {
  if (!validateEditorialCreationState(input)) throw new Error('invalid_editorial_creation_state');
  if (!/^[a-z][a-zA-Z0-9_]{0,63}$/.test(String(key))) throw new Error('invalid_editorial_creation_value_key');
  return {
    ...input,
    values: { ...asRecord(input.values), [key]: value },
    updatedAt: new Date().toISOString()
  };
}

export function serializeEditorialCreationState(input) {
  if (!validateEditorialCreationState(input)) throw new Error('invalid_editorial_creation_state');
  return JSON.stringify(input);
}

export function restoreEditorialCreationState(serialized) {
  let parsed;
  try { parsed = typeof serialized === 'string' ? JSON.parse(serialized) : serialized; }
  catch { throw new Error('invalid_editorial_creation_snapshot'); }
  if (!validateEditorialCreationState(parsed)) throw new Error('invalid_editorial_creation_snapshot');
  return {
    ...parsed,
    completedStages: [...parsed.completedStages],
    values: { ...asRecord(parsed.values) }
  };
}

export const EDITORIAL_CREATION_STAGES = STAGES;
