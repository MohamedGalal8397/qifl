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

async function launch(dataDir, legacyFile) {
  const env = {
    ...process.env,
    DAFTAR_DATA_DIR: dataDir,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-gpu`,
    WEBVIEW2_USER_DATA_FOLDER: path.join(dataDir, '..', 'webview')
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
const hasNote = (page, title) => page.run(`db.entries.some(e=>e.title===${JSON.stringify(title)})`);

(async () => {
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
    await submitGate(page, PASSWORD, PASSWORD);
    await unlocked(page);
    check('vault created', fs.existsSync(vaultFile));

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
    await page.run(`document.querySelector('dialog[open] button').click();$('dataDialog').close()`);
    await lock(page);
    await page.run(`$('forgotPassword').click()`);
    await fillDialog(page, { code, password: PASSWORD, confirm: PASSWORD });
    await poll(() => page.run(`!!document.querySelector('dialog[open] textarea[readonly]')`), 'fresh code');
    check('recovery issues a new code', (await page.run(`document.querySelector('dialog[open] textarea[readonly]').value`)) !== code);
    await page.run(`document.querySelector('dialog[open] button').click()`);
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
    check('old data imported', await hasNote(page, 'ملاحظة عربية'));
    check('old file untouched', fs.readFileSync(legacy, 'utf8') === before);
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
