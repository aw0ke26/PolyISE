// POLY//ISE main process: window, file I/O, running code, servers, music.
const { app, BrowserWindow, ipcMain, dialog, shell, screen, powerSaveBlocker } = require('electron');
const fs = require('fs');
const { execFileSync, execFile } = require('child_process');
const path = require('path');
const { paths, readJson, writeJson } = require('./src/main/paths');
const { loadProfiles, loadLibrary, profileForFile } = require('./src/main/profiles');
const { Runner } = require('./src/main/runner');
const { ServerManager } = require('./src/main/servers');
const { Media } = require('./src/main/media');
const { Sandbox, available: sandboxAvailable } = require('./src/main/sandbox');
const { isInside, tabId: checkTab, SAFE_ID } = require('./src/main/safety');

const config = readJson(paths.config, { defaults: {} });
const settings = { ...config.defaults, ...readJson(paths.settings, {}) };
const profiles = loadProfiles();
// Look up a language by id without ever landing on Object.prototype ('__proto__', 'constructor').
const prof = (id) => (typeof id === 'string' && Object.prototype.hasOwnProperty.call(profiles, id) ? profiles[id] : null);

// Log instead of crashing on a stray error from a child process or a broken pipe (M10).
process.on('uncaughtException', (e) => { try { fs.appendFileSync(path.join(paths.logs, 'main-errors.log'), `${new Date().toISOString()} ${e.stack || e}\n`); } catch { /* ignore */ } });
process.on('unhandledRejection', (e) => { try { fs.appendFileSync(path.join(paths.logs, 'main-errors.log'), `${new Date().toISOString()} rejection ${e && e.stack ? e.stack : e}\n`); } catch { /* ignore */ } });

let win = null;
const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };

const runner = new Runner(send);
// Asked when a vendor publishes no checksum for a download (rare: most are verified).
async function confirmUnhashed(label, url, sha256) {
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Cancel install', 'Install anyway'], defaultId: 0, cancelId: 0, noLink: true,
    title: 'No checksum published',
    message: `${label} has no published checksum.`,
    detail: `POLY-ISE can't confirm this file is exactly what the vendor released. It was downloaded over HTTPS from:\n${url}\n\nSHA-256 of the downloaded file: ${sha256}\n\nInstall it anyway?`
  });
  return r.response === 1;
}
const servers = new ServerManager({ profiles, settings, config, send, env: () => runner.env(), confirmUnhashed });
const media = new Media(send);
const sandbox = new Sandbox(send);

// Learning (default every launch): scripts run in Windows Sandbox and can't change this PC.
// Live: scripts run for real; switching needs a Windows UAC approval, and lasts until the app closes.
let mode = 'learning';
const modeInfo = () => ({ mode, sandbox: sandboxAvailable(), sandboxState: sandbox.state });

// Ask Windows for elevation with a harmless no-op. Resolves true only if the UAC prompt
// was approved (with admin credentials for non-admin users).
function uacConfirm() {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "try { Start-Process -FilePath cmd.exe -ArgumentList '/c','exit 0' -Verb RunAs -Wait -WindowStyle Hidden -ErrorAction Stop; exit 0 } catch { exit 1 }"],
      { windowsHide: true }, (err) => resolve(!err));
  });
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1440, width), height: Math.min(900, height),
    minWidth: 980, minHeight: 640,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    title: 'POLY//ISE',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The editor needs the clipboard (Monaco's Copy/Paste menu) and nothing else a page can ask
  // for: no camera, mic, notifications, USB or geolocation.
  const ALLOWED = new Set(['clipboard-read', 'clipboard-sanitized-write']);
  win.webContents.session.setPermissionRequestHandler((_wc, perm, cb) => cb(ALLOWED.has(perm)));
  win.webContents.session.setPermissionCheckHandler((_wc, perm) => ALLOWED.has(perm));
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Don't let the window close mid-install: a half-unpacked runtime is worse than waiting.
  win.on('close', (e) => {
    if (!servers.installing) return;
    e.preventDefault();
    dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Keep installing'], title: 'Setup is running',
      message: 'Setup is still installing.',
      detail: 'Closing now could leave a half-installed runtime. POLY-ISE will be ready to close when the install finishes.'
    });
  });
}

