// Conservative remediation policy for findings in the Corrections Center.
// No rule is safe for unattended Blogger writes until an exact transformation,
// preview, backup and verification implementation has been registered.
const BLOCKED_CODES = new Set([
  'robots_block',
  'canonical_mismatch',
  'not_found_or_soft_404',
  'inspection_error',
  'crawled_not_indexed',
  'discovered_not_indexed'
]);

export function classifyCorrectionFinding(item = {}) {
  const code = String(item.code || '').toLowerCase();
  const area = String(item.area || '').toLowerCase();

  if (BLOCKED_CODES.has(code) || /redirect|canonical|robots|not_found/.test(code)) {
    return {
      classification: 'blocked',
      automatic: false,
      label: 'Não automatizar',
      reason: 'Pode afetar indexação, URLs ou disponibilidade. Exige validação humana.'
    };
  }

  if (/title|content|duplicate/.test(code) || /editorial|conteúdo/.test(area)) {
    return {
      classification: 'review_required',
      automatic: false,
      label: 'Revisão editorial',
      reason: 'A correção pode alterar significado, intenção de busca ou conteúdo publicado.'
    };
  }

  if (code.startsWith('pagespeed:')) {
    return {
      classification: 'review_required',
      automatic: false,
      label: 'Revisão técnica',
      reason: 'O achado PageSpeed ainda não contém uma transformação HTML/CSS validada e reversível.'
    };
  }

  return {
    classification: 'review_required',
    automatic: false,
    label: 'Revisão técnica',
    reason: 'Ainda não existe uma regra automática específica, testada e verificável para este achado.'
  };
}

if (typeof window !== 'undefined') {
  window.CorrectionClassifier = { classifyCorrectionFinding };
}
