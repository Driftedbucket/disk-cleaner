const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createRunner } = require('../src/main/scan-runner');
const { idOf } = require('../src/core/cleaner');
const { tempDir, write } = require('./helpers/temp');

const FAKE = path.join(__dirname, 'helpers', 'fake-core.js');
const modules = { scan: FAKE, verify: FAKE, measure: FAKE };

function runner(t, options) {
  const made = createRunner({ modules, trash: async () => {}, ...options });
  t.after(made.close);
  return made;
}

// scan with a promise for its first item, to know that it is under way
function scanning(made, how) {
  const stop = new AbortController();
  let first;
  const started = new Promise((resolve) => { first = resolve; });
  const result = made.scan({ roots: [how], signal: stop.signal, onItem: first, onProgress: () => {} });
  return { stop, started, result };
}

test('scans in a worker and passes everything on', async (t) => {
  const seen = [];
  const found = await runner(t).scan({
    roots: ['normal'], home: '/home/me', ignore: ['/x'], oldDays: 7,
    onItem: (i) => seen.push(`${i.id} ${i.status}`), onProgress: (p) => seen.push(p.phase),
  });
  assert.deepEqual(seen, ['measuring', 'id1 measuring', 'id1 ready']);
  assert.equal(found.length, 2);
  assert.deepEqual(found[1].got, { roots: ['normal'], home: '/home/me', ignore: ['/x'], oldDays: 7, platform: process.platform, env: 'string' });
});

test('stops when asked', async (t) => {
  const { stop, started, result } = scanning(runner(t), 'slow');
  await started;
  stop.abort();
  await assert.rejects(result, { name: 'AbortError' });
});

test('ends a scan that does not listen', async (t) => {
  const { stop, started, result } = scanning(runner(t, { stopMs: 50 }), 'deaf');
  await started;
  stop.abort();
  await assert.rejects(result, { name: 'AbortError' });
});

test('does not start when stopped beforehand', async (t) => {
  await assert.rejects(runner(t).scan({ roots: ['normal'], signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('a failure, a crash and a silent exit all end the scan', async (t) => {
  const made = runner(t);
  const scan = (how) => made.scan({ roots: [how], onItem() {}, onProgress() {} });
  await assert.rejects(scan('throws'), /no such luck/);
  await assert.rejects(scan('crash'), /unexpected/);
  await assert.rejects(scan('exit'), /without an answer/);
  const broken = runner(t, { modules: { ...modules, scan: path.join(__dirname, 'nowhere.js') } });
  await assert.rejects(broken.scan({ roots: ['normal'] }), /Cannot find module/);
});

function folderItem(t, extra) {
  const dir = tempDir(t, 'runner');
  write(dir, { 'package.json': '{}', 'node_modules/a/index.js': '1' });
  const folder = path.join(dir, 'node_modules');
  return { id: idOf(folder), path: folder, name: 'node_modules', rule: 'node_modules', bytes: 10, ...extra };
}

test('cleans in a worker', async (t) => {
  const item = folderItem(t);
  assert.deepEqual(await runner(t).clean(item, { roots: ['/r'] }), { ok: true, message: 'Deleted node_modules.', freed: 10 });
  assert.equal(fs.existsSync(item.path), false);
});

test('passes on the refusal of the check', async (t) => {
  const item = folderItem(t, { rule: 'bad' });
  const result = await runner(t).clean(item, { roots: ['/r'] });
  assert.deepEqual(result, { ok: false, message: 'Not in /r.', freed: 0 });
  assert.ok(fs.existsSync(item.path));
});

test('a worker that dies while cleaning gives a result, not a hang', async (t) => {
  const item = folderItem(t, { rule: 'crash' });
  const result = await runner(t).clean(item, { roots: ['/r'] });
  assert.equal(result.ok, false);
  assert.match(result.message, /broke off.*Scan again/);
});

test('asks the main process for the bin, and hears when it refuses', async (t) => {
  const item = folderItem(t);
  const trashed = [];
  const good = await runner(t, { trash: async (p) => trashed.push(p) }).clean(item, { toTrash: true, roots: ['/r'] });
  assert.equal(good.ok, true);
  assert.deepEqual(trashed, [item.path]);
  const bad = await runner(t, { trash: async () => { throw new Error('bin full'); } }).clean(item, { toTrash: true, roots: ['/r'] });
  assert.equal(bad.ok, false);
  assert.match(bad.message, /bin full/);
});
