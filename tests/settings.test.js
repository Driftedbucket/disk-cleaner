const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createSettings, usualRoots, rootProblem, isInside } = require('../src/core/settings');
const { tempDir } = require('./helpers/temp');

// home is the temp folder, so that on Windows its place in the real AppData does not count.
const open = (dir, options) => createSettings({ file: path.join(dir, 'settings.json'), home: dir, defaultRoots: [], ...options });

test('defaults to the usual code folders that exist', (t) => {
  const home = tempDir(t);
  fs.mkdirSync(path.join(home, 'code'));
  fs.mkdirSync(path.join(home, 'source', 'repos'), { recursive: true });
  const roots = [path.join(home, 'source', 'repos'), path.join(home, 'code')];
  assert.deepEqual(usualRoots(home), roots);
  assert.deepEqual(open(home, { defaultRoots: undefined }).get(), { roots, oldDays: 30, ignore: [], toTrash: false });
});

test('drops bad values one by one', (t) => {
  const dir = tempDir(t);
  const root = path.join(dir, 'work');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({
    roots: [root, 'relative/path', 42, path.parse(dir).root], oldDays: 9000, ignore: ['node_modules', root], toTrash: 'yes',
  }));
  const system = { platform: process.platform, env: { SystemRoot: path.join(path.parse(dir).root, 'Windows') } };
  assert.deepEqual(open(dir, system).get(), { roots: [root], oldDays: 30, ignore: [root], toTrash: false });
});

test('survives a broken file and keeps it aside', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '{ "roots": [');
  assert.deepEqual(open(dir, { defaultRoots: [dir] }).get().roots, [dir]);
  assert.equal(fs.readFileSync(`${file}.broken`, 'utf8'), '{ "roots": [');
});

test('hands out copies, not its own state', (t) => {
  const dir = tempDir(t);
  const settings = open(dir, { defaultRoots: [dir] });
  settings.get().roots.push('/elsewhere');
  assert.deepEqual(settings.get().roots, [dir]);
});

test('adds and removes roots, and keeps them across restarts', (t) => {
  const dir = tempDir(t);
  const work = path.join(dir, 'work');
  const settings = open(dir);
  assert.deepEqual(settings.addRoot(work + path.sep).roots, [work]);
  assert.deepEqual(settings.addRoot(work).roots, [work], 'no duplicates');
  assert.deepEqual(open(dir).get().roots, [work]);
  assert.deepEqual(settings.removeRoot(work).roots, []);
  assert.deepEqual(open(dir, { defaultRoots: [dir] }).get().roots, [], 'an empty list is a choice too');
  assert.throws(() => settings.addRoot('code'), /absolute/);
  assert.throws(() => settings.addRoot(undefined), /absolute/);
});

test('adds and removes ignored folders', (t) => {
  const dir = tempDir(t);
  const folder = path.join(dir, 'shop', 'node_modules');
  const settings = open(dir);
  settings.addIgnore(folder);
  assert.deepEqual(settings.addIgnore(folder).ignore, [folder]);
  assert.deepEqual(open(dir).get().ignore, [folder]);
  assert.deepEqual(settings.removeIgnore(folder).ignore, []);
  assert.throws(() => settings.addIgnore('node_modules'), /absolute/);
});

test('days must be a whole number from 1 to 3650', (t) => {
  const settings = open(tempDir(t));
  assert.equal(settings.setOldDays('90').oldDays, 90);
  for (const bad of [0, 3651, 2.5, 'soon', -1, undefined]) assert.throws(() => settings.setOldDays(bad), /1 to 3650/);
  assert.equal(settings.get().oldDays, 90);
});

test('the bin is used only when switched on with true', (t) => {
  const dir = tempDir(t);
  assert.equal(open(dir).setToTrash(true).toTrash, true);
  assert.equal(open(dir).get().toTrash, true);
  assert.equal(open(dir).setToTrash('false').toTrash, false);
});

test('leaves no temp file behind', (t) => {
  const dir = tempDir(t);
  open(dir).setOldDays(10);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
});

test('refuses roots that hold or belong to installed programs', () => {
  const windows = { platform: 'win32', home: 'C:\\Users\\me', env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' } };
  for (const bad of ['C:\\', 'c:\\windows\\Temp', 'C:\\Program Files\\Some App', 'C:\\Users\\me\\AppData\\Local']) {
    assert.ok(rootProblem(bad, windows), bad);
  }
  for (const good of ['D:\\', 'C:\\Users\\me', 'C:\\code', 'C:\\Program Files Of Mine']) assert.equal(rootProblem(good, windows), null, good);

  const linux = { platform: 'linux', home: '/home/me', env: {} };
  for (const bad of ['/', '/usr', '/opt/app']) assert.ok(rootProblem(bad, linux), bad);
  for (const good of ['/home/me', '/srv/code', '/home/me/Library']) assert.equal(rootProblem(good, linux), null, good);

  const mac = { platform: 'darwin', home: '/Users/me', env: {} };
  for (const bad of ['/', '/Applications', '/Users/me/Library/Caches']) assert.ok(rootProblem(bad, mac), bad);
  assert.equal(rootProblem('/Users/me', mac), null);
});

test('knows what is inside a folder', () => {
  assert.equal(isInside('/a/b', '/a', 'linux'), true);
  assert.equal(isInside('/a', '/a', 'linux'), true);
  assert.equal(isInside('/ab', '/a', 'linux'), false);
  assert.equal(isInside('/a/..b', '/a', 'linux'), true);
  assert.equal(isInside('/A/b', '/a', 'linux'), false);
  assert.equal(isInside('C:\\Code\\X', 'c:\\code', 'win32'), true);
  assert.equal(isInside('D:\\x', 'C:\\', 'win32'), false);
});

test('keeps the paths of another system, for the demo', (t) => {
  const settings = open(tempDir(t), { platform: 'win32', home: 'C:\\Users\\you', env: {} });
  assert.deepEqual(settings.addIgnore('C:\\Users\\you\\code\\shop').ignore, ['C:\\Users\\you\\code\\shop']);
  assert.deepEqual(settings.addRoot('D:\\code').roots, ['D:\\code']);
});
