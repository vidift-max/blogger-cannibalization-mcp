import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPageSpeedBatchItems, aggregatePageSpeedReports, isPageSpeedUrlForBlog } from '../src/pagespeed-batches.js';

test('builds one mobile and desktop run per unique eligible published URL', () => {
  const items = buildPageSpeedBatchItems([
    'https://www.smarttravelfinance.com/post-a',
    'https://www.smarttravelfinance.com/post-a#section',
    'https://statesidemoney.com/page-b',
    'https://new-customer-blog.net/customer-post',
    'http://smarttravelfinance.com/insecure',
    '', null
  ]);
  assert.equal(items.length, 4);
  assert.deepEqual(items.map(item => item.strategy), ['mobile','desktop','mobile','desktop']);
  assert.equal(new Set(items.map(item => item.url)).size, 2);
});

test('accepts custom-domain Blogger catalog URLs and rejects invalid catalog input', () => {
  assert.deepEqual(buildPageSpeedBatchItems(null), []);
  assert.deepEqual(buildPageSpeedBatchItems(['https://new-customer-blog.net/']).map(item => item.strategy), ['mobile','desktop']);
  assert.deepEqual(buildPageSpeedBatchItems(['http://new-customer-blog.net/']), []);
});

test('normalizes www and non-www pilot blog hosts consistently', async () => {
  const { normalizePageSpeedHost } = await import('../src/pagespeed-batches.js');
  assert.equal(normalizePageSpeedHost('https://www.smarttravelfinance.com/'), 'smarttravelfinance.com');
  assert.equal(normalizePageSpeedHost('https://smarttravelfinance.com/'), 'smarttravelfinance.com');
  assert.equal(normalizePageSpeedHost('https://WWW.STATESIDEMONEY.COM/'), 'statesidemoney.com');
  assert.equal(normalizePageSpeedHost('https://www.new-customer-blog.net/post'), 'new-customer-blog.net');
  assert.equal(normalizePageSpeedHost('not-a-url'), '');
});

test('allows www aliases for the selected blog but rejects URLs from other hosts', () => {
  assert.equal(isPageSpeedUrlForBlog('https://www.example-blog.com/post', 'https://example-blog.com/'), true);
  assert.equal(isPageSpeedUrlForBlog('https://other-blog.com/post', 'https://example-blog.com/'), false);
  assert.equal(isPageSpeedUrlForBlog('http://example-blog.com/post', 'https://example-blog.com/'), false);
});

test('PageSpeed route no longer restricts selected tenant blogs to the two pilot domains', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  assert.equal(source.includes('PILOT_HOSTS'), false);
  assert.equal(source.includes('function allowedBlog(blog)'), true);
  assert.equal(source.includes('editorial_selected_blogs'), true);
});

test('normalizes www host aliases when binding catalog URLs to a tenant blog', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  assert.equal(source.includes("replace(/^www\\./, '')"), true);
});

test('PageSpeed route binds every catalog URL to the selected blog host', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  assert.equal(source.includes('isPageSpeedUrlForBlog(row.url, blog.url)'), true);
  assert.equal(source.includes('isPageSpeedUrlForBlog(row.url, blog.url)'), true);
});

test('whole-blog audit panel is placed after the blog selection card', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../public/performance.js', import.meta.url), 'utf8');
  assert.match(source, /insertBefore\(batchPanel, result\.closest\('\.card'\)\)/);
  assert.doesNotMatch(source, /section\.card:nth-of-type\(2\)/);
});

test('groups the same finding across mobile and desktop without double-counting one URL', () => {
  const issues = aggregatePageSpeedReports([
    { url: 'https://smarttravelfinance.com/a', strategy: 'mobile', report: { remediationPlan: { actions: [{ id: 'unused-javascript', friendlyTitle: 'Scripts podem pesar', targetScope: 'theme_template_or_external_dependency', priority: 'medium' }] } } },
    { url: 'https://smarttravelfinance.com/a', strategy: 'desktop', report: { remediationPlan: { actions: [{ id: 'unused-javascript', friendlyTitle: 'Scripts podem pesar', targetScope: 'theme_template_or_external_dependency', priority: 'medium' }] } } }
  ]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].urlCount, 1);
  assert.equal(issues[0].mobileCount, 1);
  assert.equal(issues[0].desktopCount, 1);
  assert.equal(issues[0].recurringAcrossPages, false);
});

test('flags repeated findings as possible shared causes, not confirmed theme defects', () => {
  const issues = aggregatePageSpeedReports([
    { url: 'https://smarttravelfinance.com/a', strategy: 'mobile', report: { remediationPlan: { actions: [{ id: 'unused-css-rules', title: 'Unused CSS', targetScope: 'theme_template', priority: 'medium' }] } } },
    { url: 'https://smarttravelfinance.com/b', strategy: 'desktop', report: { remediationPlan: { actions: [{ id: 'unused-css-rules', title: 'Unused CSS', targetScope: 'theme_template', priority: 'medium' }] } } }
  ]);
  assert.equal(issues[0].urlCount, 2);
  assert.equal(issues[0].recurringAcrossPages, true);
  assert.equal(issues[0].possibleSharedCause, true);
  assert.equal(issues[0].urls.length, 2);
});

