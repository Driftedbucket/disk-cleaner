const fsp = require('fs/promises');
const path = require('path');
const { isFolder, keyOf, mapLimit, throwIfAborted } = require('./paths');

const MAX_DEPTH = 6;
const MAX_FILES = 3000;
const DAY = 24 * 60 * 60 * 1000;

// Folders and files that tools write by themselves; their dates say nothing about the owner's work.
const NOT_WORK = new Set(['node_modules', 'vendor', 'Pods', 'venv', 'env', '__pycache__', 'dist', 'build', 'out', 'target', 'bin', 'obj', 'coverage']);
const NOT_WORK_FILE = /^(desktop\.ini|thumbs\.db|next-env\.d\.ts|local\.properties|npm-debug\.log.*)$|^~\$|\.(log|tsbuildinfo|pyc|tmp|user|suo)$/i;

const modified = (full) => fsp.lstat(full).then((s) => s.mtimeMs, () => null);

// A clock that was once wrong leaves dates in the future, which would never grow old.
const newest = (times, now) => {
  const known = times.filter((t) => t !== null).map((t) => Math.min(t, now));
  return known.length ? Math.round(known.reduce((a, b) => Math.max(a, b))) : null;
};

// When a project was last worked on: the newest date among its own files, nearest folders first and
// bounded in depth and number. Null when it has none. `skip` holds folders a scan has matched.
async function projectLastUsed(root, { skip = [], now = Date.now(), platform = process.platform, signal, maxFiles = MAX_FILES } = {}) {
  const skipped = new Set(skip.map((p) => keyOf(p, platform)));
  const files = [];
  let level = [root];
  for (let depth = 0; depth <= MAX_DEPTH && level.length && files.length < maxFiles; depth++) {
    const below = await mapLimit(level.slice(0, maxFiles), 16, async (dir) => {
      throwIfAborted(signal);
      const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
      const folders = await Promise.all(entries.map(async (entry) => {
        const full = path.join(dir, entry.name);
        // Dot files are the owner's (.env, .gitignore); dot folders are an editor's or a tool's.
        if (entry.isFile()) {
          if (!NOT_WORK_FILE.test(entry.name) && !entry.name.startsWith('.DS_')) files.push(full);
          return null;
        }
        if (entry.name.startsWith('.') || NOT_WORK.has(entry.name) || skipped.has(keyOf(full, platform))) return null;
        return await isFolder(entry, full) ? full : null;
      }));
      return folders.filter(Boolean);
    });
    level = below.flat();
  }
  return newest(await mapLimit(files.slice(0, maxFiles), 32, modified), now);
}

// When a shared cache was last touched: the newest date of the folder and its top two levels.
async function cacheLastUsed(folder, { now = Date.now(), signal, maxEntries = MAX_FILES } = {}) {
  const all = [folder];
  let level = [folder];
  for (let depth = 0; depth < 2 && all.length < maxEntries; depth++) {
    const below = await mapLimit(level.slice(0, maxEntries), 16, async (dir) => {
      throwIfAborted(signal);
      return (await fsp.readdir(dir).catch(() => [])).map((name) => path.join(dir, name));
    });
    level = below.flat();
    all.push(...level);
  }
  return newest(await mapLimit(all.slice(0, maxEntries), 32, modified), now);
}

const isOld = (lastUsed, oldDays, now = Date.now()) => lastUsed !== null && now - lastUsed > oldDays * DAY;

module.exports = { projectLastUsed, cacheLastUsed, isOld };
