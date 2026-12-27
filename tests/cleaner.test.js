const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { createCleaner, idOf } = require('../src/core/cleaner');
const { tempDir, write } = require('./helpers/temp');

const windows = process.platform === 'win32';
const root = !windows && process.getuid() === 0;

const itemFor = (folder, extra) => ({ id: idOf(folder), path: folder, name: path.basename(folder), bytes: 1000, files: 2, ...extra });
const hiddenFor = (folder) => path.join(path.dirname(folder), `.disk-cleaner-${idOf(folder)}`);

function cleaner(options) {
  return createCleaner({
    verify: async () => ({ ok: true }),
    measure: async () => { throw new Error('nothing should be left to measure'); },
    trash: async () => { throw new Error('the bin was not asked for'); },
    ...options,
  });
}

function project(t) {
  const dir = tempDir(t, 'cleaner');
  const folder = path.join(dir, 'node_modules');
  write(dir, { 'package.json': '{}', 'node_modules/a/index.js': '1', 'node_modules/@x/b/lib/deep.js': '2' });
  return { dir, folder, item: itemFor(folder) };
}

// The real file system, with some calls replaced.
const fakeFs = (promises) => ({ ...fs, promises: { ...fs.promises, ...promises } });
const failure = (code) => Object.assign(new Error(`${code}: made up`), { code });

test('deletes the folder and nothing beside it', async (t) => {
  const { dir, item } = project(t);
  assert.deepEqual(await cleaner().clean(item), { ok: true, message: 'Deleted node_modules.', freed: 1000 });
  assert.deepEqual(fs.readdirSync(dir), ['package.json']);
});

test('deletes nothing when the check says no, fails or answers nonsense', async (t) => {
  const { dir, item } = project(t);
  const verdicts = [
    [async () => ({ ok: false, reason: 'Git tracks files in it.' }), /Git tracks/],
    [async () => { throw new Error('disk gone'); }, /disk gone/],
    [async () => undefined, /no longer looks safe/],
    [async () => ({ ok: 'yes' }), /no longer looks safe/],
  ];
  for (const [verify, message] of verdicts) {
    const result = await cleaner({ verify }).clean(item);
    assert.equal(result.ok, false);
    assert.equal(result.freed, 0);
    assert.match(result.message, message);
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['node_modules', 'package.json']);
});

test('says when the folder has gone already', async (t) => {
  const { item, folder } = project(t);
  fs.rmSync(folder, { recursive: true });
  const result = await cleaner().clean(item);
  assert.equal(result.ok, false);
  assert.equal(result.gone, true);
});

test('refuses anything but an absolute path to a folder', async (t) => {
  const { dir } = project(t);
  for (const bad of [null, {}, itemFor('node_modules'), itemFor(path.join(dir, 'package.json'))]) {
    assert.equal((await cleaner().clean(bad)).ok, false);
  }
  assert.ok(fs.existsSync(path.join(dir, 'package.json')));
});

test('a link in the place of the folder is refused, and its target kept', async (t) => {
  const { dir, folder } = project(t);
  const link = path.join(dir, 'build');
  fs.symlinkSync(folder, link, 'junction');
  assert.equal((await cleaner().clean(itemFor(link))).ok, false);
  assert.ok(fs.existsSync(path.join(folder, 'a', 'index.js')));
});

test('removes links inside, and keeps what they point at', async (t) => {
  const { dir, folder, item } = project(t);
  write(dir, { 'precious/work.txt': 'months of it', 'precious/deep/more.txt': 'and more' });
  const precious = path.join(dir, 'precious');
  fs.symlinkSync(precious, path.join(folder, 'linked'), 'junction');
  fs.symlinkSync(precious, path.join(folder, '@x', 'b', 'linked'), 'junction');
  fs.symlinkSync(path.join(dir, 'nowhere'), path.join(folder, 'dangling'), 'junction');
  fs.linkSync(path.join(precious, 'work.txt'), path.join(folder, 'hard.txt'));
  if (!windows) fs.symlinkSync(path.join(precious, 'work.txt'), path.join(folder, 'soft.txt'));

  assert.equal((await cleaner().clean(item)).ok, true);
  assert.equal(fs.existsSync(folder), false);
  assert.equal(fs.readFileSync(path.join(precious, 'work.txt'), 'utf8'), 'months of it');
  assert.equal(fs.readFileSync(path.join(precious, 'deep', 'more.txt'), 'utf8'), 'and more');
});

