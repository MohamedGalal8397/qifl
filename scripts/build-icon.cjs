// Renders icons/icon.svg with Chrome and packs the Windows .ico. Small sizes use a simpler drawing,
// because the detailed one turns to mush below 48px.
const { spawn } = require('node:child_process');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'src-tauri', 'icons');
const preview = process.argv[2];
const large = fs.readFileSync(path.join(root, 'icons', 'icon.svg'), 'utf8');
const small = fs.readFileSync(path.join(root, 'icons', 'icon-small.svg'), 'utf8');
const pause = ms => new Promise(r => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'daftar-icon-'));
const port = 9433;
const chrome = spawn(
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true }
);

async function connect() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) return page;
    } catch {}
    await pause(100);
  }
  throw Error('Chrome did not start');
}

function packIco(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    header[at] = size >= 256 ? 0 : size;
    header[at + 1] = size >= 256 ? 0 : size;
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(i => i.png)]);
}

(async () => {
  const target = await connect();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  let serial = 0;
  const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) {
      pending.get(m.id)(m.result);
      pending.delete(m.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise(resolve => {
      const id = ++serial;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  await send('Page.enable');
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });

  async function render(svg, size) {
    await send('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
    const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`;
    await send('Page.navigate', { url: 'data:text/html;base64,' + Buffer.from(html).toString('base64') });
    await pause(250);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size, height: size, scale: 1 } });
    return Buffer.from(shot.data, 'base64');
  }

  const images = [];
  for (const size of [16, 24, 32, 48, 64, 128, 256]) {
    images.push({ size, png: await render(size <= 32 ? small : large, size) });
  }
  fs.writeFileSync(path.join(out, 'icon.ico'), packIco(images));
  fs.writeFileSync(path.join(out, 'icon.png'), await render(large, 512));
  fs.writeFileSync(path.join(root, 'icons', 'app-icon.png'), await render(large, 128));
  if (preview) for (const { size, png } of images) fs.writeFileSync(path.join(preview, `icon-${size}.png`), png);
  ws.close();
  console.log('Icon written:', images.map(i => i.size).join(', '));
})()
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    chrome.kill();
    await pause(500);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch {}
  });
