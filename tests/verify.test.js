const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { scan } = require('../src/core/scan');
const { verifyItem } = require('../src/core/verify');
const { addFiles, linkFolder, makeRepo, makeTree, mountFolder, windows } = require('./helpers/tree');

const SHOP = ['code/shop/package.json', 'code/shop/node_modules/a/index.js', 'code/shop/dist/index.html', 'home/'];

async function listed(t, more = []) {
  const base = makeTree(t, [...SHOP, ...more]);
  const options = { roots: [path.join(base, 'code')], ignore: [], home: path.join(base, 'home'), env: {}, platform: process.platform };
  const items = await scan(options);
  return { base, items, verify: (item, change) => verifyItem(item, { ...options, ...change }), modules: items.find((i) => i.name === 'node_modules') };
}

test('agrees with everything a scan lists', async (t) => {
  const { base, items, verify } = await listed(t, [
    'home/.m2/repository/org/a.jar', 'home/.m2/.disk-cleaner-0123456789ab/x', 'code/shop/.disk-cleaner-0123456789ab-3/x',
  ]);
  assert.equal(items.length, 5);
  for (const item of items) assert.deepEqual(await verify(item), { ok: true }, item.path);
  const cache = items.find((i) => i.rule === 'maven-repository');
  assert.equal((await verify(cache, { home: path.join(base, 'code') })).ok, false, 'not a known place for that home');
});

const shop = (base, ...rest) => path.join(base, 'code/shop', ...rest);
const CHANGES = [
  ['the evidence is gone', 'node_modules', /no longer shows/, (b) => fs.rmSync(shop(b, 'package.json'))],
  ['the folder is gone', 'node_modules', /gone/, (b) => fs.rmSync(shop(b, 'node_modules'), { recursive: true })],
  ['a repo appeared inside', 'node_modules', /git repo inside/, (b) => addFiles(b, ['code/shop/node_modules/a/.git/HEAD'])],
  ['files became tracked', 'dist', /Git tracks/, (b) => makeRepo(shop(b), { track: ['dist/index.html'] })],
  ['something handmade appeared', 'dist', /no longer shows/, (b) => addFiles(b, ['code/shop/dist/notes.docx'])],
  ['a link took its place', 'node_modules', /link/, (b) => {
    fs.renameSync(shop(b, 'node_modules'), path.join(b, 'moved'));
    linkFolder(path.join(b, 'moved'), shop(b, 'node_modules'));
  }],
  ['a link took the place of its project', 'node_modules', /somewhere else/, (b) => {
    fs.renameSync(shop(b), path.join(b, 'moved'));
    linkFolder(path.join(b, 'moved'), shop(b));
  }],
];
for (const [what, name, reason, change] of CHANGES) {
  test(`refuses when ${what}`, async (t) => {
    const { base, items, verify } = await listed(t);
    change(base);
    const verdict = await verify(items.find((i) => i.name === name));
    assert.equal(verdict.ok, false);
    assert.match(verdict.reason, reason);
  });
}

test('refuses when a warning now applies that the list did not show', async (t) => {
  const base = makeTree(t, SHOP);
  const repo = path.join(base, 'code/shop');
  makeRepo(repo, { ignore: ['node_modules/', 'dist/'] });
  const options = { roots: [path.join(base, 'code')], ignore: [], home: path.join(base, 'home'), env: {}, platform: process.platform };
  const items = await scan(options);
  const [dist, modules] = ['dist', 'node_modules'].map((name) => items.find((i) => i.name === name));
  assert.deepEqual(await verifyItem(dist, options), { ok: true });

  const silent = { git: { classify: async (folders) => new Map(folders.map((f) => [f, { repo, tracked: null, ignored: false }])) } };
  for (const item of [dist, modules]) assert.match((await verifyItem(item, { ...options, ...silent })).reason, /Git could not say/);
  const [warned] = (await scan({ ...options, ...silent })).filter((i) => i.name === 'dist');
  assert.deepEqual(await verifyItem(warned, { ...options, ...silent }), { ok: true }, 'the warning was shown');

  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/');
  assert.match((await verifyItem(dist, options)).reason, /does not ignore/);
});

