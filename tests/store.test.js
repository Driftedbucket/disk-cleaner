const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { createStore } = require('../src/core/store');
const { idOf } = require('../src/core/cleaner');

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const base = path.resolve('/work');

function item(project, extra) {
  const folder = path.join(base, project, 'node_modules');
  return {
    id: idOf(folder), path: folder, name: 'node_modules', kind: 'dependencies', rule: 'node_modules', tool: 'npm', scope: 'project',
    project: { name: project, root: path.dirname(folder) }, bytes: 100, files: 10, lastUsed: NOW - DAY, old: false,
    restore: { how: 'npm install', download: true }, caution: null, status: 'ready', error: null, ...extra,
  };
}
const measuring = (project) => item(project, { bytes: null, files: null, lastUsed: null, status: 'measuring' });

function setup(t, options) {
  const settings = { roots: [base], oldDays: 30, ignore: [], toTrash: false };
  const updates = [];
  const store = createStore({ getSettings: () => settings, onUpdate: (s) => updates.push(s), now: () => NOW, throttleMs: 0, ...options });
  t.after(store.close);
  return { store, settings, updates };
}

function scanned(store, ...found) {
  store.beginScan().finish(found);
  return store;
}
const projects = (store) => store.latest().items.map((i) => i.project.name);

test('starts empty', (t) => {
  const { store, settings } = setup(t);
  const none = { bytes: 0, count: 0 };
  assert.deepEqual(store.latest(), {
    items: [], summary: { bytes: 0, count: 0, oldBytes: 0, oldCount: 0, kinds: { dependencies: none, build: none, cache: none } },
    scanning: false, progress: null, lastScan: null, error: null, disk: null, freed: 0, settings,
  });
});

test('fills in as a scan goes on, largest first and unmeasured last', (t) => {
  const { store } = setup(t);
  const scan = store.beginScan();
  scan.onItem(measuring('a'));
  scan.onItem(item('b', { bytes: 5 }));
  scan.onItem(item('c', { bytes: 50 }));
  scan.onItem(item('empty', { bytes: 0 }));
  scan.onProgress({ folders: 9, current: base, phase: 'measuring', done: 2, total: 3 });
  assert.deepEqual(projects(store), ['c', 'b', 'empty', 'a']);
  assert.equal(store.latest().scanning, true);
  assert.equal(store.latest().progress.done, 2);
  scan.onItem(item('a', { bytes: 500 }));
  scan.finish([item('a', { bytes: 500 }), item('b', { bytes: 5 }), item('c', { bytes: 50 }), item('empty', { bytes: 0 })]);
  assert.deepEqual(projects(store), ['a', 'c', 'b', 'empty']);
  const { scanning, progress, lastScan } = store.latest();
  assert.deepEqual([scanning, progress, lastScan], [false, null, NOW]);
});

test('sums up measured items by kind and age', (t) => {
  const { store } = setup(t);
  const scan = store.beginScan();
  scan.onItem(item('a', { bytes: 10, lastUsed: NOW - 40 * DAY }));
  scan.onItem(item('b', { bytes: 20, kind: 'build' }));
  scan.onItem(item('c', { bytes: 30, kind: 'cache', lastUsed: null }));
  scan.onItem(measuring('d'));
  assert.deepEqual(store.latest().summary, {
    bytes: 60, count: 3, oldBytes: 10, oldCount: 1,
    kinds: { dependencies: { bytes: 10, count: 1 }, build: { bytes: 20, count: 1 }, cache: { bytes: 30, count: 1 } },
  });
});

test('old follows the setting without a scan', (t) => {
  const { store, settings } = setup(t);
  scanned(store, item('a', { lastUsed: NOW - 20 * DAY }));
  assert.equal(store.latest().items[0].old, false);
  settings.oldDays = 10;
  assert.equal(store.latest().items[0].old, true);
  assert.equal(store.latest().summary.oldCount, 1);
});

