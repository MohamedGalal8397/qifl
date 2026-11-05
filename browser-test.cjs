const {spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'daftar-test-'));
const fixtures=path.join(profile,'fixtures');fs.mkdirSync(fixtures);
for(const name of ['accounts.txt','credentials.txt','keys.txt','query.txt','orders.txt','notes.txt','meetings.txt'])fs.writeFileSync(path.join(fixtures,name),'Disposable browser fixture '+name);
const pause=ms=>new Promise(r=>setTimeout(r,ms));let server,browser,ws;
async function poll(fn){for(let i=0;i<30;i++){try{const r=await fn();if(r)return r}catch{}await pause(100)}throw Error('Timed out')}
(async()=>{
 server=spawn('python',['server.py'],{cwd:__dirname,windowsHide:true,stdio:'ignore',env:{...process.env,DAFTAR_TEST_MODE:'1',DAFTAR_TEST_PORT:'8876',DAFTAR_TEST_WORKSPACE:fixtures}});
 await poll(async()=>{const s=await(await fetch('http://127.0.0.1:8876')).text();return s.includes('workspace-import-token')});
 assert.equal((await fetch('http://127.0.0.1:8876/api/workspace-files')).status,403);
 browser=spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',['--headless=new','--disable-gpu','--no-first-run','--remote-debugging-port=9336',`--user-data-dir=${profile}`,'about:blank'],{windowsHide:true,stdio:'ignore'});
 console.log('Checking browser connection');
 const tab=await poll(async()=>{const tabs=await(await fetch('http://127.0.0.1:9336/json',{signal:AbortSignal.timeout(300)})).json();return tabs.find(t=>t.type==='page')});
 ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let serial=0;const pending=new Map();
 ws.onmessage=event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 async function evaluate(expression){const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(result.exceptionDetails)throw Error('Browser script failed: '+(result.exceptionDetails.exception?.description||result.exceptionDetails.text));return result.result.value}
 await send('Page.navigate',{url:'http://127.0.0.1:8876'});await poll(()=>evaluate('typeof importWorkspace === "function"'));
 await evaluate("document.querySelector('.language-toggle').click()");await pause(100);
 assert.equal(await evaluate('document.documentElement.lang'),'en');
 assert.equal(await evaluate('document.documentElement.dir'),'ltr');
 await evaluate("document.getElementById('password').value='disposable-test-password';document.getElementById('unlockForm').requestSubmit()");
 await poll(()=>evaluate('db && db.entries.length === 7 && saving === 0'));
 assert.equal(await evaluate('db.entries.filter(e=>e.kind==="credential").length'),3);
 assert.equal(await evaluate('db.entries.filter(e=>e.kind==="meeting").length'),1);
 assert.equal(await evaluate('db.entries.filter(e=>e.kind==="note"&&e.noteType==="query").length'),1);
 assert.equal(await evaluate('db.importedSources.length'),7);
 assert.equal(await evaluate('JSON.parse(localStorage.getItem(STORAGE)).version'),1);
 // Compare imported text with the local endpoint without returning secret contents to the runner.
 assert.equal(await evaluate("(async()=>{const token=document.querySelector('meta[name=workspace-import-token]').content;const files=await(await fetch('/api/workspace-files',{headers:{'X-Daftar-Import':token}})).json();return files.every(f=>db.entries.some(e=>e.sourceId===f.sourceId&&e.body===f.body))})()"),true);
 await evaluate('importWorkspace(true)');assert.equal(await evaluate('db.entries.length'),7);
 await evaluate("view='note';render();document.getElementById('noteTypeFilter').value='query';render()");
 assert.equal(await evaluate("document.querySelectorAll('#list .card').length"),1);
 assert.equal(await evaluate("document.querySelectorAll('[data-view=query],[data-view=task],#kind option[value=query],#kind option[value=task]').length"),0);
 await evaluate("document.getElementById('noteTypeFilter').value='other';render()");
 assert.equal(await evaluate("document.querySelectorAll('#list .card').length"),2);
 await evaluate("view='all';render()");
 const untranslated=await evaluate("(()=>{const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),out=[];let n;while(n=w.nextNode()){if(!n.parentElement.closest('script,style,textarea,[data-user-content],.language-toggle')&&/[\\u0600-\\u06ff]/.test(n.nodeValue))out.push(n.nodeValue.trim())}return out.filter(Boolean)})()");
 assert.equal(untranslated.length,0,'Untranslated interface text: '+untranslated.join(' | '));
 await evaluate("openEntry(db.entries[0].id);document.getElementById('title').value='Unsaved draft';document.querySelector('.language-toggle').click()");await pause(100);
 assert.equal(await evaluate("document.getElementById('title').value"),'Unsaved draft');
 assert.equal(await evaluate('document.documentElement.dir'),'rtl');
 await evaluate("document.querySelector('.language-toggle').click();document.getElementById('editor').close();openExpense()");await pause(100);
 assert.equal(await evaluate("document.getElementById('category').value"),'منزل وفواتير');
 assert.equal(await evaluate("document.getElementById('category').selectedOptions[0].textContent"),'Home & bills');
 await send('Page.reload');await poll(()=>evaluate('typeof importWorkspace === "function" && document.getElementById("password")'));
 assert.equal(await evaluate('document.documentElement.lang'),'en');
 await evaluate("document.getElementById('password').value='disposable-test-password';document.getElementById('unlockForm').requestSubmit()");await poll(()=>evaluate('db && db.entries.length === 7 && saving === 0'));
 console.log('PASS: English/Arabic, RTL/LTR, translation coverage, unsaved draft preservation, stable category values, seven complete imports, duplicate prevention, encrypted persistence, reload, endpoint access control');
 await evaluate("view='deployments';render();$('add').click()");assert.equal(await evaluate("document.querySelector('dialog[open] form').checkValidity()"),false);
 await evaluate("(()=>{const f=document.querySelector('dialog[open] form');f.elements.moduleName.value='Test Module';f.elements.branchName.value='release/test';f.elements.environment.value='Staging';f.requestSubmit(f.querySelector('.primary'))})()");await poll(()=>evaluate("db.deployments.length===1 && !document.querySelector('dialog[open]')"));
 await evaluate("document.querySelector('[data-feature=deployment-edit]').click();window.fixtureSave=save;save=async()=>{throw Error('Simulated storage failure')};const f=document.querySelector('dialog[open] form');f.elements.branchName.value='release/updated';f.requestSubmit(f.querySelector('.primary'))");await poll(()=>evaluate("!!document.querySelector('dialog[open] .form-error').textContent"));assert.equal(await evaluate('db.deployments[0].branchName'),'release/test');assert.equal(await evaluate("document.querySelector('dialog[open] input[name=branchName]').value"),'release/updated');
 await evaluate("save=window.fixtureSave;document.querySelector('dialog[open] form').requestSubmit(document.querySelector('dialog[open] .primary'))");await poll(()=>evaluate("db.deployments[0].branchName==='release/updated' && !document.querySelector('dialog[open]')"));assert.equal(await evaluate('db.deployments.length'),1);
 for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,568],[844,390]]){
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
  for(const section of ['all','meeting','credential','note','expenses','spending','deployments','audit']){await evaluate(`view=${JSON.stringify(section)};render()`);assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),`Horizontal overflow: ${section} at ${width}`)}
  await evaluate('deploymentEditor(db.deployments[0].id)');assert.ok(await evaluate("(()=>{const r=document.querySelector('dialog[open]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.height<=innerHeight})()"),`Dialog overflow at ${width}`);await evaluate("document.querySelector('dialog[open]').close()");
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1000,height:800,deviceScaleFactor:1,mobile:false});
 await evaluate("view='all';render();pagePrivacy.setMode('SELECTIVE_BLUR');document.getElementById('privacySelect').click()");
 await send('Input.dispatchMouseEvent',{type:'mousePressed',x:100,y:300,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:300,y:450,button:'left',buttons:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:300,y:450,button:'left',clickCount:1});assert.equal(await evaluate('pagePrivacy.regions.length'),1);
 const x=await evaluate('pagePrivacy.regions[0].x');await evaluate("document.querySelector('[data-region]').focus();document.querySelector('[data-region]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");assert.ok(await evaluate('pagePrivacy.regions[0].x')>x);
 await evaluate("pagePrivacy.setMode('REVERSE_REVEAL');pagePrivacy.addRegion({x:150,y:300,w:250,h:150})");assert.equal(await evaluate('pagePrivacy.regions.length'),1);await evaluate('window.dispatchEvent(new Event("resize"))');assert.equal(await evaluate('pagePrivacy.regions.length'),0);assert.equal(await evaluate("document.querySelectorAll('.privacy-mask').length"),1);
 await evaluate("document.getElementById('privacyDefault').value='REVERSE_REVEAL';document.getElementById('privacyDefault').dispatchEvent(new Event('change'))");await poll(()=>evaluate("db.settings.defaultPrivacyMode==='REVERSE_REVEAL'&&!saving"));await evaluate('pagePrivacy.disable()');
 const manifest=await(await fetch('http://127.0.0.1:8876/manifest.webmanifest')).json();assert.equal(manifest.display,'standalone');assert.equal(manifest.icons.length,2);for(const icon of manifest.icons)assert.equal((await fetch('http://127.0.0.1:8876/'+icon.src)).status,200);
 await evaluate("(()=>{const e=new Event('beforeinstallprompt');e.prompt=async()=>{window.installPromptCalled=true};e.userChoice=Promise.resolve({outcome:'accepted'});window.dispatchEvent(e);document.getElementById('installApp').click()})()");assert.equal(await evaluate('window.installPromptCalled'),true);assert.equal(await evaluate("document.getElementById('installApp').hidden"),false);await evaluate("window.dispatchEvent(new Event('appinstalled'))");assert.equal(await evaluate("document.getElementById('installApp').hidden"),true);
 await evaluate("window.realOpen=window.open;window.open=()=>null;openScratchWindow()");assert.ok(await evaluate("document.querySelector('dialog[open]').textContent.includes('Popup blocked')"));await evaluate("document.querySelector('dialog[open] .primary').click();window.open=window.realOpen");await poll(()=>evaluate("!!document.querySelector('#inlineScratch [data-scratch=body]')"));assert.equal(await evaluate("document.body.classList.contains('scratch-inline')"),true);await evaluate("document.querySelector('#inlineScratch [data-scratch=new]').click()");await poll(()=>evaluate("!document.querySelector('#inlineScratch [data-scratch=body]').disabled"));await evaluate("const body=document.querySelector('#inlineScratch [data-scratch=body]');body.value='Window draft';body.dispatchEvent(new Event('input'))");await poll(()=>evaluate("db.scratchpads.some(e=>e.body==='Window draft')&&!saving"));
 await evaluate("document.querySelector('#inlineScratch [data-scratch=main]').click()");await poll(()=>evaluate("!document.body.classList.contains('scratch-inline')"));await evaluate('openScratchWindow()');
 const scratchTab=await poll(async()=>{const tabs=await(await fetch('http://127.0.0.1:9336/json')).json();return tabs.find(t=>t.url.includes('scratchpad.html'))});
 const childWS=new WebSocket(scratchTab.webSocketDebuggerUrl);await new Promise(r=>childWS.onopen=r);let childSerial=0;const childPending=new Map();childWS.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=childPending.get(m.id);childPending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};const childSend=(method,params={})=>new Promise((resolve,reject)=>{const id=++childSerial;childPending.set(id,{resolve,reject});childWS.send(JSON.stringify({id,method,params}))});const childEval=async expression=>{const r=await childSend('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||'Scratchpad script failed');return r.result.value};
 await poll(()=>childEval('!!window.scratchWorkspace'));assert.equal(await childEval("document.querySelector('[data-scratch=body]').value"),'Window draft');assert.equal(await childEval('pagePrivacy.mode'),'REVERSE_REVEAL');await childEval('pagePrivacy.disable()');await childEval("const body=document.querySelector('[data-scratch=body]');body.value='Window draft saved';body.dispatchEvent(new Event('input'))");await poll(()=>evaluate("db.scratchpads.some(e=>e.body==='Window draft saved')"));await childSend('Page.reload');await poll(()=>childEval("window.scratchWorkspace && document.querySelector('[data-scratch=body]').value==='Window draft saved'"));assert.equal(await evaluate('db!==null'),true);await childSend('Page.close');childWS.close();
 console.log('PASS: deployment create/update and visible failure/retry, six viewport sizes, privacy selection/movement/reverse/default, PWA manifest/prompt lifecycle, blocked-popup fallback, separate Scratchpad window/autosave/reload');
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(async()=>{ws?.close();browser?.kill();server?.kill();await pause(700);if(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith('daftar-test-'))try{fs.rmSync(profile,{recursive:true,force:true})}catch{}});


