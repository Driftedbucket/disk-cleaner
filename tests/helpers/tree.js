const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const windows = process.platform === 'win32';

// Makes files in a fresh temp folder, removed after the test. A name ending in / is a folder.
function makeTree(t, files = []) {
  // By its real path: macOS hands out temp folders behind a link, Windows by a short name.
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'disk-cleaner-core-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  addFiles(base, files);
  return base;
}

function addFiles(base, files) {
  for (const name of files) {
    const full = path.join(base, name);
    fs.mkdirSync(name.endsWith('/') ? full : path.dirname(full), { recursive: true });
    if (!name.endsWith('/')) fs.writeFileSync(full, 'x'.repeat(5000));
  }
}

// A junction on Windows, which needs no special rights, and a symlink elsewhere.
const linkFolder = (target, link) => fs.symlinkSync(target, link, 'junction');

// A junction to a folder by the name of its volume, which lstat takes for an ordinary folder.
function mountFolder(target, link) {
  const { root } = path.parse(target);
  const volume = execFileSync('mountvol', [root, '/L'], { encoding: 'utf8' }).trim();
  execFileSync('cmd', ['/c', 'mklink', '/J', link, path.join(volume, path.relative(root, target))], { stdio: 'ignore' });
}

function git(cwd, ...args) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const config = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'core.autocrlf=false'];
  return execFileSync('git', [...config, ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function makeRepo(dir, { ignore = [], track = [] } = {}) {
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, '.gitignore'), ignore.join('\n'));
  git(dir, 'add', '-f', '.gitignore', ...track);
  git(dir, 'commit', '-qm', 'Start');
}

module.exports = { addFiles, git, linkFolder, makeRepo, makeTree, mountFolder, windows };