test('a folder mounted by volume name is left alone', { skip: !windows }, async (t) => {
  const { dir, folder, item } = project(t);
  write(dir, { 'precious/work.txt': 'months of it' });
  const precious = path.join(dir, 'precious');
  const volume = execFileSync('mountvol', [path.parse(dir).root, '/L'], { encoding: 'utf8' }).trim();
  const target = path.join(volume, path.relative(path.parse(dir).root, precious));
  execFileSync('cmd', ['/c', 'mklink', '/J', path.join(folder, 'mounted'), target], { stdio: 'ignore' });

  await cleaner({ measure: async () => ({ bytes: 0, files: 0 }) }).clean(item);
  assert.equal(fs.readFileSync(path.join(precious, 'work.txt'), 'utf8'), 'months of it');
});

test('a folder on another disk is left alone', async (t) => {
  const { folder, item } = project(t);
  const mounted = `.disk-cleaner-${idOf(folder)}${path.sep}a`;
  const lstat = async (file, options) => {
    const info = await fs.promises.lstat(file, options);
    if (file.endsWith(mounted)) info.dev += 1n;
    return info;
  };
  const result = await cleaner({ measure: async () => ({ bytes: 0, files: 1 }), fsys: fakeFs({ lstat }) }).clean(item);
  assert.equal(result.ok, false);
  assert.ok(fs.existsSync(path.join(hiddenFor(folder), 'a', 'index.js')));
});

test('deletes read-only files and folders', async (t) => {
  const { folder, item } = project(t);
  fs.chmodSync(path.join(folder, 'a', 'index.js'), 0o444);
  fs.chmodSync(path.join(folder, 'a'), 0o555);
  fs.chmodSync(path.join(folder, '@x', 'b', 'lib'), 0o555);
  if (windows) execFileSync('attrib', ['+r', path.join(folder, 'a')]);
  assert.equal((await cleaner().clean(item)).ok, true);
  assert.equal(fs.existsSync(folder), false);
});

test('a read-only file shared by a hard link stays read-only outside', async (t) => {
  const { dir, folder, item } = project(t);
  write(dir, { 'store.js': 'shared' });
  const store = path.join(dir, 'store.js');
  fs.chmodSync(store, 0o444);
  fs.linkSync(store, path.join(folder, 'a', 'shared.js'));
  assert.equal((await cleaner().clean(item)).ok, true);
  assert.equal(fs.statSync(store).mode & 0o222, 0);
  fs.chmodSync(store, 0o644);
});

test('deletes paths longer than Windows usually allows', async (t) => {
  const { dir, folder, item } = project(t);
  let deep = folder;
  while (deep.length < 600) deep = path.join(deep, 'a-rather-long-folder-name-for-a-package');
  fs.mkdirSync(deep, { recursive: true });
  fs.writeFileSync(path.join(deep, 'index.js'), '1');
  assert.equal((await cleaner().clean(item)).ok, true);
  assert.deepEqual(fs.readdirSync(dir), ['package.json']);
});

test('deletes many files', async (t) => {
  const { folder, item } = project(t);
  for (let i = 0; i < 60; i++) {
    write(folder, Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`p${i}/lib/${n}.js`, 'x'])));
  }
  assert.equal((await cleaner().clean(item)).ok, true);
  assert.equal(fs.existsSync(folder), false);
});

