// Server Manager: installs language servers/runtimes from the catalog, and starts or
// stops servers automatically based on which language tabs are open.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { paths, readJson, writeJson, fill, cacheEnv } = require('./paths');
const { findRuntime, clearRuntimeCache } = require('./profiles');
const { LspConnection } = require('./lsp');
const { download, hashMatches, expandZip, isHttps } = require('./download');
const { safeId } = require('./safety');
const { resolve } = require('./resolve');

// Exact, pinned package specs only: name@1.2.3 (npm) and module@v1.2.3 (Go).
const NPM_PKG = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*@\d+\.\d+\.\d+$/;
const GO_PKG = /^[a-z0-9.-]+(\/[A-Za-z0-9._~-]+)+@v\d+\.\d+\.\d+$/;

// get-pip.py pinned to a commit of github.com/pypa/get-pip, with its SHA-256.
const GET_PIP = {
  url: 'https://raw.githubusercontent.com/pypa/get-pip/8c427468071b5d15717839ffd76c53a96df8b703/public/get-pip.py',
  sha256: '356e0d0de21cdc348c3394084d90939b85e4246c4d14c76aee6ca4f46646ea98'
};

// swap the finished stage folder into place. Defender likes to hug freshly unpacked files for a
// second, so retry the rename a few times, then just copy.
function swapInto(stage, dir) {
  const rm = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
  const old = dir + '.old';
  rm(old);
  if (fs.existsSync(dir)) {
    try { fs.renameSync(dir, old); } catch { rm(dir); }
  }
  for (let i = 0; i < 10; i++) {
    try { fs.renameSync(stage, dir); rm(old); return; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); }
  }
  fs.cpSync(stage, dir, { recursive: true, force: true });
  rm(stage);
  rm(old);
}

class ServerManager {
  constructor({ profiles, settings, config, send, env, confirmUnhashed }) {
    // Asked when a vendor publishes no checksum for a file; resolves true only if the user agrees.
    this.confirmUnhashed = confirmUnhashed || (async () => false);
    this.profiles = profiles;
    this.settings = settings;   // live object; saved by main.js
    this.config = config;
    this.send = send;
    this.env = env;             // () => process env with runtimes on PATH
    this.catalog = readJson(paths.catalog, { servers: {}, runtimes: {} });
    for (const kind of ['servers', 'runtimes']) for (const id of Object.keys(this.catalog[kind] || {})) safeId(id);
    this.conns = {};            // langId -> LspConnection
    this.docs = new Map();      // uri -> { langId, text, version }
    this.openCount = {};        // langId -> number of open tabs
    this.idleTimers = {};
    this.busy = {};             // id -> progress 0..1
  }

