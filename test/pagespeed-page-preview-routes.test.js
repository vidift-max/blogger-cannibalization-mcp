import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createPageProposalsRouter } from '../src/page-proposals.js';

async function withServer(query, run) {
  const app=express();
  app.use(express.json());
  app.use(createPageProposalsRouter({
    pool:{connect:async()=>{throw new Error('unexpected database transaction');}},
    query,
    currentUser:(req,_res,next)=>{req.user={id:7};next();},
    requireCsrf:(_req,_res,next)=>next(),
    authForUser:async()=>({token:'read-only-test'}),
    getPage:async()=>({id:'blogger-page-5',title:'About',url:'https://customer.example/p/about.html',content:'<figure><img src="https://customer.example/team.webp"><figcaption>Our team at work</figcaption></figure>'}),
    updatePage:async()=>{throw new Error('preview must never write');},
    stripHtml:value=>value.replace(/<[^>]*>/g,' '),
    audit:async()=>{}
  }));
  const server=createServer(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{return await run('http://127.0.0.1:'+server.address().port);}
  finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
}

test('PageSpeed preview for a selected static page uses its owned saved report and live Blogger HTML',async()=>{
  const report={strategy:'mobile',requestedUrl:'https://customer.example/p/about.html',diagnostics:[{id:'image-alt'}]};
  const query=async(sql,values=[])=>{
    if(sql.includes('SELECT p.id,p.title,p.url,p.blogger_page_id,p.content_html,p.availability_status'))return {rowCount:1,rows:[{
      id:5,title:'About',url:'https://customer.example/p/about.html',blogger_page_id:'blogger-page-5',
      content_html:'<figure><img src="https://customer.example/team.webp"><figcaption>Our team at work</figcaption></figure>',
      availability_status:'available',blog_id:11,blogger_blog_id:'blogger-blog-1'
    }]};
    if(sql.includes('SELECT url,strategy,report FROM pagespeed_reports'))return {rowCount:1,rows:[{url:'https://customer.example/p/about.html',strategy:'mobile',report}]};
    throw new Error('Unexpected query: '+sql.slice(0,100));
  };
  await withServer(query,async base=>{
    const response=await fetch(base+'/pages/5/pagespeed-preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reportId:'88'})});
    const body=await response.json();
    assert.equal(response.status,200);
    assert.equal(body.changed,true);
    assert.match(body.html,/alt="Our team at work"/);
    assert.equal(body.persistedProposal,false);
    assert.equal(body.backupCreated,false);
    assert.equal(body.published,false);
    assert.equal(body.automaticExecutionAllowed,false);
  });
});

test('PageSpeed preview refuses a report from another URL before reading or proposing page HTML',async()=>{
  const query=async(sql)=>{
    if(sql.includes('SELECT p.id,p.title,p.url,p.blogger_page_id,p.content_html,p.availability_status'))return {rowCount:1,rows:[{
      id:5,title:'About',url:'https://customer.example/p/about.html',blogger_page_id:'blogger-page-5',
      content_html:'<p>About us</p>',availability_status:'available',blog_id:11,blogger_blog_id:'blogger-blog-1'
    }]};
    if(sql.includes('SELECT url,strategy,report FROM pagespeed_reports'))return {rowCount:1,rows:[{url:'https://other.example/page.html',strategy:'mobile',report:{strategy:'mobile'}}]};
    throw new Error('Unexpected query: '+sql.slice(0,100));
  };
  await withServer(query,async base=>{
    const response=await fetch(base+'/pages/5/pagespeed-preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reportId:'88'})});
    const body=await response.json();
    assert.equal(response.status,409);
    assert.equal(body.error,'pagespeed_report_url_mismatch');
  });
});

test('PageSpeed preview requires valid selected page and report identifiers',async()=>{
  await withServer(async()=>{throw new Error('query should not run');},async base=>{
    const response=await fetch(base+'/pages/nope/pagespeed-preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reportId:'0'})});
    assert.equal(response.status,400);
    assert.equal((await response.json()).error,'invalid_pagespeed_preview_request');
  });
});