function saveSettings() { writeJson(paths.settings, settings); }

// Files the user picked in an Open or Save dialog. The main process only ever writes to these
// or to the scratch folder, whatever path the renderer sends.
const userFiles = new Set();
const key = (f) => path.resolve(f).toLowerCase();
const isUserFile = (f) => typeof f === 'string' && userFiles.has(key(f)) && !isInside(paths.scratch, f);

// Windows PowerShell 5.1 reads a BOM-less file as ANSI, so .ps1/.psm1/.psd1 are always
// written with a UTF-8 BOM (as PowerShell ISE does). Other files keep a BOM if they had one.
const BOM = '\uFEFF';
const hadBom = new Set();
function writeText(file, text) {
  let body = String(text);
  if (body.startsWith(BOM)) body = body.slice(1);
  const wantBom = /\.ps(m|d)?1$/i.test(file) || hadBom.has(key(file));
  fs.writeFileSync(file, (wantBom ? BOM : '') + body, 'utf8');
}
function scratchCopy(id, ext, text) {
  const f = path.join(paths.scratch, `${id}${ext}`);
  writeText(f, text);
  return f;
}

// ---------- IPC ----------
ipcMain.handle('app:init', async () => {
  servers.refreshRemoteCatalog(); // never blocks the window; times out after 8 s
  const out = {};
  const custom = readJson(paths.customLibrary, {});
  for (const p of Object.values(profiles)) out[p.id] = { ...p, libraryItems: loadLibrary(p), customItems: custom[p.id] || [] };
  return {
    profiles: out, settings, status: servers.status(),
    catalogRepo: config.catalogRepo, scratch: paths.scratch, mediaAvailable: media.available(),
    version: require('./package.json').version
  };
});

// Commands the user adds to a language's library, stored outside the install folder.
const MAX_CUSTOM = 500, MAX_SNIPPET = 20000;
ipcMain.handle('library:saveCustom', (_e, { langId, items }) => {
  if (!prof(langId)) throw new Error('Unknown language');
  if (!Array.isArray(items) || items.length > MAX_CUSTOM) throw new Error(`Up to ${MAX_CUSTOM} commands per language.`);
  const all = readJson(paths.customLibrary, {});
  all[langId] = items.map((i) => {
    const snippet = String(i.snippet || '');
    if (snippet.length > MAX_SNIPPET) throw new Error(`A command's code is limited to ${MAX_SNIPPET} characters.`);
    return { name: String(i.name).slice(0, 80), desc: String(i.desc || '').slice(0, 160), cat: String(i.cat || 'My commands').slice(0, 30), snippet };
  });
  writeJson(paths.customLibrary, all);
  return all[langId];
});

ipcMain.handle('file:open', async () => {
  const filters = [{ name: 'Scripts', extensions: [...new Set(Object.values(profiles).flatMap((p) => p.extensions.map((e) => e.slice(1))))] }, { name: 'All files', extensions: ['*'] }];
  const res = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters });
  if (res.canceled) return [];
  return res.filePaths.flatMap((f) => {
    const p = profileForFile(profiles, f);
    let content;
    try { content = fs.readFileSync(f, 'utf8'); } catch (e) {
      send('console:data', { stream: 'err', text: `Couldn't open ${path.basename(f)}: ${e.message}\n` });
      return [];
    }
    if (content.startsWith(BOM)) { content = content.slice(1); hadBom.add(key(f)); }
    userFiles.add(key(f));
    return [{ path: f, content, langId: p ? p.id : null }];
  });
});

ipcMain.handle('file:save', async (_e, msg) => {
  const { filePath, content, langId, saveAs } = msg || {};
  // Save in place only to a file the user opened or saved through a dialog; anything else asks.
  let target = !saveAs && isUserFile(filePath) ? filePath : null;
  if (!target) {
    const p = prof(langId);
    const res = await dialog.showSaveDialog(win, {
      defaultPath: filePath ? path.basename(filePath) : `script${p ? p.extensions[0] : '.txt'}`,
      filters: p ? [{ name: p.name, extensions: p.extensions.map((e) => e.slice(1)) }] : []
    });
    if (res.canceled) return null;
    target = res.filePath;
  }
  try { writeText(target, content); } catch (e) {
    send('console:data', { stream: 'err', text: `Couldn't save ${path.basename(target)}: ${e.message}\n` });
    return null;
  }
  userFiles.add(key(target));
  return target;
});

