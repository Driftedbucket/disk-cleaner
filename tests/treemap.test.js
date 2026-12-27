const test = require('node:test');
const assert = require('node:assert');
const { squarify, splitTail, pack } = require('../src/renderer/treemap');

const RECT = { x: 10, y: 20, w: 400, h: 300 };
const near = (a, b, slack = 1e-6) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);

test('areas follow the values and fill the rectangle', () => {
  const values = [6, 6, 4, 3, 2, 2, 1];
  const boxes = squarify(values, RECT);
  const total = values.reduce((a, b) => a + b);
  boxes.forEach((b, i) => {
    near(b.w * b.h, (values[i] / total) * RECT.w * RECT.h, 1e-6);
    assert.ok(b.x >= RECT.x - 1e-6 && b.y >= RECT.y - 1e-6);
    assert.ok(b.x + b.w <= RECT.x + RECT.w + 1e-6 && b.y + b.h <= RECT.y + RECT.h + 1e-6);
  });
});

test('boxes never overlap', () => {
  const values = Array.from({ length: 40 }, (_, i) => 1000 / (i + 1));
  const boxes = squarify(values, RECT);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const wide = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const tall = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(wide < 1e-6 || tall < 1e-6, `${i} and ${j}`);
    }
  }
});

test('boxes stay close to square', () => {
  const ratios = squarify(Array(12).fill(1), RECT).map((b) => Math.max(b.w / b.h, b.h / b.w));
  assert.ok(Math.max(...ratios) < 2, String(Math.max(...ratios)));
});

test('nothing to pack gives nothing', () => {
  assert.deepEqual(squarify([], RECT), []);
  assert.deepEqual(squarify([1], { ...RECT, w: 0 }), []);
  assert.deepEqual(pack([], RECT).boxes, []);
  assert.deepEqual(pack([{ id: 'a', bytes: null }, { id: 'b', bytes: 0 }], RECT).boxes, []);
});

test('a long tail shares one box, big enough to use', () => {
  const values = [500, 300, 100, ...Array(200).fill(0.1)];
  const keep = splitTail(values, 100_000, { minArea: 1000 });
  assert.ok(keep < 200);
  const tail = values.slice(keep).reduce((a, b) => a + b, 0);
  const total = values.reduce((a, b) => a + b, 0);
  assert.ok((tail / total) * 100_000 >= 1000);
  assert.equal(splitTail([5, 4, 3], 100_000), 3);
  assert.equal(splitTail([1000, 0.001], 100_000), 2, 'one small item is not a group');
});

test('a heavy tail does not squeeze the others into slivers', () => {
  const items = Array.from({ length: 1500 }, (_, i) => ({ id: `i${i}`, bytes: Math.ceil(3e9 / (i + 1) ** 1.1) }));
  const { boxes } = pack(items, RECT);
  assert.ok(boxes.some((b) => b.group));
  assert.ok(Math.max(...boxes.map((b) => Math.max(b.w / b.h, b.h / b.w))) < 4);
});

test('every item is in exactly one box, and the shared box opens', () => {
  const items = Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, bytes: Math.ceil(1e9 / (i + 1) ** 1.6) }));
  const top = pack(items, RECT);
  const group = top.boxes.find((b) => b.group);
  const ids = [...top.boxes.filter((b) => b.item).map((b) => b.id), ...group.group.map((i) => i.id)];
  assert.equal(new Set(ids).size, 300);
  assert.equal(ids.length, 300);
  const inside = pack(items, RECT, { level: 1 });
  assert.equal(inside.level, 1);
  assert.equal(inside.boxes.reduce((n, b) => n + (b.group ? b.group.length : 1), 0), group.group.length);
  assert.equal(pack(items.slice(0, 3), RECT, { level: 5 }).level, 0, 'a level that is gone falls back');
});
