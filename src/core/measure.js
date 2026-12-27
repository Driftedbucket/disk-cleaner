const fs = require('fs');
const path = require('path');
const { leadsElsewhere, throwIfAborted } = require('./paths');

// Node's own pool runs four file calls at a time; a few more waiting keeps it busy.
const CONCURRENCY = 32;

// Files a running program or its owner leaves in a build folder, and no build brings back: a server
// started from dist keeps its database there, and .NET puts SQLite files beside the program in bin.
const KEEPSAKE = /^\.env(\..+)?$|\.(sqlite3?|db|mdf)$/i;
const NO_KEEPSAKE = /^thumbs\.db$|\.(example|sample|template)$/i;

// Walks everything inside a folder without following links.
// `sizes: false` only lists folders, which is much cheaper, and stops at the first .git.
function walk(folder, { signal, sizes, fs: disk = fs, platform = process.platform }) {
  const total = { bytes: 0, files: 0, hasRepo: false, hasMount: false, unreadable: 0 };
  let hasKeepsake = false;
  const linked = new Map(); // files with several names, by file number
  const queue = [{ full: folder, dir: true, top: true }];
  let device = null;
  let active = 0;

  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (finish, value) => {
      if (settled) return;
      settled = true;
      finish(value);
    };

    function pump() {
      if (settled) return;
      try {
        throwIfAborted(signal);
      } catch (err) {
        settle(reject, err);
        return;
      }
      if (total.hasRepo && !sizes) {
        settle(resolve, { ...total, hasKeepsake });
        return;
      }
      while (active < CONCURRENCY && queue.length) {
        active++;
        const next = queue.pop();
        if (next.top || !next.dir || next.check) stat(next);
        else list(next.full);
      }
      if (!active) settle(resolve, { ...total, hasKeepsake });
    }

    function done() {
      active--;
      pump();
    }

    // A file that vanished since it was listed is no loss; one that cannot be read is.
    const failed = (err, top) => {
      if (top || err.code !== 'ENOENT') total.unreadable++;
    };

    function list(dir) {
      disk.readdir(dir, { withFileTypes: true }, (err, entries) => {
        if (err) failed(err, dir === folder);
        else for (const entry of entries) add(dir, entry);
        done();
      });
    }

    function add(dir, entry) {
      if (entry.name.toLowerCase() === '.git') total.hasRepo = true;
      if (KEEPSAKE.test(entry.name) && !NO_KEEPSAKE.test(entry.name) && !entry.isDirectory()
        && !path.relative(folder, dir).split(path.sep).includes('node_modules')) hasKeepsake = true;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        // Windows marks a mounted drive as a link; elsewhere it looks like any other folder.
        queue.push({ full, dir: true, check: platform !== 'win32' });
      } else if (sizes || !entry.isFile()) queue.push({ full, dir: false, link: entry.isSymbolicLink() });
    }

    function stat({ full, top, link }) {
      disk.lstat(full, (err, stats) => {
        if (err) failed(err, top);
        else if (top && (stats.isSymbolicLink() || !stats.isDirectory())) total.unreadable++;
        else if (stats.isDirectory() && !stats.isSymbolicLink()) {
          if (top) device = stats.dev;
          active++;
          if (stats.dev !== device) mounted();
          else if (link) leadsElsewhere(full).then((elsewhere) => (elsewhere ? mounted() : list(full)), mounted);
          else list(full);
        } else if (sizes) {
          total.files++;
          if (stats.nlink > 1) {
            active++;
            weighLinked(full);
          } else total.bytes += allocated(stats);
        }
        done();
      });
    }

    // Another place shown as a folder in here, on another disk or not. Its contents are not ours.
    function mounted() {
      total.hasMount = true;
      done();
    }

    // Deleting one name of a file frees nothing while another remains, so it counts only when all
    // its names have been seen in here. File numbers need bigint: on NTFS they can pass 2^53.
    function weighLinked(full) {
      disk.lstat(full, { bigint: true }, (err, stats) => {
        if (err) failed(err);
        else {
          const id = `${stats.dev}:${stats.ino}`;
          const seen = (linked.get(id) || 0) + 1;
          linked.set(id, seen);
          if (seen === Number(stats.nlink)) total.bytes += allocated(stats);
        }
        done();
      });
    }

    pump();
  });
}

// Space on disk rather than length. On Windows too: files kept only in the cloud, and files small
// enough to live in the file table, take no blocks.
const allocated = (stats) => (stats.blocks === undefined ? Number(stats.size) : Number(stats.blocks) * 512);

// What deleting the folder would free. `unreadable` counts files and folders that could not be read.
async function measure(folder, { signal, ...options } = {}) {
  const { bytes, files, hasRepo, hasMount, unreadable } = await walk(folder, { signal, ...options, sizes: true });
  return { bytes, files, hasRepo, hasMount, unreadable };
}

// What decides whether a folder may be listed at all, and with what warning.
async function survey(folder, { signal, ...options } = {}) {
  const { hasRepo, hasMount, hasKeepsake, unreadable } = await walk(folder, { signal, ...options, sizes: false });
  return { hasRepo, hasMount, hasKeepsake, unreadable };
}

module.exports = { measure, survey };
