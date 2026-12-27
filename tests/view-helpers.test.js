const test = require('node:test');
const assert = require('node:assert');
const view = require('../src/renderer/view-helpers');

const { DAY } = view;
const NOW = 20_000 * DAY;
const GB = 1024 ** 3;
const item = (id, extra = {}) => ({
  id, path: `C:\\Users\\you\\code\\${id}\\node_modules`, name: 'node_modules', kind: 'dependencies', tool: 'npm', scope: 'project',
  project: { name: id, root: `C:\\Users\\you\\code\\${id}` }, bytes: GB, files: 10, lastUsed: NOW - 90 * DAY, old: true,
  restore: { how: 'npm install', download: true }, caution: null, status: 'ready', error: null, ...extra,
});
const state = (items, extra = {}) => ({
  items, scanning: false, progress: null, error: null, settings: { roots: ['C:\\code'], oldDays: 30, ignore: [], toTrash: false },
  summary: { bytes: view.sum(items), count: items.length, oldBytes: view.sum(items.filter((i) => i.old)), oldCount: items.filter((i) => i.old).length },
  ...extra,
});

test('sizes read in at most three figures or one decimal', () => {
  assert.equal(view.bytes(0), '0 MB');
  assert.equal(view.bytes(null), '0 MB');
  assert.equal(view.bytes(512), '512 B');
  assert.equal(view.bytes(4.2 * GB), '4.2 GB');
  assert.equal(view.bytes(4 * GB), '4 GB');
  assert.equal(view.bytes(412 * 1024 ** 2), '412 MB');
  assert.equal(view.bytes(2.25 * 1024 ** 2), '2.3 MB');
  assert.equal(view.bytes(476 * GB), '476 GB');
  assert.equal(view.bytes(GB - 1), '1 GB');
  assert.equal(view.bytes(1010 * 1024 ** 2), '1 GB', 'never "1010 MB"');
});

test('ages read naturally', () => {
  assert.equal(view.age(null, NOW), '');
  assert.equal(view.age(NOW - 60_000, NOW), 'just now');
  assert.equal(view.age(NOW - DAY / 24, NOW), '1 hour ago');
  assert.equal(view.age(NOW - DAY, NOW), 'yesterday');
  assert.equal(view.age(NOW - 34 * DAY, NOW), '34 days ago');
  assert.equal(view.age(NOW - 128 * DAY, NOW), '4 months ago');
  assert.equal(view.age(NOW - 362 * DAY, NOW), 'a year ago');
  assert.equal(view.age(NOW - 800 * DAY, NOW), '2 years ago');
  assert.equal(view.ageText(item('a', { lastUsed: null }), NOW), 'Age not known');
  assert.equal(view.ageText(item('a', { project: null, lastUsed: NOW - DAY }), NOW), 'Last used yesterday');
});

test('dust starts at the old limit and is full after a year', () => {
  assert.equal(view.dust(item('a', { lastUsed: NOW - 5 * DAY }), NOW, 30), 0);
  const month = view.dust(item('a', { lastUsed: NOW - 31 * DAY }), NOW, 30);
  const half = view.dust(item('a', { lastUsed: NOW - 180 * DAY }), NOW, 30);
  assert.ok(month > 0.3 && half > month && half < 1);
  assert.equal(view.dust(item('a', { lastUsed: NOW - 900 * DAY }), NOW, 30), 1);
  assert.ok(view.dust(item('a', { lastUsed: NOW - 3000 * DAY }), NOW, 1000) <= 1);
});

test('paths are shortened from the home folder only', () => {
  const home = 'C:\\Users\\you';
  assert.equal(view.shortPath('C:\\Users\\you\\code\\shop', home), '~/code/shop');
  assert.equal(view.shortPath('c:\\users\\YOU\\code', home), '~/code');
  assert.equal(view.shortPath('C:\\Users\\younger\\code', home), 'C:\\Users\\younger\\code');
  assert.equal(view.shortPath('/home/you/code', '/home/you/'), '~/code');
  assert.equal(view.shortPath('/Home/you/code', '/home/you'), '/Home/you/code');
  assert.equal(view.shortPath('D:\\work', home), 'D:\\work');
});

test('a place names the tool and the folder around it', () => {
  const home = 'C:\\Users\\you';
  assert.equal(view.placeText(item('shop'), home), 'npm dependencies in ~/code/shop');
  assert.equal(view.placeText(item('x', { project: null, path: 'C:\\Users\\you\\.gradle\\caches' }), home), '~/.gradle/caches');
});

test('what an interrupted clean left behind is called that', () => {
  const left = item('shop', { rule: 'leftover', kind: 'cache', name: '.disk-cleaner-0123456789ab', restore: { how: 'x', download: false } });
  assert.equal(view.fullTitle(left), 'shop leftover');
  assert.equal(view.placeText(left, 'C:\\Users\\you'), 'In ~/code/shop');
  assert.equal(view.restoreText(left), 'Left behind by a clean that was cut short');
  assert.equal(view.restoreText(item('a')), 'To get it back: npm install');
});

test('search looks at names, tools and either kind of slash', () => {
  const shop = item('shop');
  for (const q of ['', '  ', 'SHOP', 'code/shop', 'code\\shop', 'npm shop']) assert.ok(view.matches(shop, q), q);
  assert.ok(!view.matches(shop, 'shop gradle'));
  assert.ok(view.matches(item('x', { project: null, name: 'pip cache' }), 'pip'));
});

