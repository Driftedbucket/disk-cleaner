// Packs boxes into a rectangle, each with an area in proportion to its bytes. Pure: it knows
// nothing of canvases. Loaded as a plain script in the page and with require() in tests.
(function (root) {
  // Squarified treemap (Bruls, Huizing, van Wijk): rows are filled along the shorter side for as
  // long as that brings the boxes closer to square. `values` are all above zero, and pack
  // best when they come largest first.
  function squarify(values, { x, y, w, h }) {
    const out = [];
    const total = values.reduce((a, b) => a + b, 0);
    if (!(total > 0) || !(w > 0) || !(h > 0)) return out;
    const scale = (w * h) / total;
    let i = 0;
    while (i < values.length) {
      const side = Math.min(w, h);
      let end = i;
      let area = 0;
      let best = Infinity;
      let lo = Infinity;
      let hi = 0;
      while (end < values.length) {
        const next = area + values[end] * scale;
        // The worst shape in a row is always its largest or its smallest box.
        lo = Math.min(lo, values[end] * scale);
        hi = Math.max(hi, values[end] * scale);
        const worst = Math.max((side * side * hi) / (next * next), (next * next) / (side * side * lo));
        if (worst > best) break;
        best = worst;
        area = next;
        end++;
      }
      const thick = end === values.length ? Math.max(w, h) : area / side;
      let along = 0;
      for (; i < end; i++) {
        const long = (values[i] * scale) / thick;
        out.push(w >= h ? { x, y: y + along, w: thick, h: long } : { x: x + along, y, w: long, h: thick });
        along += long;
      }
      if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    }
    return out;
  }

  // How many of the largest get a box of their own. The rest share one, which is itself never
  // smaller than `minArea`: it takes in more of the tail until it is.
  function splitTail(values, area, { minArea = 1000, max = 48 } = {}) {
    const total = values.reduce((a, b) => a + b, 0);
    if (!(total > 0)) return 0;
    const px = area / total;
    let keep = 0;
    while (keep < values.length && keep < max && values[keep] * px >= minArea) keep++;
    if (keep >= values.length) return values.length;
    let tail = 0;
    for (let i = keep; i < values.length; i++) tail += values[i];
    while (keep > 1 && tail * px < minArea) tail += values[--keep];
    return values.length - keep === 1 ? values.length : keep; // a tail of one is just that one
  }

  // Items to boxes. `level` opens the shared box: level 1 shows only what level 0 had to group.
  function pack(items, rect, { level = 0, ...limits } = {}) {
    let list = items.filter((i) => i.bytes > 0).sort((a, b) => b.bytes - a.bytes || (a.id < b.id ? -1 : 1));
    let depth = 0;
    let keep = splitTail(list.map((i) => i.bytes), rect.w * rect.h, limits);
    while (depth < level && keep < list.length) {
      list = list.slice(keep);
      keep = splitTail(list.map((i) => i.bytes), rect.w * rect.h, limits);
      depth++;
    }
    const rest = list.slice(keep);
    const entries = list.slice(0, keep).map((item) => ({ id: item.id, item, bytes: item.bytes }));
    if (rest.length) entries.push({ id: `group:${depth}`, group: rest, bytes: rest.reduce((n, i) => n + i.bytes, 0) });
    // The shared box reads best at the end, but a heavy tail there squeezes others into slivers.
    // Then it goes where its size would put it.
    const place = (list) => {
      const rects = squarify(list.map((e) => e.bytes), rect);
      return list.map((e, i) => ({ ...e, ...rects[i] }));
    };
    const worst = (boxes) => boxes.reduce((n, b) => Math.max(n, b.w / b.h, b.h / b.w), 0);
    let boxes = place(entries);
    if (worst(boxes) > 4) {
      const sorted = place([...entries].sort((a, b) => b.bytes - a.bytes));
      if (worst(sorted) < worst(boxes)) boxes = sorted;
    }
    return { level: depth, boxes };
  }

  const api = { squarify, splitTail, pack };
  if (typeof module !== 'undefined') module.exports = api;
  else root.treemap = api;
})(globalThis);
