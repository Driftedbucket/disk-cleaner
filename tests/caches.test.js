const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { cacheLocations, findCaches } = require('../src/core/caches');
const { addFiles, linkFolder, makeTree, windows } = require('./helpers/tree');

const at = (id, options) => cacheLocations(options).filter(({ cache }) => cache.id === id).map(({ dir }) => dir);
const homeNpm = windows ? 'home/AppData/Local/npm-cache' : 'home/.npm';
const find = (base, options) => findCaches({ home: path.join(base, 'home'), env: {}, ...options });

test('knows where each system keeps a cache', () => {
  assert.deepEqual(at('npm-cache', { home: 'C:\\Users\\me', platform: 'win32' }), ['C:\\Users\\me\\AppData\\Local\\npm-cache\\_cacache']);
  assert.deepEqual(at('npm-cache', { home: '/home/me', platform: 'linux' }), ['/home/me/.npm/_cacache']);
  assert.deepEqual(at('pip-cache', { home: '/Users/me', platform: 'darwin' }), ['/Users/me/Library/Caches/pip']);
  assert.equal(at('yarn-cache', { home: '/Users/me', platform: 'darwin' })[0], '/Users/me/Library/Caches/Yarn');
  assert.deepEqual(at('pip-cache', { home: '/home/me', platform: 'linux', env: { XDG_CACHE_HOME: '/big/cache' } }), ['/big/cache/pip']);
});

test('reads overrides from the environment, whatever their case on Windows', () => {
  const env = { NPM_CONFIG_CACHE: 'D:\\npm', LocalAppData: 'E:\\Local', gopath: 'D:\\go;E:\\go' };
  const options = { home: 'C:\\Users\\me', platform: 'win32', env };
  assert.deepEqual(at('npm-cache', options), ['D:\\npm\\_cacache', 'E:\\Local\\npm-cache\\_cacache']);
  assert.equal(at('go-mod', options)[0], 'D:\\go\\pkg\\mod');
});

test('ignores overrides that are no full path', () => {
  const env = { PLAYWRIGHT_BROWSERS_PATH: '0', GOCACHE: 'off', PIP_CACHE_DIR: '../..', npm_config_cache: '' };
  const dirs = cacheLocations({ home: '/home/me', platform: 'linux', env }).map(({ dir }) => dir);
  assert.deepEqual(dirs.filter((dir) => !dir.startsWith('/home/me/')), []);
});

test('finds a cache only when it looks like one', async (t) => {
  const base = makeTree(t, [`${homeNpm}/_cacache/content-v2/x`, 'home/.gradle/caches/holiday.jpg', 'home/.m2/repository/org/x']);
  const found = await find(base);
  assert.deepEqual(found.map((c) => c.rule).sort(), ['maven-repository', 'npm-cache']);
  assert.equal(found.find((c) => c.rule === 'npm-cache').path, path.join(base, homeNpm, '_cacache'));
  assert.match(found.find((c) => c.rule === 'maven-repository').caution, /mvn install/);
});

test('an override can never list home, a root, or a folder above them', async (t) => {
  // Each place holds nothing but what its variable's cache would, as far as that can be faked.
  const base = makeTree(t, ['a/home/Documents/v6/x', 'b/home/v6/x', 'c/v6/home/x', 'd/home/', 'd/code/v6/x']);
  const listed = (home, place, roots = []) => findCaches({ home: path.join(base, home), env: { YARN_CACHE_FOLDER: place }, roots });
  assert.deepEqual(await listed('a/home', path.join(base, 'a/home/Documents')), []);
  assert.deepEqual(await listed('b/home', path.join(base, 'b/home')), []);
  assert.deepEqual(await listed('c/v6/home', path.join(base, 'c')), []);
  assert.equal((await listed('d/home', path.join(base, 'd/code'))).length, 1, 'believed when nothing is at stake');
  assert.deepEqual(await listed('d/home', path.join(base, 'd/code'), [path.join(base, 'd/code')]), []);
  assert.deepEqual(await listed('d/home', path.join(base, 'd/code'), [path.join(base, 'd/code/v6')]), []);
  assert.deepEqual(await listed('d/home', path.parse(base).root), []);
});

test('a cache place that is itself a repo is not listed', async (t) => {
  const base = makeTree(t, ['home/.m2/repository/org/x', 'home/.m2/repository/.git/HEAD']);
  assert.deepEqual(await find(base), []);
});

test('one stranger in a folder named by a variable keeps it off the list', async (t) => {
  const base = makeTree(t, ['home/', 'good/v6/x', 'mixed/v6/x', 'mixed/thesis.docx']);
  const listed = async (name) => (await find(base, { env: { YARN_CACHE_FOLDER: path.join(base, name) } })).length;
  assert.equal(await listed('good'), 1);
  assert.equal(await listed('mixed'), 0);
});

test('nor does one real mark make up for strangers in a folder named by a variable', async (t) => {
  const packages = Array.from({ length: 9 }, (_, i) => `nuget/a${i}/1.0.0/.nupkg.metadata`);
  const base = makeTree(t, ['home/', 'poetry/cache/repositories/x', 'builder/nsis-3.0.4.1/x', 'builder/7zip@1.0.0/x', 'builder/downloads/x', ...packages]);
  const env = Object.fromEntries([['POETRY_CACHE_DIR', 'poetry'], ['ELECTRON_BUILDER_CACHE', 'builder'], ['NUGET_PACKAGES', 'nuget']]
    .map(([name, dir]) => [name, path.join(base, dir)]));
  const rules = async () => (await find(base, { env })).map((c) => c.rule).sort();
  assert.deepEqual(await rules(), ['electron-builder-cache', 'nuget-packages', 'poetry-cache']);
  addFiles(base, ['poetry/cache/holiday.jpg', 'builder/thesis.docx', 'nuget/thesis/chapter1.docx']);
  assert.deepEqual(await rules(), []);
});

test('does not list a cache that is a link, or is ignored', async (t) => {
  const base = makeTree(t, [`${homeNpm}/_cacache/content-v2/x`, 'elsewhere/v6/x']);
  linkFolder(path.join(base, 'elsewhere'), path.join(base, 'link'));
  const env = { YARN_CACHE_FOLDER: path.join(base, 'link') };
  assert.deepEqual(await find(base, { env, ignore: [path.join(base, homeNpm)] }), []);
});

test('lists what an interrupted clean of a cache left behind', async (t) => {
  const base = makeTree(t, [`${homeNpm}/.disk-cleaner-0123456789ab-2/x`, `${homeNpm}/.disk-cleaner-mine/x`]);
  assert.deepEqual((await find(base)).map((c) => [c.rule, c.name]), [['leftover', '.disk-cleaner-0123456789ab-2']]);
});

test('proves NuGet packages by the mark inside a package', async (t) => {
  const base = makeTree(t, ['home/.nuget/packages/serilog/3.1.0/.nupkg.metadata', 'home/other/serilog/notes/a.txt']);
  const found = await find(base, { env: { NUGET_PACKAGES: path.join(base, 'home/other') } });
  assert.deepEqual(found.map((c) => c.path), [path.join(base, 'home/.nuget/packages')]);
});
