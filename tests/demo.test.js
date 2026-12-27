const test = require('node:test');
const assert = require('node:assert');
const { createDemoWorld, demoItems, DAY } = require('../src/core/demo');

const NOW = 1_800_000_000_000;
const KEYS = ['id', 'path', 'name', 'kind', 'rule', 'tool', 'scope', 'project', 'bytes', 'files', 'lastUsed', 'old',
  'restore', 'caution', 'status', 'error'];
const world = () => createDemoWorld({ now: () => NOW, pace: 0 });

function checkShape(item) {
  assert.deepEqual(Object.keys(item).sort(), [...KEYS].sort(), item.path);
  assert.match(item.id, /^[0-9a-f]{12}$/);
  assert.ok(['dependencies', 'build', 'cache'].includes(item.kind));
  assert.equal(item.scope === 'global', item.project === null);
  assert.equal(typeof item.restore.how, 'string');
  assert.equal(typeof item.restore.download, 'boolean');
}

test('demo items follow the contract and cover what the window has to show', () => {
  const items = demoItems(NOW);
  items.forEach(checkShape);
  assert.ok(items.length >= 28);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  for (const kind of ['dependencies', 'build', 'cache']) assert.ok(items.some((i) => i.kind === kind));
  assert.ok(items.some((i) => i.old && i.caution));
  assert.ok(items.some((i) => i.old) && items.some((i) => !i.old));
  assert.ok(items.some((i) => !i.restore.download));
});

test('every item is reported when found, and again when measured', async () => {
  const seen = new Map();
  const phases = new Set();
  const items = await world().scan({
    onItem(item) {
      checkShape(item);
      if (seen.has(item.id)) assert.equal(item.status, 'ready');
      else assert.deepEqual([item.status, item.bytes], ['measuring', null]);
      seen.set(item.id, item);
    },
    onProgress: (p) => phases.add(p.phase),
  });
  assert.equal(seen.size, items.length);
  assert.deepEqual([...phases], ['finding', 'measuring']);
  assert.ok(items.every((item, n) => !n || items[n - 1].bytes >= item.bytes));
});

test('a scan can be stopped', async () => {
  const stop = new AbortController();
  const scan = world().scan({ signal: stop.signal, onItem: () => stop.abort() });
  await assert.rejects(scan, { name: 'AbortError' });
});

test('the old limit and the ignore list are respected', async () => {
  const w = world();
  const all = await w.scan();
  const year = await w.scan({ oldDays: 365 });
  assert.ok(year.filter((i) => i.old).length < all.filter((i) => i.old).length);
  for (const i of year) assert.equal(i.old, NOW - i.lastUsed > 365 * DAY);
  const fewer = await w.scan({ ignore: [all[0].path] });
  assert.ok(!fewer.some((i) => i.id === all[0].id));
});

test('cleaning frees the disk, the bin does not, and one folder is in use', async () => {
  const w = world();
  const items = await w.scan();
  const [first, second] = items;
  const before = w.disk().free;
  assert.deepEqual(await w.clean(first), { ok: true, message: 'Deleted.', freed: first.bytes });
  assert.equal(w.disk().free, before + first.bytes);
  assert.equal((await w.clean(second, { toTrash: true })).freed, 0);
  assert.equal(w.disk().free, before + first.bytes);
  const left = await w.scan();
  assert.equal(left.length, items.length - 2);
  const results = [];
  for (const item of left) results.push(await w.clean(item));
  assert.equal(results.filter((r) => !r.ok).length, 1);
});
