const fs = require('fs');
const { createStore } = require('../core/store');
const { formatBytes, plural } = require('./format');

async function diskSpace(folder) {
  const { bavail, blocks, bsize } = await fs.promises.statfs(folder);
  return { free: bavail * bsize, total: blocks * bsize };
}

function batchMessage(results, freed) {
  if (results.length === 1) return results[0].message;
  const failed = results.filter((r) => !r.ok).length;
  const done = results.length - failed;
  const parts = [];
  if (done) parts.push(`Cleaned ${plural(done, 'folder')}${freed ? ` and freed ${formatBytes(freed)}` : ''}.`);
  if (failed) parts.push(`${plural(failed, 'folder')} could not be cleaned.`);
  return parts.join(' ');
}

// Everything the window and the tray can ask for, without Electron. engine is { scan, clean }: the
// worker threads, or the demo world. disk() -> { free, total }.
function createSession({ settings, engine, home, disk = () => diskSpace(home), openFolder, onUpdate, throttleMs, platform }) {
  const store = createStore({ getSettings: settings.get, onUpdate, throttleMs, platform });
  let stop = null; // AbortController of the scan under way
  let scanAfterClean = false;

  async function refreshDisk() {
    try {
      store.setDisk(await disk());
    } catch (err) {
      console.error('disk-cleaner: could not read the free space:', err.message);
    }
  }

  // Starts afresh when a scan is under way, so that changed roots count at once.
  async function scan() {
    if (store.isCleaning()) {
      scanAfterClean = true;
      return;
    }
    if (stop) stop.abort();
    const mine = new AbortController();
    stop = mine;
    const run = store.beginScan();
    const { roots, ignore, oldDays } = settings.get();
    try {
      run.finish(await engine.scan({
        roots, ignore, oldDays, home, signal: mine.signal, onItem: run.onItem, onProgress: run.onProgress,
      }));
    } catch (err) {
      run.stop(mine.signal.aborted ? null : `The scan stopped: ${err.message}`);
    }
    if (stop === mine) {
      stop = null;
      await refreshDisk();
    }
  }

  function stopScan() {
    if (stop) stop.abort();
  }

  async function clean(ids) {
    const wanted = Array.isArray(ids) ? ids.map(String) : [];
    const batch = store.beginClean(wanted);
    if (batch.refused) return { ok: false, message: batch.refused, freed: 0, results: [] };

    const results = batch.missing.map((id) => ({ id, ok: false, message: 'That folder is no longer in the list.', freed: 0 }));
    const confirmedTrash = settings.get().toTrash;
    try {
      for (const item of batch.items) {
        // Read afresh each time: a folder ignored while others are cleaned must be spared.
        // A batch confirmed for the bin stays with it, even when the setting is switched off meanwhile.
        const { toTrash, roots, ignore } = settings.get();
        const result = await engine.clean(item, { toTrash: confirmedTrash || toTrash, roots, ignore, home });
        store.finishItem(item.id, result);
        results.push({ id: item.id, ok: result.ok, message: result.message, freed: result.freed });
        await refreshDisk();
      }
    } finally {
      if (batch.items.length) store.endClean();
    }
    if (scanAfterClean) {
      scanAfterClean = false;
      scan();
    }
    const freed = results.reduce((sum, r) => sum + r.freed, 0);
    return { ok: results.every((r) => r.ok), message: batchMessage(results, freed), freed, results };
  }

  function changed(next) {
    store.settingsChanged();
    return next;
  }

  function changedRoots(next) {
    scan();
    return changed(next);
  }

  return {
    state: store.latest,
    scan,
    // A button pressed twice does not start over.
    rescan: () => (stop ? undefined : scan()),
    stopScan,
    clean,
    async openFolder(id) {
      const item = store.find(String(id));
      return item ? openFolder(item.path) : { ok: false, message: 'That folder is no longer in the list.' };
    },
    ignoreItem(id) {
      const item = store.find(String(id));
      return item ? changed(settings.addIgnore(item.path)) : settings.get();
    },
    // The last scan passed the folder by, so it takes a new one to bring it back.
    unignore: (folder) => changedRoots(settings.removeIgnore(folder)),
    addRoot: (folder) => changedRoots(settings.addRoot(folder)),
    removeRoot(folder) {
      const next = settings.removeRoot(folder);
      store.dropInside(folder);
      return changedRoots(next);
    },
    setOldDays: (days) => changed(settings.setOldDays(days)),
    setToTrash: (on) => changed(settings.setToTrash(on)),
    close() {
      stopScan();
      store.close();
    },
  };
}

module.exports = { createSession, diskSpace, batchMessage };
