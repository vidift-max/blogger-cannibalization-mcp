import test from 'node:test';
import assert from 'node:assert/strict';
import { extractEditorialArchitecture, extractEmbeddedEditorialAssets, formatEditorialArchitectureOutline, resolveEditorialArchitectureImageSlot } from '../src/editorial-html-architecture.js';
import { validateGlobalEditorialAssets } from '../src/editorial-asset-library.js';
import { applyEditorialArchitectureToHtml } from '../src/claude-editorial.js';

test('extracts semantic structure and components without editorial text or source attributes', () => {
  const result = extractEditorialArchitecture({
    contentType: 'article',
    html: '<article class="post-layout"><header><h1>Private headline</h1><p>Unique intro text</p></header><nav class="table-of-contents"><a href="https://secret.example">Contents</a></nav><section class="content-grid"><div class="feature-card"><h2>Secret heading</h2><img src="https://secret.example/photo.jpg" alt="Private alt"></div></section><script>secret()</script></article>'
  });
  const json = JSON.stringify(result);
  assert.equal(result.content_type, 'article');
  assert.equal(result.source_html_stored, false);
  assert.equal(result.inventory.has_navigation, true);
  assert.ok(result.inventory.detected_components.includes('feature-card'));
  assert.match(json, /article/);
  assert.doesNotMatch(json, /Private headline|Unique intro text|Secret heading|secret\.example|photo\.jpg|Private alt|secret\(\)/);
});

test('rejects empty, oversized and excessively complex input', () => {
  assert.throws(() => extractEditorialArchitecture({ html: '  ' }), /html_template_required/);
  assert.throws(() => extractEditorialArchitecture({ html: 'x'.repeat(1_000_001) }), /html_template_too_large/);
  assert.throws(() => extractEditorialArchitecture({ html: '<div>'.repeat(45) + '</div>'.repeat(45) }), /html_template_too_deep/);
});

test('supports page and shared architecture scopes and ignores executable or unsupported markup', () => {
  const page = extractEditorialArchitecture({ contentType: 'page', html: '<main><h1>Title</h1><form><input></form><iframe src="https://bad.test"></iframe><table><tr><th scope="col">Name</th></tr></table></main>' });
  assert.equal(page.content_type, 'page');
  assert.equal(page.inventory.has_tables, true);
  const both = extractEditorialArchitecture({ contentType: 'both', html: '<article><h1>A</h1></article>' });
  assert.equal(both.content_type, 'both');
});

test('formats a compact structure-only outline for Claude without source copy', () => {
  const architecture = extractEditorialArchitecture({ html: '<article class="post"><header><h1>Private title</h1></header><section class="feature-card"><p>Secret copy</p></section></article>' });
  const outline = formatEditorialArchitectureOutline(architecture.structure);
  assert.match(outline, /article\.post/);
  assert.match(outline, /section\.feature-card/);
  assert.doesNotMatch(outline, /Private title|Secret copy/);
});


test('derives nested layout groups, cards and semantic regions without retaining source copy', async () => {
  const { deriveEditorialLayoutPlan } = await import('../src/editorial-html-architecture.js');
  const architecture = extractEditorialArchitecture({
    html: '<main class="site-main"><div class="content-grid"><div class="feature-card"><h2>Private card title</h2></div><div class="feature-card"><p>Private card text</p></div></div><aside class="sidebar"><p>Private sidebar</p></aside></main>'
  });
  const plan = deriveEditorialLayoutPlan(architecture.structure);
  assert.deepEqual(plan.map(item => item.role), ['main_content', 'layout_group', 'card', 'card', 'sidebar']);
  assert.equal(plan[1].direct_child_tags[0], 'div');
  assert.equal(plan[1].child_count, 2);
  assert.ok(plan[2].path.length > plan[1].path.length);
  assert.doesNotMatch(JSON.stringify(plan), /Private card title|Private card text|Private sidebar/);
  assert.deepEqual(architecture.inventory.layout_plan, plan);
});


test('detects layout roles in compound class names used by real templates', () => {
  const result = extractEditorialArchitecture({
    contentType: 'article',
    html: '<main><div class="page-two-column-layout"><div class="hero-banner-featured"></div><aside class="sidebar-right"></aside><div class="faq-accordion-group"></div><div class="feature-card-primary"></div></div></main>'
  });
  const roles = result.inventory.layout_plan.map(item => item.role);
  assert.ok(roles.includes('layout_group'));
  assert.ok(roles.includes('hero'));
  assert.ok(roles.includes('sidebar'));
  assert.ok(roles.includes('faq_group'));
  assert.ok(roles.includes('card'));
});


