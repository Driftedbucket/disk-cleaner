// Pure helpers for the window. Loaded as a plain script in the page and with require() in tests.
(function (root) {
  const DAY = 86_400_000;

  const KINDS = ['dependencies', 'build', 'cache'];
  const KIND_NAMES = { dependencies: 'Dependencies', build: 'Build', cache: 'Cache' };

  function plural(n, one, many = `${one}s`) {
    return `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
  }

  // "412 MB", "4.2 GB": three figures at most, so sizes line up and read at a glance.
  function bytes(n) {
    if (!(n > 0)) return '0 MB';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let u = 0;
    let v = n;
    while (v >= 999.5 && u < units.length - 1) { v /= 1024; u++; }
    const figures = u >= 3 ? (v < 100 ? 1 : 0) : u === 2 && v < 10 ? 1 : 0;
    return `${v.toFixed(figures).replace(/\.0$/, '')} ${units[u]}`;
  }

  // "just now", "3 hours ago", "yesterday", "12 days ago", "4 months ago".
  function age(then, now) {
    if (!then) return '';
    const hours = Math.floor((now - then) / 3_600_000);
    if (hours < 1) return 'just now';
    if (hours < 24) return `${plural(hours, 'hour')} ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'yesterday';
    if (days < 60) return `${days} days ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} months ago`;
    const years = Math.floor(days / 365);
    return years <= 1 ? 'a year ago' : `${years} years ago`;
  }

  // For a project the age is the project's; a shared cache has only its own.
  function ageText(item, now) {
    if (!item.lastUsed) return 'Age not known';
    return `${item.project ? 'Last worked on' : 'Last used'} ${age(item.lastUsed, now)}`;
  }

  // 0 for something in use, 1 for something forgotten a year ago. `old` alone decides the
  // cobwebs; dust only shows how far past the line it is.
  function dust(item, now, oldDays = 30) {
    if (!item.lastUsed) return 0;
    const days = (now - item.lastUsed) / DAY;
    if (days < oldDays) return 0;
    const span = Math.max(1, Math.log(365 / oldDays));
    return Math.min(1, 0.35 + 0.65 * Math.log(days / oldDays) / span);
  }

  // A folder half cleaned is named after its id on disk, which says nothing to anyone.
  const folderName = (item) => (item.rule === 'leftover' ? 'leftover' : item.name);
  const title = (item) => (item.project ? item.project.name : folderName(item));
  const fullTitle = (item) => (item.project ? `${item.project.name} ${folderName(item)}` : folderName(item));

  // "~/code/shop/node_modules" for a path inside the home folder.
  function shortPath(path, home) {
    const p = String(path);
    if (!home) return p;
    const windows = /^[a-z]:|^\\\\/i.test(home);
    const h = home.replace(/[\\/]+$/, '');
    const same = windows ? p.toLowerCase().startsWith(h.toLowerCase()) : p.startsWith(h);
    if (!same || (p.length > h.length && !/[\\/]/.test(p[h.length]))) return p;
    const rest = p.slice(h.length);
    return `~${windows ? rest.replace(/\\/g, '/') : rest}`;
  }

  function restoreText(item) {
    if (item.rule === 'leftover') return 'Left behind by a clean that was cut short';
    return item.restore && item.restore.how ? `To get it back: ${item.restore.how}` : '';
  }

  // "npm dependencies in ~/code/shop". The folder's own name is already in the row's title.
  function placeText(item, home) {
    if (!item.project) return shortPath(item.path, home);
    const parent = item.path.replace(/[\\/]+[^\\/]+[\\/]*$/, '');
    if (item.rule === 'leftover') return `In ${shortPath(parent, home)}`;
    return `${item.tool} ${item.kind} in ${shortPath(parent, home)}`;
  }

  const measured = (item) => item.bytes !== null && item.bytes !== undefined;

  // Filtering ---------------------------------------------------------------
  const FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'old', label: 'Old' },
    { id: 'dependencies', label: 'Dependencies' },
    { id: 'build', label: 'Build' },
    { id: 'cache', label: 'Caches' },
  ];
  const inFilter = (item, filter) => filter === 'all' || (filter === 'old' ? item.old : item.kind === filter);

  function matches(item, query) {
    const words = String(query).toLowerCase().replace(/\\/g, '/').split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const text = [item.name, item.project && item.project.name, item.tool, item.kind, item.path]
      .filter(Boolean).join(' ').toLowerCase().replace(/\\/g, '/');
    return words.every((w) => text.includes(w));
  }

  function filterCounts(items) {
    const out = {};
    for (const { id } of FILTERS) out[id] = { count: 0, bytes: 0 };
    for (const item of items) {
      for (const { id } of FILTERS) {
        if (!inFilter(item, id)) continue;
        out[id].count += 1;
        out[id].bytes += item.bytes || 0;
      }
    }
    return out;
  }

  // Selection ---------------------------------------------------------------
  // An item can be ticked once its size is known. One that failed earlier may be tried again.
  const canSelect = (item) => measured(item) && (item.status === 'ready' || item.status === 'error');
  // What "Select all old" takes: nothing that asks to be looked at first.
  const safeOld = (item) => Boolean(item.old) && item.status === 'ready' && measured(item) && !item.caution;
  const chosen = (items, selected) => items.filter((i) => selected.has(i.id) && canSelect(i));

  // A rescan starts from an empty list and fills it again, so ids missing halfway through are
  // kept; only a finished list says what is really gone.
  function prune(selected, state) {
    if (state.scanning) return selected;
    const alive = new Set(state.items.map((i) => i.id));
    const kept = [...selected].filter((id) => alive.has(id));
    return kept.length === selected.size ? selected : new Set(kept);
  }

  const sum = (items) => items.reduce((n, i) => n + (i.bytes || 0), 0);

  // Deleting inside a synced folder deletes the copy online as well. A work account's folder is
  // called "OneDrive - Company".
  const inOneDrive = (item) => /[\\/]OneDrive( - [^\\/]+)?[\\/]/i.test(item.path);

  // Everything the confirmation has to say.
  function cleanPlan(items) {
    return {
      items,
      bytes: sum(items),
      cautions: items.filter((i) => i.caution),
      downloads: items.filter((i) => i.restore && i.restore.download),
      synced: items.filter(inOneDrive),
    };
  }

  // Failures with the same reason are told once, with the names under it.
  function failures(results, items) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const groups = new Map();
    for (const r of results || []) {
      if (r.ok) continue;
      const reason = r.message || 'No reason was given.';
      if (!groups.has(reason)) groups.set(reason, []);
      groups.get(reason).push(byId.has(r.id) ? fullTitle(byId.get(r.id)) : 'A folder');
    }
    return [...groups].map(([reason, names]) => ({ reason, names }));
  }

  // Words -------------------------------------------------------------------
  const binName = (platform) => (platform === 'win32' ? 'Recycle Bin' : 'Trash');

  function summaryLine(state) {
    const { summary, scanning, progress, settings } = state;
    if (scanning) {
      if (progress && progress.phase === 'measuring' && progress.total) {
        return `Found ${bytes(summary.bytes)} so far, measuring ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`;
      }
      return progress && progress.folders ? `Looking through ${plural(progress.folders, 'folder')}` : 'Looking for old folders';
    }
    if (!summary.count) return state.error ? 'The last scan did not finish' : 'Nothing to clear out';
    const days = plural(settings.oldDays, 'day');
    if (!summary.oldCount) return `Could free ${bytes(summary.bytes)}, all of it used in the last ${days}`;
    if (summary.oldCount === summary.count) return `Could free ${bytes(summary.bytes)}, all of it untouched for ${settings.oldDays}+ days`;
    return `Could free ${bytes(summary.bytes)}, ${bytes(summary.oldBytes)} of it untouched for ${settings.oldDays}+ days`;
  }

  // The disk as shares of its size: used and staying, could go, ticked to go, free.
  function gauge(disk, couldFree, selected) {
    if (!disk || !(disk.total > 0)) return null;
    const free = Math.max(0, Math.min(disk.free, disk.total));
    const used = disk.total - free;
    const could = Math.min(couldFree, used);
    const picked = Math.min(selected, could);
    const share = (n) => n / disk.total;
    return { stays: share(used - could), could: share(could - picked), picked: share(picked), free: share(free), after: free + picked };
  }

  function emptyState(state) {
    if (state.items.length) return null;
    if (state.scanning) return { kind: 'scanning', title: 'Looking through the attic', text: 'Folders appear here as they are found.', actions: [] };
    if (state.error) return { kind: 'error', title: 'The scan did not finish', text: state.error, actions: ['rescan'] };
    if (!state.settings.roots.length) {
      return { kind: 'roots', title: 'No folders to look in', text: 'Add the folder where you keep your code. disk-cleaner looks inside it for old dependencies, build folders and caches.', actions: ['addRoot'] };
    }
    return { kind: 'tidy', title: 'The attic is tidy', text: `Nothing to clear out in ${state.settings.roots.length === 1 ? 'your folder' : `your ${state.settings.roots.length} folders`}.`, actions: ['rescan', 'addRoot'] };
  }

  // Errors from the main process arrive wrapped in Electron's own words.
  function cleanError(err) {
    return String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '');
  }

  const api = {
    DAY, KINDS, KIND_NAMES, FILTERS, plural, bytes, age, ageText, dust, title, folderName, fullTitle, shortPath, placeText, restoreText, measured,
    inFilter, matches, filterCounts, canSelect, safeOld, chosen, prune, sum, cleanPlan, failures,
    binName, summaryLine, gauge, emptyState, cleanError,
  };
  if (typeof module !== 'undefined') module.exports = api;
  else root.view = api;
})(globalThis);
