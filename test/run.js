// npm test: JSON files, JS syntax and the safety rules. No Windows, network or Electron needed.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const Module = require('module');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
let failed = 0, passed = 0;
const queue = [];
function test(name, fn) { queue.push({ name, fn }); }
async function runQueue() {
  for (const { name, fn } of queue.splice(0)) {
    try { await fn(); passed++; console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
  }
}

// electron isn't available under plain node; give the main-process modules a stand-in.
const tmpStore = fs.mkdtempSync(path.join(require('os').tmpdir(), 'polyise-test-'));
const realLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: false, getPath: () => tmpStore } };
  return realLoad.call(this, req, ...rest);
};

console.log('JSON files');
const json = (f) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
for (const f of fs.readdirSync(path.join(root, 'languages'))) {
  test(`languages/${f}`, () => {
    const p = json(`languages/${f}`);
    for (const k of ['id', 'name', 'extensions']) assert.ok(p[k], `missing ${k}`);
    assert.match(p.id, /^[a-z0-9-]+$/);
    if (p.library) assert.ok(fs.existsSync(path.join(root, p.library)), `library ${p.library} missing`);
  });
}
for (const f of fs.readdirSync(path.join(root, 'library'))) {
  test(`library/${f}`, () => {
    const items = json(`library/${f}`);
    assert.ok(Array.isArray(items) && items.length > 0);
    for (const i of items) for (const k of ['name', 'desc', 'cat', 'snippet']) assert.ok(typeof i[k] === 'string' && i[k], `${i.name}: missing ${k}`);
    const names = items.map((i) => i.name);
    assert.strictEqual(new Set(names).size, names.length, 'duplicate names');
  });
}
test('catalog/catalog.json', () => {
  const c = json('catalog/catalog.json');
  for (const kind of ['servers', 'runtimes']) {
    for (const [id, e] of Object.entries(c[kind])) {
      assert.match(id, /^[a-z0-9-]+$/, `bad id ${id}`);
      assert.ok(['zip', 'sfx', 'npm', 'go', 'external'].includes(e.type), `${id}: type ${e.type}`);
      assert.ok(!('trust' in e), `${id}: "trust" is no longer used; unhashed files need user approval`);
      if (e.type === 'go') assert.match(e.package, /@v\d+\.\d+\.\d+$/, `${id}: Go package must be pinned`);
      if (e.type === 'npm') for (const p of e.packages) assert.match(p, /@\d+\.\d+\.\d+$/, `${id}: npm package must be pinned`);
    }
  }
});

