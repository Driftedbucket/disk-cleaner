const fsp = require('fs/promises');
const path = require('path');
const { contains, isFolder, isMisread, isRealFolder, keyOf, overlaps, realOrSame, throwIfAborted } = require('./paths');
const { matchRule, mayMatch } = require('./rules');

// Deep enough for a mobile app inside a monorepo inside a folder of projects.
const MAX_DEPTH = 12;

// Never entered: what lies in here was installed as a whole, and its package.json files are not
// projects anybody can run an install in.
const OPAQUE = new Set([
  'node_modules', 'bower_components', 'jspm_packages', 'vendor', 'Pods', 'venv', 'env', 'site-packages', '__pycache__',
  'AppData', '$Recycle.Bin', '$RECYCLE.BIN', 'System Volume Information',
]);

const SYSTEM = {
  win32: ['Windows', 'Windows.old', 'Program Files', 'Program Files (x86)', 'ProgramData', 'Recovery', 'PerfLogs'],
  darwin: ['System', 'Library', 'Applications', 'usr', 'bin', 'sbin', 'opt', 'private', 'dev', 'cores'],
  linux: ['bin', 'boot', 'dev', 'etc', 'lib', 'lib64', 'opt', 'proc', 'run', 'sbin', 'snap', 'sys', 'usr', 'var'],
};

const isDotFolder = (name) => name.startsWith('.');
const HISTORY = new Set(['.git', '.hg', '.svn', '.jj']);

// Folders with a leading dot belong to tools. Editors keep whole extensions there, each with a
// package.json and node_modules that no install would bring back. The same goes for the insides of
// an installed app: Something.app on macOS, resources/app in Electron.
// The exception is git worktrees, full checkouts that tools like to keep in .<tool>/worktrees.
function mayEnter(parent, name) {
  if (HISTORY.has(name) || OPAQUE.has(name) || name.endsWith('.app')) return false;
  if (inDotFolder(parent)) return name === 'worktrees';
  if (name === 'app' && path.basename(parent) === 'resources') return false;
  return parent !== path.parse(parent).root || !(SYSTEM[process.platform] || SYSTEM.linux).includes(name);
}

// Whatever root was chosen, a package inside node_modules is no project of its own.
const isInstalled = (full) => path.dirname(full).split(path.sep).some((name) => name === 'node_modules' || name === 'site-packages');

// Inside .worktrees itself lie the checkouts; in any other dot folder, only `worktrees` is of interest.
const inDotFolder = (parent) => isDotFolder(path.basename(parent)) && path.basename(parent) !== '.worktrees';

// Decides where a scan may look, for the walk and again for the check before deleting.
async function createBounds({ roots, home, ignore = [], platform = process.platform }) {
  const real = (list) => Promise.all(list.filter((p) => typeof p === 'string' && path.isAbsolute(p)).map(realOrSame));
  const [realHome] = await real([home]);
  const realRoots = await real(roots);
  const ignored = await real(ignore);
  const closed = new Set(['AppData', 'Library'].map((name) => keyOf(path.join(realHome, name), platform)));

  return {
    home: realHome,
    roots: realRoots,
    mayEnter: (parent, name) => mayEnter(parent, name) && !closed.has(keyOf(path.join(parent, name), platform)),
    isIgnored: (full) => ignored.some((p) => contains(p, full, platform)),
    // The folder itself, whatever a rule says about it. A project's folder is never directly in home
    // or on a bare drive: there, .gradle and .expo are the tools' own, with sign-ins inside.
    mayList(full) {
      const parent = path.dirname(full);
      return keyOf(parent, platform) !== keyOf(realHome, platform)
        && (!inDotFolder(parent) || realRoots.includes(parent))
        && parent !== path.parse(full).root
        && !isInstalled(full)
        && !isMisread(full, platform)
        && ![realHome, ...realRoots].some((kept) => contains(full, kept, platform))
        && !ignored.some((p) => overlaps(p, full, platform));
    },
  };
}

const look = (dir) => fsp.readdir(dir).catch(() => null);

// Finds folders that a rule matches under the roots. Only names are read.
// -> [{ path, name, root, match }]
async function discover(bounds, { platform = process.platform, skip = [], signal, onFolder = () => {}, maxDepth = MAX_DEPTH } = {}) {
  const key = (p) => keyOf(p, platform);
  const skipped = new Set(skip.map(key)); // caches listed on their own
  const found = new Map();
  const reached = new Map(); // folder -> depth, so that overlapping roots are walked once

  async function walk(dir, depth, root) {
    throwIfAborted(signal);
    const before = reached.get(key(dir));
    if (before !== undefined && before <= depth) return;
    reached.set(key(dir), depth);

    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return; // unreadable or gone: nothing to find there
    }
    onFolder(dir);
    const names = entries.map((e) => e.name);
    await Promise.all(entries.map(async (entry) => {
      const { name } = entry;
      const full = path.join(dir, name);
      const listable = mayMatch(name);
      const enterable = depth < maxDepth && bounds.mayEnter(dir, name);
      if (entry.isFile() || (!listable && !enterable)) return;
      if (skipped.has(key(full)) || bounds.isIgnored(full) || !await isFolder(entry, full)) return;
      if (listable && bounds.mayList(full)) {
        const match = await matchRule({ parent: dir, name, beside: names, root, look });
        if (match) {
          if (!found.has(key(full))) found.set(key(full), { path: full, name, root, match });
          return;
        }
      }
      if (enterable) await walk(full, depth + 1, root);
    }));
  }

  const roots = [];
  for (const root of bounds.roots) if (await isRealFolder(root) && !bounds.isIgnored(root)) roots.push(root);
  await Promise.all(roots.map((root) => walk(root, 0, root)));
  throwIfAborted(signal);
  return [...found.values()];
}

module.exports = { createBounds, discover, look };