ipcMain.handle('run:file', async (_e, msg) => {
  const { langId, filePath, content, tabId } = msg || {};
  const p = prof(langId);
  if (!p) return { saved: false };
  const id = checkTab(tabId);
  const own = typeof filePath === 'string' ? path.extname(filePath).toLowerCase() : '';
  const ext = p.extensions.includes(own) ? own : p.extensions[0];
  const label = filePath ? path.basename(filePath) : `${id}${ext}`;
  try {
    if (mode === 'learning') {
      // Learning never writes the user's file: the sandbox runs a scratch copy of the editor text.
      sandbox.run(p, scratchCopy(id, ext, content), id, label);
      return { saved: false };
    }
    // Live, like PowerShell ISE: run what's in the editor. A file the user opened is saved in place
    // first (so its folder, imports and $PSScriptRoot still work) and the tab is marked saved.
    if (isUserFile(filePath)) {
      writeText(filePath, content);
      runner.run(p, filePath, id);
      return { saved: true };
    }
    runner.run(p, scratchCopy(id, ext, content), id);
  } catch (e) {
    // read-only file, full disk, file locked by another program...
    send('console:data', { stream: 'err', text: `Couldn't start ${label}: ${e.message}\n`, tabId: id });
  }
  return { saved: false };
});

ipcMain.handle('run:selection', (_e, msg) => {
  const { langId, code, tabId } = msg || {};
  const p = prof(langId);
  if (!p || typeof code !== 'string') return;
  try {
    if (mode === 'learning') {
      // No persistent session inside the sandbox: run the selection as its own script.
      const id = checkTab(tabId);
      sandbox.run(p, scratchCopy(`selection-${id}`, p.extensions[0], code), id, 'selection');
    } else runner.runSelection(p, code);
  } catch (e) {
    send('console:data', { stream: 'err', text: `Couldn't run the selection: ${e.message}\n` });
  }
});
ipcMain.handle('run:stop', (_e, tabId) => { const id = tabId ? checkTab(tabId) : null; sandbox.stop(id); runner.stop(id); });
ipcMain.handle('console:input', (_e, msg) => {
  const { langId, line } = msg || {};
  if (mode === 'learning') { send('console:data', { stream: 'sys', text: 'The live session is off in Learning mode. Put the command in the editor and press F5 to run it in the sandbox.\n' }); return; }
  if (prof(langId) && typeof line === 'string') runner.input(prof(langId), line);
});
ipcMain.handle('mode:get', () => modeInfo());
ipcMain.handle('sandbox:reset', () => sandbox.reset());
ipcMain.handle('mode:set', async (_e, want) => {
  if (want === mode) return modeInfo();
  if (want !== 'live' && want !== 'learning') return modeInfo();
  if (want === 'live') {
    // Ask in the app first (a native dialog the page can't click for itself), then UAC.
    const ok = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Stay in Learning', 'Switch to Live'], defaultId: 0, cancelId: 0, noLink: true,
      title: 'Switch to Live mode?',
      message: 'Live runs your scripts on this PC for real.',
      detail: 'Scripts can change files, settings and anything your Windows account can reach, including the network. ' +
        'They run as you, not as administrator. Windows will ask you to confirm next. Live lasts until POLY-ISE closes.'
    });
    if (ok.response !== 1 || !(await uacConfirm())) { send('console:data', { stream: 'sys', text: 'Live mode not approved; staying in Learning.\n' }); return modeInfo(); }
    mode = 'live';
    sandbox.shutdown(); // free its memory while Live
    send('console:data', { stream: 'sys', text: 'LIVE mode: scripts now run on this PC for real.\n' });
  } else {
    mode = 'learning';
    runner.stop(null, true);
    Object.keys(runner.sessions).forEach((id) => runner.resetSession(id));
    send('console:data', { stream: 'sys', text: 'LEARNING mode: scripts run in a disposable, offline Windows Sandbox.\n' });
    if (sandboxAvailable()) sandbox.ensure();
  }
  return modeInfo();
});
// One-time setup: turn on the Windows Sandbox feature (needs admin + a restart).
ipcMain.handle('sandbox:enable', () => new Promise((resolve) => {
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "try { Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile','-Command','Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All -NoRestart' -Verb RunAs -Wait -ErrorAction Stop; exit 0 } catch { exit 1 }"],
    { windowsHide: true }, (err) => resolve(!err));
}));
ipcMain.handle('session:reset', (_e, langId) => { if (prof(langId)) runner.resetSession(langId); });