test('keeps known sizes during a rescan and drops what it no longer finds', (t) => {
  const { store } = setup(t);
  scanned(store, item('a'), item('b'));
  const scan = store.beginScan();
  scan.onItem(measuring('a'));
  assert.equal(store.latest().items.find((i) => i.project.name === 'a').bytes, 100);
  scan.onItem(item('a', { bytes: 70 }));
  scan.finish([item('a', { bytes: 70 })]);
  assert.deepEqual(store.latest().items.map((i) => i.bytes), [70]);
});

test('an item shown on the way but missing from the result goes', (t) => {
  const { store } = setup(t);
  scanned(store, item('repo'), item('b'));
  const scan = store.beginScan();
  scan.onItem(measuring('repo'));
  scan.onItem(item('new'));
  scan.finish([item('b')]);
  assert.deepEqual(projects(store), ['b']);
});

test('a stopped scan keeps what was measured and drops the rest', (t) => {
  const { store } = setup(t);
  const scan = store.beginScan();
  scan.onItem(item('a'));
  scan.onItem(measuring('b'));
  scan.stop();
  assert.deepEqual(projects(store), ['a']);
  const { scanning, error, lastScan } = store.latest();
  assert.deepEqual([scanning, error, lastScan], [false, null, null]);
});

test('a failed scan says why, until the next one', (t) => {
  const { store } = setup(t);
  store.beginScan().stop('The scan stopped: out of memory');
  assert.equal(store.latest().error, 'The scan stopped: out of memory');
  store.beginScan();
  assert.equal(store.latest().error, null);
});

test('ignores what an earlier scan still sends', (t) => {
  const { store } = setup(t);
  const first = store.beginScan();
  const second = store.beginScan();
  first.onItem(item('late'));
  first.onProgress({ done: 1 });
  first.finish([item('late')]);
  first.stop('late');
  assert.deepEqual(store.latest().items, []);
  assert.deepEqual([store.latest().scanning, store.latest().progress, store.latest().error], [true, null, null]);
  second.finish([item('a')]);
  second.onItem(item('late'));
  assert.deepEqual(projects(store), ['a']);
});

test('ignored items vanish at once, and come back when no longer ignored', (t) => {
  const { store, settings } = setup(t);
  const a = item('a');
  scanned(store, a, item('b'));
  settings.ignore.push(a.path);
  assert.deepEqual(projects(store), ['b']);
  assert.equal(store.find(a.id), null);
  assert.equal(store.latest().summary.count, 1);
  assert.deepEqual(store.beginClean([a.id]), { items: [], missing: [a.id] });
  settings.ignore = [path.join(base, 'b')];
  assert.deepEqual(projects(store), ['a'], 'a folder above it counts too');
});

test('cleaned items leave the list and count as freed', (t) => {
  const { store } = setup(t);
  const [a, b] = [item('a'), item('b')];
  scanned(store, a, b);
  const batch = store.beginClean([a.id]);
  assert.deepEqual(batch.items.map((i) => i.id), [a.id]);
  assert.equal(store.latest().items.find((i) => i.id === a.id).status, 'cleaning');
  store.finishItem(a.id, { ok: true, message: 'Deleted.', freed: 100 });
  store.endClean();
  assert.deepEqual(projects(store), ['b']);
  assert.equal(store.latest().freed, 100);
});

test('space freed counts even when the root was removed meanwhile', (t) => {
  const { store } = setup(t);
  const a = item('a');
  scanned(store, a);
  store.beginClean([a.id]);
  store.dropInside(base);
  store.finishItem(a.id, { ok: true, message: 'Deleted.', freed: 100 });
  assert.deepEqual([store.latest().freed, store.latest().items], [100, []]);
});