test('detects preload, hero image, carousel, quiz and responsive requirements without retaining code or URLs', () => {
  const result = extractEditorialArchitecture({
    contentType: 'article',
    html: `
      <link rel="preload" as="image" href="https://private.example/hero.webp">
      <style>@media (max-width: 700px) { .layout { display:grid; } }</style>
      <main><img class="hero-featured-image" fetchpriority="high" src="https://private.example/hero.webp">
        <div class="swiper carousel"><div class="swiper-slide">Private slide copy</div></div>
        <div class="quiz-container"><button>Private answer</button></div>
      </main>
      <script src="https://private.example/carousel.js"></script>
      <script>function submitAnswer(){ const score = 1; }</script>
    `
  });
  const inventory = result.inventory;
  assert.equal(inventory.has_image_preload, true);
  assert.equal(inventory.has_hero_image, true);
  assert.equal(inventory.has_carousel, true);
  assert.equal(inventory.has_quiz, true);
  assert.equal(inventory.has_interactive_scripts, true);
  assert.equal(inventory.has_responsive_rules, true);
  assert.equal(inventory.source_code_stored, false);
  assert.equal(inventory.source_urls_stored, false);
  assert.doesNotMatch(JSON.stringify(result), /private\.example|Private slide copy|Private answer|submitAnswer|function submitAnswer|carousel\.js/);
});

test('does not classify JSON-LD metadata scripts as interactive JavaScript', () => {
  const result = extractEditorialArchitecture({
    html: '<article><h1>Headline</h1></article><script type="application/ld+json">{"@type":"Article","name":"Private title"}</script>'
  });
  assert.equal(result.inventory.has_interactive_scripts, false);
  assert.doesNotMatch(JSON.stringify(result), /Private title|application\/ld\+json/);
});

test('does not infer optional interactive features when they are absent', () => {
  const result = extractEditorialArchitecture({
    html: '<article><h1>Private title</h1><p>Simple responsive-ready content.</p></article>'
  });
  assert.equal(result.inventory.has_image_preload, false);
  assert.equal(result.inventory.has_carousel, false);
  assert.equal(result.inventory.has_quiz, false);
  assert.equal(result.inventory.has_interactive_scripts, false);
});

test('records responsive column counts and safe width/span hints without storing source copy', () => {
  const result = extractEditorialArchitecture({
    html: '<main><div class="row content-grid"><div class="col-md-8 span-8"><p>Private</p></div><aside class="col-md-4 sidebar-right"></aside></div></main>'
  });
  const group = result.inventory.layout_plan.find(item => item.role === 'layout_group');
  const primary = result.inventory.layout_plan.find(item => item.column_width_hint === 8);
  assert.equal(group.layout_columns, 2);
  assert.equal(primary.column_width_hint, 8);
  assert.equal(primary.grid_span_hint, 8);
  assert.doesNotMatch(JSON.stringify(result.inventory.layout_plan), /Private/);
});


test('distinguishes external CSS and JavaScript dependencies from inspected source code', () => {
  const result = extractEditorialArchitecture({
    html: '<main class="responsive-grid"><link rel="stylesheet" href="https://private.example/theme.css"><script src="https://private.example/widget.js"></script><h1>Private heading</h1></main>'
  });
  assert.equal(result.inventory.has_external_stylesheet_dependencies, true);
  assert.equal(result.inventory.has_external_script_dependencies, true);
  assert.equal(result.inventory.has_inline_style_blocks, false);
  assert.equal(result.inventory.has_inline_executable_scripts, false);
  assert.equal(result.inventory.has_responsive_class_hints, true);
  assert.equal(result.inventory.has_explicit_responsive_css, false);
  assert.equal(result.inventory.has_responsive_rules, false);
  assert.equal(result.inventory.css_and_js_dependency_contents_inspected, false);
  assert.doesNotMatch(JSON.stringify(result), /private\.example|theme\.css|widget\.js|Private heading/);
});

test('recognizes inline responsive CSS as observed evidence without persisting its source', () => {
  const result = extractEditorialArchitecture({
    html: '<style>@media (max-width: 640px) { .private-class { display: grid; } }</style><main><h1>Private heading</h1></main>'
  });
  assert.equal(result.inventory.has_inline_style_blocks, true);
  assert.equal(result.inventory.has_explicit_responsive_css, true);
  assert.equal(result.inventory.has_responsive_rules, true);
  assert.doesNotMatch(JSON.stringify(result), /private-class|Private heading|max-width/);
});


