const childProcess = require('child_process');
const fsp = require('fs/promises');
const path = require('path');
const { keyOf, mapLimit, throwIfAborted } = require('./paths');

// Read-only by construction: a scan must never take a lock or run code a repo's own config names.
const SAFE_CONFIG = ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '-c', 'color.ui=false'];

// Variables that would point git at some other repo than the folder it is asked about.
const INHERITED = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
];

function gitEnv(top, base = process.env) {
  const env = { ...base };
  // Copied variables lose Windows' case-insensitivity, so the names are compared in upper case.
  for (const name of Object.keys(env)) if (INHERITED.includes(name.toUpperCase())) delete env[name];
  return {
    ...env,
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    // A folder whose .git is broken must not borrow the answer of a repo further up.
    GIT_CEILING_DIRECTORIES: path.dirname(top),
  };
}

function createGit({ execFile = childProcess.execFile, bin = 'git', timeoutMs = 30_000, platform = process.platform, env = process.env } = {}) {
  const repos = new Map(); // folder -> is there a .git in it
  const listings = new Map(); // repo -> every tracked path and its parent folders
  // Git writes paths with forward slashes; macOS may store accents in another form than git does.
  const key = (p) => keyOf(p.split(path.sep).join('/').normalize('NFC'), platform);

  function run(top, args, { input, ok = [], signal } = {}) {
    return new Promise((resolve, reject) => {
      // Not run inside the repo: Windows looks for git.exe in the current folder before the PATH.
      const options = {
        cwd: path.dirname(process.execPath), env: gitEnv(top, env), timeout: timeoutMs, maxBuffer: 256 << 20,
        windowsHide: true, encoding: 'utf8', signal,
      };
      const child = execFile(bin, ['-C', top, ...SAFE_CONFIG, ...args], options, (err, stdout) => {
        if (!err || ok.includes(err.code)) resolve(stdout || '');
        else reject(err);
      });
      if (input !== undefined && child?.stdin) {
        child.stdin.on('error', () => {}); // git left early; its exit code says why
        child.stdin.end(input);
      }
    });
  }

  function hasGit(dir) {
    if (!repos.has(dir)) {
      repos.set(dir, fsp.lstat(path.join(dir, '.git')).then(() => true, (err) => (['ENOENT', 'ENOTDIR'].includes(err.code) ? false : null)));
    }
    return repos.get(dir);
  }

  // Every repo around a folder, nearest first. All of them count, not just the nearest: a repo
  // made inside another one leaves the files the outer one already tracked.
  async function reposAround(folder) {
    const tops = [];
    for (let dir = path.dirname(folder); ; dir = path.dirname(dir)) {
      if (await hasGit(dir) !== false) tops.push(dir);
      if (dir === path.dirname(dir)) return tops;
    }
  }

  // Reads the whole index once per repo and matches here, so a hundred folders cost one git and
  // the comparison follows the file system's own case rules. Null when git cannot say.
  function trackedIn(top, signal) {
    if (!listings.has(top)) {
      listings.set(top, run(top, ['ls-files', '-z'], { signal }).then((out) => {
        const tracked = new Set();
        for (const file of out.split('\0')) {
          let p = key(file);
          while (p && !tracked.has(p)) {
            tracked.add(p);
            p = p.slice(0, Math.max(0, p.lastIndexOf('/')));
          }
        }
        return tracked;
      }, () => null));
    }
    return listings.get(top);
  }

  async function ignoredIn(top, folders, signal) {
    // The ./ keeps a name that starts with a colon from being read as pathspec magic.
    const names = folders.map((f) => `./${path.relative(top, f).split(path.sep).join('/')}`);
    try {
      const out = await run(top, ['check-ignore', '-z', '--stdin'], { input: names.map((n) => `${n}\0`).join(''), ok: [1], signal });
      const ignored = new Set(out.split('\0'));
      return names.map((n) => ignored.has(n));
    } catch {
      return names.map(() => null);
    }
  }

  // For each folder: the nearest repo or null, whether git tracks anything in it, and whether git
  // ignores it. `tracked` and `ignored` are null when git could not say.
  async function classify(folders, { signal } = {}) {
    const answers = await mapLimit(folders, 8, async (folder) => {
      const tops = await reposAround(folder);
      const each = await Promise.all(tops.map(async (top) => {
        const tracked = await trackedIn(top, signal);
        return tracked && tracked.has(key(path.relative(top, folder)));
      }));
      const tracked = each.includes(true) || (each.includes(null) ? null : false);
      return { folder, repo: tops[0] || null, tracked, ignored: false };
    });
    throwIfAborted(signal);

    const groups = Map.groupBy(answers.filter((a) => a.repo && a.tracked === false), (a) => a.repo);
    await mapLimit([...groups], 4, async ([top, group]) => {
      const ignored = await ignoredIn(top, group.map((a) => a.folder), signal);
      group.forEach((answer, i) => { answer.ignored = ignored[i]; });
    });
    throwIfAborted(signal);
    return new Map(answers.map(({ folder, ...answer }) => [folder, answer]));
  }

  return { classify };
}

module.exports = { createGit, gitEnv };
