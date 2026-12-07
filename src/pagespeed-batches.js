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