  // Optional remote catalog (config.catalogUrl). It must be HTTPS and match config.catalogSha256,
  // and it can only update data on entries that already exist locally: a newer pinned
  // version/url/hash, or exact npm package versions. It can never add entries, install types,
  // launch commands, scripts or environment variables.
  async refreshRemoteCatalog() {
    const url = this.config.catalogUrl;
    if (!url) return;
    const pin = String(this.config.catalogSha256 || '').toLowerCase();
    const note = (t) => this.send('console:data', { stream: 'sys', text: `Remote catalog: ${t}\n` });
    if (!isHttps(url)) return note('ignored (catalogUrl must be https).');
    if (!/^[0-9a-f]{64}$/.test(pin)) return note('ignored (set catalogSha256 to the file\'s SHA-256).');
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'POLY-ISE' } });
      if (!res.ok || !isHttps(res.url)) return note(`not loaded (${res.status}).`);
      const text = await res.text();
      if (crypto.createHash('sha256').update(text).digest('hex') !== pin) return note('rejected (SHA-256 does not match catalogSha256).');
      this.mergeRemote(JSON.parse(text));
      this.pushStatus();
    } catch (e) { note(`not loaded (${e.message}); using the built-in catalog.`); }
  }

  mergeRemote(remote) {
    const okHash = (h) => /^([0-9a-f]{64}|[0-9a-f]{128})$/i.test(String(h || ''));
    for (const kind of ['servers', 'runtimes']) {
      for (const [id, r] of Object.entries((remote && remote[kind]) || {})) {
        const local = this.catalog[kind][id];
        if (!local || !r || typeof r !== 'object') continue;          // no new entries
        if (r.type && r.type !== local.type) continue;                 // no new install types
        const next = { ...local };
        if (r.pin && isHttps(r.pin.url) && okHash(r.pin.sha256) && typeof r.pin.version === 'string') {
          next.source = { ...(local.source || {}), pin: { version: r.pin.version, url: r.pin.url, sha256: r.pin.sha256 } };
        }
        if (local.type === 'npm' && Array.isArray(r.packages) && r.packages.every((x) => NPM_PKG.test(x))) next.packages = r.packages.slice(0, 10);
        if (local.type === 'go' && typeof r.package === 'string' && GO_PKG.test(r.package)) next.package = r.package;
        this.catalog[kind][id] = next;
      }
    }
  }

  // ---------- status ----------
  serverEntry(p) { return p.lsp && p.lsp.catalog ? this.catalog.servers[p.lsp.catalog] : null; }
  serverDir(p) { return path.join(paths.servers, p.lsp.catalog); }
  serverInstalled(p) {
    if (!p.lsp) return true; // built into the editor
    return fs.existsSync(path.join(this.serverDir(p), '.installed.json'));
  }

  status() {
    return Object.values(this.profiles).map((p) => {
      const rt = findRuntime(p);
      const rtEntry = p.runtime && p.runtime.catalog ? this.catalog.runtimes[p.runtime.catalog] : null;
      const conn = this.conns[p.id];
      return {
        id: p.id, name: p.name, short: p.short, orb: p.orb, bundled: !!p.bundled,
        serverName: p.lsp ? p.lsp.name : 'Built into editor',
        serverBuiltIn: !p.lsp,
        serverInstalled: this.serverInstalled(p),
        serverRunning: !!(conn && conn.ready),
        serverStarting: !!(conn && !conn.ready),
        serverBusy: this.busy['server:' + p.id],
        runtimeFound: rt.found, runtimeSource: rt.source, runtimeName: p.runtime ? p.runtime.label : 'built-in',
        runtimeDownload: !!(rtEntry && rtEntry.type !== 'external'),
        runtimeExternal: rtEntry && rtEntry.type === 'external' ? rtEntry.url : null,
        runtimeBusy: this.busy['runtime:' + p.id],
        pinned: (this.settings.pinned || []).includes(p.id),
        openTabs: this.openCount[p.id] || 0
      };
    });
  }

  pushStatus() { this.send('servers:status', this.status()); }

  // Progress fires on every download chunk; only push to the UI ~8x per second.
  // value: null (finished) or { phase: 'start'|'download'|'unpack'|'install', pct (0..1 or null), bytes }
  progress(key, value) {
    const prev = this.busy[key];
    if (value === null) delete this.busy[key]; else this.busy[key] = value;
    const now = Date.now();
    const phaseChanged = !prev || !value || prev.phase !== value.phase;
    if (phaseChanged || now - (this.lastPush || 0) > 120) {
      this.lastPush = now;
      this.pushStatus();
    } else if (!this.pushTimer) {
      this.pushTimer = setTimeout(() => { this.pushTimer = null; this.lastPush = Date.now(); this.pushStatus(); }, 120);
    }
  }

  // ---------- installs ----------
  // Run a program with an argument list (no shell, so nothing in the args is interpreted).
  runFile(file, args, extraEnv = {}) {
    return new Promise((resolve, reject) => {
      const proc = execFile(file, args, { windowsHide: true, maxBuffer: 1 << 26, timeout: 30 * 60000, env: { ...this.env(), ...cacheEnv(), ...extraEnv } },
        (err, _out, stderr) => (err ? reject(new Error(String(stderr || '').trim() || err.message)) : resolve()));
      proc.stdout.on('data', (d) => this.send('console:data', { stream: 'sys', text: d.toString() }));
    });
  }

  // npm without a shell: node.exe + npm-cli.js from the Node.js install. Lifecycle scripts are
  // off (--ignore-scripts); the servers we install don't need them.
  async npmInstall(dir, packages) {
    if (!packages.every((x) => NPM_PKG.test(x))) throw new Error('Refusing npm package names that are not pinned name@x.y.z.');
    const rt = findRuntime(this.profiles.js);
    if (!rt.found) throw new Error('Node.js is needed first (it installs with npm).');
    const cli = path.join(path.dirname(rt.path), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (!fs.existsSync(cli)) throw new Error(`npm was not found next to ${rt.path}.`);
    await this.runFile(rt.path, [cli, 'install', '--prefix', dir, '--no-audit', '--no-fund', '--ignore-scripts', ...packages]);
  }

  async goInstall(dir, pkg) {
    if (!GO_PKG.test(pkg)) throw new Error(`Refusing Go package "${pkg}" (must be pinned to a version).`);
    const rt = findRuntime(this.profiles.go);
    if (!rt.found) throw new Error('Go is needed first.');
    await this.runFile(rt.path, ['install', pkg], { GOBIN: dir });
  }

  // Download, check the vendor's hash (or ask the user when none is published), and unpack into
  // a fresh folder. The old install is only replaced after everything succeeded.
  async installFromEntry(entry, dir, key, label) {
    const allowUnhashed = !!this.config.allowUnhashedDownloads;
    const stage = dir + '.new';
    const rm = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
    rm(stage);
    fs.mkdirSync(stage, { recursive: true });
    let info = { version: entry.version || '' };
    try {
      if (entry.type === 'npm') {
        // npm checks each package's integrity hash from the registry itself.
        this.progress(key, { phase: 'install' });
        await this.npmInstall(stage, entry.packages || []);
        info.verified = 'npm integrity (pinned versions)';
      } else if (entry.type === 'go') {
        this.progress(key, { phase: 'install' });
        await this.goInstall(stage, entry.package);
        info.verified = 'Go checksum database (pinned version)';
      } else if (entry.type === 'zip' || entry.type === 'sfx') {
        const r = await resolve(entry);
        if (!isHttps(r.url)) throw new Error(`${label}: download address is not HTTPS.`);
        info = { version: r.version, url: r.url };
        const file = path.join(paths.data, 'downloads', `${key.replace(/[^a-z0-9]+/gi, '-')}-${path.basename(new URL(r.url).pathname)}`);
        const actual = await download(r.url, file, (pct, bytes) => this.progress(key, { phase: 'download', pct, bytes }));
        try {
          if (hashMatches(actual, r.sha256, label)) {
            info.verified = 'checksum verified';
            info.hashSource = r.hashSource || 'catalog';
          } else if (allowUnhashed || await this.confirmUnhashed(label, r.url, actual.sha256)) {
            info.verified = 'no published checksum (approved by user)';
            info.hashSource = 'none';
          } else {
            throw new Error(`${label}: the vendor publishes no checksum for this file and it was not approved, so it was not installed.`);
          }
          info.sha256 = actual.sha256;
          this.progress(key, { phase: 'unpack' });
          if (entry.type === 'sfx') {
            await this.runFile(file, ['-o' + stage, '-y']);
          } else {
            await expandZip(file, stage, entry.exclude || []);
            if (entry.stripTop) {
              // Zip has one top folder (e.g. go/ or node-v24-win-x64/): lift its contents up.
              const kids = fs.readdirSync(stage);
              if (kids.length === 1 && fs.statSync(path.join(stage, kids[0])).isDirectory()) {
                const top = path.join(stage, kids[0]);
                for (const n of fs.readdirSync(top)) fs.renameSync(path.join(top, n), path.join(stage, n));
                rm(top);
              }
            }
          }
        } finally { fs.rmSync(file, { force: true }); }
      } else {
        throw new Error(`${label}: unsupported install type "${entry.type}".`);
      }
      if (entry.post === 'python-embed') { this.progress(key, { phase: 'install' }); await this.pythonEmbedPost(stage); }
      if (entry.post === 'rust-merge') { this.progress(key, { phase: 'install' }); this.rustMergePost(stage); }
      writeJson(path.join(stage, '.installed.json'), { ...info, at: new Date().toISOString() });
      swapInto(stage, dir);
    } catch (e) {
      rm(stage);
      throw e;
    }
    this.send('console:data', { stream: 'sys', text: `✓ ${label} ${info.version || ''} installed (${info.verified})\n` });
  }

  // Rust's standalone tarball holds one folder per component (rustc/, cargo/, rust-std-*/, ...),
  // each laid out like the final install. Merge them into one toolchain folder.
  rustMergePost(dir) {
    // Antivirus often holds freshly unpacked files for a moment, so folder renames fail with
    // EBUSY. Copy into place instead, and retry deletes.
    const rm = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
    const top = fs.readdirSync(dir).map((n) => path.join(dir, n)).find((p) => fs.existsSync(path.join(p, 'components')));
    if (!top) throw new Error('Rust download had an unexpected layout (no components list).');
    const comps = fs.readFileSync(path.join(top, 'components'), 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    // Components go straight into the runtime folder, next to the unpacked tarball folder.
    for (const c of comps) {
      const src = path.join(top, c);
      if (!fs.existsSync(src)) continue; // docs are skipped at unpack time
      for (const n of fs.readdirSync(src)) {
        if (n === 'manifest.in') continue;
        fs.cpSync(path.join(src, n), path.join(dir, n), { recursive: true, force: true });
      }
    }
    try { rm(top); } catch { /* leftover tarball folder is harmless */ }
    rm(dir + '.merge'); // from an earlier failed attempt
    if (!fs.existsSync(path.join(dir, 'bin', 'rustc.exe'))) throw new Error('Rust install is missing bin\\rustc.exe after unpacking.');
  }


  // The embeddable Python ignores site-packages until "import site" is enabled; then add pip
  // from a get-pip.py pinned to one commit and checked against its SHA-256 before it runs.
  async pythonEmbedPost(dir) {
    const pth = fs.readdirSync(dir).find((f) => /^python\d+\._pth$/.test(f));
    if (pth) {
      const p = path.join(dir, pth);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/^#\s*import site/m, 'import site'));
    }
    const getPip = path.join(paths.data, 'downloads', 'get-pip.py');
    try {
      const actual = await download(GET_PIP.url, getPip);
      hashMatches(actual, GET_PIP.sha256, 'get-pip.py');
      await this.runFile(path.join(dir, 'python.exe'), [getPip, '--no-warn-script-location']);
    } finally { fs.rmSync(getPip, { force: true }); }
  }

  async installServer(langId) {
    const p = this.profiles[langId];
    const entry = p && this.serverEntry(p);
    if (!entry) throw new Error('No catalog entry for this server.');
    if (entry.needsRuntime && !findRuntime(p).found) throw new Error(`${p.lsp.name} needs the ${p.runtime.label} runtime first.`);
    if (entry.requires && !findRuntime(this.profiles[entry.requires]).found) {
      throw new Error(`${p.lsp.name} needs Node.js first (it installs with npm).`);
    }
    const key = 'server:' + langId;
    if (this.busy[key]) throw new Error(`${p.lsp.name} is already installing.`);
    this.progress(key, { phase: 'start' });
    try {
      await this.installFromEntry(entry, this.serverDir(p), key, p.lsp.name);
      if (this.openCount[langId]) this.ensure(langId);
    } finally { this.progress(key, null); }
  }

  async uninstallServer(langId) {
    const p = this.profiles[langId];
    if (!p || !p.lsp) return;
    await this.stopServer(langId);
    fs.rmSync(this.serverDir(p), { recursive: true, force: true, maxRetries: 20, retryDelay: 300 });
    this.pushStatus();
  }

  async installRuntime(langId) {
    const p = this.profiles[langId];
    const entry = p && p.runtime && this.catalog.runtimes[p.runtime.catalog];
    if (!entry || entry.type === 'external') throw new Error('This runtime must be installed with its official installer.');
    const key = 'runtime:' + langId;
    if (this.busy[key]) throw new Error(`${p.runtime.label} is already installing.`);
    this.progress(key, { phase: 'start' });
    try {
      await this.installFromEntry(entry, path.join(paths.runtimes, p.runtime.catalog), key, p.runtime.label);
    } finally { clearRuntimeCache(); this.progress(key, null); }
  }

  // ---------- first-run setup ----------
  setupList() {
    return (this.catalog.setup || []).map((item) => {
      const p = this.profiles[item.lang];
      let installed = false;
      if (item.kind === 'runtime') installed = !!(p && findRuntime(p).found);
      if (item.kind === 'server') installed = !!(p && p.lsp && this.serverInstalled(p));
      return { ...item, installed };
    });
  }

  get installing() { return Object.keys(this.busy).length > 0 || !!this.setupRunning; }

  async setupRun(ids) {
    this.setupRunning = true;
    try { return await this.setupRunInner(ids); } finally { this.setupRunning = false; }
  }

  async setupRunInner(ids) {
    const items = this.setupList().filter((i) => ids.includes(i.id));
    const results = [];
    for (const item of items) {
      this.send('setup:progress', { id: item.id, state: 'working' });
      try {
        if (item.kind === 'runtime') await this.installRuntime(item.lang);
        else await this.installServer(item.lang);
        this.send('setup:progress', { id: item.id, state: 'done' });
        results.push({ id: item.id, ok: true });
      } catch (e) {
        this.send('setup:progress', { id: item.id, state: 'failed', error: e.message });
        this.send('console:data', { stream: 'err', text: `${item.label}: ${e.message}\n` });
        results.push({ id: item.id, ok: false, error: e.message });
      }
    }
    this.pushStatus();
    return results;
  }

  // ---------- automatic start / stop ----------
  ensure(langId) {
    clearTimeout(this.idleTimers[langId]);
    const p = this.profiles[langId];
    if (!p || !p.lsp || this.conns[langId] || !this.serverInstalled(p)) return;
    const entry = this.serverEntry(p);
    if (!entry || !entry.launch) return;
    const rt = findRuntime(p);
    const vars = { dir: this.serverDir(p), root: paths.root, logs: paths.logs, runtime: rt.path ? `"${rt.path}"` : '',
      // inside a single-quoted PowerShell string a ' has to be doubled (C:\Users\O'Brien)
      dirPs: this.serverDir(p).replace(/'/g, "''"), logsPs: paths.logs.replace(/'/g, "''") };
    // launch is a command, or a list of { if: <file that must exist>, cmd } tried in order
    // (release layouts change between versions, e.g. OmniSharp.exe vs OmniSharp.dll).
    let launch = entry.launch;
    if (Array.isArray(launch)) {
      const hit = launch.find((l) => !l.if || fs.existsSync(fill(l.if, vars)));
      if (!hit) {
        this.send('console:data', { stream: 'err', text: `${p.lsp.name}: installed files don't match any known layout. Reinstall it from Servers.\n` });
        return;
      }
      launch = hit.cmd;
    }
    const cmd = fill(launch, vars);
    const conn = new LspConnection(langId, cmd, paths.scratch, { ...this.env(), ...(entry.env || {}) }, entry.settings || {});
    this.conns[langId] = conn;
    const logFile = path.join(paths.logs, `lsp-${langId}.log`);
    conn.on('log', (t) => fs.appendFile(logFile, t, () => {}));
    conn.on('notification', (method, params) => {
      if (method === 'textDocument/publishDiagnostics') this.send('lsp:diagnostics', params);
    });
    // Only forget this connection if it's still the current one (a restart may have replaced it).
    conn.on('exit', () => { if (this.conns[langId] === conn) delete this.conns[langId]; this.pushStatus(); });
    this.pushStatus();
    conn.start(paths.scratch).then(() => {
      for (const [uri, d] of this.docs) {
        if (d.langId === langId) conn.notify('textDocument/didOpen', { textDocument: { uri, languageId: p.lsp.languageId || p.monaco, version: d.version, text: d.text } });
      }
      this.pushStatus();
    }).catch((e) => {
      fs.appendFile(logFile, `init failed: ${e.message}\n`, () => {});
      this.send('console:data', { stream: 'err', text: `${p.lsp.name} failed to start (see data/logs/lsp-${langId}.log)\n` });
      this.stopServer(langId);
    });
  }

  keepAlive(langId) {
    return this.settings.multiServer && (this.settings.pinned || []).includes(langId);
  }

  scheduleIdle(langId) {
    clearTimeout(this.idleTimers[langId]);
    if (this.keepAlive(langId)) return;
    const secs = Number(this.settings.idleSeconds) || 60;
    this.idleTimers[langId] = setTimeout(() => {
      if (!this.openCount[langId] && !this.keepAlive(langId)) this.stopServer(langId);
    }, secs * 1000);
  }

  async stopServer(langId) {
    clearTimeout(this.idleTimers[langId]);
    const c = this.conns[langId];
    delete this.conns[langId];
    if (c) await c.stop();
    this.pushStatus();
  }

  applySettings() {
    for (const id of Object.keys(this.profiles)) {
      if (this.keepAlive(id) && this.settings.autoServers) this.ensure(id);
      else if (!this.openCount[id] && this.conns[id]) this.scheduleIdle(id);
    }
    this.pushStatus();
  }

  // ---------- documents (called by the renderer for each tab) ----------
  docOpen(uri, langId, text) {
    this.docs.set(uri, { langId, text, version: 1 });
    this.openCount[langId] = (this.openCount[langId] || 0) + 1;
    if (this.settings.autoServers) this.ensure(langId);
    const c = this.conns[langId];
    const p = this.profiles[langId];
    if (c && c.ready && p && p.lsp) c.notify('textDocument/didOpen', { textDocument: { uri, languageId: p.lsp.languageId || p.monaco, version: 1, text } });
    this.pushStatus();
  }

  docChange(uri, text) {
    const d = this.docs.get(uri);
    if (!d) return;
    d.text = text; d.version += 1;
    const c = this.conns[d.langId];
    if (c && c.ready) c.notify('textDocument/didChange', { textDocument: { uri, version: d.version }, contentChanges: [{ text }] });
  }

  docClose(uri) {
    const d = this.docs.get(uri);
    if (!d) return;
    this.docs.delete(uri);
    const c = this.conns[d.langId];
    if (c && c.ready) c.notify('textDocument/didClose', { textDocument: { uri } });
    this.openCount[d.langId] = Math.max(0, (this.openCount[d.langId] || 1) - 1);
    if (!this.openCount[d.langId] && this.settings.autoServers) this.scheduleIdle(d.langId);
    this.pushStatus();
  }

  async request(langId, method, params) {
    const c = this.conns[langId];
    if (!c || !c.ready) return null;
    try { return await c.request(method, params, 8000); } catch { return null; }
  }

  async dispose() { await Promise.all(Object.keys(this.conns).map((id) => this.stopServer(id))); }
}

ServerManager.fileUri = (file) => pathToFileURL(file).href;
module.exports = { ServerManager };
