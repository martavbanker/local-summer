import {test} from 'node:test';
import assert from 'node:assert/strict';
import {trialConfig, trialFields, verifyTrialNotice, trialStore, newTrialOrder} from '../server/redsys-trial.mjs';
import {sign, verifyNotification} from '../server/redsys.mjs';
import {createTrialHandler} from '../api/redsys-trial.js';
import {trialSheetRows, trialEmailPayload, reconcileTrial} from '../server/trial-reconcile.mjs';
const env = {VERCEL_ENV:'production', REDSYS_PROD_ENABLED:'false', REDSYS_PROD_MERCHANT_CODE:'123456789', REDSYS_PROD_TERMINAL:'1', REDSYS_PROD_SECRET_KEY:Buffer.alloc(24,7).toString('base64'), REDSYS_PROD_APP_ORIGIN:'https://www.alocalsummer.com',DATABASE_URL:'postgresql://test:fake@test.neon.tech/db?sslmode=require', REDSYS_TRIAL_ENABLED:'true', REDSYS_TRIAL_ACCESS_CODE:'a'.repeat(64)};
const config = trialConfig(env), token = 'b'.repeat(64), order = '000112345678';
function notice(amount='100', ref=order, response='0000') {
  const p = Buffer.from(JSON.stringify({Ds_Order:ref,Ds_Amount:amount,Ds_Currency:'978',Ds_MerchantCode:config.merchant,Ds_Terminal:'001',Ds_TransactionType:'0',Ds_Response:response})).toString('base64');
  return {Ds_SignatureVersion:'HMAC_SHA256_V1',Ds_MerchantParameters:p,Ds_Signature:sign(p,ref,config.secret)};
}
test('trial is production only, disabled if normal checkout enabled or without a strong private code',()=>{
  assert.ok(config.trialEnabled);
  assert.equal(trialConfig({...env,VERCEL_ENV:'preview'}),null);
  for(const delta of [{REDSYS_PROD_ENABLED:'true'},{REDSYS_TRIAL_ENABLED:'false'},{REDSYS_TRIAL_ACCESS_CODE:'weak'}]) assert.equal(trialConfig({...env,...delta}).trialEnabled,false);
});
test('trial signs fixed EUR 1 and isolated callback; normal verifier refuses EUR 1',()=>{
  const fields = trialFields(config,order);
  const p = JSON.parse(Buffer.from(fields.Ds_MerchantParameters,'base64'));
  assert.equal(p.DS_MERCHANT_AMOUNT,'100');assert.equal(p.DS_MERCHANT_CURRENCY,'978');assert.equal(p.DS_MERCHANT_MERCHANTURL,'https://www.alocalsummer.com/api/redsys-trial?action=notify');assert.equal(p.DS_MERCHANT_URLOK,'https://www.alocalsummer.com/register?trial=1');assert.equal(p.DS_MERCHANT_URLKO,p.DS_MERCHANT_URLOK);
  assert.equal(fields.Ds_Signature,sign(fields.Ds_MerchantParameters,order,config.secret));
  assert.equal(verifyTrialNotice(notice(),config).status,'approved');
  assert.throws(()=>verifyNotification(notice(),config));
  assert.throws(()=>verifyTrialNotice(notice('200000'),config));
  assert.throws(()=>verifyTrialNotice(notice('100','123456789012'),config));
  assert.throws(()=>verifyTrialNotice({...notice(),Ds_Signature:'AAAA'},config));
  assert.match(newTrialOrder(),/^0001\d{8}$/);
});
test('trial requires origin, access code and explicit consent; signed callbacks work while disabled; only one checkout',async()=>{
  let saved=false, applied=0, scheduled=0, current=config;
  const handler=createTrialHandler({getConfig:()=>current,open:async()=>({reserve:async()=>{if(saved)return false;saved=true;return true;},get:async()=>({status:'approved'}),apply:async()=>{applied++;return true;}}),schedule:async()=>{scheduled++;}});
  async function invoke(action,body,origin=config.origin){const out={};await handler({method:'POST',query:{action},headers:{origin},body},{setHeader(){},status(code){out.code=code;return this;},json(data){out.data=data;},send(){}});return out;}
  const valid={token,accessCode:config.accessCode,acceptRealCharge:true,amount:200000};
  assert.equal((await invoke('start',valid,'https://other.example')).code,403);
  assert.equal((await invoke('start',{...valid,accessCode:'wrong'})).code,403);
  assert.equal((await invoke('start',{...valid,acceptRealCharge:false})).code,403);
  assert.equal((await invoke('start',valid)).code,200);
  assert.equal((await invoke('start',valid)).code,409);
  current={...config,trialEnabled:false};
  assert.equal((await invoke('notify',notice('200000'))).code,400);assert.equal(applied,0);
  assert.equal((await invoke('notify',notice())).code,200);assert.equal(applied,1);assert.equal(scheduled,1);
  assert.equal((await invoke('status',{token})).code,200);
});
test('trial store only writes isolated tables and no family record',async()=>{
  const queries=[];const store=trialStore(async (sql,args)=>{queries.push(sql);assert.ok(!sql.includes('als.registrations'));assert.ok(!args.includes(token));return sql.startsWith('INSERT')?[{redsys_order:order}]:[{count:1}];});
  assert.equal(await store.reserve(token,order),true);assert.equal(await store.apply(verifyTrialNotice(notice(),config)),true);assert.match(queries[0],/NOT s.registration_open/);assert.match(queries[1],/production_trial_email/);
});
const row={redsys_order:order,amount_cents:100,currency:'978',status:'approved',verified_at:'2026-12-30T12:00:00Z'};
const email={key:'mock',from:'info@alocalsummer.com',recipient:'info@alocalsummer.com'};
test('trial outputs only labeled EUR 1, no family registration or external recipient',()=>{
  assert.equal(trialSheetRows(row)[1][2],1);
  assert.throws(()=>trialSheetRows({...row,status:'pending'}));
  for(const kind of ['internal','family']){const payload=trialEmailPayload(email,row,kind);assert.deepEqual(payload.to,[{email:email.recipient}]);assert.match(payload.subject,/LIVE TRIAL/);assert.match(payload.text,/No family registration/);assert.ok(!payload.text.includes('€2,000'));if(kind==='family')assert.match(payload.text,/Hi Sample,/);}
});
test('trial reconciliation uses dedicated sheet, sends only once and skips unapproved trial',async()=>{
  const jobs=new Map([['family','pending'],['internal','pending']]);let synced=false,sent=0,writes=0,approved=false;
  const query=async(sql,args)=>{
    if(sql.includes('to_regclass'))return [{trial:'als.production_trial'}];
    if(sql.startsWith('SELECT redsys_order'))return approved?[{...row,sheet_synced_at:synced?'now':null}]:[];
    if(sql.includes('sheet_synced_at =')){synced=true;return [];}
    if(sql.includes("SET status='sending'")){if(jobs.get(args[0])!=='pending')return [];jobs.set(args[0],'sending');return [{attempts:1}];}
    if(sql.includes('SET status=$2')){jobs.set(args[0],args[1]);return [];}
    if(sql.startsWith('SELECT count'))return [{accepted:[...jobs.values()].filter(s=>s==='accepted').length,review:0}];
    return [];
  };
  const fetcher=async(url,init)=>{
    if(url.includes('sts.googleapis.com'))return Response.json({access_token:'sts'});
    if(url.includes('iamcredentials.googleapis.com'))return Response.json({accessToken:'token'});
    if(url.includes('sheets.googleapis.com')){assert.match(decodeURIComponent(url),/Live trial/);if(init.method==='PUT'){writes++;assert.match(url,/RAW/);assert.deepEqual(JSON.parse(init.body).values,trialSheetRows(row));}return Response.json({});}
    assert.match(url,/mailersend/);sent++;return new Response(null,{status:202,headers:{'x-message-id':'mock-id'}});
  };
  const opts={query,getOidc:async()=> 'oidc',sheetConfig:{audience:'https://example.com',serviceAccount:'sample',spreadsheetId:'mock'},emailConfig:email,fetcher};
  assert.equal((await reconcileTrial(config,opts)).active,false);assert.equal(sent,0);approved=true;
  assert.equal((await reconcileTrial(config,opts)).ok,true);assert.equal((await reconcileTrial(config,opts)).ok,true);assert.equal(sent,2);assert.equal(writes,1);
});
