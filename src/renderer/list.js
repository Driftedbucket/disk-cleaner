// The list of folders, largest first. Rows are kept and updated in place, so focus and ticks
// survive every state the main process sends.
(function () {
  const view = window.view;
  const { el, setText, button, icon } = window.dom;

  window.createList = function createList(container, { onToggle, onHover, onOpen, onIgnore }) {
    const rows = new Map();

    function createRow(item) {
      const row = el('li', 'row');
      const label = el('label', 'pick');
      const tick = el('input');
      const mark = el('i');
      const main = el('span', 'main');
      const name = el('span', 'name');
      const project = el('b');
      const folder = el('span');
      const path = el('span', 'path');
      const back = el('span', 'back');
      const what = el('span');
      const download = el('span', 'download');
      const caution = el('span', 'caution');
      const error = el('span', 'error');
      const amount = el('span', 'amount');
      const size = el('span', 'size');
      const track = el('span', 'track');
      const fill = el('i');
      const when = el('span', 'when');
      const acts = el('div', 'acts');

      tick.type = 'checkbox';
      mark.setAttribute('aria-hidden', 'true');
      track.setAttribute('aria-hidden', 'true');
      path.id = `path-${item.id}`;
      back.id = `back-${item.id}`;
      caution.id = `caution-${item.id}`;
      error.id = `error-${item.id}`;
      tick.setAttribute('aria-describedby', [path, back, caution, error].map((n) => n.id).join(' '));
      download.append(icon('download'), 'needs a download');
      name.append(project, folder);
      back.append(what, download);
      track.append(fill);
      main.append(name, path, back, caution, error);
      amount.append(size, track, when);
      label.append(tick, mark, main, amount);

      const entry = { row, tick, mark, project, folder, path, what, download, caution, error, size, fill, when, item: null, key: '' };
      entry.open = button('act', undefined, () => onOpen(entry.item));
      entry.open.append(icon('folder'));
      entry.open.title = 'Open folder';
      entry.hide = button('act', undefined, () => onIgnore(entry.item));
      entry.hide.append(icon('hide'));
      entry.hide.title = 'Don’t show again';
      acts.append(entry.open, entry.hide);
      row.append(label, acts);

      tick.addEventListener('change', () => onToggle(entry.item.id, tick.checked));
      row.addEventListener('mouseenter', () => onHover(entry.item.id, true));
      row.addEventListener('mouseleave', () => onHover(entry.item.id, false));
      row.addEventListener('focusin', () => onHover(entry.item.id, true));
      row.addEventListener('focusout', () => onHover(entry.item.id, false));
      return entry;
    }

    const KIND_WORDS = { dependencies: 'dependencies', build: 'build', cache: 'cache' };

    function updateRow(entry, item, { now, home, largest, selected, selectable }) {
      const picked = selected.has(item.id) && selectable;
      if (entry.tick.checked !== picked) entry.tick.checked = picked;
      if (entry.tick.disabled === selectable) entry.tick.disabled = !selectable;
      entry.row.classList.toggle('picked', picked);
      const when = view.age(item.lastUsed, now);
      // Most rows of most updates are the same as last time.
      const key = [item.bytes, item.status, item.error, item.caution, item.old, when, largest, item.restore && item.restore.how, item.kind, home].join('|');
      entry.item = item;
      if (key === entry.key) return;
      entry.key = key;

      const full = view.fullTitle(item);
      const measuring = !view.measured(item);
      entry.row.dataset.status = item.status;
      entry.row.classList.toggle('old', Boolean(item.old));
      entry.mark.className = `box ${item.kind}`;
      setText(entry.project, view.title(item));
      setText(entry.folder, item.project ? item.name : '');
      setText(entry.path, view.shortPath(item.path, home));
      entry.path.title = item.path;
      const how = item.restore ? item.restore.how : '';
      const tool = item.project ? `${item.tool} ${KIND_WORDS[item.kind]}. ` : '';
      setText(entry.what, `${tool}${how ? `To get it back: ${how}` : ''}`);
      entry.download.hidden = !(item.restore && item.restore.download);
      setText(entry.caution, item.caution || '');
      entry.caution.hidden = !item.caution;
      setText(entry.error, item.error || '');
      entry.error.hidden = !item.error;
      setText(entry.size, item.status === 'cleaning' ? 'Cleaning' : measuring ? (item.status === 'error' ? 'Not known' : 'Measuring') : view.bytes(item.bytes));
      entry.fill.style.scale = `${measuring || !largest ? 0 : Math.max(0.01, item.bytes / largest)} 1`;
      setText(entry.when, when || 'age not known');
      entry.when.title = view.ageText(item, now);
      entry.tick.setAttribute('aria-label', `${full}, ${entry.size.textContent}, ${view.ageText(item, now).toLowerCase()}${item.old ? ', old' : ''}`);
      entry.open.setAttribute('aria-label', `Open the folder of ${full}`);
      entry.hide.setAttribute('aria-label', `Don’t show ${full} again`);
    }

    // moveBefore keeps focus where it is; without it a moved row has to be given focus again.
    function place(row, before) {
      if (row.isConnected && container.moveBefore) container.moveBefore(row, before);
      else container.insertBefore(row, before);
    }

    function render(items, { visible, selected, home, now = Date.now() }) {
      const focused = container.contains(document.activeElement) ? document.activeElement : null;
      const nextRow = focused && focused.closest('.row').nextElementSibling;
      const alive = new Set(items.map((i) => i.id));
      for (const [id, entry] of rows) {
        if (alive.has(id)) continue;
        rows.delete(id);
        entry.row.remove();
        onHover(id, false);
      }
      const largest = items.reduce((n, i) => Math.max(n, i.bytes || 0), 0);
      let at = container.firstElementChild;
      for (const item of items) {
        let entry = rows.get(item.id);
        if (!entry) rows.set(item.id, entry = createRow(item));
        updateRow(entry, item, { now, home, largest, selected, selectable: view.canSelect(item) });
        const hidden = !visible.has(item.id);
        if (entry.row.hidden !== hidden) entry.row.hidden = hidden;
        if (entry.row === at) at = at.nextElementSibling;
        else place(entry.row, at);
      }
      if (focused && document.activeElement !== focused) {
        // The focused row moved, or it is gone and its neighbour takes over.
        if (focused.isConnected) focused.focus({ preventScroll: true });
        else {
          const near = nextRow && nextRow.isConnected ? nextRow.querySelector('input') : ticks().at(-1);
          if (near) near.focus({ preventScroll: true });
        }
      }
    }

    const ticks = () => [...container.querySelectorAll('.row:not([hidden]) input')];

    // Arrow keys walk the rows; Space ticks, as in any list of checkboxes.
    container.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const row = event.target.closest('.row');
      const all = ticks();
      const at = row ? all.indexOf(row.querySelector('input')) : -1;
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
      if (to === undefined || at < 0) return;
      event.preventDefault();
      const next = all[Math.max(0, Math.min(all.length - 1, to))];
      next.focus({ preventScroll: true });
      next.closest('.row').scrollIntoView({ block: 'nearest' });
    });

    return {
      render,
      focusFirst() {
        const first = ticks()[0];
        if (first) first.focus();
        return first;
      },
      hail(id, on) {
        const entry = rows.get(id);
        if (entry) entry.row.classList.toggle('hailed', on);
      },
      show(id) {
        const entry = rows.get(id);
        if (entry) entry.row.scrollIntoView({ block: 'nearest', behavior: window.dom.calm.matches ? 'auto' : 'smooth' });
      },
    };
  };
})();