test('ignores malformed report rows and invalid URLs in grouped PageSpeed results', () => {
  const issues = aggregatePageSpeedReports([
    { url: 'http://smarttravelfinance.com/a', strategy: 'mobile', report: { opportunities: [{ id: 'unused-css-rules' }] } },
    { url: 'https://smarttravelfinance.com/a', strategy: 'tablet', report: { opportunities: [{ id: 'unused-css-rules' }] } },
    { url: 'https://smarttravelfinance.com/a', strategy: 'mobile', report: '{broken' }
  ]);
  assert.deepEqual(issues, []);
});


test('keeps the batch creation SQL free of escaped newline sequences', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  const slash = String.fromCharCode(92);
  const newline = String.fromCharCode(10);
  const validSql = 'FROM blogs b' + newline + '        JOIN editorial_selected_blogs';
  const invalidSql = 'FROM blogs b' + slash + 'n        JOIN editorial_selected_blogs';
  assert.equal(source.includes(validSql), true);
  assert.equal(source.includes(invalidSql), false);
});

test('uses a numeric batch ID validator in the summary endpoint', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  const summaryRoute = source.split("router.get('/integrations/pagespeed/batches/:id/summary'")[1].split("router.post('/integrations/pagespeed/batches/:id/step'")[0];
  const expectedGuard = "if (!/^[1-9]" + String.fromCharCode(92) + "d*$/.test(String(req.params.id)))";
  assert.equal(summaryRoute.includes(expectedGuard), true);
});

  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  assert.equal(source.includes('PILOT_HOSTS'), false);
  assert.equal(source.includes('function allowedBlog(blog)'), true);
  assert.equal(source.includes('editorial_selected_blogs'), true);
});

test('normalizes www host aliases when binding catalog URLs to a tenant blog', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  assert.equal(source.includes("replace(/^www\\./, '')"), true);
});

test('PageSpeed route binds every catalog URL to the selected blog host', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  assert.equal(source.includes('function belongsToBlog(value, blogUrl)'), true);
  assert.equal(source.includes('belongsToBlog(row.url, blog.url)'), true);
});

test('whole-blog audit panel is placed after the blog selection card', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../public/performance.js', import.meta.url), 'utf8');
  assert.match(source, /insertBefore\(batchPanel, result\.closest\('\.card'\)\)/);
  assert.doesNotMatch(source, /section\.card:nth-of-type\(2\)/);
});

test('groups the same finding across mobile and desktop without double-counting one URL', () => {
  const issues = aggregatePageSpeedReports([
    { url: 'https://smarttravelfinance.com/a', strategy: 'mobile', report: { remediationPlan: { actions: [{ id: 'unused-javascript', friendlyTitle: 'Scripts podem pesar', targetScope: 'theme_template_or_external_dependency', priority: 'medium' }] } } },
    { url: 'https://smarttravelfinance.com/a', strategy: 'desktop', report: { remediationPlan: { actions: [{ id: 'unused-javascript', friendlyTitle: 'Scripts podem pesar', targetScope: 'theme_template_or_external_dependency', priority: 'medium' }] } } }
  ]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].urlCount, 1);
  assert.equal(issues[0].mobileCount, 1);
  assert.equal(issues[0].desktopCount, 1);
  assert.equal(issues[0].recurringAcrossPages, false);
});

test('flags repeated findings as possible shared causes, not confirmed theme defects', () => {
  const issues = aggregatePageSpeedReports([
    { url: 'https://smarttravelfinance.com/a', strategy: 'mobile', report: { remediationPlan: { actions: [{ id: 'unused-css-rules', title: 'Unused CSS', targetScope: 'theme_template', priority: 'medium' }] } } },
    { url: 'https://smarttravelfinance.com/b', strategy: 'desktop', report: { remediationPlan: { actions: [{ id: 'unused-css-rules', title: 'Unused CSS', targetScope: 'theme_template', priority: 'medium' }] } } }
  ]);
  assert.equal(issues[0].urlCount, 2);
  assert.equal(issues[0].recurringAcrossPages, true);
  assert.equal(issues[0].possibleSharedCause, true);
  assert.equal(issues[0].urls.length, 2);
});

test('ignores malformed report rows and invalid URLs in grouped PageSpeed results', () => {
  const issues = aggregatePageSpeedReports([
    { url: 'http://smarttravelfinance.com/a', strategy: 'mobile', report: { opportunities: [{ id: 'unused-css-rules' }] } },
    { url: 'https://smarttravelfinance.com/a', strategy: 'tablet', report: { opportunities: [{ id: 'unused-css-rules' }] } },
    { url: 'https://smarttravelfinance.com/a', strategy: 'mobile', report: '{broken' }
  ]);
  assert.deepEqual(issues, []);
});


test('keeps the batch creation SQL free of escaped newline sequences', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  const slash = String.fromCharCode(92);
  const newline = String.fromCharCode(10);
  const validSql = 'FROM blogs b' + newline + '        JOIN editorial_selected_blogs';
  const invalidSql = 'FROM blogs b' + slash + 'n        JOIN editorial_selected_blogs';
  assert.equal(source.includes(validSql), true);
  assert.equal(source.includes(invalidSql), false);
});

test('uses a numeric batch ID validator in the summary endpoint', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  const summaryRoute = source.split("router.get('/integrations/pagespeed/batches/:id/summary'")[1].split("router.post('/integrations/pagespeed/batches/:id/step'")[0];
  const expectedGuard = "if (!/^[1-9]" + String.fromCharCode(92) + "d*$/.test(String(req.params.id)))";
  assert.equal(summaryRoute.includes(expectedGuard), true);
});