(async () => {
await runQueue();
console.log('JavaScript syntax');
const jsFiles = ['main.js', 'preload.js', ...['src/main', 'renderer', 'test'].flatMap((d) =>
  fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`)), 'scripts/dist.js'];
for (const f of jsFiles) test(f, () => execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' }));

await runQueue();
console.log('Safety rules');
const { isInside, tabId, safeId } = require('../src/main/safety');
test('isInside rejects siblings, parents and the folder itself', () => {
  const s = path.join(tmpStore, 'scratch');
  assert.ok(isInside(s, path.join(s, 'a.ps1')));
  assert.ok(!isInside(s, s));
  assert.ok(!isInside(s, s + '-x' + path.sep + 'a.ps1'));
  assert.ok(!isInside(s, path.join(s, '..', 'a.ps1')));
});
test('tab and catalog ids', () => {
  assert.strictEqual(tabId('tab12'), 'tab12');
  assert.throws(() => tabId('..\\x'));
  assert.throws(() => safeId('../evil'));
  assert.strictEqual(safeId('rust-analyzer'), 'rust-analyzer');
});

const { hashMatches } = require('../src/main/download');
test('hashMatches: SHA-256, SHA-512, mismatch, missing', () => {
  const a = { sha256: 'a'.repeat(64), sha512: 'b'.repeat(128) };
  assert.strictEqual(hashMatches(a, 'A'.repeat(64), 'x'), true);
  assert.strictEqual(hashMatches(a, 'b'.repeat(128), 'x'), true);
  assert.throws(() => hashMatches(a, 'c'.repeat(64), 'x'), /mismatch/);
  assert.strictEqual(hashMatches(a, '', 'x'), false);
});

const { download } = require('../src/main/download');
test('download refuses http and a redirect to http, and leaves no partial file', async () => {
  const dest = path.join(tmpStore, 'dl', 'x.zip');
  await assert.rejects(download('http://example.com/x.zip', dest), /non-HTTPS/);
  const realFetch = global.fetch;
  global.fetch = async () => ({ url: 'http://evil.example/x.zip', ok: true, headers: new Map(), body: null });
  try { await assert.rejects(download('https://example.com/x.zip', dest), /redirected/); } finally { global.fetch = realFetch; }
  assert.ok(!fs.existsSync(dest));
});

const { ServerManager } = require('../src/main/servers');
const sm = new ServerManager({ profiles: {}, settings: {}, config: {}, send: () => {}, env: () => ({}) });
test('remote catalog cannot add entries, change types or add commands', () => {
  const before = JSON.stringify(sm.catalog);
  sm.mergeRemote({
    servers: {
      evil: { type: 'script', url: 'https://x/y.ps1' },
      pyright: { type: 'script', launch: 'calc.exe' },
      bashls: { packages: ['bash-language-server@5.8.1 & calc'] },
      gopls: { package: 'golang.org/x/tools/gopls@latest' }
    },
    runtimes: { node: { launch: 'calc.exe', env: { X: '1' }, pin: { version: '1', url: 'http://insecure/x.zip', sha256: 'a'.repeat(64) } } }
  });
  assert.strictEqual(JSON.stringify(sm.catalog), before);
});
test('remote catalog can pin a newer hashed version', () => {
  sm.mergeRemote({ runtimes: { go: { pin: { version: '1.99.0', url: 'https://go.dev/dl/go1.99.0.windows-amd64.zip', sha256: 'f'.repeat(64) } } } });
  assert.strictEqual(sm.catalog.runtimes.go.source.pin.version, '1.99.0');
});
test('npm and go installs refuse unpinned or shell-looking specs', async () => {
  await assert.rejects(sm.npmInstall('x', ['pyright@1.1.414 && calc']), /pinned/);
  await assert.rejects(sm.npmInstall('x', ['pyright']), /pinned/);
  await assert.rejects(sm.goInstall('x', 'golang.org/x/tools/gopls@latest'), /pinned/);
});
const { writeNew, readPlain } = require('../src/main/sandbox');
test('sandbox jobs folder: planted links are never written through or read', () => {
  const d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'polyjobs-'));
  const victim = path.join(d, 'victim.txt');
  fs.writeFileSync(victim, 'keep me');
  // File symlinks need admin or Developer Mode on Windows; a directory junction doesn't, and is
  // the link a sandbox would plant anyway.
  try { fs.symlinkSync(victim, path.join(d, 'run.cmd')); } catch (e) {
    if (e.code !== 'EPERM') throw e;
    fs.mkdirSync(path.join(d, 'victim-dir'));
    fs.symlinkSync(path.join(d, 'victim-dir'), path.join(d, 'run.cmd'), 'junction');
  }
  assert.throws(() => writeNew(path.join(d, 'run.cmd'), 'boom'), /EEXIST|EISDIR|EPERM/);
  assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'keep me');
  assert.throws(() => readPlain(path.join(d, 'run.cmd')), /not a plain file/);
  writeNew(path.join(d, 'out.log'), 'hello');
  const h = readPlain(path.join(d, 'out.log'));
  fs.closeSync(h.fd);
  assert.strictEqual(h.size, 5);
  fs.rmSync(d, { recursive: true, force: true });
});
await runQueue();

Module._load = realLoad;
fs.rmSync(tmpStore, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
})();
