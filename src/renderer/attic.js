// The attic: every folder is a cardboard box, as big as the space it would free. Drawn on two
// canvases, the boxes under and the ghost and dust above, so drifting dust never redraws a box.
// Everything it shows is also in the list.
(function () {
  const view = window.view;
  const art = window.atticArt;
  const { pack } = window.treemap;
  const { calm } = window.dom;

  const MOVE_MS = 420;
  const PUFF_MS = 950;
  const AMBIENT_MS = 1000 / 20; // dust drifts slowly enough for twenty frames a second
  const GAP = 3;
  const ease = (t) => 1 - (1 - t) ** 3;

  window.createAttic = function createAttic({ room, air, tip, back, onHover, onPick }) {
    const under = room.getContext('2d');
    const over = air.getContext('2d');
    const backdrop = document.createElement('canvas');
    const beam = document.createElement('canvas');
    const boxes = new Map(); // what is drawn, by id, wherever it is on its way to
    let puffs = [];
    let motes = [];
    let plan = null;
    let ratio = 1;
    let data = { items: [], visible: new Set(), selected: new Set(), oldDays: 30, now: 0, scanning: false };
    let level = 0;
    let peak = 0; // the most the attic has held, so the pile gets lower as it is cleared
    let share = 1;
    let hailed = null;
    let pointed = null;
    let resting = false;
    let last = 0;
    let frame = 0;
    let timer = 0;
    let stale = true; // the boxes have to be drawn again
    const spook = { x: 0, y: 0, placed: false };

    const awake = () => !calm.matches && !document.hidden;
    const moving = (t) => [...boxes.values()].some((b) => b.at + MOVE_MS > t || b.leaving || b.cleaning) || puffs.length > 0;

    // Placing the boxes -----------------------------------------------------
    const byId = (list) => new Map(list.map((i) => [i.id, i]));

    function settle() {
      if (!plan) return;
      const t = performance.now();
      const { items, scanning } = data;
      const total = view.sum(items);
      peak = Math.max(peak, total);
      if (!scanning && peak) share = 0.6 + 0.4 * (total / peak);
      const tall = plan.pile.h * share;
      const rect = { ...plan.pile, y: plan.pile.y + plan.pile.h - tall, h: tall };
      const packed = pack(items, rect, { level });
      level = packed.level;
      back.hidden = level === 0;

      const live = byId(items);
      const next = new Set();
      for (const p of packed.boxes) {
        next.add(p.id);
        const to = { x: p.x + GAP / 2, y: p.y + GAP / 2, w: Math.max(1, p.w - GAP), h: Math.max(1, p.h - GAP) };
        const b = boxes.get(p.id);
        if (!b || b.leaving) {
          boxes.set(p.id, { id: p.id, from: { ...to, y: to.y - 26 }, to, now: { ...to }, at: awake() ? t : -Infinity, fresh: true, seed: Math.floor(view.sum([p]) % 997) });
        } else if (Object.keys(to).some((k) => Math.abs(to[k] - b.to[k]) > 0.5)) {
          Object.assign(b, { from: { ...b.now }, to, at: awake() ? t : -Infinity, fresh: false });
        }
        const it = boxes.get(p.id);
        it.item = p.item || null;
        it.group = p.group || null;
        it.bytes = p.bytes;
      }
      for (const b of boxes.values()) {
        if (next.has(b.id) || b.leaving) continue;
        // Gone after being cleaned goes up in dust. Anything else that left just fades.
        const cleaned = b.item && b.item.status === 'cleaning' && !live.has(b.id);
        if (!awake()) { boxes.delete(b.id); continue; }
        if (cleaned) puffs.push({ ...b.now, at: t, seed: b.seed });
        b.leaving = t;
        b.cleaned = cleaned;
      }
      dress();
      if (!spook.placed) Object.assign(spook, perch(), { placed: true });
    }

    // What each box wears: the parts that change without moving it.
    function dress() {
      const { visible, selected, oldDays, now } = data;
      for (const b of boxes.values()) {
        if (b.leaving) continue;
        const { item, group } = b;
        if (group) {
          Object.assign(b, { dust: 0, old: false, caution: false, cleaning: false, kind: null, sub: '',
            name: `${group.length} smaller`, sizeText: view.bytes(b.bytes),
            selected: group.every((i) => selected.has(i.id)), dim: !group.some((i) => visible.has(i.id)),
            hailed: group.some((i) => i.id === hailed) || hailed === b.id });
        } else {
          Object.assign(b, { kind: item.kind, dust: view.dust(item, now, oldDays), old: item.old, caution: Boolean(item.caution),
            cleaning: item.status === 'cleaning', name: view.title(item), sub: item.project ? view.folderName(item) : '', sizeText: view.bytes(item.bytes),
            selected: selected.has(item.id), dim: !visible.has(item.id), hailed: hailed === item.id });
        }
      }
      stale = true;
      wake();
    }

    // Drawing ---------------------------------------------------------------
    function layout() {
      ratio = devicePixelRatio || 1;
      const w = room.clientWidth;
      const h = room.clientHeight;
      if (w < 60 || h < 60) { plan = null; return; }
      for (const c of [room, air, backdrop, beam]) {
        c.width = Math.round(w * ratio);
        c.height = Math.round(h * ratio);
      }
      plan = art.plan(w, h);
      const g = backdrop.getContext('2d');
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      art.room(g, plan);
      art.moonlight(g, plan, 0.2);
      const light = beam.getContext('2d');
      light.setTransform(ratio, 0, 0, ratio, 0, 0);
      art.moonlight(light, plan, 0.09);
      motes = Array.from({ length: Math.round(w / 18) }, (_, i) => ({
        x: art.noise(i) * w, y: art.noise(i + 30) * h, r: 0.6 + art.noise(i + 60) * 1.1, v: 3 + art.noise(i + 90) * 5, p: art.noise(i + 120) * 6 }));
      spook.placed = false;
      settle();
      // A window being resized should not leave boxes gliding after it.
      for (const b of boxes.values()) { b.now = { ...b.to }; b.at = -Infinity; }
      paint(performance.now());
    }

    // Where the ghost waits: beside the window, clear of the pile.
    function perch() {
      return { x: plan.w * 0.2, y: plan.roof * 0.78 };
    }

    function drawBoxes(t) {
      under.setTransform(1, 0, 0, 1, 0, 0);
      under.drawImage(backdrop, 0, 0);
      under.setTransform(ratio, 0, 0, ratio, 0, 0);
      const list = [...boxes.values()].sort((a, b) => Number(Boolean(a.hailed)) - Number(Boolean(b.hailed)));
      for (const b of list) {
        const k = Math.min(1, (t - b.at) / MOVE_MS);
        const e = ease(k);
        for (const side of ['x', 'y', 'w', 'h']) b.now[side] = b.from[side] + (b.to[side] - b.from[side]) * e;
        let alpha = b.fresh ? Math.min(1, k * 4) : 1;
        const shown = { ...b, ...b.now };
        if (b.leaving) {
          const gone = (t - b.leaving) / (b.cleaned ? 220 : 180);
          if (gone >= 1) { boxes.delete(b.id); continue; }
          alpha = 1 - gone;
        } else if (b.cleaning && awake()) shown.x += Math.sin(t / 34) * 1.2;
        under.globalAlpha = alpha;
        art.box(under, shown);
        under.globalAlpha = 1;
      }
      under.drawImage(beam, 0, 0, plan.w, plan.h);
    }

    function drawAir(t, dt) {
      over.setTransform(ratio, 0, 0, ratio, 0, 0);
      over.clearRect(0, 0, plan.w, plan.h);
      const quiet = calm.matches;
      for (const m of motes) {
        m.y -= (m.v * dt) / 1000;
        if (m.y < plan.roof * 0.3) { m.y = plan.h - plan.floor; }
        art.mote(over, m.x + Math.sin(t / 2600 + m.p) * 9, m.y, m.r, 0.16 + 0.22 * (0.5 + 0.5 * Math.sin(t / 1700 + m.p * 2)));
      }
      puffs = puffs.filter((p) => t - p.at < PUFF_MS);
      for (const p of puffs) art.puff(over, p, (t - p.at) / PUFF_MS);

      // While something is being cleaned the ghost goes over and dusts it.
      const job = [...boxes.values()].find((b) => b.cleaning && !b.leaving);
      const home = perch();
      const size = art.clamp(plan.roof / 118, 0.8, 1.5);
      const want = job ? { x: art.clamp(job.now.x + job.now.w / 2 - 16 * size, 20, plan.w - 44 * size), y: Math.max(plan.roof * 0.6, job.now.y - 8 * size) } : home;
      const pull = quiet ? 1 : 1 - Math.exp(-dt / 170);
      const dx = want.x - spook.x;
      spook.x += dx * pull;
      spook.y += (want.y - spook.y) * pull;
      const busy = Boolean(job) || puffs.length > 0;
      art.ghost(over, spook.x, spook.y + (quiet ? 0 : Math.sin(t / 900) * 3.500), size, {
        tilt: quiet ? -0.08 : art.clamp(dx / 260, -0.3, 0.3) + Math.sin(t / 1300) * 0.05,
        swish: quiet ? 0 : busy ? Math.sin(t / 70) * 0.6 : Math.sin(t / 1100) * 0.12,
        look: busy ? 1 : quiet ? 0 : Math.sin(t / 2900),
        asleep: !data.items.length && !data.scanning,
      });
    }

    function paint(t) {
      if (!plan) return;
      const dt = last ? Math.min(t - last, 100) : 0;
      last = t;
      if (stale || moving(t)) {
        stale = false;
        drawBoxes(t);
        if (moving(t)) stale = true; // the frame after the last move draws them at rest
      }
      drawAir(t, dt);
    }

    // Boxes settle at the display's own rate; idle dust waits out a timer between frames, because
    // asking for every frame and skipping most of them still wakes the page sixty times a second.
    function wake() {
      if (frame || !plan) return;
      if (!awake()) return paint(performance.now());
      const busy = stale || moving(performance.now());
      if (!busy && resting) { last = 0; return; }
      if (busy) {
        clearTimeout(timer);
        timer = 0;
        frame = requestAnimationFrame(tick);
      } else if (!timer) {
        timer = setTimeout(() => { timer = 0; frame = requestAnimationFrame(tick); }, AMBIENT_MS);
      }
    }
    function tick(t) {
      frame = 0;
      paint(t);
      wake();
    }
    calm.addEventListener('change', () => { stale = true; wake(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { clearTimeout(timer); cancelAnimationFrame(frame); timer = frame = last = 0; }
      else { stale = true; wake(); }
    });

    // Pointing --------------------------------------------------------------
    function hit(event) {
      const at = room.getBoundingClientRect();
      const x = event.clientX - at.left;
      const y = event.clientY - at.top;
      const found = [...boxes.values()].find((b) => !b.leaving && x >= b.to.x && x < b.to.x + b.to.w + GAP && y >= b.to.y && y < b.to.y + b.to.h + GAP);
      return { x, y, found };
    }

    function point(id) {
      if (id === pointed) return;
      const was = pointed;
      pointed = id;
      if (was) onHover(was, false);
      if (id) onHover(id, true);
    }

    air.addEventListener('pointermove', (event) => {
      const { x, y, found } = hit(event);
      point(found ? found.id : null);
      air.classList.toggle('pointing', Boolean(found));
      tip.hidden = !found;
      if (!found) return;
      const { item, group } = found;
      tip.firstElementChild.textContent = group ? `${group.length} smaller folders` : view.fullTitle(item);
      tip.lastElementChild.textContent = group ? `${view.bytes(found.bytes)}. Click to open the box.` : `${view.bytes(item.bytes)}. ${view.ageText(item, data.now)}.`;
      tip.style.left = `${Math.max(4, Math.min(x + 14, plan.w - tip.offsetWidth - 4))}px`;
      tip.style.top = `${y + 20 + tip.offsetHeight > plan.h ? y - tip.offsetHeight - 10 : y + 18}px`;
    });
    air.addEventListener('pointerleave', () => {
      point(null);
      air.classList.remove('pointing');
      tip.hidden = true;
    });
    air.addEventListener('click', (event) => {
      const { found } = hit(event);
      if (!found) return;
      if (found.item) return onPick(found.id);
      open(level + 1);
    });
    function open(next) {
      level = next;
      tip.hidden = true;
      point(null);
      settle();
    }
    back.addEventListener('click', () => open(0));

    new ResizeObserver(layout).observe(room);
    document.fonts.ready.then(() => { stale = true; wake(); });
    // Canvas text does not ask for a font by itself.
    for (const f of ['600 14px Barlow', '400 14px Barlow', '600 14px "Barlow Condensed"']) document.fonts.load(f).then(() => { stale = true; wake(); });

    let key = '';
    return {
      sync(next) {
        const dressed = JSON.stringify([next.items.map((i) => [i.id, i.bytes, i.status, i.old, Boolean(i.caution)]), next.scanning]);
        const moved = dressed !== key;
        key = dressed;
        data = next;
        if (moved) settle(); else dress();
      },
      hail(id, on) {
        hailed = on ? id : hailed === id ? null : hailed;
        dress();
      },
      rest(on) {
        resting = on;
        wake();
      },
    };
  };
})();