ipcMain.handle('servers:status', () => servers.status());
ipcMain.handle('setup:list', () => servers.setupList());
ipcMain.handle('setup:run', async (_e, ids) => {
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) throw new Error('Invalid setup list');
  const blocker = powerSaveBlocker.start('prevent-app-suspension'); // keep the PC from sleeping mid-download
  let res;
  try { res = await servers.setupRun(ids); } finally { powerSaveBlocker.stop(blocker); }
  settings.setupDone = true;
  saveSettings();
  return res;
});
const wrap = (fn) => async (_e, id) => {
  if (!prof(id)) return { ok: false, error: 'Unknown language' };
  try { await fn(id); return { ok: true }; } catch (err) { send('console:data', { stream: 'err', text: err.message + '\n' }); return { ok: false, error: err.message }; }
};
ipcMain.handle('servers:installServer', wrap((id) => servers.installServer(id)));
ipcMain.handle('servers:uninstallServer', wrap((id) => servers.uninstallServer(id)));
ipcMain.handle('servers:installRuntime', wrap((id) => servers.installRuntime(id)));

// Only these settings can be changed from the UI, each with its expected shape.
const SETTING_RULES = {
  skin: (v) => typeof v === 'string' && /^[a-z]{1,20}$/.test(v),
  accent: (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v),
  sounds: (v) => typeof v === 'boolean',
  typingSounds: (v) => typeof v === 'boolean',
  volume: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
  typingVolume: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
  fontSize: (v) => Number.isInteger(v) && v >= 11 && v <= 22,
  wordWrap: (v) => typeof v === 'boolean',
  minimap: (v) => typeof v === 'boolean',
  autoServers: (v) => typeof v === 'boolean',
  multiServer: (v) => typeof v === 'boolean',
  setupDone: (v) => typeof v === 'boolean',
  idleSeconds: (v) => Number.isInteger(v) && v >= 5 && v <= 3600,
  pinned: (v) => Array.isArray(v) && v.length <= 20 && v.every((x) => typeof x === 'string' && SAFE_ID.test(x))
};
ipcMain.handle('settings:set', (_e, partial) => {
  if (!partial || typeof partial !== 'object') throw new Error('Invalid settings');
  for (const [k, v] of Object.entries(partial)) {
    if (!Object.prototype.hasOwnProperty.call(SETTING_RULES, k) || !SETTING_RULES[k](v)) throw new Error(`Setting "${k}" was rejected.`);
  }
  Object.assign(settings, partial);
  saveSettings();
  servers.applySettings();
  return settings;
});

// Editor documents are file: URIs with text; anything else isn't one of our tabs.
const docOk = (uri, text) => typeof uri === 'string' && uri.startsWith('file://') && uri.length < 2048 && (text === undefined || typeof text === 'string');
ipcMain.on('lsp:open', (_e, msg) => { const { uri, langId, text } = msg || {}; if (docOk(uri, text) && prof(langId)) servers.docOpen(uri, langId, text); });
ipcMain.on('lsp:change', (_e, msg) => { const { uri, text } = msg || {}; if (docOk(uri, text)) servers.docChange(uri, text); });
ipcMain.on('lsp:close', (_e, msg) => { const { uri } = msg || {}; if (docOk(uri)) servers.docClose(uri); });
// The editor only asks servers for read-only help; anything else (executeCommand, edits) is dropped.
const LSP_METHODS = new Set(['textDocument/completion', 'textDocument/hover', 'textDocument/signatureHelp', 'textDocument/definition', 'completionItem/resolve']);
ipcMain.handle('lsp:request', (_e, msg) => {
  const { langId, method, params } = msg || {};
  return LSP_METHODS.has(method) && prof(langId) && params && typeof params === 'object' ? servers.request(langId, method, params) : null;
});

