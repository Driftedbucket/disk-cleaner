const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { createGit, gitEnv } = require('../src/core/git');
const { git, makeRepo, makeTree, windows } = require('./helpers/tree');

async function classify(base, names, options) {
  const folders = names.map((n) => path.join(base, n));
  const answers = await createGit(options).classify(folders);
  return folders.map((f) => answers.get(f));
}

test('tells tracked, ignored and unknown folders apart', async (t) => {
  const base = makeTree(t, ['dist/a.js', 'build/a.js', 'out/a.js', 'distant/a.js']);
  makeRepo(base, { ignore: ['build/'], track: ['dist/a.js'] });
  const [dist, build, out, distant] = await classify(base, ['dist', 'build', 'out', 'distant']);
  assert.deepEqual(dist, { repo: base, tracked: true, ignored: false });
  assert.deepEqual(build, { repo: base, tracked: false, ignored: true });
  assert.deepEqual(out, { repo: base, tracked: false, ignored: false });
  assert.equal(distant.tracked, false, 'dist is only the start of its name');
});

test('sees a file staged but not committed, and one gone from the disk', async (t) => {
  const base = makeTree(t, ['dist/a.js', 'out/a.js']);
  makeRepo(base, { track: ['dist/a.js'] });
  fs.rmSync(path.join(base, 'dist/a.js'));
  git(base, 'add', 'out/a.js');
  assert.deepEqual((await classify(base, ['dist', 'out'])).map((a) => a.tracked), [true, true]);
});

test('asks the nearest repo, and the ones around it as well', async (t) => {
  const base = makeTree(t, ['app/dist/a.js', 'app/build/a.js', 'app/out/a.js']);
  makeRepo(base, { track: ['app/dist/a.js'] });
  makeRepo(path.join(base, 'app'), { ignore: ['out'], track: ['build/a.js'] });
  const [dist, build, out] = await classify(base, ['app/dist', 'app/build', 'app/out']);
  assert.equal(dist.tracked, true, 'tracked by the outer repo');
  assert.equal(build.tracked, true, 'tracked by the inner repo');
  assert.deepEqual(out, { repo: path.join(base, 'app'), tracked: false, ignored: true });
});

test('handles names with spaces, accents, brackets and a leading colon', async (t) => {
  const names = ['my café', 'a [b]', ...(windows ? [] : [':(top)x'])];
  const base = makeTree(t, names.flatMap((n) => [`${n}/dist/a.js`, `${n}/out/a.js`]));
  makeRepo(base, { ignore: ['out'] });
  git(base, 'add', '.');
  const answers = await classify(base, names.flatMap((n) => [`${n}/dist`, `${n}/out`]));
  assert.deepEqual(answers.map((a) => [a.tracked, a.ignored]), names.flatMap(() => [[true, false], [false, true]]));
});

test('a broken repo or a missing git is "not known"', async (t) => {
  const base = makeTree(t, ['app/.git/', 'app/dist/a.js']);
  assert.equal((await classify(base, ['app/dist']))[0].tracked, null);
  makeRepo(base);
  assert.equal((await classify(base, ['app/dist'], { bin: 'no-such-git' }))[0].tracked, null);
});

test('starts git twice per repo, however many folders ask', async (t) => {
  const names = Array.from({ length: 12 }, (_, i) => `p${i}/dist`);
  const base = makeTree(t, names.map((n) => `${n}/a.js`));
  makeRepo(base);
  const calls = [];
  const counting = (bin, args, options, done) => {
    if (args[1] === base) calls.push(args);
    return execFile(bin, args, options, done);
  };
  await classify(base, names, { execFile: counting });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((args) => args.includes('core.fsmonitor=false')));
});

test('drops inherited variables that point at another repo', async (t) => {
  const env = gitEnv(path.resolve('/x/repo'), { GIT_DIR: '/evil', git_work_tree: '/evil', PATH: '/bin' });
  assert.deepEqual([env.GIT_DIR, env.git_work_tree, env.PATH, env.GIT_OPTIONAL_LOCKS], [undefined, undefined, '/bin', '0']);

  const base = makeTree(t, ['dist/a.js', 'other/']);
  makeRepo(base, { track: ['dist/a.js'] });
  const options = { env: { ...process.env, GIT_DIR: path.join(base, 'other') } };
  assert.equal((await classify(base, ['dist'], options))[0].tracked, true);
});