test('filters count what they would show', () => {
  const counts = view.filterCounts([item('a'), item('b', { kind: 'build', old: false }), item('c', { kind: 'cache', bytes: null })]);
  assert.deepEqual(counts.all, { count: 3, bytes: 2 * GB });
  assert.deepEqual(counts.old, { count: 2, bytes: GB });
  assert.deepEqual(counts.build, { count: 1, bytes: GB });
});

test('select all old leaves out cautions, failures and anything still measuring', () => {
  assert.ok(view.safeOld(item('a')));
  assert.ok(!view.safeOld(item('a', { caution: 'Look first.' })));
  assert.ok(!view.safeOld(item('a', { old: false })));
  assert.ok(!view.safeOld(item('a', { status: 'error' })));
  assert.ok(!view.safeOld(item('a', { status: 'measuring', bytes: null })));
});

test('only measured items that are not being cleaned count as chosen', () => {
  const items = [item('a'), item('b', { status: 'cleaning' }), item('c', { status: 'error', bytes: 5 }), item('d', { status: 'measuring', bytes: null }), item('e')];
  assert.deepEqual(view.chosen(items, new Set(['a', 'b', 'c', 'd', 'zz'])).map((i) => i.id), ['a', 'c']);
});

test('a selection lives through a rescan, and lets go of what is gone', () => {
  const picked = new Set(['a', 'b']);
  assert.equal(view.prune(picked, state([], { scanning: true })), picked);
  assert.equal(view.prune(picked, state([item('a'), item('b'), item('c')])), picked);
  assert.deepEqual([...view.prune(picked, state([item('b')]))], ['b']);
});

test('the plan names cautions and downloads', () => {
  const plan = view.cleanPlan([item('a'), item('b', { caution: 'Look.', restore: { how: 'npm run build', download: false } })]);
  assert.equal(plan.bytes, 2 * GB);
  assert.deepEqual(plan.cautions.map((i) => i.id), ['b']);
  assert.deepEqual(plan.downloads.map((i) => i.id), ['a']);
});

test('the plan names what OneDrive would delete online too', () => {
  const at = (id, path) => item(id, { path });
  const plan = view.cleanPlan([at('a', 'C:\\Users\\you\\OneDrive\\code\\a\\dist'), at('b', 'C:\\Users\\you\\OneDrive - Acme Ltd\\b\\dist'),
    at('c', 'C:\\Users\\you\\code\\OneDriveClient\\dist'), at('d', '/home/you/OneDrive/d/dist')]);
  assert.deepEqual(plan.synced.map((i) => i.id), ['a', 'b', 'd']);
});

test('failures are grouped by reason', () => {
  const items = [item('a'), item('b'), item('c')];
  const out = view.failures([{ id: 'a', ok: true }, { id: 'b', ok: false, message: 'In use.' }, { id: 'c', ok: false, message: 'In use.' }, { id: 'q', ok: false }], items);
  assert.deepEqual(out, [
    { reason: 'In use.', names: ['b node_modules', 'c node_modules'] },
    { reason: 'No reason was given.', names: ['A folder'] },
  ]);
});

test('the summary line says what is found, and what is being done', () => {
  assert.equal(view.summaryLine(state([item('a'), item('b', { old: false })])), 'Could free 2 GB, 1 GB of it untouched for 30+ days');
  assert.equal(view.summaryLine(state([item('a')])), 'Could free 1 GB, all of it untouched for 30+ days');
  assert.equal(view.summaryLine(state([item('a', { old: false })])), 'Could free 1 GB, all of it used in the last 30 days');
  assert.equal(view.summaryLine(state([])), 'Nothing to clear out');
  assert.equal(view.summaryLine(state([], { scanning: true })), 'Looking for old folders');
  assert.equal(view.summaryLine(state([], { scanning: true, progress: { phase: 'finding', folders: 1204 } })), 'Looking through 1,204 folders');
  assert.equal(view.summaryLine(state([item('a')], { scanning: true, progress: { phase: 'measuring', folders: 9, done: 3, total: 8 } })), 'Found 1 GB so far, measuring 4 of 8');
});

test('the gauge always adds up to the whole disk', () => {
  const g = view.gauge({ free: 40, total: 100 }, 20, 5);
  assert.deepEqual([g.stays, g.could, g.picked, g.free, g.after], [0.4, 0.15, 0.05, 0.4, 45]);
  const odd = view.gauge({ free: 95, total: 100 }, 20, 50);
  assert.ok(Math.abs(odd.stays + odd.could + odd.picked + odd.free - 1) < 1e-9);
  assert.ok(odd.after <= 100);
  assert.equal(view.gauge(null, 1, 1), null);
});

test('an empty list always says why', () => {
  assert.equal(view.emptyState(state([item('a')])), null);
  assert.equal(view.emptyState(state([], { scanning: true })).kind, 'scanning');
  assert.equal(view.emptyState(state([], { error: 'The scan stopped: disk gone' })).text, 'The scan stopped: disk gone');
  assert.equal(view.emptyState(state([], { settings: { roots: [], oldDays: 30 } })).kind, 'roots');
  assert.equal(view.emptyState(state([])).kind, 'tidy');
});

test('Electron wrapping is taken off errors', () => {
  assert.equal(view.cleanError(new Error("Error invoking remote method 'clean': Error: No.")), 'No.');
  assert.equal(view.cleanError('Plain'), 'Plain');
});
