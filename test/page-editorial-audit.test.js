import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePageEditorialQuality } from '../src/page-editorial-audit.js';

test('contact pages use contact-specific checks rather than article link and depth rules',()=>{
 const report=analyzePageEditorialQuality([{id:'1',title:'Contact Us',url:'https://example.com/p/contact.html',content_html:'<h1>Contact</h1><p>Welcome</p>',content_text:'Welcome'}]);
 assert.equal(report.results[0].role,'contact');
 assert.ok(report.results[0].issues.some(x=>x.code==='contact_method_missing'));
 assert.ok(!report.results[0].issues.some(x=>x.code==='no_internal_links'));
 assert.ok(!report.results[0].issues.some(x=>x.code==='general_page_depth_review'));
});

test('privacy and terms pages are reviewed by their own responsibilities',()=>{
 const report=analyzePageEditorialQuality([
  {id:'1',title:'Privacy Policy',content_text:'We use cookies and process personal data.'},
  {id:'2',title:'Terms and Conditions',content_text:'These terms describe responsibilities and limitations.'}
 ]);
 assert.equal(report.results[0].role,'privacy');
 assert.equal(report.results[1].role,'terms');
 assert.ok(report.results[0].issues.some(x=>x.code==='privacy_page_depth_review'));
 assert.ok(report.results[1].issues.some(x=>x.code==='terms_page_depth_review'));
});

test('general pages remain distinct from articles and disclose limited evidence',()=>{
 const report=analyzePageEditorialQuality([{id:'3',title:'Resources',content_html:'<p>Useful links</p>',content_text:'Useful links'}]);
 assert.equal(report.analysisType,'page_role_aware');
 assert.equal(report.articles,0);
 assert.equal(report.pages,1);
 assert.ok(report.results[0].issues.some(x=>x.code==='general_page_depth_review'));
});
