// End-to-end test of the real app: drives the debug build over the WebView2 debugging port.
// All data goes to a temporary folder. Debug builds cannot reach the user's real notebook.
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'src-tauri', 'target', 'debug', 'daftar.exe');
const port = 9411;
const pause = ms => new Promise(r => setTimeout(r, ms));
const PASSWORD = 'first-password-1',
  NEXT_PASSWORD = 'second-password-2';
let app,
  checks = 0;

async function poll(fn, label = 'condition', tries = 150) {
  for (let i = 0; i < tries; i++) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    await pause(100);
  }
  throw Error('Timed out waiting for ' + label);
}
const check = (name, ok = true) => {
  assert.ok(ok, name);
  checks++;
};

async function connect(match) {
  const target = await poll(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    return list.find(t => t.type === 'page' && t.url.includes(match) && (match !== 'tauri.localhost' || !t.url.includes('scratchpad')));
  }, 'page ' + match);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  let serial = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const entry = pending.get(message.id);
    pending.delete(message.id);
    message.error ? entry.reject(Error(message.error.message)) : entry.resolve(message.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++serial;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const run = async expression => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails).slice(0, 500));
    return result.result.value;
  };
  return { run, send, close: () => ws.close() };
}

async function launch(dataDir, legacyFile, autoLockSeconds) {
  const env = {
    ...process.env,
    DAFTAR_DATA_DIR: dataDir,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-gpu`,
    WEBVIEW2_USER_DATA_FOLDER: path.join(dataDir, '..', 'webview'),
    DAFTAR_CLIPBOARD_SECONDS: '2',
    ...(autoLockSeconds ? { DAFTAR_AUTOLOCK_SECONDS: String(autoLockSeconds) } : {})
  };
  if (legacyFile) env.DAFTAR_LEGACY_FILE = legacyFile;
  else delete env.DAFTAR_LEGACY_FILE;
  app = spawn(exe, [], { env, stdio: 'ignore' });
  const page = await connect('tauri.localhost');
  await poll(() => page.run(`!$('unlockButton').disabled && !!$('gateHint').textContent`), 'gate');
  return page;
}

function quit() {
  if (!app) return;
  try {
    execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {}
  app = null;
}

const submitGate = (page, password, confirmPassword) =>
  page.run(`(()=>{$('password').value=${JSON.stringify(password)};
    $('confirmPassword').value=${JSON.stringify(confirmPassword ?? '')};
    $('unlockForm').requestSubmit()})()`);
const unlocked = page => poll(() => page.run(`!!db && !$('app').hidden`), 'unlock');
const lock = async page => {
  await page.run(`$('lock').click()`);
  await pause(300);
  await poll(() => page.run(`!!$('gate') && !$('gate').hidden && !db && !$('unlockButton').disabled`), 'lock');
};
const fillDialog = (page, values) =>
  page.run(`(()=>{const f=document.querySelector('dialog[open] form');
    for(const [k,v] of Object.entries(${JSON.stringify(values)}))f.elements[k].value=v;
    f.requestSubmit(f.querySelector('.primary'))})()`);
async function addNote(page, title) {
  await page.run(`(async()=>{await openEntry(null,'note');$('title').value=${JSON.stringify(title)};$('body').value='saved body';
    $('entryForm').requestSubmit($('entryForm').querySelector('.primary'))})()`);
  await poll(() => page.run(`db.entries.some(e=>e.title===${JSON.stringify(title)}) && !$('editor').open`), 'note');
}
const ackRecovery = async page => {
  await poll(() => page.run(`!!document.querySelector('[data-recovery-done]')`), 'recovery dialog');
  await page.run(`document.querySelector('[data-recovery-saved]').click();document.querySelector('[data-recovery-done]').click()`);
};
const clipboardText = () => {
  try {
    return execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw']).toString().trim();
  } catch {
    return '';
  }
};
const hasNote = (page, title) => page.run(`db.entries.some(e=>e.title===${JSON.stringify(title)})`);

(async () => {
  const clipboardBefore = clipboardText();
  process.on('exit', () => {
    if (clipboardBefore)
      try {
        execFileSync('clip', { input: clipboardBefore });
      } catch {}
  });
  assert.ok(fs.existsSync(exe), 'Run "cargo build" in src-tauri first.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'daftar-e2e-'));
  const data = path.join(base, 'data'),
    vaultFile = path.join(data, 'vault.daftar');
  try {
    let page = await launch(data);

    // First run must never create a notebook from a mistyped password.
    check('confirm field on first run', await page.run(`!$('confirmField').hidden`));
    check('no forgot password before a notebook exists', await page.run(`$('forgotPassword').hidden`));
    await submitGate(page, PASSWORD, 'different-password');
    await poll(() => page.run(`!!$('gateError').textContent`), 'mismatch error');
    check('mismatch creates nothing', !fs.existsSync(vaultFile));
    await page.run(`(()=>{$('password').value='abc';$('password').dispatchEvent(new Event('input'))})()`);
    check('weak password is flagged', (await page.run(`$('strengthMeter').dataset.level`)) === 'weak');
    await page.run(`(()=>{$('password').value='Long-Enough-Pass-2026';$('password').dispatchEvent(new Event('input'))})()`);
    check('strong password is recognized', (await page.run(`$('strengthMeter').dataset.level`)) === 'strong');
    await submitGate(page, PASSWORD, PASSWORD);
    await unlocked(page);
    check('vault created', fs.existsSync(vaultFile));

    // First run stays on the recovery code until the user confirms saving it.
    await poll(() => page.run(`!!document.querySelector('[data-recovery-done]')`), 'first-run recovery code');
    check('recovery step cannot be skipped', await page.run(`document.querySelector('[data-recovery-done]').disabled`));
    const firstCode = await page.run(`document.querySelector('dialog[open] textarea[readonly]').value`);
    check('recovery code looks right', /^[A-Z2-7]{4}(-[A-Z2-7]{4}){7}$/.test(firstCode));
    await page.run(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel',{cancelable:true}))`);
    await ackRecovery(page);

    // The strict content policy is really active.
    check(
      'inline script is blocked',
      await page.run(`(()=>{const s=document.createElement('script');s.textContent='window.__csp=1';document.head.append(s);return window.__csp===undefined})()`)
    );
    check('page has no vault key', await page.run(`typeof key === 'undefined' && typeof crypto.subtle.deriveKey === 'function'`));

    await addNote(page, 'Private title');
    await page.run(`commitQueue`);
    const disk = fs.readFileSync(vaultFile, 'utf8');
    check('file is encrypted', !disk.includes('Private title') && !disk.includes('saved body'));
    check('file is the v2 format', JSON.parse(disk).version === 2);

    await lock(page);
    check('locked notebook clears memory', await page.run(`db === null`));
    await submitGate(page, 'wrong-password-1');
    await poll(() => page.run(`!!$('gateError').textContent`), 'wrong password');
    await pause(700);
    await submitGate(page, PASSWORD);
    await unlocked(page);
    check('data survives lock', await hasNote(page, 'Private title'));

    // The privacy bar must never cover the header, even when it comes on by itself.
    await page.run(`pagePrivacy.setMode('SELECTIVE_BLUR')`);
    await pause(200);
    const covered = `(()=>{const bar=$('privacyToolbar').getBoundingClientRect();return [...document.querySelectorAll('.header-actions button')].some(b=>{const r=b.getBoundingClientRect();return r.left<bar.right&&r.right>bar.left&&r.top<bar.bottom&&r.bottom>bar.top})})()`;
    check('privacy bar starts collapsed', await page.run(`$('privacyPanel').hidden`));
    check('collapsed privacy bar covers no header button', !(await page.run(covered)));
    await page.run(`$('privacyButton').click()`);
    await pause(200);
    check('privacy button expands the bar', await page.run(`!$('privacyPanel').hidden`));
    check('expanded privacy bar covers no header button', !(await page.run(covered)));
    await page.run(`pagePrivacy.disable()`);
    check('language button is reachable', await page.run(`document.querySelector('.header-actions .language-toggle').offsetParent!==null`));
    check('security comes first in settings', await page.run(`(()=>{const c=$('changePassword').compareDocumentPosition($('importText'));return !!(c & Node.DOCUMENT_POSITION_FOLLOWING)})()`));

    // Mohamed's requirement: changing the password keeps everything readable.
    await page.run(`$('settings').click();$('changePassword').click()`);
    await fillDialog(page, { current: PASSWORD, next: NEXT_PASSWORD, confirm: NEXT_PASSWORD });
    await poll(() => page.run(`!document.querySelector('dialog[open] form')`), 'password change');
    await page.run(`$('dataDialog').close()`);
    await lock(page);
    await submitGate(page, PASSWORD);
    await poll(() => page.run(`!!$('gateError').textContent`), 'old password refused');
    await pause(1000);
    await submitGate(page, NEXT_PASSWORD);
    await unlocked(page);
    check('new password opens the notebook', true);
    check('data readable after password change', await page.run(`db.entries.find(e=>e.title==='Private title').body==='saved body'`));

    // Recovery code, then a forgotten password.
    await page.run(`$('settings').click();$('recoverySettings').click()`);
    await fillDialog(page, { password: NEXT_PASSWORD });
    await poll(() => page.run(`!!document.querySelector('dialog[open] textarea[readonly]')`), 'recovery code');
    const code = await page.run(`document.querySelector('dialog[open] textarea[readonly]').value`);
    await ackRecovery(page);
    await page.run(`$('dataDialog').close()`);
    await lock(page);
    await page.run(`$('forgotPassword').click()`);
    await fillDialog(page, { code, password: PASSWORD, confirm: PASSWORD });
    await poll(() => page.run(`!!document.querySelector('dialog[open] textarea[readonly]')`), 'fresh code');
    check('recovery issues a new code', (await page.run(`document.querySelector('dialog[open] textarea[readonly]').value`)) !== code);
    await ackRecovery(page);
    await pause(600);
    await poll(() => page.run(`!$('unlockButton').disabled`), 'reload after recovery');
    await submitGate(page, PASSWORD);
    await unlocked(page);
    check('data readable after recovery', await hasNote(page, 'Private title'));

    // A draft typed just before locking must be saved first.
    await page.run(`view='scratchpad';render();newScratch()`);
    const scratch = await connect('scratchpad.html');
    await poll(() => scratch.run(`!document.querySelector('[data-scratch=body]').disabled`), 'scratch editor');
    await scratch.run(`(()=>{const b=document.querySelector('[data-scratch=body]');b.value='typed right before lock';b.dispatchEvent(new Event('input'))})()`);
    await page.run(`$('lock').click()`);
    await pause(400);
    await poll(() => page.run(`!$('gate').hidden && !db && !$('unlockButton').disabled`), 'lock with open scratchpad');
    await submitGate(page, PASSWORD);
    await unlocked(page);
    check('draft saved by lock', await page.run(`db.scratchpads.some(e=>e.body==='typed right before lock')`));
    check('scratchpad closed by lock', !(await (await fetch(`http://127.0.0.1:${port}/json`)).json()).some(t => t.url.includes('scratchpad.html')));

    // Production credentials stay out of the UI until the password is confirmed.
    await page.run(`(async()=>{view='credential';render();await openEntry(null,'credential');$('title').value='Prod DB';$('environment').value='Production';$('secret').value='hunter2';
      $('entryForm').requestSubmit($('entryForm').querySelector('.primary'))})()`);
    await poll(() => page.run(`db.entries.some(e=>e.title==='Prod DB'&&e.lockedProduction)`), 'masked production');
    check('production secret hidden from the UI', !(await page.run(`JSON.stringify(db)`)).includes('hunter2'));
    await page.run(`openEntry(db.entries.find(e=>e.title==='Prod DB').id)`);
    await fillDialog(page, { password: PASSWORD });
    await poll(() => page.run(`$('editor').open && $('secret').value==='hunter2'`), 'revealed production');
    await page.run(`$('editor').close()`);

    // A saved password can be seen, copied, and leaves the clipboard on its own.
    await page.run(`(async()=>{view='credential';render();await openEntry(null,'credential');$('title').value='Daily mail';$('username').value='me';$('environment').value='Personal';$('generateSecret').click()})()`);
    await poll(() => page.run(`$('secret').value.length===20`), 'generated password').catch(async error => {
      console.error(await page.run(`JSON.stringify({db:!!db,gate:!$('gate').hidden,editor:$('editor').open,kind:$('kind').value,len:$('secret').value.length,type:$('secret').type,toast:$('toast').textContent,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id||d.textContent.slice(0,40))})`));
      throw error;
    });
    check('generated password is shown', (await page.run(`$('secret').type`)) === 'text');
    const generated = await page.run(`$('secret').value`);
    await page.run(`$('revealSecret').click()`);
    check('password can be hidden again', (await page.run(`$('secret').type`)) === 'password');
    await page.run(`$('entryForm').requestSubmit($('entryForm').querySelector('.primary'))`);
    await poll(() => page.run(`db.entries.some(e=>e.title==='Daily mail') && !$('editor').open`), 'saved credential');
    await page.run(`document.querySelector('[data-copy]').click()`);
    await poll(() => clipboardText() === generated, 'password on the clipboard', 20);
    check('card copies the password');
    await poll(() => clipboardText() !== generated, 'clipboard cleared', 40);
    check('clipboard clears itself');

    // Screen review fixes.
    await page.run(`window.confirm=()=>true;(async()=>{const now=new Date().toISOString(),day=o=>{const x=new Date();x.setDate(x.getDate()+o);return localDate(x)};const E=o=>({body:'',environment:'Personal',url:'',username:'',secret:'',date:'',favorite:false,done:false,updated:now,...o});await commit(()=>{
      db.entries.push(E({id:'m-soon',kind:'meeting',title:'Soon',url:'https://example.com/a',environment:'',meetingFrequency:'ONCE',meetingTime:'23:59',meetingDate:day(1),date:day(1)+'T23:59',meetingStatus:'PROCESSING'}),E({id:'m-old',kind:'meeting',title:'Old',environment:'',meetingFrequency:'ONCE',meetingTime:'09:00',meetingDate:day(-9),date:day(-9)+'T09:00',meetingStatus:'PROCESSING'}));
      db.entries.push(E({id:'t-late',kind:'note',noteType:'task',title:'Late task',date:day(-3)+'T10:00'}),E({id:'t-later',kind:'note',noteType:'task',title:'Later task',date:day(4)+'T10:00'}),E({id:'q1',kind:'note',noteType:'query',title:'Query one',body:'select 1 from dual'}));
      db.expenses.push({id:'rent',title:'Rent',amount:100,currency:'EGP',due:day(-65),repeat:'monthly',category:'Home',note:'',paid:{}});
      db.deployments.push({id:'dep1',moduleName:'api',environment:'Staging',branchName:'main',deploymentDate:day(0),deploymentTime:'',status:'FAILED',version:'',commitHash:'',deployer:'',notes:'',createdAt:now,updatedAt:now});
    })})()`);
    await page.run(`view='expenses';render()`);
    check('overdue reaches past months', (await page.run(`overdueOccurrences().filter(o=>o.id==='rent').length`)) >= 2);
    check('older overdue installments are listed', await page.run(`$('list').innerText.includes('Rent') && !!document.querySelector('.overdue-bar')`));
    await page.run(`(async()=>{openExpense('rent');$('endDate').value=localDate();$('expenseForm').requestSubmit($('expenseForm').querySelector('.primary'))})()`);
    await poll(() => page.run(`!!db.expenses.find(e=>e.id==='rent').endDate && !$('expenseEditor').open`), 'end date');
    const next = `(()=>{const d=new Date();d.setMonth(d.getMonth()+2);return localDate(d).slice(0,7)})()`;
    check('ended expense stops repeating', (await page.run(`occurrences(db.expenses.filter(e=>e.id==='rent'),'month',${next}).length`)) === 0);
    await page.run(`document.querySelector('[data-action=payAllOverdue]').click()`);
    await poll(() => page.run(`overdueOccurrences().length===0`), 'pay all overdue');
    check('paying all clears overdue');

    await page.run(`view='meeting';render()`);
    check('next meeting sorts first', (await page.run(`document.querySelector('#list h3').textContent`)) === 'Soon');
    const lines = await page.run(`$('list').innerText`);
    check('missed meeting says so', lines.includes('فات موعده') && !lines.includes('PROCESSING'));
    check('no empty environment badge', await page.run(`![...document.querySelectorAll('#list .badge')].some(b=>!b.textContent.trim())`));
    check('join button is labelled', lines.includes('انضم'));

    await page.run(`view='task';render()`);
    check('tasks have their own section', (await page.run(`document.querySelector('#list h3').textContent`)) === 'Late task');
    check('late task is marked', (await page.run(`document.querySelector('#list .card').innerText`)).includes('متأخرة'));

    await page.run(`view='note';$('noteFolderFilter').value='';render();$('noteFolderNew').click()`);
    await fillDialog(page, { title: 'Work' });
    await poll(() => page.run(`db.noteFolders.some(f=>f.title==='Work')`), 'note folder');
    await page.run(`(async()=>{await commit(()=>{db.entries.find(e=>e.id==='q1').folderId=db.noteFolders.find(f=>f.title==='Work').id});view='note';render();$('noteFolderFilter').value=db.noteFolders.find(f=>f.title==='Work').id;render()})()`);
    check('folder filter works', (await page.run(`document.querySelectorAll('#list .card').length`)) === 1);
    check('query is shown as code', await page.run(`getComputedStyle(document.querySelector('#list .preview')).fontFamily.includes('Consolas')`));
    await page.run(`document.querySelector('[data-copy-text]').click()`);
    await poll(() => clipboardText() === 'select 1 from dual', 'query copied', 20);
    check('query copies');
    await page.run(`$('noteFolderDelete').click()`);
    await poll(() => page.run(`!db.noteFolders.some(f=>f.title==='Work')`), 'folder delete');
    check('deleting a folder keeps its notes', await page.run(`db.entries.some(e=>e.id==='q1')`));

    // A field hidden by changing the section can no longer block saving or keep a password.
    await page.run(`(async()=>{view='all';render();await openEntry(null,'link');$('title').value='Was a link';$('url').value='not a url';$('kind').value='note';$('kind').dispatchEvent(new Event('change'));$('entryForm').requestSubmit($('entryForm').querySelector('.primary'))})()`);
    await poll(() => page.run(`db.entries.some(e=>e.title==='Was a link') && !$('editor').open`), 'save with hidden url');
    check('hidden url is not saved', (await page.run(`db.entries.find(e=>e.title==='Was a link').url`)) === '');
    await page.run(`(async()=>{await openEntry(db.entries.find(e=>e.title==='Daily mail').id);$('kind').value='note';$('kind').dispatchEvent(new Event('change'));$('entryForm').requestSubmit($('entryForm').querySelector('.primary'))})()`);
    await poll(() => page.run(`db.entries.find(e=>e.title==='Daily mail').kind==='note' && !$('editor').open`), 'credential changed to note');
    check('password does not survive leaving accounts', (await page.run(`db.entries.find(e=>e.title==='Daily mail').secret`)) === '');

    // Production delete asks for the password.
    await page.run(`view='credential';render();document.querySelector('[data-id="'+db.entries.find(e=>e.title==='Prod DB').id+'"].danger').click()`);
    await poll(() => page.run(`!!document.querySelector('dialog[open] form input[name=password]')`), 'delete re-auth');
    check('production is not deleted yet', await page.run(`db.entries.some(e=>e.title==='Prod DB')`));
    await fillDialog(page, { password: PASSWORD });
    await poll(() => page.run(`!db.entries.some(e=>e.title==='Prod DB')`), 'production delete');
    check('production delete needs the password');

    // Deployments and audit read as plain language.
    await page.run(`view='deployments';render()`);
    const deployText = await page.run(`$('featurePanel').innerText`);
    check('deployment status is translated', deployText.includes('فشل') && !deployText.includes('FAILED'));
    check('no dangling separators', !deployText.includes('·  ·') && !/main ·\s*$/m.test(deployText));
    await page.run(`document.querySelector('[data-feature=deployment-clone]').click()`);
    await pause(150);
    check('repeat copies the last deployment', (await page.run(`document.querySelector('dialog[open] form').elements.moduleName.value`)) === 'api');
    await page.run(`document.querySelector('dialog[open] [data-cancel]').click()`);
    await page.run(`deploymentFilters.search='api';document.querySelector('[data-view=audit]').click()`);
    await pause(200);
    const auditText = await page.run(`$('featurePanel').innerText`);
    check('searches do not leak between sections', (await page.run(`$('featureSearch').value`)) === '');
    check('audit has no raw JSON', !auditText.includes('{"') && !auditText.includes('sensitiveFields'));
    check('audit names the item', auditText.includes('Query one'));

    // Overview is the working day.
    await page.run(`document.querySelector('[data-view=all]').click()`);
    await pause(150);
    const todayText = await page.run(`$('todayPanel').innerText`);
    check('today shows the next meeting', todayText.includes('Soon') && todayText.includes('انضم'));
    check('today shows open tasks', todayText.includes('Later task') || todayText.includes('Late task'));
    await page.run(`pagePrivacy.setMode('REVERSE_REVEAL')`);
    await pause(150);
    check('reverse reveal explains itself', await page.run(`!$('privacyPanel').hidden`));
    await page.run(`pagePrivacy.disable()`);

    // Ctrl+K reaches anything.
    await page.run(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))`);
    await poll(() => page.run(`$('palette').open`), 'palette');
    await page.run(`(()=>{const i=$('paletteInput');i.value='postgres';i.dispatchEvent(new Event('input'))})()`);
    await page.run(`0`);
    check('palette finds across sections', (await page.run(`$('paletteList').innerText`)).length > 0);
    await page.run(`(()=>{const i=$('paletteInput');i.value='عمليات النشر';i.dispatchEvent(new Event('input'))})()`);
    await page.run(`$('palette').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
    await poll(() => page.run(`view==='deployments' && !$('palette').open`), 'palette navigation');
    check('palette opens a section');

    // The windows stay inside the app.
    await page.run(`(()=>{location.href='https://example.com/'})()`);
    await pause(500);
    check('navigation away is refused', (await page.run(`location.host`)) === 'tauri.localhost');
    check(
      'network requests are refused',
      await page.run(`fetch('https://example.com/').then(()=>false,()=>true)`)
    );
    await page.run(`view='scratchpad';render();openScratchWindow()`);
    const limited = await connect('scratchpad.html');
    await poll(() => limited.run(`!!document.querySelector('[data-scratch=body]')`), 'scratchpad');
    check('scratchpad follows the app language', (await limited.run(`document.documentElement.dir`)) === 'rtl');
    check('scratchpad toolbar is translated', (await limited.run(`document.querySelector('.notepad-toolbar').innerText`)).includes('جديد'));
    check(
      'scratchpad window cannot read the notebook',
      (await limited.run(`window.__TAURI__.core.invoke('read').then(()=>'',e=>String(e))`)) === 'forbidden'
    );
    limited.close();

    await page.run(`document.querySelector('.language-toggle').click()`);
    check('language switches direction', (await page.run(`document.documentElement.dir`)) === 'ltr');
    await page.run(`document.querySelector('.language-toggle').click()`);
    page.close();
    quit();
    await pause(800);

    // A notebook from the old app imports, and its file stays untouched.
    const fixture = path.join(root, 'src-tauri', 'core', 'tests', 'fixtures', 'v1-vault.json');
    const oldDir = path.join(base, 'old');
    fs.mkdirSync(oldDir);
    const legacy = path.join(oldDir, 'vault.json');
    fs.copyFileSync(fixture, legacy);
    const before = fs.readFileSync(legacy, 'utf8');
    page = await launch(path.join(base, 'data2'), legacy);
    check('old notebook is offered', await page.run(`gateMode==='legacy' && !$('startFresh').hidden`));
    await submitGate(page, 'fixture-password');
    await unlocked(page);
    await ackRecovery(page);
    check('old data imported', await hasNote(page, 'ملاحظة عربية'));
    check('old file untouched', fs.readFileSync(legacy, 'utf8') === before);
    page.close();
    quit();
    await pause(800);

    // Left alone, the app locks itself, and using it holds that off.
    page = await launch(path.join(base, 'data3'), null, 12);
    await submitGate(page, PASSWORD, PASSWORD);
    await unlocked(page);
    await ackRecovery(page);

    // Closing keeps Daftar in the tray, and the global shortcut brings it back ready to type.
    execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${app.pid}).CloseMainWindow()`], { stdio: 'ignore' });
    await pause(500);
    check('closing the window keeps the app running', (await page.run(`!!db`)) === true);
    execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms;[System.Windows.Forms.SendKeys]::SendWait('^%d')`], { stdio: 'ignore' });
    const capture = await connect('scratchpad.html');
    await poll(() => capture.run(`!!document.querySelector('[data-scratch=body]') && !document.querySelector('[data-scratch=body]').disabled`), 'quick capture');
    check('global shortcut opens a new note');
    capture.close();
    await page.run(`window.__TAURI__.core.invoke('touch')`);
    await page.run(`(async()=>{await openEntry(null,'note');$('title').value='Typed before lock'})()`);
    await poll(() => page.run(`!db && !$('gate').hidden`), 'auto-lock with open form', 350);
    await poll(() => page.run(`!$('unlockButton').disabled`), 'gate ready');
    await submitGate(page, PASSWORD);
    await unlocked(page);
    await poll(() => page.run(`$('editor').open && $('title').value==='Typed before lock'`), 'restored draft');
    check('auto-lock keeps an open form');
    await page.run(`$('editor').close()`);
    await pause(300);
    check('restored draft leaves the notebook', await page.run(`!db.formDraft`));
    for (let i = 0; i < 15; i++) {
      await page.run(`window.__TAURI__.core.invoke('touch')`);
      await pause(1000);
    }
    check('using the app holds off auto-lock', await page.run(`!!db`));
    await poll(() => page.run(`!db && !$('gate').hidden`), 'auto-lock', 150);
    check('idle app locks itself');
    page.close();
    quit();
    console.log(`PASS: ${checks} end-to-end checks on the real app`);
  } finally {
    quit();
    await pause(600);
    try {
      fs.rmSync(base, { recursive: true, force: true });
    } catch {}
  }
})().catch(error => {
  console.error(error.message);
  quit();
  process.exitCode = 1;
});
