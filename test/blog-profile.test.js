import test from 'node:test';
import assert from 'node:assert/strict';
import { inferBlogProfile } from '../src/blog-profile.js';

test('infers English and personal finance from catalog evidence',()=>{
  const docs=[
    {title:'How to improve your credit score',content_text:'Learn about credit cards, debt, loans, budgeting and saving money.'},
    {title:'Best bank accounts for beginners',content_text:'Compare banking fees, checking accounts and personal finance options.'},
    {title:'Mortgage and loan guide',content_text:'A practical guide to mortgage rates and borrowing money.'}
  ];
  const profile=inferBlogProfile(docs,{name:'Smart Money Guide',url:'https://example.com'});
  assert.equal(profile.language,'en');
  assert.equal(profile.niche,'personal_finance');
  assert.equal(profile.documents_examined,3);
  assert.equal(profile.status,'inferred_needs_confirmation');
  assert.ok(profile.confidence>0);
});

test('does not invent language or niche for an empty/ambiguous catalog',()=>{
  const profile=inferBlogProfile([{title:'Welcome',content_text:'Welcome to my blog'}],{name:'My Blog'});
  assert.equal(profile.language,'undetermined');
  assert.equal(profile.niche,'undetermined');
  assert.equal(profile.status,'inferred_needs_confirmation');
  assert.equal(profile.audience,'a confirmar pelo proprietário do blog');
});

test('uses broad editorial purpose and audience signals without sensitive inference',()=>{
  const profile=inferBlogProfile([
    {title:'Travel guide for beginners',content_text:'A step by step travel guide for travelers planning a trip.'},
    {title:'Best destinations to visit',content_text:'Compare destinations and hotels for your next trip.'}
  ],{name:'Travel Guides'});
  assert.equal(profile.niche,'travel');
  assert.equal(profile.audience,'iniciantes e pessoas que buscam orientação prática');
  assert.equal(profile.purpose,'educar e explicar conceitos');
});
