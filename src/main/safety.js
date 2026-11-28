// Small checks shared by the main process. Anything the renderer sends is treated as untrusted.
const path = require('path');

// True if `file` is inside `dir` (not equal to it, not a sibling like "<dir>-x").
// path.relative is case-insensitive on Windows, so C:\Data and c:\data match.
function isInside(dir, file) {
  if (!dir || !file) return false;
  const rel = path.relative(path.resolve(dir), path.resolve(file));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

const TAB_ID = /^tab\d{1,6}$/;
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

function tabId(id) {
  if (typeof id !== 'string' || !TAB_ID.test(id)) throw new Error('Invalid tab id');
  return id;
}

// Catalog and profile ids become folder names, so they must never contain path parts.
function safeId(id) {
  if (typeof id !== 'string' || !SAFE_ID.test(id)) throw new Error(`Invalid id "${id}"`);
  return id;
}

module.exports = { isInside, tabId, safeId, TAB_ID, SAFE_ID };
