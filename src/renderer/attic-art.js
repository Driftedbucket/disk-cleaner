// How the attic looks. Everything here draws on a canvas it is given and keeps no state.
(function () {
  const TAU = Math.PI * 2;
  const INK = '#2c2a4a'; // the outline every ghost in the family has
  const MARKER = '#23182f'; // the pen the labels are written with
  const TAPE = { dependencies: '#22b39a', build: '#6a78f0', cache: '#c93d66' };
  const KRAFT = [204, 156, 108];
  const DUSTY = [166, 151, 145];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(' ')})`;

  // A steady pseudo-random number from a seed, so nothing flickers between redraws.
  const noise = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  // The room ----------------------------------------------------------------
  // Where things stand, from the size of the canvas. The pile gets what the roof leaves.
  function plan(w, h) {
    const roof = clamp(h * 0.27, 84, 190);
    const floor = 18;
    const r = clamp(roof * 0.27, 20, 46);
    return {
      w, h, roof, floor,
      window: { x: w / 2, y: roof * 0.56, r },
      pile: { x: 16, y: roof, w: Math.max(0, w - 32), h: Math.max(0, h - roof - floor) },
    };
  }

  function web(g, x, y, size, dx, dy, alpha) {
    g.save();
    g.translate(x, y);
    g.scale(dx, dy);
    g.strokeStyle = `rgb(236 230 246 / ${alpha})`;
    g.lineWidth = 1;
    const spokes = [0, 0.27, 0.55, 0.8, 1].map((t) => t * Math.PI / 2);
    g.beginPath();
    for (const a of spokes) { g.moveTo(0, 0); g.lineTo(Math.cos(a) * size, Math.sin(a) * size); }
    for (const k of [0.36, 0.62, 0.88]) {
      spokes.forEach((a, i) => {
        const px = Math.cos(a) * size * k;
        const py = Math.sin(a) * size * k;
        if (!i) return g.moveTo(px, py);
        const mid = (a + spokes[i - 1]) / 2; // threads sag towards the corner
        g.quadraticCurveTo(Math.cos(mid) * size * k * 0.86, Math.sin(mid) * size * k * 0.86, px, py);
      });
    }
    g.stroke();
    g.restore();
  }

  function room(g, p) {
    const { w, h, roof, floor } = p;
    const eaves = roof * 0.86;
    const apex = 6;

    // The night outside, above the roof.
    g.fillStyle = '#0f0d1c';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgb(214 222 255 / ${0.25 + noise(i) * 0.5})`;
      const s = noise(i + 50) < 0.2 ? 1.6 : 1;
      g.fillRect(noise(i + 9) * w, noise(i + 21) * eaves, s, s);
    }

    // The gable wall, in upright planks.
    g.save();
    g.beginPath();
    g.moveTo(0, h); g.lineTo(0, eaves); g.lineTo(w / 2, apex); g.lineTo(w, eaves); g.lineTo(w, h);
    g.closePath();
    g.clip();
    const wall = g.createRadialGradient(w / 2, p.window.y, 10, w / 2, p.window.y, Math.max(w, h) * 0.75);
    wall.addColorStop(0, '#463b63');
    wall.addColorStop(0.45, '#2f2747');
    wall.addColorStop(1, '#1f1932');
    g.fillStyle = wall;
    g.fillRect(0, 0, w, h);
    const plank = 34;
    for (let x = (w / 2) % plank - plank, i = 0; x < w; x += plank, i++) {
      g.fillStyle = `rgb(18 13 33 / ${0.06 + noise(i + 3) * 0.16})`;
      g.fillRect(x, 0, plank, h);
      g.fillStyle = 'rgb(18 13 33 / .5)';
      g.fillRect(x, 0, 1.5, h);
    }

    // The round window, with the moon in it.
    const { x, y, r } = p.window;
    const halo = g.createRadialGradient(x, y, r, x, y, r * 3.4);
    halo.addColorStop(0, 'rgb(205 214 255 / .3)');
    halo.addColorStop(1, 'rgb(205 214 255 / 0)');
    g.fillStyle = halo;
    g.fillRect(0, 0, w, h);
    const sky = g.createLinearGradient(0, y - r, 0, y + r);
    sky.addColorStop(0, '#3c4a86');
    sky.addColorStop(1, '#8b97cf');
    g.fillStyle = sky;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    g.save();
    g.clip();
    g.fillStyle = '#f8edc6';
    g.beginPath(); g.arc(x + r * 0.22, y - r * 0.12, r * 0.52, 0, TAU); g.fill();
    g.fillStyle = 'rgb(198 178 132 / .5)';
    for (const [cx, cy, cr] of [[0.04, -0.26, 0.1], [0.36, 0.04, 0.13], [0.42, -0.34, 0.07]]) {
      g.beginPath(); g.arc(x + r * cx, y + r * cy, r * cr, 0, TAU); g.fill();
    }
    g.restore();
    g.strokeStyle = INK;
    g.lineWidth = Math.max(2, r * 0.09);
    g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
    g.lineWidth = r * 0.3;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke();
    g.strokeStyle = '#6d5a80';
    g.lineWidth = r * 0.17;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke();
    g.restore();

    // Rafters over the wall's edge, and the boards the pile stands on.
    g.lineJoin = 'miter';
    for (const [colour, width] of [[INK, 17], ['#5a4869', 12], ['#6d5a80', 4]]) {
      g.strokeStyle = colour;
      g.lineWidth = width;
      g.beginPath();
      const lift = width === 4 ? -3 : 0;
      g.moveTo(-10, eaves + 14 + lift); g.lineTo(w / 2, apex + 6 + lift); g.lineTo(w + 10, eaves + 14 + lift);
      g.stroke();
    }
    g.fillStyle = '#4c3d5c';
    g.fillRect(0, h - floor, w, floor);
    g.fillStyle = '#6d5a80';
    g.fillRect(0, h - floor, w, 3);
    g.fillStyle = 'rgb(28 20 42 / .7)';
    for (let i = 1; i < 5; i++) g.fillRect((w / 5) * i + noise(i) * 14, h - floor + 3, 1.5, floor);
    web(g, 2, eaves + 26, clamp(roof * 0.36, 26, 58), 1, 1, 0.3);
  }

  // Moonlight falling from the window: strong on the wall, a breath of it on the boxes in front.
  function moonlight(g, p, strength) {
    const { x, y, r } = p.window;
    const light = g.createLinearGradient(x, y, x - p.w * 0.16, p.h);
    light.addColorStop(0, `rgb(214 222 255 / ${strength})`);
    light.addColorStop(1, `rgb(214 222 255 / ${strength * 0.25})`);
    g.save();
    g.fillStyle = light;
    g.filter = 'blur(7px)';
    g.beginPath();
    g.moveTo(x - r * 0.9, y + r * 0.4);
    g.lineTo(x + r * 0.9, y + r * 0.4);
    g.lineTo(x + p.w * 0.18, p.h - p.floor);
    g.lineTo(x - p.w * 0.46, p.h - p.floor);
    g.closePath();
    g.fill();
    g.restore();
  }

  // The boxes ---------------------------------------------------------------
  // Tape says the kind twice, by colour and by how it is stuck on: dependencies have one strip
  // down the middle, a build one strip across, a cache two strips crossed.
  function tape(g, kind, x, y, w, zone) {
    if (zone < 5) return;
    const wide = clamp(Math.min(w * 0.2, zone * 0.42), 4, 20);
    g.save();
    g.beginPath(); g.rect(x, y, w, zone + 2); g.clip();
    g.fillStyle = TAPE[kind];
    g.strokeStyle = 'rgb(35 24 47 / .55)';
    g.lineWidth = 1;
    const strip = (px, py, pw, ph) => { g.beginPath(); g.rect(px, py, pw, ph); g.fill(); g.stroke(); };
    if (kind === 'dependencies') strip(x + w / 2 - wide / 2, y - 2, wide, zone * 0.92 + 2);
    else if (kind === 'build') strip(x - 2, y + zone * 0.5 - wide * 0.4, w + 4, wide * 0.8);
    else {
      const long = Math.min(zone * 1.25, w * 0.8);
      for (const a of [Math.PI / 4, -Math.PI / 4]) {
        g.save();
        g.translate(x + w / 2, y + zone * 0.5);
        g.rotate(a);
        strip(-long / 2, -wide * 0.36, long, wide * 0.72);
        g.restore();
      }
    }
    g.restore();
  }

  function fit(g, text, width) {
    if (g.measureText(text).width <= width) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (g.measureText(`${text.slice(0, mid)}…`).width <= width) lo = mid; else hi = mid - 1;
    }
    return lo >= 3 ? `${text.slice(0, lo)}…` : ''; // two letters and dots name nothing
  }

  // A name too long for its box is written narrower before it is cut short.
  function fitName(g, name, width, size) {
    g.font = `600 ${size}px Barlow, sans-serif`;
    if (g.measureText(name).width <= width) return name;
    g.font = `600 ${size}px "Barlow Condensed", sans-serif`;
    return fit(g, name, width);
  }

  // Works out what text there is room for and draws it; answers how much height it left free.
  function label(g, box, x, y, w, h) {
    const pad = clamp(Math.min(w, h) * 0.09, 5, 12);
    const inner = w - pad * 2;
    const name = clamp(Math.min(w * 0.125, h * 0.19), 12, 19);
    const size = clamp(name * 1.4, 15, 28);
    const sizeFont = `600 ${size}px "Barlow Condensed", sans-serif`;
    g.fillStyle = MARKER;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    const bottom = y + h - pad;

    if (h >= name + size + pad * 2 + 4) {
      g.font = sizeFont;
      if (g.measureText(box.sizeText).width > inner) {
        g.font = '600 13px "Barlow Condensed", sans-serif'; // a narrow box still says how big it is
        if (g.measureText(box.sizeText).width > w - 5) return h;
        g.textAlign = 'center';
        g.fillText(box.sizeText, x + w / 2, bottom);
        g.textAlign = 'left';
        return h - pad - 13;
      }
      g.fillText(box.sizeText, x + pad, bottom - size * 0.08);
      let top = bottom - size * 0.98;
      const sub = Math.max(12, name * 0.78);
      if (box.sub && inner > 84 && h >= name + size + sub + pad * 2 + 30) {
        g.font = `400 ${sub}px Barlow, sans-serif`;
        g.fillText(fit(g, box.sub, inner), x + pad, top);
        top -= sub * 1.2;
      }
      const text = fitName(g, box.name, inner, name);
      if (!text) return top - y;
      g.fillText(text, x + pad, top);
      return top - name - y;
    }
    if (h < 15) return h;
    // One line: the size on the right, the name in what is left.
    const middle = y + h / 2 + 5;
    g.font = '600 15px "Barlow Condensed", sans-serif';
    const wide = g.measureText(box.sizeText).width;
    if (wide > inner) {
      g.font = '600 13px "Barlow Condensed", sans-serif';
      if (g.measureText(box.sizeText).width > w - 5) return h;
      g.textAlign = 'center';
      g.fillText(box.sizeText, x + w / 2, bottom);
      return h - pad - 13;
    }
    g.fillText(box.sizeText, x + w - pad - wide, h > 40 ? bottom : middle);
    const text = fitName(g, box.name, inner - wide - 8, 12);
    if (text) g.fillText(text, x + pad, h > 40 ? bottom : middle);
    return h > 40 ? h - pad - 14 : 0;
  }

  // box: { x, y, w, h, kind, dust, old, caution, name, sub, sizeText, group, selected, hailed, dim, cleaning }
  function box(g, b) {
    const { x, y, w, h } = b;
    if (w < 1 || h < 1) return;
    g.save();
    g.globalAlpha *= b.dim ? 0.2 : 1;
    const small = Math.min(w, h);
    const r = Math.min(3, small / 4);
    const face = b.group ? 'rgb(166 146 160)' : mix(KRAFT, DUSTY, b.dust);

    g.beginPath(); g.roundRect(x, y, w, h, r);
    g.fillStyle = face;
    g.fill();
    g.save();
    g.clip();
    const lid = clamp(h * 0.13, 4, 18);
    g.fillStyle = 'rgb(255 244 224 / .2)';
    g.fillRect(x, y, w, lid);
    g.fillStyle = 'rgb(44 26 34 / .3)';
    g.fillRect(x, y + lid, w, 1.5);
    g.fillStyle = 'rgb(44 26 60 / .13)';
    g.fillRect(x + w - clamp(w * 0.05, 2, 7), y, w, h);

    let free = h;
    if (!b.dim) {
      free = label(g, b, x, y, w, h);
      if (b.group) heap(g, x, y, w, free);
      else tape(g, b.kind, x, y, w, Math.min(free - 3, clamp(small * 0.42, 6, 74)));
    }
    if (b.dust > 0) {
      // A soft drift along the lid, deeper the longer the box has been left.
      const deep = clamp(h * 0.07, 2, 9) * b.dust;
      g.fillStyle = 'rgb(232 226 230 / .72)';
      g.beginPath();
      g.moveTo(x, y);
      const steps = Math.max(3, Math.round(w / 12));
      for (let i = 0; i <= steps; i++) g.lineTo(x + (w * i) / steps, y + deep * (0.45 + noise(i + b.seed) * 0.8));
      g.lineTo(x + w, y);
      g.fill();
    }
    if (b.old && !b.dim && small > 22) web(g, x + w, y, clamp(small * 0.36, 12, 46), -1, 1, 0.5 + b.dust * 0.35);
    g.restore();

    g.strokeStyle = INK;
    g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(x, y, w, h, r);
    g.stroke();
    const badge = clamp(Math.min(small * 0.2, free - 9), 10, 20);
    if (b.caution && !b.dim && small > 26) flag(g, x + 6 + (b.selected ? badge + 4 : 0), y + 6, badge);
    if (b.selected || b.hailed) {
      g.globalAlpha = 1;
      g.strokeStyle = b.selected ? '#f7e3a1' : '#ffffff';
      g.lineWidth = b.selected ? 3 : 2;
      g.beginPath(); g.roundRect(x + 1, y + 1, w - 2, h - 2, r);
      g.stroke();
    }
    if (b.selected && small > 18) check(g, x + 5 + badge, y + 5 + badge, badge);
    g.restore();
  }

  // The shared box is open, with the tops of small ones showing.
  function heap(g, x, y, w, free) {
    if (free < 12) return;
    const s = clamp(Math.min(free * 0.6, w * 0.22), 7, 26);
    const kinds = ['dependencies', 'cache', 'build'];
    const n = Math.min(3, Math.floor((w - 8) / (s * 1.15)));
    for (let i = 0; i < n; i++) {
      const bx = x + w / 2 + (i - n / 2) * s * 1.15;
      const by = y + Math.max(3, (free - s) / 2) + noise(i + 2) * 2;
      g.fillStyle = mix(KRAFT, DUSTY, 0.25 * i);
      g.fillRect(bx, by, s, s);
      tape(g, kinds[i], bx, by, s, s * 0.7);
      g.strokeStyle = INK;
      g.lineWidth = 1.2;
      g.strokeRect(bx, by, s, s);
    }
  }

  function flag(g, x, y, s) {
    g.beginPath();
    g.moveTo(x + s / 2, y); g.lineTo(x + s, y + s * 0.9); g.lineTo(x, y + s * 0.9); g.closePath();
    g.lineJoin = 'round';
    g.fillStyle = '#ffc04d';
    g.strokeStyle = MARKER;
    g.lineWidth = 1.6;
    g.fill(); g.stroke();
    g.fillStyle = MARKER;
    g.fillRect(x + s / 2 - s * 0.055, y + s * 0.32, s * 0.11, s * 0.28);
    g.fillRect(x + s / 2 - s * 0.055, y + s * 0.68, s * 0.11, s * 0.1);
  }

  function check(g, right, bottom, s) {
    g.fillStyle = '#f7e3a1';
    g.strokeStyle = MARKER;
    g.lineWidth = 1.4;
    g.beginPath(); g.roundRect(right - s, bottom - s, s, s, 3); g.fill(); g.stroke();
    g.lineWidth = Math.max(1.8, s * 0.14);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(right - s * 0.76, bottom - s * 0.48);
    g.lineTo(right - s * 0.56, bottom - s * 0.27);
    g.lineTo(right - s * 0.24, bottom - s * 0.72);
    g.stroke();
    g.lineCap = 'butt';
  }

  // The ghost ---------------------------------------------------------------
  const BODY = new Path2D('M-12.500 15V-5a12.500 12.500 0 0 1 25 0v20q-2.100 3.200-4.200 0t-4.200 0-4.200 0-4.200 0-4.200 0-4 0z');

  // `swish` is the angle of the duster, `look` where the eyes go from -1 to 1.
  function ghost(g, x, y, scale, { tilt = 0, swish = 0, look = 0, asleep = false } = {}) {
    g.save();
    g.translate(x, y);
    g.scale(scale, scale);
    g.rotate(tilt);
    g.lineWidth = 2.2;
    g.lineJoin = 'round';
    g.strokeStyle = INK;

    // The duster, held out to the right.
    g.save();
    g.translate(13, 6);
    g.rotate(0.75 + swish);
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, 5); g.lineTo(0, -9);
    g.lineWidth = 4.4; g.stroke();
    g.strokeStyle = '#d8a86f'; g.lineWidth = 2; g.stroke();
    g.strokeStyle = INK; g.lineWidth = 1.6;
    g.fillStyle = '#ffb3cf';
    for (const [a, len] of [[-0.75, 10], [0.75, 10], [-0.38, 13], [0.38, 13], [0, 14.5]]) {
      g.save();
      g.translate(0, -8);
      g.rotate(a);
      g.beginPath(); g.ellipse(0, -len / 2, 3.2, len / 2 + 1, 0, 0, TAU);
      g.fill(); g.stroke();
      g.restore();
    }
    g.restore();

    g.strokeStyle = INK;
    g.lineWidth = 2.2;
    g.fillStyle = '#f3efff';
    g.fill(BODY); g.stroke(BODY);
    if (asleep) {
      g.lineWidth = 1.6;
      g.lineCap = 'round';
      g.beginPath();
      g.arc(-4.800, -7, 2.4, 0.2, Math.PI - 0.2);
      g.moveTo(4.800 + 2.4, -6.6); g.arc(4.800, -7, 2.4, 0.2, Math.PI - 0.2);
      g.stroke();
    } else {
      for (const ex of [-4.8, 4.8]) {
        g.fillStyle = INK;
        g.beginPath(); g.ellipse(ex + look, -6.4, 2.4, 3.2, 0, 0, TAU); g.fill();
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(ex + look + 0.9, -7.6, 0.95, 0, TAU); g.fill();
      }
    }
    g.fillStyle = '#ff9ec7';
    for (const cx of [-8.4, 8.4]) { g.beginPath(); g.ellipse(cx, -1.8, 2.1, 1.3, 0, 0, TAU); g.fill(); }
    g.fillStyle = '#f3efff';
    g.lineWidth = 1.8;
    g.beginPath(); g.ellipse(13, 7, 3.4, 2.5, 0.5, 0, TAU); g.fill(); g.stroke();
    g.restore();
  }

  // Dust --------------------------------------------------------------------
  // One soft ball of dust, drawn once and stamped wherever a cloud needs it.
  const ball = document.createElement('canvas');
  ball.width = ball.height = 96;
  {
    const g = ball.getContext('2d');
    const soft = g.createRadialGradient(42, 38, 4, 48, 48, 48);
    soft.addColorStop(0, 'rgb(243 236 240)');
    soft.addColorStop(0.55, 'rgb(208 196 206 / .85)');
    soft.addColorStop(1, 'rgb(178 164 184 / 0)');
    g.fillStyle = soft;
    g.fillRect(0, 0, 96, 96);
  }

  // A cloud where a box stood: it swells, lifts and thins out. `t` runs from 0 to 1.
  function puff(g, p, t) {
    const ease = 1 - (1 - t) ** 3;
    g.save();
    g.globalAlpha = 0.9 * (1 - t) ** 1.2;
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU + noise(i + p.seed) * 0.8;
      const reach = 0.12 + noise(i + p.seed + 40) * 0.5;
      const x = p.x + p.w / 2 + Math.cos(a) * p.w * reach * (0.55 + ease * 0.45);
      const y = p.y + p.h / 2 + Math.sin(a) * p.h * reach * (0.55 + ease * 0.45) - ease * 34;
      const r = clamp(Math.min(p.w, p.h) * 0.4, 13, 64) * (0.6 + ease * (0.5 + noise(i + 7) * 0.5));
      g.drawImage(ball, x - r, y - r, r * 2, r * 2);
    }
    g.restore();
  }

  function mote(g, x, y, r, alpha) {
    g.fillStyle = `rgb(236 232 255 / ${alpha.toFixed(3)})`;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }

  window.atticArt = { plan, room, moonlight, box, ghost, puff, mote, noise, clamp };
})();
