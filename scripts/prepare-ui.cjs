// Copies only the shipped UI files; nothing else in the project can reach the bundle.
const fs = require('node:fs'),
  path = require('node:path');
const root = path.resolve(__dirname, '..'),
  out = path.join(root, 'dist-ui');
const files = [
  'index.html',
  'boot.js',
  'bridge.js',
  'model.js',
  'privacy.js',
  'ui.js',
  'views-vault.js',
  'views-money.js',
  'views-system.js',
  'app.js',
  'style.css',
  'privacy.css',
  'icons/app-icon.png'
];
fs.rmSync(out, { recursive: true, force: true });
for (const f of files) {
  const target = path.join(out, f);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, f), target);
}
console.log('UI prepared:', files.length, 'files');
