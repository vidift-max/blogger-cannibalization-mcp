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
const asRecord = value => value && typeof value === 'object' && !Array.isArray(value) ? value : null;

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
  if (!state || state.version !== 1 || !STAGES.includes(state.stage)) return false;
  if (state.contentType !== null && !CONTENT_TYPES.has(state.contentType)) return false;
  if (!Array.isArray(state.completedStages)) return false;
  const stageIndex = STAGES.indexOf(state.stage);
  const expectedCompleted = STAGES.slice(0, stageIndex);
  if (state.completedStages.length !== expectedCompleted.length ||
      state.completedStages.some((stage, index) => stage !== expectedCompleted[index])) return false;
  if (stageIndex > 0 && !state.contentType) return false;
  if (stageIndex === 0 && state.completedStages.length !== 0) return false;
  if (state.values !== undefined && !asRecord(state.values)) return false;
  if (state.updatedAt !== null && state.updatedAt !== undefined &&
      (typeof state.updatedAt !== 'string' || Number.isNaN(Date.parse(state.updatedAt)))) return false;
  return true;
}

export function setEditorialContentType(input, contentType) {
  if (!validateEditorialCreationState(input)) throw new Error('invalid_editorial_creation_state');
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
  const state = { ...input, values: { ...(asRecord(input.values) || {}) } };
  const index = STAGES.indexOf(state.stage);
  if (index < 0 || index === STAGES.length - 1) throw new Error('editorial_creation_already_at_final_stage');
  if (state.stage === 'content_type' || !state.contentType) throw new Error('content_type_required');
  const proof = asRecord(evidence) || {};
  const requirements = {
    html_architecture: () => Boolean(proof.architectureVersionId || proof.architectureSummary),
    research_settings: () => Boolean(proof.period && proof.language && proof.market),
    chatgpt_research: () => Boolean(proof.chatgptPromptId || proof.chatgptPrompt),
    brief_review: () => Boolean(proof.chatgptBrief),
    claude_production: () => Boolean(proof.claudeDraft),
    final_review: () => Boolean(proof.finalReview)
  };
  const requirement = requirements[state.stage];
  if (requirement && !requirement()) throw new Error('editorial_creation_stage_evidence_required');
  const nextStage = STAGES[index + 1];
  return {
    ...state,
    stage: nextStage,
    completedStages: STAGES.slice(0, index + 1),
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
    completedStages: STAGES.slice(0, targetIndex),
    values: { ...(asRecord(input.values) || {}) },
    updatedAt: new Date().toISOString()
  };
}

export function saveEditorialCreationValue(input, key, value) {
  if (!validateEditorialCreationState(input)) throw new Error('invalid_editorial_creation_state');
  if (!/^[a-z][a-zA-Z0-9_]{0,63}$/.test(String(key))) throw new Error('invalid_editorial_creation_value_key');
  return {
    ...input,
    values: { ...(asRecord(input.values) || {}), [key]: value },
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
    values: { ...(asRecord(parsed.values) || {}) }
  };
}

export const EDITORIAL_CREATION_STAGES = STAGES;
