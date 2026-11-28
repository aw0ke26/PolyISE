// npm run dist: build the Windows installer with electron-builder, then make sure a failed or
// partial build never leaves a POLY-ISE-Setup-*.exe that looks shippable (M19). On Linux the
// NSIS step needs Wine; without it electron-builder can leave a small stub with the real name.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const { version } = require('../package.json');
const setupName = `POLY-ISE-Setup-${version}.exe`;
const MIN_BYTES = 50 * 1024 * 1024; // the real installer is ~135 MB

const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');
const res = spawnSync(bin, ['--win', 'nsis', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

const setup = path.join(dist, setupName);
const size = fs.existsSync(setup) ? fs.statSync(setup).size : 0;
if (res.status !== 0 || size < MIN_BYTES) {
  for (const f of fs.existsSync(dist) ? fs.readdirSync(dist) : []) {
    if (/^POLY-ISE-Setup-.*\.exe$/.test(f)) fs.rmSync(path.join(dist, f), { force: true });
  }
  console.error(`\nBuild failed (exit ${res.status}, installer ${size} bytes). Removed any partial ${setupName}.` +
    (process.platform !== 'win32' ? '\nBuilding the NSIS installer outside Windows needs Wine.' : ''));
  process.exit(1);
}
console.log(`\nInstaller: ${setup} (${(size / 1048576).toFixed(1)} MB)`);
