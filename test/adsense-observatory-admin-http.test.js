import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createAdsenseObservatoryRouter } from '../src/adsense-observatory-oauth.js';

async function withApp({userId='42',adminIds='42',query,pool}={},run) {
  const prior=process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS;
  process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS=adminIds;
  const app=express();
  app.use(express.json());
  const currentUser=(req,res,next)=>{req.user={id:userId};next();};
  const requireCsrf=(req,res,next)=>req.get('x-csrf-token')==='test-csrf'
    ?next():res.status(403).json({reason:'csrf_required'});
  app.use(createAdsenseObservatoryRouter({
    query:query|| (async()=>({rows:[],rowCount:0})),
    pool:pool||{connect:async()=>({query:async()=>({rows:[],rowCount:0}),release(){}})},
    currentUser,requireCsrf,
    oauthClient:()=>({}),
    encryptSecret:value=>'encrypted:'+value,
    decryptSecret:value=>String(value).replace(/^encrypted:/,''),
    getTokenEncryptionKey:()=> 'test-monetization-admin-key',
    audit:async()=>{}
  }));
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const address=server.address();
    await run('http://127.0.0.1:'+address.port);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    if(prior===undefined)delete process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS;
    else process.env.EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS=prior;
  }
}

test('admin review queue rejects non-admin identities before querying tenant observations',async()=>{
  let queried=false;
  await withApp({
    userId:'7',adminIds:'42',
    query:async()=>{queried=true;return {rows:[],rowCount:0};}
  },async base=>{
    const response=await fetch(base+'/admin/monetization/observations');
    assert.equal(response.status,403);
    assert.equal((await response.json()).reason,'editorial_admin_required');
    assert.equal(queried,false);
  });
});

test('admin review queue returns only sanitized review fields',async()=>{
  await withApp({
    query:async sql=>{
      assert.match(sql,/evidence_confidence/);
      return {rowCount:1,rows:[{
        id:'00000000-0000-4000-8000-000000000001',
        niche_confirmed:'finanças',
        niche_confidence:'high',
        approval_state:'approved',
        ad_serving_state:'observed_impressions',
        current_article_count:32,
        current_page_count:8,
        historical_article_count:null,
        approval_date:null,
        evidence_type:'api_observed',
        evidence_confidence:'high',
        evidence_observed_at:'2026-12-30T00:00:00Z',
        created_at:'2026-12-30T00:00:00Z'
      }]};
    }
  },async base=>{
    const response=await fetch(base+'/admin/monetization/observations');
    assert.equal(response.status,200);
    const body=await response.json();
    assert.equal(body.items.length,1);
    const serialized=JSON.stringify(body);
    assert.doesNotMatch(serialized,/user_id|blog_id|private\.example|source_url|historical_count_evidence/);
    assert.equal(response.headers.get('cache-control'),'no-store, private');
  });
});

test('admin observation approval is CSRF-protected and commits review with its audit record',async()=>{
  const statements=[];
  const pool={connect:async()=>({
    query:async(sql)=>{
      statements.push(sql);
      if(sql==='UPDATE editorial_monetization_observations o')return {rowCount:1,rows:[{id:'00000000-0000-4000-8000-000000000001',status:'approved_for_aggregation'}]};
      if(String(sql).includes('UPDATE editorial_monetization_observations o'))return {rowCount:1,rows:[{id:'00000000-0000-4000-8000-000000000001',status:'approved_for_aggregation'}]};
      return {rowCount:1,rows:[]};
    },
    release(){}
  })};
  await withApp({pool},async base=>{
    const id='00000000-0000-4000-8000-000000000001';
    const denied=await fetch(base+'/admin/monetization/observations/'+id+'/review',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({decision:'approve',reason:'Evidence reviewed'})
    });
    assert.equal(denied.status,403);
    const response=await fetch(base+'/admin/monetization/observations/'+id+'/review',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':'test-csrf'},
      body:JSON.stringify({decision:'approve',reason:'Evidence reviewed carefully'})
    });
    assert.equal(response.status,200);
    assert.equal((await response.json()).reviewed,true);
    assert.ok(statements.includes('BEGIN'));
    assert.ok(statements.includes('COMMIT'));
    assert.ok(statements.some(sql=>String(sql).includes('INSERT INTO audit_events')));
  });
});

test('cohort curation stores only aggregate drafts and never returns member identities',async()=>{
  const ids=Array.from({length:5},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
  const observations=ids.map((id,i)=>({
    observation_id:id,user_id:String(100+i),blog_id:String(200+i),niche:'finanças',
    status:'approved_for_aggregation',share_anonymized:true,consent_active:true,reviewed:true,
    approval_state:'approved',ad_serving_state:'observed_impressions',
    historical_article_count:25+i,historical_count_verified:false
  }));
  const statements=[];
  const pool={connect:async()=>({
    query:async(sql)=>{
      statements.push(sql);
      const text=String(sql);
      if(text.includes('FROM editorial_monetization_observations o'))return {rowCount:5,rows:observations};
      if(text.includes('INSERT INTO editorial_monetization_cohorts'))return {rowCount:1,rows:[{id:'11111111-1111-4111-8111-111111111111',niche:'finanças',cohort_size:5,status:'draft'}]};
      if(text.includes('SELECT COUNT(*)::integer AS size'))return {rowCount:1,rows:[{size:5}]};
      if(text.includes('UPDATE editorial_monetization_cohorts SET cohort_size'))return {rowCount:1,rows:[{id:'11111111-1111-4111-8111-111111111111',niche:'finanças',cohort_size:5,status:'draft',confidence:'medium'}]};
      return {rowCount:5,rows:[]};
    },
    release(){}
  })};
  await withApp({pool,query:async sql=>{
    assert.match(sql,/editorial_monetization_learning_consents/);
    return {rowCount:5,rows:observations};
  }},async base=>{
    const response=await fetch(base+'/admin/monetization/cohorts/draft',{
      method:'POST',headers:{'content-type':'application/json','x-csrf-token':'test-csrf'},
      body:JSON.stringify({})
    });
    assert.equal(response.status,200);
    const body=await response.json();
    assert.equal(body.created,1);
    assert.equal(body.drafts[0].cohort_size,5);
    const serialized=JSON.stringify(body);
    for(const id of ids)assert.equal(serialized.includes(id),false);
    assert.doesNotMatch(serialized,/100|101|102|103|104|200|201|202|203|204/);
    assert.ok(statements.some(sql=>String(sql).includes('INSERT INTO editorial_monetization_cohort_members')));
    assert.ok(statements.some(sql=>String(sql).includes('FOR UPDATE OF o,c')));
    assert.ok(statements.indexOf('BEGIN') < statements.findIndex(sql=>String(sql).includes('FOR UPDATE OF o,c')));
    assert.ok(statements.includes('COMMIT'));
  });
});
