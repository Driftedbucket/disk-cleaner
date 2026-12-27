const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');

// Windows and macOS folders are case-insensitive.
const keyOf = (p, platform = process.platform) => (platform === 'linux' ? p : p.toLowerCase());

// True when `child` is `parent` or anywhere below it.
function contains(parent, child, platform = process.platform) {
  const rel = path.relative(keyOf(parent, platform), keyOf(child, platform));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

const overlaps = (a, b, platform) => contains(a, b, platform) || contains(b, a, platform);

// Node keeps a dot or space at the end of a name, but Explorer, git and the Recycle Bin drop it and
// would act on the folder without it.
const isMisread = (p, platform = process.platform) => platform === 'win32' && /[. ](\\|$)/.test(p);

const itemId = (p) => crypto.createHash('sha1').update(p).digest('hex').slice(0, 12);

// The real path, with links and Windows short names (C:\Users\RUNNER~1) resolved, or the path as
// given when it does not exist.
const realOrSame = (p) => fsp.realpath(path.resolve(p)).catch(() => path.resolve(p));

// A real folder, not a link to one. A dirent is not enough to tell: on Windows it calls every
// reparse point a link, and ordinary OneDrive folders are reparse points.
async function isFolder(entry, full) {
  if (entry.isDirectory() && !entry.isSymbolicLink()) return true;
  if (entry.isFile()) return false;
  return isRealFolder(full);
}

// Windows can also mount a folder by volume name, even one on the same disk, and lstat calls that an
// ordinary folder. Only its real path gives it away.
async function leadsElsewhere(full) {
  const [real, parent] = await Promise.all([fsp.realpath(full), fsp.realpath(path.dirname(full))]);
  return keyOf(real) !== keyOf(path.join(parent, path.basename(full)));
}

async function isRealFolder(full) {
  try {
    const stat = await fsp.lstat(full);
    return stat.isDirectory() && !stat.isSymbolicLink() && !await leadsElsewhere(full);
  } catch {
    return false;
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException('The scan was stopped.', 'AbortError');
}

// Runs `task` over the list, at most `limit` at a time, keeping the order of results.
async function mapLimit(list, limit, task) {
  const results = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      results[i] = await task(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return results;
}

module.exports = { keyOf, contains, overlaps, isMisread, itemId, realOrSame, isFolder, isRealFolder, leadsElsewhere, throwIfAborted, mapLimit };
