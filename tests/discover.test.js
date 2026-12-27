const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { createBounds, discover } = require('../src/core/discover');
const { linkFolder, makeTree, mountFolder, windows } = require('./helpers/tree');

const project = (dir) => [`${dir}/package.json`, `${dir}/node_modules/a.js`];

async function find(base, { roots = ['code'], ignore = [], ...options } = {}) {
  const full = (list) => list.map((p) => path.join(base, p));
  const bounds = await createBounds({ roots: full(roots), home: path.join(base, 'home'), ignore: full(ignore) });
  return (await discover(bounds, options)).map((f) => path.relative(base, f.path).split(path.sep).join('/')).sort();
}

test('finds matched folders and does not look inside them', async (t) => {
  const base = makeTree(t, [
    ...project('code/shop'), ...project('code/shop/node_modules/a'), 'code/shop/api/pom.xml', 'code/shop/api/target/classes/A.class',
    ...project('code/loose/node_modules/a'),
  ]);
  assert.deepEqual(await find(base), ['code/shop/api/target', 'code/shop/node_modules']);
});

test('nested, repeated and differently written roots give no duplicates', async (t) => {
  const base = makeTree(t, project('code/shop'));
  const roots = ['code', 'code/shop', 'code/shop/', 'code/../code', ...(windows ? ['CODE'] : [])];
  assert.deepEqual(await find(base, { roots }), ['code/shop/node_modules']);
});

test('never lists a root or a folder that holds one', async (t) => {
  const base = makeTree(t, [...project('code/shop'), ...project('code/shop/node_modules/mine')]);
  // Nor is anything listed under such a root: an installed package is nobody's project.
  assert.deepEqual(await find(base, { roots: ['code', 'code/shop/node_modules'] }), []);
  assert.deepEqual(await find(base, { roots: ['code', 'code/shop/node_modules/mine'] }), []);
});

test('nothing directly on a bare drive is listed', async (t) => {
  const base = makeTree(t, ['home/']);
  const { root } = path.parse(base);
  const bounds = await createBounds({ roots: [root], home: path.join(base, 'home') });
  assert.equal(bounds.mayList(path.join(root, 'node_modules')), false);
  assert.equal(bounds.mayList(path.join(root, 'shop', 'node_modules')), true);
});

test('neither follows nor lists links', async (t) => {
  const base = makeTree(t, ['code/shop/package.json', ...project('other')]);
  linkFolder(path.join(base, 'other/node_modules'), path.join(base, 'code/shop/node_modules'));
  linkFolder(path.join(base, 'other'), path.join(base, 'code/other'));
  linkFolder(path.join(base, 'code'), path.join(base, 'code/loop'));
  assert.deepEqual(await find(base), []);
});

test('neither enters nor lists a folder mounted by volume name', { skip: !windows }, async (t) => {
  const base = makeTree(t, ['code/shop/package.json', ...project('other')]);
  mountFolder(path.join(base, 'other/node_modules'), path.join(base, 'code/shop/node_modules'));
  mountFolder(path.join(base, 'other'), path.join(base, 'code/other'));
  assert.deepEqual(await find(base), []);
});

test('a root may itself be a link; what is found has the real path', async (t) => {
  const base = makeTree(t, project('real/shop'));
  linkFolder(path.join(base, 'real'), path.join(base, 'code'));
  assert.deepEqual(await find(base), ['real/shop/node_modules']);
});

test('stays out of tools, installed apps and the system side of home', async (t) => {
  const base = makeTree(t, [
    ...project('home/.vscode/extensions/python'), ...project('home/AppData/Local/thing'), ...project('home/Library/thing'),
    ...project('home/Editor/resources/app'), ...project('home/Editor.app/Contents'), ...project('home'),
    'home/build.gradle', 'home/.gradle/caches/x', ...project('home/work/shop'),
  ]);
  assert.deepEqual(await find(base, { roots: ['home'] }), ['home/work/shop/node_modules']);
});

test('looks into git worktrees kept in a dot folder', async (t) => {
  const base = makeTree(t, [
    ...project('code/shop/.tool/worktrees/fix'), ...project('code/shop/.worktrees/fix'), ...project('code/shop/.tool/plugin'),
    ...project('code/shop/.tool'),
  ]);
  assert.deepEqual(await find(base), ['code/shop/.tool/worktrees/fix/node_modules', 'code/shop/.worktrees/fix/node_modules']);
});

test('honours the ignore list for a folder, its parents and its contents', async (t) => {
  const base = makeTree(t, [...project('code/a'), 'code/a/node_modules/x/y.js', ...project('code/b')]);
  for (const ignore of ['code/a', 'code/a/node_modules', 'code/a/node_modules/x']) {
    assert.deepEqual(await find(base, { ignore: [ignore] }), ['code/b/node_modules'], ignore);
  }
  assert.deepEqual(await find(base, { ignore: ['code'] }), []);
});

test('survives a missing root and stops when aborted', async (t) => {
  const base = makeTree(t, ['code/a.txt', 'home/']);
  assert.deepEqual(await find(base, { roots: ['gone', 'code/a.txt'] }), []);
  await assert.rejects(find(base, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});