test('refuses a folder mounted by volume name, or holding one', { skip: !windows }, async (t) => {
  const { base, verify, modules } = await listed(t, ['precious/a.txt']);
  mountFolder(path.join(base, 'precious'), path.join(modules.path, 'mounted'));
  assert.match((await verify(modules)).reason, /mounted inside/);
  fs.renameSync(modules.path, path.join(base, 'moved'));
  mountFolder(path.join(base, 'moved'), modules.path);
  assert.equal((await verify(modules)).ok, false);
});

test('neither lists nor accepts a path other Windows programs would read as a different one', { skip: !windows }, async (t) => {
  // Explorer, git and the Recycle Bin drop the last dot, and would act on code/shop instead.
  const { base, items, verify, modules } = await listed(t, ['code/shop./package.json', 'code/shop./node_modules/a.js']);
  const dotted = path.join(base, 'code', 'shop.', 'node_modules');
  assert.ok(fs.existsSync(path.join(dotted, 'a.js')) && !fs.existsSync(path.join(modules.path, 'a.js')), 'two folders');
  assert.equal(items.some((i) => i.path === dotted), false);
  assert.equal((await verify({ ...modules, path: dotted })).ok, false);
});

test('refuses when a folder inside cannot be read', { skip: windows || process.getuid() === 0 }, async (t) => {
  const { verify, modules } = await listed(t);
  const closed = path.join(modules.path, 'a');
  fs.chmodSync(closed, 0o000);
  const verdict = await verify(modules);
  fs.chmodSync(closed, 0o755);
  assert.match(verdict.reason, /could not be read/);
});

test('is not fooled by how a path is written', async (t) => {
  const { base, verify, modules } = await listed(t, ['outside/package.json', 'outside/node_modules/a.js']);
  const tricks = [
    `${modules.path}${path.sep}`, `${base}${path.sep}code${path.sep}..${path.sep}outside${path.sep}node_modules`,
    path.join(base, 'outside/node_modules'), shop(base), path.join(base, 'code'), base, path.parse(base).root,
    path.join('code', 'shop', 'node_modules'), `${modules.path}\0`, '', null, 7, {},
  ];
  if (windows) {
    tricks.push(
      modules.path.toUpperCase(), modules.path.replaceAll('\\', '/'), `\\\\?\\${modules.path}`, `${modules.path}.`,
      `${modules.path} `, `${modules.path}::$INDEX_ALLOCATION`,
    );
  }
  for (const trick of tricks) assert.equal((await verify({ ...modules, path: trick })).ok, false, String(trick));
  assert.equal((await verify({ ...modules, rule: 'js-build' })).ok, false);
  assert.equal((await verify({ path: modules.path })).ok, false);
  assert.equal((await verify(null)).ok, false);
});

test('refuses roots, home, ignored folders and closed places', async (t) => {
  const { base, verify, modules } = await listed(t, ['code/.vscode/extensions/x/package.json', 'code/.vscode/extensions/x/node_modules/a.js']);
  assert.match((await verify(modules, { roots: [] })).reason, /outside/);
  assert.match((await verify(modules, { roots: [path.join(base, 'code'), modules.path] })).reason, /protected/);
  assert.match((await verify(modules, { ignore: [shop(base)] })).reason, /ignore list/);
  assert.match((await verify(modules, { home: path.join(modules.path, 'a') })).reason, /protected/);
  assert.match((await verify(modules, { home: shop(base) })).reason, /protected/);
  const extension = { path: path.join(base, 'code/.vscode/extensions/x/node_modules'), rule: 'node_modules' };
  assert.match((await verify(extension)).reason, /outside/);
});
