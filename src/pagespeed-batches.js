import { normalizePageSpeedUrl } from './pagespeed.js';

// Each eligible published URL receives exactly one mobile and one desktop run.
export function buildPageSpeedBatchItems(values) {
  const urls = [...new Set((Array.isArray(values) ? values : [])
    .map(normalizePageSpeedUrl).filter(Boolean))];
  return urls.flatMap(url => [
    { url, strategy: 'mobile' },
    { url, strategy: 'desktop' }
  ]);
}

// Normalize hostnames across Blogger www/non-www URL variants.
export function normalizePageSpeedHost(value) {
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return ''; }
}

export function isPageSpeedUrlForBlog(value, blogUrl) {
  const page = normalizePageSpeedUrl(value);
  const blog = normalizePageSpeedUrl(blogUrl);
  return Boolean(page && blog && normalizePageSpeedHost(page) === normalizePageSpeedHost(blog));
}


function priorityRank(value) {
  return value === 'high' ? 1 : value === 'medium' ? 2 : 3;
}

/**
 * Consolidates mobile/desktop findings across a completed batch.
 * Repeated findings are grouped by Lighthouse audit ID and distinct URL;
 * recurrence is a clue for shared causes, never proof that the theme is at fault.
 */
export function aggregatePageSpeedReports(entries) {
  const groups = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const report = entry?.report && typeof entry.report === 'string'
      ? (() => { try { return JSON.parse(entry.report); } catch { return null; } })()
      : entry?.report;
    if (!report || typeof report !== 'object') continue;
    const url = normalizePageSpeedUrl(entry.url);
    const strategy = entry.strategy === 'desktop' ? 'desktop' : entry.strategy === 'mobile' ? 'mobile' : null;
    if (!url || !strategy) continue;
    const actions = Array.isArray(report.remediationPlan?.actions)
      ? report.remediationPlan.actions
      : [
          ...(Array.isArray(report.opportunities) ? report.opportunities : []),
          ...(Array.isArray(report.diagnostics) ? report.diagnostics : [])
        ];
    const seenInReport = new Set();
    for (const finding of actions) {
      const id = String(finding?.id || '').trim();
      if (!id || seenInReport.has(id)) continue;
      seenInReport.add(id);
      if (!groups.has(id)) {
        groups.set(id, {
          id,
          title: String(finding.friendlyTitle || finding.title || id),
          explanation: String(finding.userExplanation || finding.action || ''),
          nextStep: String(finding.nextStep || finding.reason || ''),
          handlingLabel: String(finding.handlingLabel || 'Análise individual necessária.'),
          priority: String(finding.priority || 'low'),
          area: String(finding.area || 'Revisão técnica'),
          targetScope: String(finding.targetScope || 'manual_triage_required'),
          risk: String(finding.risk || 'unknown'),
          urls: new Set(),
          mobileUrls: new Set(),
          desktopUrls: new Set(),
          occurrences: 0
        });
      }
      const group = groups.get(id);
      group.urls.add(url);
      (strategy === 'mobile' ? group.mobileUrls : group.desktopUrls).add(url);
      group.occurrences += 1;
    }
  }
  return [...groups.values()]
    .map(group => ({
      ...group,
      urlCount: group.urls.size,
      mobileCount: group.mobileUrls.size,
      desktopCount: group.desktopUrls.size,
      recurringAcrossPages: group.urls.size > 1,
      possibleSharedCause: group.urls.size > 1 && ['theme_template','theme_template_or_external_dependency','theme_template_or_font_provider','external_script_review'].includes(group.targetScope),
      urls: [...group.urls].slice(0, 30)
    }))
    .sort((a, b) => b.urlCount - a.urlCount ||
      priorityRank(a.priority) - priorityRank(b.priority) ||
      a.id.localeCompare(b.id));
}
