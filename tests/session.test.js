const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { createSession, diskSpace, batchMessage } = require('../src/main/session');
const { createSettings } = require('../src/core/settings');
const { idOf } = require('../src/core/cleaner');
const { tempDir } = require('./helpers/temp');

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function setup(t, { disk = async () => ({ free: 1, total: 2 }) } = {}) {
  const home = tempDir(t, 'session');
  const root = path.join(home, 'code');
  const settings = createSettings({ file: path.join(home, 'settings.json'), home, defaultRoots: [root] });
  const item = (project, extra) => {
    const folder = path.join(root, project, 'node_modules');
    return { id: idOf(folder), path: folder, name: 'node_modules', kind: 'dependencies', scope: 'project', bytes: 2048, lastUsed: 0, status: 'ready', error: null, ...extra };
  };
  const a = item('a');
  const b = item('b');
  const scans = []; // each { options, resolve, reject }
  const cleans = [];
  const engine = {
    scan: (options) => new Promise((resolve, reject) => {
      scans.push({ options, resolve, reject });
      options.signal.addEventListener('abort', () => reject(options.signal.reason));
    }),
    clean: async (it, options) => {
      cleans.push({ item: it, options });
      return engine.answer(it);
    },
    answer: (it) => ({ ok: true, message: `Deleted ${it.name}.`, freed: it.bytes }),
  };
  const opened = [];
  const session = createSession({ settings, engine, home, disk, openFolder: async (p) => { opened.push(p); return { ok: true, message: '' }; }, throttleMs: 0 });
  t.after(session.close);
  const scanned = async (...found) => {
    const done = session.scan();
    scans.at(-1).resolve(found);
    await done;
  };
  return { session, settings, engine, scans, cleans, opened, scanned, home, root, a, b };
}

test('scans with the settings and reads the disk afterwards', async (t) => {
  const { session, scans, scanned, home, root, a } = setup(t);
  await scanned(a);
  const { signal, onItem, onProgress, ...options } = scans[0].options;
  assert.deepEqual(options, { roots: [root], ignore: [], oldDays: 30, home });
  const state = session.state();
  assert.deepEqual([state.items.length, state.scanning, state.error], [1, false, null]);
  assert.deepEqual(state.disk, { free: 1, total: 2 });
});

test('a scan that breaks shows an error, one that is stopped does not', async (t) => {
  const { session, scans } = setup(t);
  let done = session.scan();
  scans[0].reject(new Error('worker crashed'));
  await done;
  assert.equal(session.state().error, 'The scan stopped: worker crashed');
  done = session.scan();
  session.stopScan();
  await done;
  assert.deepEqual([session.state().scanning, session.state().error], [false, null]);
});

test('rescan does nothing during a scan, a new root starts over', async (t) => {
  const { session, scans, home, root, a } = setup(t);
  session.scan();
  session.rescan();
  assert.equal(scans.length, 1);
  const more = path.join(home, 'more');
  assert.deepEqual(session.addRoot(more).roots, [root, more]);
  assert.equal(scans.length, 2);
  assert.equal(scans[0].options.signal.aborted, true);
  assert.deepEqual(scans[1].options.roots, [root, more]);
  await tick();
  assert.equal(session.state().scanning, true, 'the end of the first scan does not end the second');
  scans[1].resolve([a]);
  await tick();
  assert.deepEqual([session.state().scanning, session.state().items.length], [false, 1]);
});

test('removing a root empties it from the list at once', async (t) => {
  const { session, scanned, scans, root, a } = setup(t);
  await scanned(a);
  session.removeRoot(root);
  assert.deepEqual(session.state().items, []);
  assert.deepEqual(scans[1].options.roots, []);
});

test('cleans from its own list only', async (t) => {
  const { session, scanned, cleans, root, home, a, b } = setup(t);
  await scanned(a, b);
  const result = await session.clean([a.id, a.id, a.path, 'nope']);
  assert.deepEqual(cleans.map((c) => c.item.path), [a.path]);
  assert.deepEqual(cleans[0].options, { toTrash: false, roots: [root], ignore: [], home });
  assert.deepEqual([result.ok, result.freed], [false, 2048]);
  assert.equal(result.message, 'Cleaned 1 folder and freed 2 KB. 2 folders could not be cleaned.');
  assert.deepEqual(result.results.map((r) => [r.id, r.ok]), [[a.path, false], ['nope', false], [a.id, true]]);
  assert.deepEqual([session.state().items.length, session.state().freed], [1, 2048]);
});

