// npm run dist: electron-builder, then delete the Setup exe if the build failed. Without Wine on
// Linux it leaves a 369 KB "installer" with the real name, which is a fun thing to ship by accident.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const { version } = require('../package.json');
const setupName = `POLY-ISE-Setup-${version}.exe`;
const MIN_BYTES = 50 * 1024 * 1024; // the real installer is ~135 MB

// Run electron-builder's own cli.js with this node, no shell: a shell splits "F:\Git Paths\..." at the space.
const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const res = spawnSync(process.execPath, [cli, '--win', 'nsis', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });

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
