const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { measure, survey } = require('../src/core/measure');
const { linkFolder, makeTree, mountFolder, windows } = require('./helpers/tree');

const allocated = (...parts) => fs.lstatSync(path.join(...parts)).blocks * 512;

test('counts allocated space and files at every depth', async (t) => {
  const base = makeTree(t, ['m/a.js', 'm/b/c.js', 'm/b/d/e.js', 'm/empty/']);
  assert.deepEqual(await measure(path.join(base, 'm')), {
    bytes: 3 * allocated(base, 'm/a.js'), files: 3, hasRepo: false, hasMount: false, unreadable: 0,
  });
});

test('a file with a hard link outside frees nothing, one linked inside counts once', async (t) => {
  const base = makeTree(t, ['store.js', 'm/a.js', 'm/deep/']);
  fs.linkSync(path.join(base, 'store.js'), path.join(base, 'm/shared.js'));
  fs.linkSync(path.join(base, 'm/a.js'), path.join(base, 'm/deep/again.js'));
  const { bytes, files } = await measure(path.join(base, 'm'));
  assert.equal(bytes, allocated(base, 'm/a.js'));
  assert.equal(files, 3);
});

test('a sparse file counts for what it takes, not its length', async (t) => {
  const base = makeTree(t, ['m/a.js']);
  const file = path.join(base, 'm/sparse.bin');
  fs.writeFileSync(file, '');
  if (windows) execFileSync('fsutil', ['sparse', 'setflag', file]);
  fs.truncateSync(file, 50_000_000);
  assert.ok((await measure(path.join(base, 'm'))).bytes < 1_000_000);
});

test('does not follow links, even in a loop', async (t) => {
  const base = makeTree(t, ['big/a.bin', 'big/b.bin', 'big/.git/HEAD', 'm/a.js']);
  linkFolder(path.join(base, 'big'), path.join(base, 'm/link'));
  linkFolder(path.join(base, 'm'), path.join(base, 'm/loop'));
  const result = await measure(path.join(base, 'm'));
  assert.equal(result.hasRepo, false);
  assert.equal(result.files, 3);
  assert.ok(result.bytes < 2 * allocated(base, 'm/a.js'));
});

test('does not enter a folder mounted by volume name', { skip: !windows }, async (t) => {
  const base = makeTree(t, ['precious/a.bin', 'precious/b.bin', 'm/a.js']);
  mountFolder(path.join(base, 'precious'), path.join(base, 'm/mounted'));
  const result = await measure(path.join(base, 'm'));
  assert.equal(result.files, 1);
  assert.equal(result.hasMount, true);
  assert.equal((await survey(path.join(base, 'm'))).hasMount, true);
});

test('sees a .git folder or file at any depth', async (t) => {
  const base = makeTree(t, ['a/b/c/.git/HEAD', 'w/b/.git', 'n/.github/x', 'n/.gitignore']);
  for (const [name, expected] of [['a', true], ['w', true], ['n', false]]) {
    assert.equal((await measure(path.join(base, name))).hasRepo, expected);
    assert.equal((await survey(path.join(base, name))).hasRepo, expected);
  }
});

test('says when something could not be read', async (t) => {
  const base = makeTree(t, ['m/a.js', 'file.txt']);
  assert.equal((await measure(path.join(base, 'gone'))).unreadable, 1);
  assert.equal((await measure(path.join(base, 'file.txt'))).unreadable, 1);
  const denied = { ...fs, readdir: (dir, options, done) => done(Object.assign(new Error('no'), { code: 'EACCES' })) };
  assert.equal((await measure(path.join(base, 'm'), { fs: denied })).unreadable, 1);
});

test('stops when aborted, before and during', async (t) => {
  const base = makeTree(t, Array.from({ length: 200 }, (_, i) => `m/d${i}/a.js`));
  await assert.rejects(measure(base, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  const controller = new AbortController();
  let calls = 0;
  const counting = {
    ...fs,
    lstat: (...args) => {
      if (++calls === 20) controller.abort();
      return fs.lstat(...args);
    },
  };
  await assert.rejects(measure(base, { signal: controller.signal, fs: counting }), { name: 'AbortError' });
  assert.ok(calls < 150);
});
