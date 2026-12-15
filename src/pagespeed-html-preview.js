import {
  proposeFigureCaptionAlt,
  proposeExternalLinkNoopener
} from './automatic-correction-rules.js';

// Only exact Lighthouse audit IDs with a narrowly scoped, deterministic
// transformer are eligible for a local preview. This module never persists
// proposals, creates backups, authorizes writes, or publishes to Blogger.
const TRANSFORMERS = new Map([
  ['image-alt', {
    id: 'figure_caption_alt',
    label: 'Usar uma legenda explícita como texto alternativo',
    run: proposeFigureCaptionAlt
  }],
  ['external-anchors-use-rel-noopener', {
    id: 'external_blank_noopener',
    label: 'Adicionar proteção noopener a links externos que abrem nova aba',
    run: proposeExternalLinkNoopener
  }]
]);

export function buildPageSpeedHtmlPreview({ report, html } = {}) {
  if (typeof html !== 'string' || !html.trim() || html.length > 1_000_000) {
    return {
      valid: false,
      changed: false,
      html: typeof html === 'string' ? html : '',
      reason: 'invalid_html',
      candidates: [],
      unmatchedFindings: [],
      persistedProposal: false,
      published: false,
      automaticExecutionAllowed: false
    };
  }

  const findings = [
    ...(Array.isArray(report?.opportunities) ? report.opportunities : []),
    ...(Array.isArray(report?.diagnostics) ? report.diagnostics : [])
  ];
  const seen = new Set();
  let proposedHtml = html;
  const candidates = [];
  const unmatchedFindings = [];

  for (const finding of findings) {
    const auditId = String(finding?.id || '').trim();
    if (!auditId || seen.has(auditId)) continue;
    seen.add(auditId);
    const transformer = TRANSFORMERS.get(auditId);
    if (!transformer) {
      unmatchedFindings.push({ auditId, reason: 'no_validated_transformer' });
      continue;
    }

    const preview = transformer.run(proposedHtml);
    if (preview.changed && preview.html !== proposedHtml) {
      proposedHtml = preview.html;
      candidates.push({
        auditId,
        transformerId: transformer.id,
        label: transformer.label,
        changes: Number(preview.changes) || 0,
        reason: preview.reason
      });
    } else {
      unmatchedFindings.push({
        auditId,
        reason: preview.reason || 'no_safe_html_match'
      });
    }
  }

  return {
    valid: true,
    changed: proposedHtml !== html,
    html: proposedHtml,
    originalLength: html.length,
    proposedLength: proposedHtml.length,
    candidates,
    unmatchedFindings,
    requiresHumanReview: candidates.length > 0,
    persistedProposal: false,
    backupCreated: false,
    published: false,
    executionMode: 'preview_only',
    automaticExecutionAllowed: false,
    message: candidates.length
      ? 'Prévia local criada. Revise o HTML e salve uma proposta individual para gerar o backup protegido. Nada foi enviado ao Blogger.'
      : 'Nenhum transformador validado encontrou uma alteração segura neste HTML. Nenhuma alteração foi feita.'
  };
}
