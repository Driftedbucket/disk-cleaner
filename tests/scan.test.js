const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { scan } = require('../src/core/scan');
const { verifyItem } = require('../src/core/verify');
const { makeRepo, makeTree, mountFolder, windows } = require('./helpers/tree');

const SHOP = ['code/shop/package.json', 'code/shop/package-lock.json', 'code/shop/node_modules/a/index.js', 'code/shop/dist/index.html', 'home/'];
const options = (base, more) => ({ roots: [path.join(base, 'code')], home: path.join(base, 'home'), env: {}, ...more });
const names = (items) => items.map((i) => i.name).sort();
const gitSaying = (answer) => ({ classify: async (folders) => new Map(folders.map((f) => [f, answer])) });

test('finds, checks and measures the folders of a project', async (t) => {
  const base = makeTree(t, SHOP);
  const shop = path.join(base, 'code/shop');
  makeRepo(shop, { ignore: ['node_modules/', 'dist/'] });
  const seen = [];
  const items = await scan(options(base, { onItem: (item) => seen.push(item) }));

  assert.deepEqual(names(items), ['dist', 'node_modules']);
  assert.ok(items.every((i) => i.caution === null));
  const modules = items.find((i) => i.name === 'node_modules');
  assert.match(modules.id, /^[0-9a-f]{12}$/);
  assert.ok(modules.bytes > 0 && Date.now() - modules.lastUsed < 60_000);
  assert.deepEqual({ ...modules, id: 0, bytes: 0, lastUsed: 0 }, {
    id: 0, path: path.join(shop, 'node_modules'), name: 'node_modules', kind: 'dependencies', rule: 'node_modules', tool: 'npm',
    scope: 'project', project: { name: 'shop', root: shop }, bytes: 0, files: 1, lastUsed: 0, old: false,
    restore: { how: 'npm install', download: true }, caution: null, status: 'ready', error: null,
  });
  const reports = seen.filter((i) => i.id === modules.id).map((i) => [i.status, i.bytes === null]);
  assert.deepEqual(reports, [['measuring', true], ['ready', false]]);
});

test('leaves out folders with tracked files or a repo inside', async (t) => {
  const base = makeTree(t, [...SHOP, 'code/shop/node_modules/fork/deep/.git/HEAD']);
  makeRepo(path.join(base, 'code/shop'), { track: ['dist/index.html'] });
  const seen = [];
  assert.deepEqual(await scan(options(base, { onItem: (i) => seen.push(i.path) })), []);
  assert.deepEqual(seen, [], 'not even for a moment');
});

test('leaves out a folder with another folder mounted inside', { skip: !windows }, async (t) => {
  const base = makeTree(t, [...SHOP, 'precious/a.txt']);
  mountFolder(path.join(base, 'precious'), path.join(base, 'code/shop/node_modules/mounted'));
  assert.deepEqual(names(await scan(options(base))), ['dist']);
});

test('warns when git cannot vouch for a folder', async (t) => {
  const base = makeTree(t, SHOP);
  const cautions = async (git) => Object.fromEntries((await scan(options(base, git && { git }))).map((i) => [i.name, i.caution]));

  const outside = await cautions(gitSaying({ repo: null, tracked: false, ignored: false }));
  assert.match(outside.dist, /Not in a git repo/);
  assert.equal(outside.node_modules, null);

  const silent = await cautions(gitSaying({ repo: base, tracked: null, ignored: false }));
  assert.match(silent.dist, /could not say/);
  assert.match(silent.node_modules, /could not say/);

  makeRepo(path.join(base, 'code/shop'));
  assert.match((await cautions()).dist, /does not ignore/);
});

test('warns about a database, settings or uploads inside an ignored build folder', async (t) => {
  const kept = {
    db: ['a.csproj', 'obj/project.assets.json', 'bin/Debug/net8.0/shop.db'],
    dotenv: ['package.json', 'dist/index.js', 'dist/server/.env.production'],
    uploads: ['package.json', 'dist/index.js', 'dist/uploads/photo.jpg'],
    plain: ['package.json', 'dist/index.js', 'dist/x/.env.example', 'dist/x/Thumbs.db', 'dist/node_modules/y/test.db'],
  };
  const base = makeTree(t, ['home/', ...Object.entries(kept).flatMap(([dir, files]) => files.map((f) => `code/${dir}/${f}`))]);
  makeRepo(path.join(base, 'code'), { ignore: ['bin/', 'obj/', 'dist/'] });
  const setup = options(base);
  const items = (await scan(setup)).filter((i) => ['bin', 'dist'].includes(i.name));
  const cautions = Object.fromEntries(items.map((i) => [path.basename(path.dirname(i.path)), i.caution]));
  assert.match(cautions.db, /database or an \.env/);
  assert.match(cautions.dotenv, /database or an \.env/);
  assert.match(cautions.uploads, /uploads/);
  assert.equal(cautions.plain, null);
  for (const item of items) {
    assert.deepEqual(await verifyItem(item, setup), { ok: true });
    if (item.caution) assert.equal((await verifyItem({ ...item, caution: null }, setup)).ok, false, 'not without the warning');
  }
});

test('lists Python caches only when they are worth a row', async (t) => {
  const base = makeTree(t, ['code/a/a.py', 'code/a/__pycache__/a.pyc', 'code/b/b.py', 'code/b/__pycache__/b.pyc', 'home/']);
  fs.writeFileSync(path.join(base, 'code/b/__pycache__/b.pyc'), Buffer.alloc(2 << 20, 1));
  const seen = new Set();
  const items = await scan(options(base, { onItem: (i) => seen.add(i.path) }));
  assert.deepEqual(items.map((i) => i.path), [path.join(base, 'code/b/__pycache__')]);
  assert.deepEqual([...seen], [items[0].path]);
});

test('lists a shared cache once, even below a root', async (t) => {
  const cache = windows ? 'home/AppData/Local/npm-cache' : 'home/.npm';
  const base = makeTree(t, [`${cache}/_cacache/content-v2/x`, 'home/shop/package.json', 'home/shop/node_modules/a.js']);
  const items = await scan(options(base, { roots: [path.join(base, 'home')] }));
  assert.deepEqual(items.map((i) => [i.name, i.scope, i.project?.name ?? null]).sort(), [['node_modules', 'project', 'shop'], ['npm cache', 'global', null]]);
});

test('leaves out a cache that a repo tracks, and checks that again before deleting', async (t) => {
  const base = makeTree(t, ['code/shop/.yarn/cache/left-pad-npm-1.3.0-0123456789-abcdef.zip', 'home/']);
  const setup = options(base, { env: { YARN_CACHE_FOLDER: path.join(base, 'code/shop/.yarn/cache') } });
  const [cache] = await scan(setup);
  assert.equal(cache.rule, 'yarn-cache');
  assert.deepEqual(await verifyItem(cache, setup), { ok: true });

  makeRepo(path.join(base, 'code/shop'), { track: ['.yarn/cache'] });
  assert.match((await verifyItem(cache, setup)).reason, /Git tracks/);
  assert.deepEqual(await scan(setup), []);
});

test('reports progress, and stops when aborted halfway', async (t) => {
  const base = makeTree(t, SHOP);
  const seen = [];
  await scan(options(base, { onProgress: (p) => seen.push(p) }));
  assert.equal(seen[0].phase, 'finding');
  assert.ok(seen[0].folders >= 1);

  const controller = new AbortController();
  await assert.rejects(scan(options(base, { signal: controller.signal, onItem: () => controller.abort() })), { name: 'AbortError' });
});