test('tokenizes quoted greater-than attributes and skips markup-looking script contents', () => {
  const result = extractEditorialArchitecture({
    html: '<main><section class="layout > wide"><img class="hero-image" width="1200" height="630" loading="eager" src="https://private.example/hero.webp"><script>const fake = \'<img class="fake-hero" src="https://private.example/fake.jpg">\';</script><img class="body-image" width="800" height="500" alt="Private image description"></section></main>'
  });
  assert.equal(result.inventory.tag_counts.img, 2);
  assert.equal(result.inventory.image_slots.length, 2);
  assert.equal(result.inventory.image_slots[0].role, 'hero');
  assert.equal(result.inventory.image_slots[0].width, 1200);
  assert.equal(result.inventory.image_slots[0].height, 630);
  assert.equal(result.inventory.image_slots[0].loading, 'eager');
  assert.equal(result.inventory.image_slots[1].role, 'inline_candidate');
  assert.doesNotMatch(JSON.stringify(result), /private\.example|hero\.webp|fake\.jpg|Private image description|fake-hero/);
});

test('keeps image positions structural and does not guess a Hero when no explicit signal exists', () => {
  const result = extractEditorialArchitecture({
    html: '<article><p>Private intro</p><img src="https://private.example/a.jpg" width="640"><section><img src="https://private.example/b.jpg" loading="lazy"></section></article>'
  });
  assert.equal(result.inventory.has_hero_image, false);
  assert.equal(result.inventory.image_count, 2);
  assert.deepEqual(result.inventory.image_slots.map(slot => slot.role), ['unassigned', 'unassigned']);
  assert.deepEqual(result.inventory.image_slots.map(slot => slot.path), [[0, 1], [0, 2, 0]]);
  assert.doesNotMatch(JSON.stringify(result.inventory.image_slots), /private\.example|a\.jpg|b\.jpg|Private intro/);
});


test('resolves captured image slots only to the exact img node and safe metadata', () => {
  const architecture = extractEditorialArchitecture({
    html: '<main><section class="hero-frame"><img class="hero-image" data-editorial-slot="hero" width="1200" height="630" loading="eager" src="https://private.example/hero.webp"></section><section><img class="body-image" width="800" height="500" src="https://private.example/body.webp"></section></main>'
  });
  const [hero, inline] = architecture.inventory.image_slots;
  const resolvedHero = resolveEditorialArchitectureImageSlot(architecture.structure, hero);
  const resolvedInline = resolveEditorialArchitectureImageSlot(architecture.structure, inline);
  assert.equal(resolvedHero.valid, true);
  assert.equal(resolvedHero.slot.role, 'hero');
  assert.deepEqual(resolvedHero.slot.path, hero.path);
  assert.equal(resolvedHero.slot.attributes.width, 1200);
  assert.equal(resolvedHero.slot.attributes.loading, 'eager');
  assert.equal(resolvedInline.valid, true);
  assert.equal(resolvedInline.slot.role, 'inline_candidate');
  assert.doesNotMatch(JSON.stringify([resolvedHero, resolvedInline]), /private\\.example|hero\\.webp|body\\.webp/);
});

test('rejects stale, invalid, and non-image architecture slot paths without fallback', () => {
  const architecture = extractEditorialArchitecture({ html: '<main><p>Private</p><img src="https://private.example/image.webp"></main>' });
  const slot = architecture.inventory.image_slots[0];
  assert.equal(resolveEditorialArchitectureImageSlot(architecture.structure, { ...slot, path: [99] }).valid, false);
  assert.equal(resolveEditorialArchitectureImageSlot(architecture.structure, { ...slot, path: [0, 0] }).valid, false);
  assert.equal(resolveEditorialArchitectureImageSlot(architecture.structure, { ...slot, path: [0, 1], role: 'script' }).valid, false);
  assert.equal(resolveEditorialArchitectureImageSlot(architecture.structure, { ...slot, path: [0, -1] }).valid, false);
});


