const fs = require('fs');
const os = require('os');
const path = require('path');

// The usual places people keep code. Only the ones that exist on this machine become roots.
const USUAL_FOLDERS = [['source', 'repos'], ['code'], ['projects'], ['dev'], ['Documents'], ['OneDrive', 'Documents']];
const OLD_DAYS = 30;
const MAX_DAYS = 3650;

function usualRoots(home, exists = fs.existsSync) {
  return USUAL_FOLDERS.map((parts) => path.join(home, ...parts)).filter((p) => exists(p));
}

const validDays = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_DAYS;

// Windows and macOS see the same folder whatever the case of its letters.
const foldCase = (p, platform) => (platform === 'linux' ? p : p.toLowerCase());

const pathsOf = (platform) => (platform === 'win32' ? path.win32 : path.posix);

function isInside(folder, parent, platform = process.platform) {
  const p = pathsOf(platform);
  const relative = p.relative(foldCase(parent, platform), foldCase(folder, platform));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${p.sep}`) && !p.isAbsolute(relative));
}

function systemFolders(platform, env) {
  if (platform === 'win32') {
    return [env.SystemRoot || 'C:\\Windows', env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData].filter(Boolean);
  }
  if (platform === 'darwin') return ['/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/etc'];
  return ['/usr', '/bin', '/sbin', '/lib', '/etc', '/opt', '/snap', '/proc', '/sys', '/dev'];
}

// Installed programs carry a node_modules with a package.json beside it too, and look just like a
// project. So no root may lie in a folder programs live in, or hold one: that rules out C:\ and /,
// while a second drive full of code is fine. The home folder is fine as well, because the walk
// skips its AppData and Library.
function rootProblem(folder, { home, platform = process.platform, env = process.env }) {
  const p = pathsOf(platform);
  const system = systemFolders(platform, env);
  if (system.some((s) => isInside(folder, s, platform))) return 'That folder belongs to the system or to installed programs.';
  if (system.some((s) => isInside(s, folder, platform))) {
    return 'That folder holds the system and installed programs. Choose the folder your code is in.';
  }
  const appData = platform === 'win32' ? 'AppData' : 'Library';
  if (platform !== 'linux' && isInside(folder, p.join(home, appData), platform)) return 'That folder holds the data of installed programs.';
  return null;
}

const absolutePaths = (list, p) => list.filter((f) => typeof f === 'string' && p.isAbsolute(f)).map((f) => p.resolve(f));

// Unknown or broken values fall back one by one, so a hand edit gone wrong loses only that value.
function normalise(raw, { roots, allowed, platform }) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const p = pathsOf(platform);
  return {
    roots: Array.isArray(value.roots) ? absolutePaths(value.roots, p).filter(allowed) : roots(),
    oldDays: validDays(value.oldDays) ? value.oldDays : OLD_DAYS,
    ignore: Array.isArray(value.ignore) ? absolutePaths(value.ignore, p) : [],
    toTrash: value.toTrash === true,
  };
}

// Settings in userData/settings.json: { roots, oldDays, ignore, toTrash }. See docs/CONTRACT.md.
// platform is the one the folders belong to: the demo shows a Windows machine on any system.
function createSettings({ file, home = os.homedir(), defaultRoots, platform = process.platform, env = process.env, fsys = fs } = {}) {
  const p = pathsOf(platform);

  // A link to C:\ is as wide a root as C:\ itself.
  function realPath(folder) {
    try {
      return fsys.realpathSync.native(folder);
    } catch {
      return folder;
    }
  }
  const problemWith = (folder) => rootProblem(folder, { home, platform, env })
    || rootProblem(realPath(folder), { home: realPath(home), platform, env });
  const defaults = {
    roots: defaultRoots ? () => [...defaultRoots] : () => usualRoots(home, fsys.existsSync),
    allowed: (folder) => !problemWith(folder),
    platform,
  };

  function load() {
    let text;
    try {
      text = fsys.readFileSync(file, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('disk-cleaner: could not read settings:', err.message);
      return normalise(null, defaults);
    }
    try {
      return normalise(JSON.parse(text), defaults);
    } catch (err) {
      // Keep the broken file next to the new one, in case it held roots worth copying back.
      console.error('disk-cleaner: settings file is broken, starting from defaults:', err.message);
      try { fsys.renameSync(file, `${file}.broken`); } catch { /* best effort */ }
      return normalise(null, defaults);
    }
  }

  let current = load();
  const get = () => ({ ...current, roots: [...current.roots], ignore: [...current.ignore] });

  // Written beside the real file and renamed over it, so a crash mid-write never leaves half a file.
  function save(next) {
    fsys.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fsys.writeFileSync(temp, JSON.stringify(next, null, 2) + '\n');
    fsys.renameSync(temp, file);
    current = next;
    return get();
  }

  const same = (a, b) => foldCase(a, platform) === foldCase(b, platform);

  function absolute(folder, what) {
    if (typeof folder !== 'string' || !p.isAbsolute(folder)) throw new Error(`${what} must be an absolute path.`);
    return p.resolve(folder);
  }

  function add(key, folder) {
    if (current[key].some((p) => same(p, folder))) return get();
    return save({ ...current, [key]: [...current[key], folder] });
  }

  const remove = (key, folder) => save({ ...current, [key]: current[key].filter((p) => !same(p, folder)) });

  return {
    get,
    addRoot(folder) {
      const root = absolute(folder, 'A root');
      const problem = problemWith(root);
      if (problem) throw new Error(problem);
      return add('roots', root);
    },
    removeRoot: (folder) => remove('roots', absolute(folder, 'A root')),
    addIgnore: (folder) => add('ignore', absolute(folder, 'An ignored folder')),
    removeIgnore: (folder) => remove('ignore', absolute(folder, 'An ignored folder')),
    setOldDays(days) {
      const n = Number(days);
      if (!validDays(n)) throw new Error(`Days must be a whole number from 1 to ${MAX_DAYS}.`);
      return save({ ...current, oldDays: n });
    },
    setToTrash: (on) => save({ ...current, toTrash: on === true }),
  };
}

module.exports = { createSettings, usualRoots, rootProblem, isInside, OLD_DAYS };