test('an older leftover of the same name is neither merged with nor replaced', async (t) => {
  const { dir, folder, item } = project(t);
  const old = hiddenFor(folder);
  write(old, { 'old.txt': 'older' });
  const used = [];
  const rename = (from, to) => { used.push(path.basename(to)); return fs.promises.rename(from, to); };
  assert.equal((await cleaner({ fsys: fakeFs({ rename }) }).clean(item)).ok, true);
  assert.deepEqual(used, [`${path.basename(old)}-2`]);
  assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(old), 'package.json']);
  assert.equal(fs.readFileSync(path.join(old, 'old.txt'), 'utf8'), 'older');
});

test('cleans a leftover like any other folder', async (t) => {
  const { dir, folder } = project(t);
  const leftover = hiddenFor(folder);
  fs.renameSync(folder, leftover);
  assert.equal((await cleaner().clean(itemFor(leftover))).ok, true);
  assert.deepEqual(fs.readdirSync(dir), ['package.json']);
});

test('a folder in use is left exactly as it was', async (t) => {
  const { dir, folder, item } = project(t);
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    const result = await cleaner({ fsys: fakeFs({ rename: async () => { throw failure(code); } }) }).clean(item);
    assert.deepEqual([result.ok, result.freed], [false, 0]);
    assert.match(result.message, /in use or protected, so nothing was deleted/);
  }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['node_modules', 'package.json']);
  assert.ok(fs.existsSync(path.join(folder, '@x', 'b', 'lib', 'deep.js')));
});

test('a program running inside the folder keeps all of it on Windows', { skip: !windows }, async (t) => {
  const { folder, item } = project(t);
  const child = spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], { cwd: path.join(folder, 'a') });
  await new Promise((resolve) => child.stdout.once('data', resolve));
  const result = await cleaner().clean(item);
  child.kill();
  await new Promise((resolve) => child.once('exit', resolve));
  assert.equal(result.ok, false);
  assert.match(result.message, /in use/);
  assert.ok(fs.existsSync(path.join(folder, '@x', 'b', 'lib', 'deep.js')));
});

test('a moment of being in use is waited out', async (t) => {
  const { folder, item } = project(t);
  let tries = 0;
  const rename = async (from, to) => {
    if (++tries < 3) throw failure('EBUSY');
    return fs.promises.rename(from, to);
  };
  assert.equal((await cleaner({ fsys: fakeFs({ rename }) }).clean(item)).ok, true);
  assert.equal(fs.existsSync(folder), false);
});

test('puts back a folder that was swapped after the check', async (t) => {
  const { dir, folder, item } = project(t);
  const verify = async () => {
    fs.renameSync(folder, path.join(dir, 'moved-away'));
    write(dir, { 'node_modules/mine.txt': 'not the folder that was checked' });
    return { ok: true };
  };
  const result = await cleaner({ verify }).clean(item);
  assert.equal(result.ok, false);
  assert.match(result.message, /changed while it was checked/);
  assert.ok(fs.existsSync(path.join(folder, 'mine.txt')));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['moved-away', 'node_modules', 'package.json']);
});

test('a swapped folder that cannot go back is kept under a name no scan lists, and the message says where', async (t) => {
  const { dir, folder, item } = project(t);
  const verify = async () => {
    fs.renameSync(folder, path.join(dir, 'moved-away'));
    write(dir, { 'node_modules/mine.txt': 'not the folder that was checked' });
    return { ok: true };
  };
  // Something takes the old name as soon as it is free, as a running install would.
  const rename = async (from, to) => {
    await fs.promises.rename(from, to);
    if (from === folder) write(dir, { 'node_modules/new.txt': 'made meanwhile' });
  };
  const result = await cleaner({ verify, fsys: fakeFs({ rename }) }).clean(item);
  const kept = `${folder}.kept-by-disk-cleaner`;
  assert.equal(result.ok, false);
  assert.ok(result.message.includes(kept), result.message);
  assert.ok(fs.existsSync(path.join(kept, 'mine.txt')));
  assert.ok(fs.existsSync(path.join(folder, 'new.txt')));
});