test('a failed clean goes back to ready with the message, and forgets it when tried again', (t) => {
  const { store } = setup(t);
  const a = item('a');
  scanned(store, a);
  store.beginClean([a.id]);
  store.finishItem(a.id, { ok: false, message: 'In use.', freed: 0 });
  store.endClean();
  assert.deepEqual([store.find(a.id).status, store.find(a.id).error], ['ready', 'In use.']);
  store.beginClean([a.id]);
  assert.deepEqual([store.find(a.id).status, store.find(a.id).error], ['cleaning', null]);
});

test('a folder that had gone already leaves the list', (t) => {
  const { store } = setup(t);
  const a = item('a');
  scanned(store, a);
  store.beginClean([a.id]);
  store.finishItem(a.id, { ok: false, gone: true, message: 'Gone.', freed: 0 });
  assert.deepEqual(store.latest().items, []);
});

test('what a half failed deletion left takes the place of the folder', (t) => {
  const { store } = setup(t);
  const a = item('a');
  scanned(store, a);
  store.beginClean([a.id]);
  const rest = path.join(base, 'a', `.disk-cleaner-${a.id}`);
  store.finishItem(a.id, { ok: false, message: 'Some is left.', freed: 60, left: { path: rest, bytes: 40, files: 1 } });
  store.endClean();
  const { items, freed } = store.latest();
  assert.equal(freed, 60);
  assert.equal(items.length, 1);
  const { id, path: at, rule, kind, bytes, status, error, project } = items[0];
  assert.deepEqual({ id, at, rule, kind, bytes, status, error },
    { id: idOf(rest), at: rest, rule: 'leftover', kind: 'cache', bytes: 40, status: 'ready', error: 'Some is left.' });
  assert.equal(project.name, 'a');
});

test('no clean during a scan or another clean, and no scan during a clean', (t) => {
  const { store } = setup(t);
  const a = item('a');
  scanned(store, a);
  const scan = store.beginScan();
  assert.match(store.beginClean([a.id]).refused, /scan is under way/);
  scan.finish([a]);
  store.beginClean([a.id]);
  assert.match(store.beginClean([a.id]).refused, /Another clean/);
  assert.throws(() => store.beginScan(), /while cleaning/);
  store.endClean();
  assert.equal(store.find(a.id).status, 'ready', 'nothing stays in cleaning');
});

test('unknown and repeated ids', (t) => {
  const { store } = setup(t);
  const a = item('a');
  scanned(store, a);
  assert.match(store.beginClean([]).refused, /Nothing was selected/);
  assert.deepEqual(store.beginClean(['nope']), { items: [], missing: ['nope'] });
  assert.equal(store.isCleaning(), false);
  const batch = store.beginClean([a.id, 'nope', a.id]);
  assert.deepEqual([batch.items.map((i) => i.id), batch.missing], [[a.id], ['nope']]);
});

test('removing a root takes its project folders along, but no shared cache', (t) => {
  const { store } = setup(t);
  scanned(store, item('a'), item('b'), item('c', { scope: 'global' }));
  store.dropInside(path.join(base, 'a'));
  store.dropInside(path.join(base, 'c'));
  assert.deepEqual(projects(store), ['b', 'c']);
});

test('updates are throttled, and the end of a scan is told at once', async (t) => {
  const { store, updates } = setup(t, { throttleMs: 60 });
  const scan = store.beginScan();
  await new Promise((r) => setTimeout(r, 10));
  const before = updates.length;
  for (let i = 0; i < 500; i++) scan.onItem(item(`p${i}`));
  assert.equal(updates.length, before);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(updates.length, before + 1);
  assert.equal(updates.at(-1).items.length, 500);
  scan.finish([]);
  assert.equal(updates.at(-1).scanning, false);
});

test('a window that fails to take an update does not end the scan', (t) => {
  const { store } = setup(t, { onUpdate: () => { throw new Error('window gone'); } });
  t.mock.method(console, 'error', () => {});
  scanned(store, item('a'));
  assert.deepEqual(projects(store), ['a']);
});
