const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { cacheLastUsed, isOld, projectLastUsed } = require('../src/core/age');
const { makeTree } = require('./helpers/tree');

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 1);
const daysAgo = (time) => Math.round((NOW - time) / DAY);

function setAge(base, file, days) {
  const date = new Date(NOW - days * DAY);
  fs.utimesSync(path.join(base, file), date, date);
}

test('a project is as old as its newest own file', async (t) => {
  const files = {
    'src/a.js': 90, 'package.json': 200, 'node_modules/x.js': 1, '.git/index': 1, 'matched/x': 2, 'next-env.d.ts': 1,
    'npm-debug.log': 1, 'dist/x.js': 1, '.idea/x.xml': 1,
  };
  const base = makeTree(t, Object.keys(files));
  for (const [file, days] of Object.entries(files)) setAge(base, file, days);
  assert.equal(daysAgo(await projectLastUsed(base, { now: NOW, skip: [path.join(base, 'matched')] })), 90);
});

test('dates in the future count as now, and an empty project has no date', async (t) => {
  const base = makeTree(t, ['a/x.js', 'b/']);
  setAge(base, 'a/x.js', -400);
  assert.equal(await projectLastUsed(path.join(base, 'a'), { now: NOW }), NOW);
  assert.equal(await projectLastUsed(path.join(base, 'b'), { now: NOW }), null);
});

test('a cache is as old as the newest of its top two levels', async (t) => {
  const base = makeTree(t, ['c/one/two/three.bin']);
  for (const [name, days] of [['c/one/two/three.bin', 1], ['c/one/two', 40], ['c/one', 50], ['c', 60]]) setAge(base, name, days);
  assert.equal(daysAgo(await cacheLastUsed(path.join(base, 'c'), { now: NOW })), 40);
});

test('old means longer ago than the setting', () => {
  assert.equal(isOld(NOW - 31 * DAY, 30, NOW), true);
  assert.equal(isOld(NOW - 30 * DAY, 30, NOW), false);
  assert.equal(isOld(null, 30, NOW), false);
});
