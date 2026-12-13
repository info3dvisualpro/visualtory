const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname,'../src/Code.gs'),'utf8');
const html = fs.readFileSync(path.join(__dirname,'../src/Index.html'),'utf8');
const client = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname,'../src/appsscript.json'),'utf8'));
new vm.Script(src); new vm.Script(client);
let tests = 0;
function test(label,fn){fn();tests++;console.log('PASS '+label);}
function mock(email='owner@example.test') {
  const data = new Map(); let current=email, effective=email, created=0, requests=0, failModel=false, failChild=false;
  const triggers = [];
  const resources = new Map(); const logs=[];
  const p={getProperty:k=>data.get(k)||null,setProperty:(k,v)=>{data.set(k,v);return p;},setProperties:o=>{Object.entries(o).forEach(([k,v])=>data.set(k,v));return p;}};
  const newId=()=> 'mock_'+email.replace(/[^a-z]/gi,'')+'_'+String(++created).padStart(15,'0');
  function folder(name){const id=newId();const f={getId:()=>id,getName:()=>name,getUrl:()=>`https://drive.google.com/drive/folders/${id}`,createFolder:n=>{if(failChild && n==='Reports'){failChild=false;throw Error('mock interrupted');}return folder(n);}};resources.set(id,f);return f;}
  function ss(name){const id=newId();let rows=0;const sheet={getLastRow:()=>rows,setName:()=>sheet,setColumnWidth:()=>sheet,getRange:()=>({setValues:v=>{rows=v.length;},setFontWeight:()=>{}})};const f={getId:()=>id,getName:()=>name,getSheets:()=>[sheet],setSpreadsheetTimeZone:()=>{},moveTo:()=>{}};resources.set(id,f);return f;}
  const get=id=>{if(!resources.has(id))throw Error('missing resource');return resources.get(id);};
  const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>p},Session:{getActiveUser:()=>({getEmail:()=>current}),getEffectiveUser:()=>({getEmail:()=>effective})},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},DriveApp:{createFolder:folder,getFolderById:get,getFileById:get},SpreadsheetApp:{create:ss,openById:get,flush(){}},ScriptApp:{getScriptId:()=>'mock-script',getProjectTriggers:()=>[...triggers],newTrigger:name=>({timeBased:()=>({everyMinutes:()=>({create:()=>triggers.push({getHandlerFunction:()=>name})})})})},UrlFetchApp:{fetch:(url, options)=>{requests++;assert.ok(!url.includes(input.key));assert.equal(options.headers['x-goog-api-key'],input.key);return {getResponseCode:()=>failModel?403:200,getContentText:()=>failModel?JSON.stringify({error:{message:'' + input.key + ''}}):JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify({items:[{location:'inside_area',visibilityType:'direct',description:'Chair',groupKey:'',category:'Furniture',quantity:1,unit:'unit',review:false,reason:'',box:[100,100,900,900]}]})}]}}]})};}},Logger:{log:m=>logs.push(m)},Utilities:{DigestAlgorithm:{SHA_256:'SHA_256'},computeDigest:()=>[1,2,3]},HtmlService:{createHtmlOutputFromFile:()=>({content:html,getContent(){return this.content;},setContent(value){this.content=value;return this;},setTitle(){return this;},addMetaTag(){return this;}})}});
  vm.runInContext(src,ctx); return {ctx,p,data,logs,triggers,get created(){return created},get requests(){return requests},setUser:(a,b=a)=>{current=a;effective=b},failModel:()=>{failModel=true},interrupt:()=>{failChild=true}};
}
const input={company:'Example',timezone:'Asia/Makassar',model:'gemini-3.5-flash-lite',key:'a'.repeat(24)};
const owner=mock();
test('missing owner fails closed before setup and data RPCs',()=>{assert.throws(()=>owner.ctx.doGet(),/Access denied/);assert.throws(()=>owner.ctx.initializeWorkspace(input),/Access denied/);assert.equal(owner.created,0);});
owner.p.setProperty('VISUALTORY_OWNER_EMAIL','owner@example.test');
test('new workspace status has no key and creates nothing',()=>{const r=owner.ctx.getWorkspaceStatus();assert.equal(r.configured,false);assert.equal(owner.created,0);assert.ok(!JSON.stringify(r).includes(input.key));});
test('unconfigured inventory RPC fails',()=>assert.throws(()=>owner.ctx.listDraftSessions(),/Initialize/));
test('invalid timezone blocks setup before network or Drive',()=>{assert.throws(()=>owner.ctx.initializeWorkspace({...input,timezone:'Invalid/Zone'}),/timezone/);assert.equal(owner.requests,0);assert.equal(owner.created,0);});
test('invalid model ID blocks setup',()=>assert.throws(()=>owner.ctx.initializeWorkspace({...input,model:'http://bad'}),/model ID/));
test('setup makes exactly five resources and returns no secret',()=>{const r=owner.ctx.initializeWorkspace(input);assert.equal(r.configured,true);assert.equal(r.workerInstalled,true);assert.equal(owner.triggers.length,1);assert.equal(owner.created,5);assert.equal(owner.data.get('GEMINI_API_KEY'),input.key);assert.ok(!JSON.stringify(r).includes(input.key));});
test('repeat setup reuses existing resources and does not replace credentials',()=>{const n=owner.requests;owner.ctx.initializeWorkspace({...input,key:'different-key-1234567890123'});assert.equal(owner.created,5);assert.equal(owner.requests,n);assert.equal(owner.data.get('GEMINI_API_KEY'),input.key);});
test('foreign signed-in account cannot invoke every public entry point',()=>{owner.setUser('other@example.test');const names=[...src.matchAll(/^function (\w+)\(/gm)].map(m=>m[1]).filter(name=>!name.endsWith('_'));for(const name of names)assert.throws(()=>owner.ctx[name](),/Access denied/,name);owner.setUser('owner@example.test');});
test('blank active account and mismatched effective account fail closed',()=>{owner.setUser('','owner@example.test');assert.throws(()=>owner.ctx.getWorkspaceStatus(),/Access denied/);owner.setUser('owner@example.test','other@example.test');assert.throws(()=>owner.ctx.getWorkspaceStatus(),/Access denied/);owner.setUser('owner@example.test');});
test('Gemini rejection creates no resources and redacts key',()=>{const m=mock();m.p.setProperty('VISUALTORY_OWNER_EMAIL','owner@example.test');m.failModel();assert.throws(()=>m.ctx.initializeWorkspace(input),e=>e.message.includes('403')&&!e.message.includes(input.key));assert.equal(m.created,0);assert.ok(!m.logs.join(' ').includes(input.key));});
test('interrupted setup reuses checkpointed resource IDs on retry',()=>{const m=mock();m.p.setProperty('VISUALTORY_OWNER_EMAIL','owner@example.test');m.interrupt();assert.throws(()=>m.ctx.initializeWorkspace(input),/interrupted/);assert.equal(m.created,2);const root=m.data.get('VT_PROJECT_FOLDER');assert.equal(m.ctx.initializeWorkspace(input).configured,true);assert.equal(m.created,5);assert.equal(m.data.get('VT_PROJECT_FOLDER'),root);});
test('manifest defaults private and execute as accessing user',()=>{assert.deepEqual(manifest.webapp,{access:'MYSELF',executeAs:'USER_ACCESSING'});assert.ok(!src.includes('ALLOWALL'));});
test('no old resource IDs or deployment URL in source',()=>{assert.doesNotMatch(src+html,/const (?:SHEET_ID|PHOTO_FOLDER|PROJECT_FOLDER)\s*=\s*['\"]|script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}|Luxo Inventory/);});
test('fresh startup requires neither cloud history nor photo or save RPCs',()=>{
  const startup=client.slice(client.indexOf('async function startFreshOnLoad()'),client.indexOf('async function chooseStartupRecovery()'));
  assert.match(startup,/if\(id\)cloud=await rpc\('bgReportStatus',id\)/);
  assert.match(startup,/await freshSession\(\)/);
  assert.doesNotMatch(startup,/listDraftSessions|getDraftPhotoBatch|saveDraftSession/);
  const fresh=client.slice(client.indexOf('async function freshSession()'),client.indexOf('async function restoreSession'));
  assert.doesNotMatch(fresh,/rpc\(|flushDraft|markDirty/);
});
test('client references existing element IDs',()=>{const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));for(const m of client.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.has(m[1]),m[1]);});
test('retains finalization and warning hooks',()=>{
  assert.match(client,/\$\('report'\)\.onclick = finalizeInventory/);
  assert.match(client,/rpc\('bgEnqueueReport'/);
  assert.match(client,/beforeunload/);
  assert.match(client,/\$\('confirmNewSession'\)\.onclick/);
});
test('separate installations create independent resources and keep setup references',()=>{
  const second=mock('other@example.test');
  second.p.setProperty('VISUALTORY_OWNER_EMAIL','other@example.test');
  assert.equal(second.ctx.getWorkspaceStatus().configured,false);
  assert.equal(second.ctx.initializeWorkspace(input).configured,true);
  assert.equal(second.created,5);
  for (const key of ['VT_PROJECT_FOLDER','VT_PHOTO_FOLDER','VT_SHEET_ID','VT_REPORT_FOLDER','VT_DRAFT_FOLDER']) {
    assert.notEqual(owner.data.get(key),second.data.get(key));
  }
  const root=owner.data.get('VT_PROJECT_FOLDER');
  owner.ctx.initializeWorkspace(input);
  assert.equal(owner.data.get('VT_PROJECT_FOLDER'),root);
  assert.equal(owner.triggers.length,1);
});
test('web response binds device storage to the installation',()=>{
  const output=owner.ctx.doGet().getContent();
  assert.doesNotMatch(output,/VT_SCOPE_PLACEHOLDER|owner@example\.test|test-key-/);
  new vm.Script(output.match(/<script>([\s\S]*?)<\/script>/)[1]);
});
test('clock trigger checks effective owner while public RPCs require active owner',()=>{
  owner.setUser('','owner@example.test');
  assert.equal(owner.ctx.requireWorkerOwner_(),owner.p);
  assert.throws(()=>owner.ctx.visualtoryBackgroundWorker(),/Access denied/);
  owner.setUser('','other@example.test');
  assert.throws(()=>owner.ctx.visualtoryTrigger_(),/Worker owner mismatch/);
  owner.setUser('owner@example.test');
});
test('reflection filter accepts direct reflective objects and excludes reflected and adjacent objects',()=>{
  const direct={location:'inside_area',visibilityType:'direct',description:'Wall mirror showing sofa'};
  assert.equal(owner.ctx.inAreaDetection_(direct),true);
  assert.equal(owner.ctx.inAreaDetection_({...direct,visibilityType:'reflection_only'}),false);
  assert.equal(owner.ctx.inAreaDetection_({...direct,location:'outside_area'}),false);
  assert.equal(owner.ctx.inAreaDetection_({...direct,description:'Desk visible through an open door'}),false);
});
test('transient Gemini status uses bounded retry delays',()=>{
  const c=owner.ctx;
  for(const status of [429,500,502,503,504])assert.equal(c.bgAiTransient_(`Gemini HTTP ${status}: failed`),true);
  assert.equal(c.bgAiTransient_('Gemini HTTP 403: failed'),false);
  assert.equal(c.bgAiDelay_(1,'Gemini HTTP 429:'),60000);
  assert.equal(c.bgAiDelay_(99,'Gemini HTTP 503:'),300000);
});
test('spreadsheet cells treat formula-like descriptions as text',()=>{
  assert.equal(owner.ctx.safeText_(' =2+2'),"' =2+2");
  assert.equal(owner.ctx.safeText_('Chair'),'Chair');
});
test('checkpoint recovery reads legacy manifests and rejects a foreign checkpoint',()=>{
  const c=owner.ctx, id='00000000-0000-0000-0000-000000000001';
  const manifest={id,rev:4,items:[]};
  const file={getName:()=>'session.json',getBlob:()=>({getDataAsString:()=>JSON.stringify(manifest)})};
  const folder={getId:()=>'test-folder',getName:()=>id,getFilesByName:()=>({hasNext:()=>true,next:()=>file})};
  assert.equal(c.readDraft_(folder).rev,4);
  c.DriveApp.getFileById=()=>({...file,isTrashed:()=>false,getParents:()=>({hasNext:()=>false})});
  owner.data.set(c.draftPointerKey_(folder),JSON.stringify({current:'mock-checkpoint',rev:4}));
  assert.throws(()=>c.readDraft_(folder),/outside its session folder/);
});
test('temporary AI failures persist backoff and reuse the same queued photo',()=>{
  const m=mock();
  m.p.setProperty('VISUALTORY_OWNER_EMAIL','owner@example.test');
  m.ctx.initializeWorkspace(input);
  const c=m.ctx, id='00000000-0000-0000-0000-000000000001';
  const entry={id,aiToken:id,area:'Kitchen',state:'queued',originalRef:id+'-original.jpg'};
  const draft={id,items:[entry]};
  let until=0,attempts=0,results=0,inferences=0;
  c.MimeType={PLAIN_TEXT:'text/plain'};
  c.draftFolder_=()=>({createFile:()=>{results++;}});
  c.readDraft_=()=>draft;
  c.assetData_=()=> 'mock-photo';
  c.bgAiResult_=()=>null;
  c.bgAiRetry_=()=>({next:until,attempts});
  c.bgAiWriteRetry_=(_,item,error)=>{
    assert.equal(item.id,id);
    assert.match(error,/503/);
    attempts++;
    until=Date.now()+60000;
  };
  c.analyzeSceneV165=()=>{
    if(++inferences===1)throw Error('Gemini HTTP 503: unavailable');
    return {items:[{description:'Chair'}]};
  };
  assert.equal(c.bgAiStep_(id),true);
  assert.equal(attempts,1);
  assert.equal(results,0);
  assert.equal(c.bgAiStep_(id),false);
  assert.equal(inferences,1);
  until=0;
  assert.equal(c.bgAiStep_(id),true);
  assert.equal(inferences,2);
  assert.equal(results,1);
});
test('finalization replay resumes after checkpoint when publishing the job fails',()=>{
  const c=owner.ctx, id='00000000-0000-0000-0000-000000000001', token='00000000-0000-0000-0000-000000000002';
  const manifest={id,rev:3,property:'House',room:'Living Room',date:'2026-12-13',liveSheet:true,items:[
    {id,description:'Chair',quantity:1,unit:'unit',category:'Furniture',state:'ready'}
  ]};
  let draft=structuredClone(manifest), writes=0, commits=0, job=null;
  c.draftFolder_=()=>({});
  c.readDraft_=()=>structuredClone(draft);
  c.putDraft_=(_,m)=>{m.rev++;draft=structuredClone(m);};
  c.liveSync_=()=>{commits++;};
  c.bgDigest_=()=>'digest';
  c.bgJob_=()=>job;
  c.bgWriteJob_=value=>{if(++writes===1)throw Error('mock job write failure');job=value;};
  assert.throws(()=>c.bgEnqueueReport(id,3,token,'finalize',[]),/job write failure/);
  assert.equal(draft.rev,4);
  assert.equal(c.bgEnqueueReport(id,3,token,'finalize',[]).job.state,'queued');
  assert.equal(c.bgEnqueueReport(id,3,token,'finalize',[]).job.token,token);
  assert.equal(commits,1);
});
console.log(`${tests} checks passed. Apps Script services and Gemini were mocked; no live calls were made.`);
