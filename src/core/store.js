const path = require('path');
const { idOf } = require('./cleaner');
const { isInside } = require('./settings');

const DAY = 24 * 60 * 60 * 1000;
const KINDS = ['dependencies', 'build', 'cache'];

const measured = (item) => Number.isFinite(item.bytes);
const bySize = (a, b) => (measured(b) - measured(a)) || (b.bytes || 0) - (a.bytes || 0) || a.path.localeCompare(b.path);

function summarise(items) {
  const summary = { bytes: 0, count: 0, oldBytes: 0, oldCount: 0, kinds: {} };
  for (const kind of KINDS) summary.kinds[kind] = { bytes: 0, count: 0 };
  for (const item of items.filter(measured)) {
    const totals = [summary, summary.kinds[item.kind]].filter(Boolean);
    for (const total of totals) {
      total.bytes += item.bytes;
      total.count++;
    }
    if (item.old) {
      summary.oldBytes += item.bytes;
      summary.oldCount++;
    }
  }
  return summary;
}

// Holds what the window shows, and who may change it: one scan or one clean at a time. It touches
// no files. onUpdate(state) is called at most once per throttleMs.
function createStore({ getSettings, onUpdate = () => {}, throttleMs = 200, now = Date.now, platform = process.platform }) {
  const items = new Map(); // id -> Item
  let scan = null; // the scan under way; whatever an earlier one still sends is ignored
  let cleaning = false;
  let lastScan = null;
  let error = null;
  let disk = null;
  let freed = 0;
  let timer = null;
  let lastFlush = 0;

  function flush() {
    clearTimeout(timer);
    timer = null;
    lastFlush = Date.now();
    // The window or tray failing to take an update must not end the scan.
    try {
      onUpdate(latest());
    } catch (err) {
      console.error('disk-cleaner: could not publish the state:', err.message);
    }
  }

  function publish() {
    if (!timer) timer = setTimeout(flush, Math.max(0, lastFlush + throttleMs - Date.now()));
  }

  // Settings are applied when the list is read, so a change shows at once, without a scan.
  function visible() {
    const { ignore, oldDays } = getSettings();
    const limit = now() - oldDays * DAY;
    return [...items.values()]
      .filter((item) => !ignore.some((folder) => isInside(item.path, folder, platform)))
      .map((item) => ({ ...item, old: Number.isFinite(item.lastUsed) && item.lastUsed < limit }))
      .sort(bySize);
  }

  function latest() {
    const list = visible();
    return {
      items: list, summary: summarise(list), scanning: scan !== null, progress: scan && scan.progress,
      lastScan, error, disk, freed, settings: getSettings(),
    };
  }

  // Starts a scan and drops the one under way, if any. The items of the last scan stay in the list,
  // with their sizes, until this one has measured them again or has ended without finding them.
  function beginScan() {
    if (cleaning) throw new Error('Cannot scan while cleaning.');
    const mine = { progress: null };
    const seen = new Set();
    const current = () => scan === mine;
    scan = mine;
    error = null;
    publish();

    function end() {
      scan = null;
      // Without a size there is nothing to show or decide on.
      for (const item of items.values()) if (item.status === 'measuring') items.delete(item.id);
      flush();
    }

    return {
      onItem(item) {
        if (!current()) return;
        seen.add(item.id);
        const known = items.get(item.id);
        if (item.status === 'measuring' && known && measured(known)) return;
        items.set(item.id, item);
        publish();
      },
      onProgress(progress) {
        if (!current()) return;
        mine.progress = progress;
        publish();
      },
      finish(found = []) {
        if (!current()) return;
        for (const item of found) {
          seen.add(item.id);
          items.set(item.id, item);
        }
        for (const id of items.keys()) if (!seen.has(id)) items.delete(id);
        lastScan = now();
        end();
      },
      // Stopped on request when there is no message.
      stop(message = null) {
        if (!current()) return;
        error = message;
        end();
      },
    };
  }

  // -> { refused } when nothing may be cleaned now, or { items, missing }.
  function beginClean(ids) {
    if (cleaning) return { refused: 'Another clean is still under way.' };
    if (scan) return { refused: 'A scan is under way. Wait for it to finish, or stop it.' };
    const listed = new Map(visible().map((item) => [item.id, item]));
    const wanted = [...new Set(ids)];
    const found = wanted.filter((id) => listed.has(id)).map((id) => listed.get(id));
    if (!wanted.length) return { refused: 'Nothing was selected.' };
    if (found.length) {
      cleaning = true;
      for (const { id } of found) items.set(id, { ...items.get(id), status: 'cleaning', error: null });
      flush();
    }
    return { items: found, missing: wanted.filter((id) => !listed.has(id)) };
  }

  // What a deletion that failed halfway left behind takes the place of the folder it was.
  function leftoverOf(item, { path: folder, bytes, files }, message) {
    return {
      ...item, id: idOf(folder), path: folder, name: path.basename(folder), kind: 'cache', rule: 'leftover',
      bytes, files, status: bytes === null ? 'error' : 'ready', error: message,
    };
  }

  function finishItem(id, result) {
    const item = items.get(id);
    if (!item) return;
    freed += result.freed || 0;
    if (result.ok || result.gone || result.left) items.delete(id);
    else items.set(id, { ...item, status: 'ready', error: result.message });
    if (result.left) {
      const rest = leftoverOf(item, result.left, result.message);
      items.set(rest.id, rest);
    }
    publish();
  }

  function endClean() {
    cleaning = false;
    for (const item of items.values()) if (item.status === 'cleaning') items.set(item.id, { ...item, status: 'ready' });
    flush();
  }

  return {
    latest,
    find: (id) => visible().find((item) => item.id === id) || null,
    isCleaning: () => cleaning,
    beginScan,
    beginClean,
    finishItem,
    endClean,
    // After a root is removed. A folder that another root still covers comes back with the next scan.
    dropInside(root) {
      for (const item of items.values()) if (item.scope === 'project' && isInside(item.path, root, platform)) items.delete(item.id);
      publish();
    },
    setDisk(next) {
      disk = next;
      publish();
    },
    setError(message) {
      error = message;
      publish();
    },
    settingsChanged: flush,
    close() {
      clearTimeout(timer);
      timer = null;
    },
  };
}

module.exports = { createStore, summarise };