test('extracts embedded CSS and inline JavaScript separately without fetching external dependencies', () => {
  const html = `
    <link rel="stylesheet" href="https://cdn.example/theme.css">
    <div style="color:red">inline style example</div>
    <!-- <style>.comment-only { display:none }</style> -->
    <style>.sample { display: grid; }</style>
    <script src="https://cdn.example/widget.js"></script>
    <script>const example = '<style>.fake { display:none }</style>'; document.querySelector('.sample');</script>
    <script type="application/ld+json">{"@type":"Article","headline":"Private title"}</script>
    <script type="text/template">not executable template content</script>
  `;
  const assets = extractEmbeddedEditorialAssets({ html });
  assert.equal(assets.css_block_count, 2);
  assert.equal(assets.js_block_count, 1);
  assert.match(assets.css, /display: grid/);
  assert.match(assets.js, /querySelector/);
  assert.equal(assets.external_css_requires_manual_source, true);
  assert.equal(assets.external_js_requires_manual_source, true);
  assert.equal(assets.external_css_count, 1);
  assert.equal(assets.external_js_count, 1);
  assert.equal(assets.external_resources_fetched, false);
  assert.equal(assets.inline_style_attributes_detected, true);
  assert.equal(assets.source_code_stored, false);
  assert.doesNotMatch(assets.js, /Private title|application\/ld\+json|not executable template content/);
});


test('converts inline style attributes into scoped CSS and structural markers without retaining source text', () => {
  const html = '<article style="max-width:900px"><header style="display:flex;gap:12px"><h1>Private title</h1></header><p class="intro" style="color:red">Secret paragraph</p></article>';
  const architecture = extractEditorialArchitecture({ html });
  const assets = extractEmbeddedEditorialAssets({ html });
  const serialized = JSON.stringify(architecture.structure);
  assert.equal(assets.inline_style_rule_count, 3);
  assert.match(assets.css, /\[data-editorial-root\]\[data-editorial-inline-style="s1"\]/);
  assert.match(assets.css, /\[data-editorial-root\] \[data-editorial-inline-style="s2"\]/);
  assert.match(assets.css, /data-editorial-inline-style="s4"/);
  assert.match(serialized, /data-editorial-inline-style/);
  assert.doesNotMatch(serialized + assets.css, /Private title|Secret paragraph/);
  assert.doesNotMatch(assets.css, /url\s*\(/i);
});


test('converted inline styles pass the global CSS safety validator and are restored on rendered elements', () => {
  const html = '<article><header style="display:flex;gap:12px"><h1>Private title</h1></header><p style="color:red">Secret paragraph</p></article>';
  const architecture = extractEditorialArchitecture({ html });
  const assets = extractEmbeddedEditorialAssets({ html });
  const validation = validateGlobalEditorialAssets({ css: assets.css, js: '' });
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
  const rendered = applyEditorialArchitectureToHtml('<article><header><h1>New title</h1></header><p>New copy</p></article>', architecture);
  assert.match(rendered, /data-editorial-inline-style="s2"/);
  assert.match(rendered, /data-editorial-inline-style="s4"/);
  assert.doesNotMatch(rendered, /Private title|Secret paragraph|display:flex|color:red/);
});


test('ignores markup-looking text inside textarea, title, and script raw-text elements', () => {
  const html = '<article><textarea><div style="color:red">not markup</div></textarea><title><section style="display:none">not markup</section></title><script>const sample = \'<p style="color:blue">fake</p>\';</script><p style="font-weight:bold">real</p></article>';
  const architecture = extractEditorialArchitecture({ html });
  const assets = extractEmbeddedEditorialAssets({ html });
  assert.equal(architecture.inventory.tag_counts.div || 0, 0);
  assert.equal(architecture.inventory.tag_counts.section || 0, 0);
  assert.equal(assets.inline_style_rule_count, 1);
  assert.match(assets.css, /font-weight:bold/);
  assert.doesNotMatch(assets.css, /color:red|color:blue|display:none/);
});


test('restores form and interactive controls captured in the HTML architecture', () => {
  const architecture = extractEditorialArchitecture({
    contentType: 'page',
    html: '<form class="newsletter-form"><label class="email-label">Email</label><input type="email"><button class="submit-button">Join</button><fieldset class="options"><legend>Options</legend><select class="frequency"><option>Weekly</option></select><textarea class="message-box"></textarea></fieldset></form>'
  });
  const rendered = applyEditorialArchitectureToHtml(
    '<form><label>Email</label><input type="email"><button>Subscribe</button><fieldset><legend>Options</legend><select><option>Weekly</option></select><textarea></textarea></fieldset></form>',
    architecture
  );
  for (const expected of ['newsletter-form','email-label','submit-button','options','frequency','message-box']) {
    assert.ok(rendered.includes(expected), 'missing restored structural class: ' + expected);
  }
});
