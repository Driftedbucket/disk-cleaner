const test = require('node:test');
const assert = require('node:assert');
const { trayTemplate, tooltip } = require('../src/main/tray-menu');
const { formatBytes } = require('../src/main/format');

const GB = 1024 ** 3;
const state = (summary, extra) => ({
  summary: { bytes: 0, count: 0, oldBytes: 0, oldCount: 0, ...summary }, scanning: false, lastScan: 1, settings: { oldDays: 30 }, ...extra,
});

test('shows what could be freed, and how much of it is old', () => {
  const menu = trayTemplate(state({ bytes: 12.4 * GB, count: 14, oldBytes: 3 * GB, oldCount: 2 }), {});
  assert.deepEqual(menu.map((i) => i.label || i.type),
    ['12 GB could be freed in 14 folders', '3.0 GB of it unused for 30 days', 'separator', 'Rescan', 'Show disk-cleaner', 'Quit']);
});

test('only offers to rescan, show and quit', () => {
  const calls = [];
  const actions = Object.fromEntries(['show', 'rescan', 'quit'].map((name) => [name, () => calls.push(name)]));
  const clickable = trayTemplate(state({ bytes: GB, count: 1 }), actions).filter((i) => i.click && i.enabled !== false);
  clickable.forEach((i) => i.click());
  assert.deepEqual(calls, ['rescan', 'show', 'quit']);
});

test('no rescan while a scan is under way', () => {
  const rescan = trayTemplate(state({}, { scanning: true }), {}).find((i) => i.label === 'Scanning…');
  assert.equal(rescan.enabled, false);
});

test('the tooltip follows the scan', () => {
  assert.equal(tooltip(state({ bytes: GB, count: 1 })), 'disk-cleaner: 1.0 GB could be freed in 1 folder');
  assert.equal(tooltip(state({}, { scanning: true })), 'disk-cleaner: Looking for folders');
  assert.equal(tooltip(state({})), 'disk-cleaner: Nothing to free');
  assert.equal(tooltip(state({}, { lastScan: null })), 'disk-cleaner: Not scanned yet');
});

test('formats sizes', () => {
  assert.deepEqual([0, 900, 1536, 12 * 1024 ** 2, 2.25 * GB, 5000 * 1024 ** 4].map(formatBytes),
    ['0 bytes', '900 bytes', '1.5 KB', '12 MB', '2.3 GB', '5000 TB']);
});
