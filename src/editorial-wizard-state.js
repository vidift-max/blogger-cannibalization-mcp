const EDITORIAL_WIZARD_FIELDS = new Set([
  'contentType','topic','intelligenceMode','researchDateMode','researchSpecificDate',
  'researchDateStart','researchDateEnd','researchLanguage','researchCategory',
  'researchContentType','researchMarket','researchExtra','researchSources',
  'chatgptPrompt','chatgptResearchResult','claudePrompt','claudeResponse',
  'heroImageAlt','inlineImageAlt','imagePlan','customCss','customCssPosition'
]);

export function validateEditorialWizardState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state) ||
      !Number.isInteger(state.step) || state.step < 1 || state.step > 8 ||
      !state.fields || typeof state.fields !== 'object' || Array.isArray(state.fields)) {
    return { valid: false, error: 'editorial_wizard_state_invalid' };
  }

  let serialized;
  try {
    serialized = JSON.stringify(state);
  } catch {
    return { valid: false, error: 'editorial_wizard_state_invalid' };
  }
  if (typeof serialized !== 'string' || serialized.length > 80000) {
    return { valid: false, error: 'editorial_wizard_state_invalid' };
  }

  if (Object.keys(state.fields).some(key => !EDITORIAL_WIZARD_FIELDS.has(key)) ||
      Object.values(state.fields).some(value => typeof value !== 'string' && typeof value !== 'boolean')) {
    return { valid: false, error: 'editorial_wizard_state_fields_invalid' };
  }

  return { valid: true };
}
