import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBloggerThemeXml, extractBloggerLayoutArchitecture } from '../public/theme-audit.js';

const sample = `<?xml version="1.0"?>
<html b:templateVersion="2" b:layoutsVersion="3" b:defaultwidgetversion="2">
  <b:section id="header" name="Header" class="header" maxwidgets="1" showaddelement="no" growth="horizontal">
    <b:widget id="Header1" type="Header" title="Site header" locked="true" visible="true" mobile="yes"></b:widget>
  </b:section>
  <b:section id="sidebar" name="Sidebar" showaddelement="yes">
    <b:widget id="HTML1" type="HTML" title="Custom gadget" locked="false" visible="true"></b:widget>
  </b:section>
</html>`;

test('extracts Blogger sections and their Gadget attributes', () => {
  const result = extractBloggerLayoutArchitecture(sample);
  assert.equal(result.totalSections, 2);
  assert.equal(result.totalWidgets, 2);
  assert.equal(result.sections[0].id, 'header');
  assert.equal(result.sections[0].maxWidgets, '1');
  assert.equal(result.sections[0].showAddElement, 'no');
  assert.equal(result.sections[0].growth, 'horizontal');
  assert.equal(result.widgets[0].id, 'Header1');
  assert.equal(result.widgets[0].locked, 'true');
  assert.equal(result.widgets[1].sectionId, 'sidebar');
});

test('analysis includes the architecture inventory and version metadata', () => {
  const report = analyzeBloggerThemeXml(sample);
  assert.equal(report.architecture.totalSections, 2);
  assert.equal(report.architecture.version.templateVersion, '2');
  assert.equal(report.architecture.version.layoutsVersion, '3');
  assert.equal(report.summary.total, report.findings.length);
});

test('rejects empty or oversized theme source', () => {
  assert.throws(() => extractBloggerLayoutArchitecture(' '), /XML do tema ausente/);
  assert.throws(() => extractBloggerLayoutArchitecture('x'.repeat(2_000_001)), /2 MB/);
});
