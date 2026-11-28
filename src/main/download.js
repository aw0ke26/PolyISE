// Download a file with progress, then verify its hash before anything unpacks or runs it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const STALL_MS = 60000;            // abort if no bytes arrive for a minute
const MAX_BYTES = 2 * 1024 ** 3;   // nothing in the catalog is close to 2 GB

const isHttps = (u) => /^https:\/\//i.test(String(u || ''));

// Returns { sha256, sha512 } of the downloaded file. A partial file is always removed on failure.
async function download(url, dest, onProgress) {
  if (!isHttps(url)) throw new Error(`Refusing non-HTTPS download: ${url}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const ctrl = new AbortController();
  let stall = setTimeout(() => ctrl.abort(), STALL_MS);
  const bump = () => { clearTimeout(stall); stall = setTimeout(() => ctrl.abort(), STALL_MS); };
  let file = null;
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'POLY-ISE' }, signal: ctrl.signal });
    // A redirect must not drop to plain HTTP.
    if (!isHttps(res.url)) throw new Error(`Download was redirected to a non-HTTPS address (${res.url}).`);
    if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
    const total = Number(res.headers.get('content-length')) || 0;
    if (total > MAX_BYTES) throw new Error(`Download is unexpectedly large (${total} bytes).`);
    file = fs.createWriteStream(dest);
    const fileErr = new Promise((_, reject) => file.once('error', reject));
    const sha256 = crypto.createHash('sha256');
    const sha512 = crypto.createHash('sha512');
    let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), fileErr]);
      if (done) break;
      bump();
      got += value.length;
      if (got > MAX_BYTES) throw new Error('Download exceeded the size limit.');
      sha256.update(value);
      sha512.update(value);
      if (!file.write(Buffer.from(value))) await Promise.race([new Promise((r) => file.once('drain', r)), fileErr]);
      if (onProgress) onProgress(total ? Math.min(1, got / total) : null, got);
    }
    await new Promise((r, j) => file.end((e) => (e ? j(e) : r())));
    return { sha256: sha256.digest('hex'), sha512: sha512.digest('hex') };
  } catch (e) {
    if (file) file.destroy();
    fs.rmSync(dest, { force: true });
    if (ctrl.signal.aborted) throw new Error(`Download stalled (no data for ${STALL_MS / 1000}s): ${url}`);
    throw e;
  } finally {
    clearTimeout(stall);
  }
}

// Compares against a published SHA-256 (64 hex) or SHA-512 (128 hex, used by .NET).
// Returns true when it matched, false when there was no published hash at all.
function hashMatches(actual, expected, label) {
  if (!expected) return false;
  const want = String(expected).toLowerCase();
  const have = want.length === 128 ? actual.sha512 : actual.sha256;
  if (have !== want) throw new Error(`${label}: checksum mismatch. Expected ${want}, got ${have}. The file was deleted.`);
  return true;
}

function run(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 1 << 26, timeout: 30 * 60000 }, (err, _o, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve()));
  });
}

// Refuse anything that unpacked outside `dest`, or any link/junction (a link could point anywhere).
function checkTree(dest) {
  const root = fs.realpathSync(dest);
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) throw new Error(`Archive contains a link (${name}); refusing it.`);
      const rel = path.relative(root, fs.realpathSync(p));
      if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Archive entry escapes the install folder (${name}).`);
      if (st.isDirectory()) walk(p);
    }
  };
  walk(root);
}

// Unpacks .zip and .tar.gz with Windows' tar.exe (bsdtar, which blocks ..\ paths). If tar fails
// on a .zip, the half-written folder is removed and .NET's ZipFile (which also rejects paths
// outside the target) is tried once. `exclude` skips matching paths (tar only).
async function expandZip(zip, dest, exclude = []) {
  fs.mkdirSync(dest, { recursive: true });
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  let ok = false;
  if (fs.existsSync(tar)) {
    try { await run(tar, ['-xf', zip, '-C', dest, ...exclude.flatMap((x) => ['--exclude', x])]); ok = true; } catch { /* try ZipFile */ }
  }
  if (!ok) {
    if (!/\.zip$/i.test(zip)) throw new Error(`Could not unpack ${path.basename(zip)}.`);
    fs.rmSync(dest, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    fs.mkdirSync(dest, { recursive: true });
    const q = (s) => s.replace(/'/g, "''");
    await run('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${q(zip)}', '${q(dest)}')`]);
  }
  try { checkTree(dest); } catch (e) {
    fs.rmSync(dest, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    throw e;
  }
}

module.exports = { download, hashMatches, expandZip, isHttps };
