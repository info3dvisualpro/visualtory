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
  const resources = new Map(); const logs=[];
  const p={getProperty:k=>data.get(k)||null,setProperty:(k,v)=>{data.set(k,v);return p;},setProperties:o=>{Object.entries(o).forEach(([k,v])=>data.set(k,v));return p;}};
  const newId=()=> 'mock_'+String(++created).padStart(15,'0');
  function folder(name){const id=newId();const f={getId:()=>id,getName:()=>name,getUrl:()=>`https://drive.google.com/drive/folders/${id}`,createFolder:n=>{if(failChild && n==='Reports'){failChild=false;throw Error('mock interrupted');}return folder(n);}};resources.set(id,f);return f;}
  function ss(name){const id=newId();let rows=0;const sheet={getLastRow:()=>rows,setName:()=>sheet,setColumnWidth:()=>sheet,getRange:()=>({setValues:v=>{rows=v.length;},setFontWeight:()=>{}})};const f={getId:()=>id,getName:()=>name,getSheets:()=>[sheet],setSpreadsheetTimeZone:()=>{},moveTo:()=>{}};resources.set(id,f);return f;}
  const get=id=>{if(!resources.has(id))throw Error('missing resource');return resources.get(id);};
  const ctx=vm.createContext({PropertiesService:{getScriptProperties:()=>p},Session:{getActiveUser:()=>({getEmail:()=>current}),getEffectiveUser:()=>({getEmail:()=>effective})},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},DriveApp:{createFolder:folder,getFolderById:get,getFileById:get},SpreadsheetApp:{create:ss,openById:get,flush(){}},UrlFetchApp:{fetch:()=>{requests++;return {getResponseCode:()=>failModel?403:200,getContentText:()=>failModel?JSON.stringify({error:{message:'denied test-key-123456789012345'}}):JSON.stringify({candidates:[{content:{parts:[{text:'{"items":["chair","table"]}'}]}}]})};}},Logger:{log:m=>logs.push(m)},HtmlService:{createHtmlOutputFromFile:()=>({setTitle(){return this;},addMetaTag(){return this;}})}});
  vm.runInContext(src,ctx); return {ctx,p,data,logs,get created(){return created},get requests(){return requests},setUser:(a,b=a)=>{current=a;effective=b},failModel:()=>{failModel=true},interrupt:()=>{failChild=true}};
}
const input={company:'Example',timezone:'Asia/Makassar',model:'gemini-3.5-flash-lite',key:'test-key-123456789012345'};
const owner=mock();
test('missing owner fails closed before setup and data RPCs',()=>{assert.throws(()=>owner.ctx.doGet(),/Access denied/);assert.throws(()=>owner.ctx.initializeWorkspace(input),/Access denied/);assert.equal(owner.created,0);});
owner.p.setProperty('VISUALTORY_OWNER_EMAIL','owner@example.test');
test('new workspace status has no key and creates nothing',()=>{const r=owner.ctx.getWorkspaceStatus();assert.equal(r.configured,false);assert.equal(owner.created,0);assert.ok(!JSON.stringify(r).includes(input.key));});
test('unconfigured inventory RPC fails',()=>assert.throws(()=>owner.ctx.listDraftSessions(),/Initialize/));
test('invalid timezone blocks setup before network or Drive',()=>{assert.throws(()=>owner.ctx.initializeWorkspace({...input,timezone:'Invalid/Zone'}),/timezone/);assert.equal(owner.requests,0);assert.equal(owner.created,0);});
test('invalid model ID blocks setup',()=>assert.throws(()=>owner.ctx.initializeWorkspace({...input,model:'http://bad'}),/model ID/));
test('setup makes exactly five resources and returns no secret',()=>{const r=owner.ctx.initializeWorkspace(input);assert.equal(r.configured,true);assert.equal(owner.created,5);assert.equal(owner.data.get('GEMINI_API_KEY'),input.key);assert.ok(!JSON.stringify(r).includes(input.key));});
test('repeat setup reuses existing resources and does not replace credentials',()=>{const n=owner.requests;owner.ctx.initializeWorkspace({...input,key:'different-key-1234567890123'});assert.equal(owner.created,5);assert.equal(owner.requests,n);assert.equal(owner.data.get('GEMINI_API_KEY'),input.key);});
test('foreign signed-in account cannot invoke every public entry point',()=>{owner.setUser('other@example.test');const names=[...src.matchAll(/^function ([A-Za-z0-9]+)\(/gm)].map(m=>m[1]);for(const name of names)assert.throws(()=>owner.ctx[name](),/Access denied/,name);owner.setUser('owner@example.test');});
test('blank active account and mismatched effective account fail closed',()=>{owner.setUser('','owner@example.test');assert.throws(()=>owner.ctx.getWorkspaceStatus(),/Access denied/);owner.setUser('owner@example.test','other@example.test');assert.throws(()=>owner.ctx.getWorkspaceStatus(),/Access denied/);owner.setUser('owner@example.test');});
test('Gemini rejection creates no resources and redacts key',()=>{const m=mock();m.p.setProperty('VISUALTORY_OWNER_EMAIL','owner@example.test');m.failModel();assert.throws(()=>m.ctx.initializeWorkspace(input),e=>e.message.includes('403')&&!e.message.includes(input.key));assert.equal(m.created,0);assert.ok(!m.logs.join(' ').includes(input.key));});
test('interrupted setup reuses checkpointed resource IDs on retry',()=>{const m=mock();m.p.setProperty('VISUALTORY_OWNER_EMAIL','owner@example.test');m.interrupt();assert.throws(()=>m.ctx.initializeWorkspace(input),/interrupted/);assert.equal(m.created,2);const root=m.data.get('VT_PROJECT_FOLDER');assert.equal(m.ctx.initializeWorkspace(input).configured,true);assert.equal(m.created,5);assert.equal(m.data.get('VT_PROJECT_FOLDER'),root);});
test('manifest defaults private and execute as accessing user',()=>{assert.deepEqual(manifest.webapp,{access:'MYSELF',executeAs:'USER_ACCESSING'});assert.ok(!src.includes('ALLOWALL'));});
test('no old resource IDs or deployment URL in source',()=>{assert.doesNotMatch(src+html,/const (?:SHEET_ID|PHOTO_FOLDER|PROJECT_FOLDER)\s*=\s*['\"]|script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}|Luxo Inventory/);});
test('startup has no session list, photo recovery, or save RPC',()=>{const boot=client.slice(client.indexOf('async function boot()'),client.indexOf("$('setupRetry').onclick"));assert.match(boot,/rpc\('getWorkspaceStatus'\)/);assert.match(boot,/await freshSession\(\)/);assert.doesNotMatch(boot,/listDraftSessions|restoreSession|getDraftPhotoBatch|saveDraftSession/);const fresh=client.slice(client.indexOf('async function freshSession()'),client.indexOf('async function restoreSession'));assert.doesNotMatch(fresh,/rpc\(|flushDraft|markDirty/);});
test('client references existing element IDs',()=>{const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));for(const m of client.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.has(m[1]),m[1]);});
test('retains finalization and warning hooks',()=>{assert.match(client,/\$\('report'\)\.onclick = finalizeInventory/);assert.match(client,/rpc\('commitDraftItem'/);assert.match(client,/rpc\('createDraftReport'/);assert.match(client,/beforeunload/);assert.match(client,/\$\('confirmNewSession'\)\.onclick/);});
console.log(`${tests} checks passed. Apps Script services and Gemini were mocked; no live calls were made.`);
