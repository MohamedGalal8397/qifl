// S4.10: checks the dependencies for known vulnerabilities. Needs the network, so it is not part
// of `npm test`. cargo-audit is optional: install it with `cargo install cargo-audit`.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

let failed = run('npm', ['audit', '--audit-level=high'], root).status !== 0;
const hasCargoAudit = run('cargo', ['audit', '--version'], root).status === 0;
if (hasCargoAudit) failed = run('cargo', ['audit'], path.join(root, 'src-tauri')).status !== 0 || failed;
else console.log('cargo-audit is not installed; skipped the Rust check (cargo install cargo-audit).');
process.exit(failed ? 1 : 0);