// Music helper verbs only (L9).
// select takes an app id, which can be a path with braces ({GUID}\VideoLAN\VLC\vlc.exe); the helper
// only compares it, so anything but a line break is fine.
const MEDIA_CMD = /^(status|toggle|play|pause|next|prev|vol \d{1,3}|select [^\r\n\0]{1,260})$/;
ipcMain.on('media:cmd', (_e, line) => { const l = String(line); if (MEDIA_CMD.test(l)) media.cmd(l); });

ipcMain.on('win:minimize', () => win.minimize());
ipcMain.on('win:maximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.on('win:close', () => win.close());
ipcMain.on('win:resize', (_e, msg) => {
  const { width, height } = msg || {};
  if (!Number.isFinite(width) || !Number.isFinite(height)) return;
  const b = win.getBounds();
  win.setBounds({ x: b.x, y: b.y, width: Math.max(980, Math.round(width)), height: Math.max(640, Math.round(height)) });
});
ipcMain.handle('win:size', () => win.getBounds());

ipcMain.on('open:dataFolder', () => shell.openPath(paths.store));
// put the user-facing settings back to the defaults from config.json (keeps setupDone and pins)
ipcMain.handle('settings:reset', () => {
  for (const k of ['skin', 'accent', 'sounds', 'typingSounds', 'volume', 'typingVolume', 'fontSize', 'wordWrap', 'minimap']) {
    if (k in config.defaults) settings[k] = config.defaults[k]; else delete settings[k];
  }
  saveSettings();
  return settings;
});

ipcMain.on('open:external', (_e, url) => {
  let u;
  try { u = new URL(String(url)); } catch { return; }
  if (u.protocol === 'https:') shell.openExternal(u.href);
});

// ---------- lifecycle ----------
// Only one POLY-ISE at a time: a second launch focuses the existing window instead of
// starting another copy that would fight over the same servers and settings.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.exit(0); // the first copy gets focus via 'second-instance'
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

app.whenReady().then(() => {
  if (!gotLock) return;
  createWindow();
  if (settings.autoServers) servers.applySettings();
  // Warm up the Learning sandbox in the background so the first run is quick.
  if (mode === 'learning' && sandboxAvailable()) setTimeout(() => sandbox.ensure(), 3000);
});

// Shut down every child process (language servers, sessions, music helper) and their
// children before exiting, so nothing keeps running from the install folder. Leftovers
// block the next update ("POLY-ISE cannot be closed").
let cleanedUp = false;
function killAllChildren() {
  // A second copy that lost the single-instance lock owns nothing: it must not touch the
  // first copy's sandbox or processes (H5).
  if (cleanedUp || !gotLock) return;
  cleanedUp = true;
  try { sandbox.shutdown(true); } catch { /* ignore */ }
  const pids = [
    ...[...runner.runs.values()].map((p) => p && p.pid),
    ...Object.values(runner.sessions).map((p) => p && p.pid),
    ...Object.values(servers.conns).map((c) => c && c.proc && c.proc.pid),
    media.proc && media.proc.pid
  ].filter(Boolean);
  for (const pid of pids) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
      else process.kill(pid, 'SIGKILL');
    } catch { /* already gone */ }
  }
  // .NET keeps build servers alive for minutes after `dotnet run`; stop the bundled ones.
  const dotnet = path.join(paths.runtimes, 'dotnet', 'dotnet.exe');
  if (fs.existsSync(dotnet)) {
    try { execFileSync(dotnet, ['build-server', 'shutdown'], { stdio: 'ignore', windowsHide: true, timeout: 15000, env: runner.env() }); } catch { /* ignore */ }
  }
}

app.on('before-quit', killAllChildren);
app.on('will-quit', killAllChildren);
process.on('exit', killAllChildren);

app.on('window-all-closed', () => app.quit());