test('a swapped folder that cannot be renamed again is still named in the message', async (t) => {
  const { dir, folder, item } = project(t);
  const verify = async () => {
    fs.renameSync(folder, path.join(dir, 'moved-away'));
    write(dir, { 'node_modules/mine.txt': 'not the folder that was checked' });
    return { ok: true };
  };
  const rename = async (from, to) => {
    if (from !== folder) throw failure('EPERM');
    return fs.promises.rename(from, to);
  };
  const result = await cleaner({ verify, fsys: fakeFs({ rename }) }).clean(item);
  assert.equal(result.ok, false);
  assert.match(result.message, /changed while it was checked/);
  assert.ok(result.message.includes(hiddenFor(folder)), result.message);
  assert.ok(fs.existsSync(path.join(hiddenFor(folder), 'mine.txt')));
});

test('a deletion that fails halfway says what is left and where', async (t) => {
  const { folder, item } = project(t);
  const unlink = async (file) => {
    if (file.endsWith('deep.js')) throw failure('EPERM');
    return fs.promises.unlink(file);
  };
  const measured = [];
  const measure = async (dir) => { measured.push(dir); return { bytes: 300, files: 1 }; };
  const result = await cleaner({ measure, fsys: fakeFs({ unlink }) }).clean(item);
  const hidden = hiddenFor(folder);
  assert.equal(result.ok, false);
  assert.equal(result.freed, 700);
  assert.deepEqual(result.left, { path: hidden, bytes: 300, files: 1 });
  assert.match(result.message, /^1 file or folder could not be deleted/);
  assert.ok(result.message.endsWith(hidden));
  assert.deepEqual(measured, [hidden]);
  assert.deepEqual(fs.readdirSync(hidden), ['@x'], 'the rest is gone');
});

test('claims no freed space when what is left cannot be measured', async (t) => {
  const { item } = project(t);
  const result = await cleaner({ fsys: fakeFs({ unlink: async () => { throw failure('EPERM'); } }) }).clean(item);
  assert.equal(result.freed, 0);
  assert.equal(result.left.bytes, null);
});

test('a file that cannot be deleted on this system is reported', { skip: windows || root }, async (t) => {
  const { dir, item } = project(t);
  fs.chmodSync(dir, 0o555);
  const result = await cleaner().clean(item);
  fs.chmodSync(dir, 0o755);
  assert.equal(result.ok, false);
  assert.match(result.message, /in use or protected/);
});

test('moves to the bin under its own name, and frees nothing yet', async (t) => {
  const { dir, folder, item } = project(t);
  const trashed = [];
  const result = await cleaner({ trash: async (p) => trashed.push(p), platform: 'win32' }).clean(item, { toTrash: true });
  assert.deepEqual([result.ok, result.freed], [true, 0]);
  assert.match(result.message, /Recycle Bin/);
  assert.deepEqual(trashed, [folder]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['node_modules', 'package.json'], 'no rename');
});

test('a folder swapped after the check does not go to the bin', async (t) => {
  const { dir, folder, item } = project(t);
  const trashed = [];
  const verify = async () => {
    fs.renameSync(folder, path.join(dir, 'moved-away'));
    write(dir, { 'node_modules/mine.txt': 'not the folder that was checked' });
    return { ok: true };
  };
  const result = await cleaner({ verify, trash: async (p) => trashed.push(p) }).clean(item, { toTrash: true });
  assert.match(result.message, /changed while it was checked/);
  assert.deepEqual(trashed, []);
});

test('a bin that refuses leads to a message, not a deletion', async (t) => {
  const { folder, item } = project(t);
  const result = await cleaner({ trash: async () => { throw new Error('too big'); }, platform: 'linux' }).clean(item, { toTrash: true });
  assert.equal(result.ok, false);
  assert.match(result.message, /Trash.*too big/);
  assert.ok(fs.existsSync(folder));
});