test('refuses to clean during a scan, another clean, or without a selection', async (t) => {
  const { session, scanned, scans, engine, a, b } = setup(t);
  await scanned(a, b);
  for (const bad of [undefined, [], 'x']) assert.match((await session.clean(bad)).message, /Nothing was selected/);

  session.scan();
  assert.match((await session.clean([a.id])).message, /scan is under way/);
  scans.at(-1).resolve([a, b]);
  await tick();

  let release;
  engine.answer = () => new Promise((resolve) => { release = resolve; });
  const first = session.clean([a.id]);
  assert.match((await session.clean([b.id])).message, /Another clean/);
  const before = scans.length;
  session.rescan();
  assert.equal(scans.length, before, 'a scan asked for meanwhile waits');
  release({ ok: true, message: 'Deleted node_modules.', freed: 5 });
  assert.equal((await first).message, 'Deleted node_modules.');
  assert.equal(scans.length, before + 1);
});

test('an engine that throws does not leave the clean open', async (t) => {
  const { session, scanned, engine, a } = setup(t);
  await scanned(a);
  engine.answer = () => { throw new Error('bug'); };
  await assert.rejects(session.clean([a.id]), /bug/);
  assert.equal(session.state().items[0].status, 'ready');
});

test('a change of settings counts for the folders of a batch still waiting', async (t) => {
  const { session, scanned, engine, cleans, a, b } = setup(t);
  await scanned(a, b);
  engine.answer = (it) => {
    if (it.id === a.id) {
      session.ignoreItem(b.id);
      session.setToTrash(true);
    }
    return { ok: true, message: '', freed: 0 };
  };
  await session.clean([a.id, b.id]);
  assert.deepEqual(cleans.map((c) => [c.options.ignore, c.options.toTrash]), [[[], false], [[b.path], true]]);
});

test('uses the bin when set to', async (t) => {
  const { session, scanned, cleans, a } = setup(t);
  await scanned(a);
  session.setToTrash(true);
  await session.clean([a.id]);
  assert.equal(cleans[0].options.toTrash, true);
});

test('ignores an item without a scan, and scans to bring it back', async (t) => {
  const { session, scanned, scans, a } = setup(t);
  await scanned(a);
  assert.deepEqual(session.ignoreItem(a.id).ignore, [a.path]);
  assert.deepEqual([session.state().items.length, scans.length], [0, 1]);
  assert.deepEqual(session.ignoreItem('nope').ignore, [a.path]);
  assert.deepEqual(session.unignore(a.path).ignore, []);
  assert.equal(scans.length, 2);
});

test('opens folders by id only', async (t) => {
  const { session, scanned, opened, a } = setup(t);
  await scanned(a);
  await session.openFolder(a.id);
  assert.equal((await session.openFolder(a.path)).ok, false);
  assert.deepEqual(opened, [a.path]);
});

test('carries on when the free space cannot be read', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { session, scanned, a } = setup(t, { disk: async () => { throw new Error('no statfs'); } });
  await scanned(a);
  assert.deepEqual([session.state().disk, session.state().items.length], [null, 1]);
});

test('the free space follows every folder cleaned', async (t) => {
  let free = 0;
  const { session, scanned, a } = setup(t, { disk: async () => ({ free: ++free, total: 9 }) });
  await scanned(a);
  const before = session.state().disk.free;
  await session.clean([a.id]);
  assert.ok(session.state().disk.free > before);
});

test('a batch confirmed for the bin never turns permanent halfway', async (t) => {
  const { session, scanned, cleans, engine, a, b } = setup(t);
  session.setToTrash(true);
  await scanned(a, b);
  const { answer } = engine;
  engine.answer = (it) => {
    session.setToTrash(false);
    return answer(it);
  };
  await session.clean([a.id, b.id]);
  assert.deepEqual(cleans.map((c) => c.options.toTrash), [true, true]);
});

test('reads the free space of a real disk', async (t) => {
  const { free, total } = await diskSpace(tempDir(t));
  assert.ok(free > 0 && total >= free);
});

test('sums up a batch', () => {
  const ok = { ok: true, message: 'Deleted x.' };
  const bad = { ok: false, message: 'In use.' };
  assert.equal(batchMessage([bad], 0), 'In use.');
  assert.equal(batchMessage([ok, ok], 3 * 1024 ** 3), 'Cleaned 2 folders and freed 3 GB.');
  assert.equal(batchMessage([ok, ok], 0), 'Cleaned 2 folders.');
  assert.equal(batchMessage([bad, bad], 0), '2 folders could not be cleaned.');
});
