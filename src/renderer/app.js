// Ties the window together: state from the main process in, ticks, clicks and actions out.
(function () {
  const view = window.view;
  const api = window.diskCleaner;
  const { el, setText, calm } = window.dom;
  const $ = (id) => document.getElementById(id);

  const search = $('search');
  let state = null;
  let filter = 'all';
  let selected = new Set(); // ids; the list and the attic both show this one set
  let cleaning = false;

  const attic = window.createAttic({
    room: $('room'), air: $('air'), tip: $('tip'), back: $('attic-back'),
    onHover: hail,
    onPick(id) {
      const item = state.items.find((i) => i.id === id);
      if (!item || !view.canSelect(item)) return;
      // A box the list is hiding brings everything back, so its row can be shown.
      if (!isVisible(item)) {
        filter = 'all';
        search.value = '';
      }
      toggle(id, !selected.has(id));
      list.show(id);
    },
  });
  const list = window.createList($('list'), { onToggle: toggle, onHover: hail, onOpen: openFolder, onIgnore: ignore });

  // Pointing at a row or a box lights up both.
  let hailed = null;
  function hail(id, on) {
    if (!on && hailed !== id) return;
    if (hailed !== null) for (const part of [list, attic]) part.hail(hailed, false);
    hailed = on ? id : null;
    if (on) for (const part of [list, attic]) part.hail(id, true);
  }

  function toggle(id, on) {
    selected = new Set(selected);
    if (on) selected.add(id); else selected.delete(id);
    render();
    saySelection();
  }

  // Spoken news for screen readers. The summary changes several times a second during a scan, so
  // it is not a live region itself; only turning points are said.
  let sayTimer;
  function say(text) {
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => setText($('say'), text), 250);
  }
  function saySelection() {
    const picked = view.chosen(state.items, selected);
    say(picked.length ? `${view.plural(picked.length, 'folder')} selected, ${view.bytes(view.sum(picked))}` : 'Nothing selected');
  }

  const isVisible = (item) => view.inFilter(item, filter) && view.matches(item, search.value);

  // Rendering ---------------------------------------------------------------
  function render() {
    if (!state) return;
    const { items, settings, scanning } = state;
    const now = Date.now();
    const visible = new Set(items.filter(isVisible).map((i) => i.id));
    const picked = view.chosen(items, selected);

    const line = view.summaryLine(state);
    setText($('summary'), line);
    $('summary').title = line; // the whole line, when a narrow window cuts it
    $('demo').hidden = !state.demo;
    setText($('rescan'), scanning ? 'Stop' : 'Rescan');
    $('rescan').disabled = cleaning && !scanning;

    renderDisk(picked);
    renderChips();
    list.render(items, { visible, selected, home: state.home, now });
    attic.sync({ items: items.filter(view.measured), visible, selected: new Set(picked.map((i) => i.id)), oldDays: settings.oldDays, now, scanning });
    setText($('legend-old'), `Untouched ${settings.oldDays}+ days`);

    const read = $('scan-read');
    read.hidden = !scanning;
    const { progress } = state;
    setText(read, progress && progress.phase === 'measuring' && progress.total ? `${progress.done} of ${progress.total} measured` : 'Having a look around');

    const empty = view.emptyState(state);
    const box = $('empty');
    box.hidden = !empty;
    $('chips').hidden = $('bar').hidden = Boolean(empty);
    if (empty) {
      box.dataset.kind = empty.kind;
      setText(box.querySelector('h2'), empty.title);
      setText(box.querySelector('p'), empty.text);
      for (const b of box.querySelectorAll('button')) b.hidden = !empty.actions.includes(b.dataset.act);
    }
    $('notice').hidden = !state.error || Boolean(empty);
    setText($('notice'), state.error || '');

    const verdict = $('verdict');
    verdict.hidden = !items.length || visible.size > 0;
    const query = search.value.trim();
    setText(verdict, query ? `Nothing matches “${query}”. Try part of a project or folder name.`
      : filter === 'old' ? `Nothing here has been left for ${view.plural(settings.oldDays, 'day')} or more.` : 'Nothing of this kind was found.');

    renderBar(items, visible, picked);
    renderFreed();
  }

  function renderDisk(picked) {
    const g = view.gauge(state.disk, state.summary.bytes, view.sum(picked));
    // The size of the disk can come after the first items; its row keeps its place until then.
    $('disk').hidden = !g && !state.scanning;
    if (!g) return setText($('disk-text'), 'Reading the disk');
    for (const part of ['stays', 'could', 'picked']) document.querySelector(`.gauge .${part}`).style.width = `${g[part] * 100}%`;
    const { free, total } = state.disk;
    const text = $('disk-text');
    if (!picked.length) return setText(text, `${view.bytes(free)} free of ${view.bytes(total)}`);
    const later = state.settings.toTrash ? `once the ${view.binName(state.platform)} is emptied` : 'after cleaning';
    setText(text, `${view.bytes(free)} free, ${view.bytes(g.after)} ${later}`);
  }

  const chips = new Map();
  for (const f of view.FILTERS) {
    const chip = el('button', 'chip');
    const size = el('b');
    chip.type = 'button';
    chip.append(el('span', '', f.label), size);
    chip.addEventListener('click', () => { filter = f.id; render(); });
    $('chips').append(chip);
    chips.set(f.id, { chip, size });
  }
  function renderChips() {
    const counts = view.filterCounts(state.items.filter((i) => view.matches(i, search.value)));
    for (const [id, { chip, size }] of chips) {
      chip.setAttribute('aria-pressed', id === filter);
      setText(size, view.bytes(counts[id].bytes));
      chip.title = view.plural(counts[id].count, 'folder');
      chip.classList.toggle('none', !counts[id].count);
    }
  }

  // Old folders the list is showing, so nothing out of sight is ever ticked.
  const oldOnShow = () => state.items.filter((i) => isVisible(i) && view.safeOld(i));

  function renderBar(items, visible, picked) {
    const old = oldOnShow();
    const left = old.filter((i) => !selected.has(i.id));
    $('pick-old').disabled = !left.length;
    $('pick-old').title = old.length ? `${view.plural(old.length, 'folder')}, ${view.bytes(view.sum(old))}. Leaves out anything to look at first.` : '';
    $('pick-none').disabled = !picked.length;
    const clean = $('clean');
    clean.disabled = !picked.length || state.scanning || cleaning;
    setText(clean, cleaning ? 'Cleaning' : picked.length ? `Clean ${view.plural(picked.length, 'folder')} · ${view.bytes(view.sum(picked))}` : 'Clean');

    const out = picked.filter((i) => !visible.has(i.id)).length;
    const note = !picked.length || cleaning ? '' : state.scanning ? 'Cleaning can start when the scan is done.'
      : out ? `${out === picked.length ? 'All' : out} of them ${out === 1 ? 'is' : 'are'} not in the list below this filter.` : '';
    $('bar-note').hidden = !note;
    setText($('bar-note'), note);
  }

  // The freed total counts up as the dust settles.
  let freedShown = 0;
  let freedTo = 0;
  let freedFrame = 0;
  function renderFreed() {
    if (state.freed === freedTo) return;
    const from = freedShown;
    const start = performance.now();
    freedTo = state.freed;
    cancelAnimationFrame(freedFrame);
    const box = $('freed');
    box.hidden = !(freedTo > 0);
    const step = (t) => {
      const k = calm.matches || document.hidden ? 1 : Math.min(1, Math.max(0, (t - start) / 1100));
      freedShown = from + (freedTo - from) * (1 - (1 - k) ** 3);
      setText(box.firstElementChild, view.bytes(freedShown));
      if (k < 1) freedFrame = requestAnimationFrame(step);
    };
    step(start);
  }

  // Actions -----------------------------------------------------------------
  async function openFolder(item) {
    const failed = (text) => window.toast({ title: `Could not open ${view.fullTitle(item)}`, text, bad: true });
    try {
      const result = await api.openFolder(item.id);
      if (result && result.ok === false) failed(result.message);
    } catch (err) {
      failed(view.cleanError(err));
    }
  }

  async function ignore(item) {
    const name = view.fullTitle(item);
    try {
      gotSettings(await api.ignoreItem(item.id));
      window.toast({ title: `${name} won’t be shown again`, text: 'It is kept under Settings.', action: { label: 'Undo', run: () => unignore(item) } });
    } catch (err) {
      window.toast({ title: `Could not hide ${name}`, text: view.cleanError(err), bad: true });
    }
  }
  async function unignore(item) {
    try {
      gotSettings(await api.unignore(item.path));
    } catch (err) {
      window.toast({ title: 'Could not bring it back', text: view.cleanError(err), bad: true });
    }
  }
  function gotSettings(saved) {
    if (!state || !saved || !Array.isArray(saved.roots)) return;
    state = { ...state, settings: saved };
    render();
    settings.draw();
  }

  const confirm = window.createConfirm($('confirm'), { onConfirm: clean });
  $('clean').addEventListener('click', () => {
    const picked = view.chosen(state.items, selected);
    if (picked.length) confirm.open(view.cleanPlan(picked), { toTrash: state.settings.toTrash, platform: state.platform, home: state.home });
  });

  async function clean(ids) {
    const before = state.items; // cleaned items leave the state, and their names go with them
    const toTrash = state.settings.toTrash;
    const bin = view.binName(state.platform);
    cleaning = true;
    render();
    try {
      const { ok, message, freed, results = [] } = await api.clean(ids);
      const done = results.filter((r) => r.ok);
      const gone = new Set(done.map((r) => r.id));
      selected = new Set([...selected].filter((id) => !gone.has(id)));
      const bad = view.failures(results, before);
      if (!results.length) {
        window.toast(ok ? { title: message || 'Done' } : { title: 'Nothing was cleaned', text: message, bad: true });
      } else {
        const size = view.bytes(toTrash ? view.sum(before.filter((i) => gone.has(i.id))) : freed);
        const of = bad.length ? `${done.length} of ${view.plural(results.length, 'folder')}` : view.plural(done.length, 'folder');
        const title = !done.length ? 'Nothing was cleaned' : toTrash ? `Moved ${of} to the ${bin}` : `Cleaned ${of}`;
        const text = !done.length ? '' : toTrash ? `Empty the ${bin} to get ${size} back.` : `${size} freed.`;
        window.toast({ title, text, reasons: bad, bad: bad.length > 0 });
      }
    } catch (err) {
      window.toast({ title: 'Cleaning stopped', text: view.cleanError(err), bad: true });
    } finally {
      cleaning = false;
      render();
      if (document.activeElement === document.body) ($('clean').disabled ? $('pick-old') : $('clean')).focus();
    }
  }

  const settings = window.createSettings($('settings'), { api, getState: () => state, onChange: gotSettings });

  async function scan() {
    try {
      const result = await (state && state.scanning ? api.stopScan() : api.rescan());
      if (result && result.ok === false) window.toast({ title: 'Could not start a scan', text: result.message, bad: true });
    } catch (err) {
      window.toast({ title: 'Could not start a scan', text: view.cleanError(err), bad: true });
    }
  }

  // Keys and buttons --------------------------------------------------------
  $('rescan').addEventListener('click', scan);
  $('open-settings').addEventListener('click', () => settings.open());
  $('empty').querySelector('[data-act=addRoot]').addEventListener('click', () => settings.addRoot());
  $('empty').querySelector('[data-act=rescan]').addEventListener('click', scan);
  $('pick-old').addEventListener('click', () => {
    selected = new Set([...selected, ...oldOnShow().map((i) => i.id)]);
    render();
    saySelection();
  });
  $('pick-none').addEventListener('click', () => {
    selected = new Set();
    render();
    saySelection();
    $('pick-old').focus();
  });

  search.addEventListener('input', render);
  document.addEventListener('keydown', (event) => {
    if (document.querySelector('dialog[open]')) return;
    const typing = event.target instanceof HTMLInputElement && event.target.type !== 'checkbox';
    if (event.key === '/' && !typing) {
      event.preventDefault();
      search.select();
    } else if (event.target === search && (event.key === 'ArrowDown' || event.key === 'Enter')) {
      if (list.focusFirst()) event.preventDefault();
    } else if (event.key === 'Escape' && event.target === search) {
      search.value = '';
      search.blur();
      render();
    }
  });

  // State -------------------------------------------------------------------
  function update(next) {
    const before = state;
    state = next;
    selected = view.prune(selected, state);
    render();
    settings.draw();
    if (before && before.scanning && !state.scanning) say(view.summaryLine(state));
    document.body.classList.add('ready');
  }

  // Drifting dust costs a share of a core. It stops when the window is hidden, and once another
  // window has had the focus for a while; a quick look away does not stop it.
  let restTimer;
  const rest = (on) => { attic.rest(on); document.body.classList.toggle('resting', on); };
  addEventListener('blur', () => { clearTimeout(restTimer); restTimer = setTimeout(() => rest(true), 20_000); });
  addEventListener('focus', () => { clearTimeout(restTimer); rest(false); });
  if (!document.hasFocus()) restTimer = setTimeout(() => rest(true), 20_000);

  // "3 hours ago" has to keep counting while nothing else changes.
  setInterval(() => { if (!document.hidden) render(); }, 60_000);

  api.onState(update);
  api.getState().then((first) => { if (!state && first) update(first); });
})();
