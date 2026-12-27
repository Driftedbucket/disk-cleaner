// The only code in disk-cleaner that deletes. See the safety rules in docs/CONTRACT.md.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const IN_USE = ['EPERM', 'EACCES', 'EBUSY'];
const RETRY_MS = [50, 200, 500]; // a virus scanner or indexer lets go of a file within moments
const PATIENCE = 20; // failures after which each further file gets one try, or a stuck folder takes hours
const FILES_AT_ONCE = 8;
const FOLDERS_AT_ONCE = 8;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const idOf = (folder) => crypto.createHash('sha1').update(folder).digest('hex').slice(0, 12);

async function pool(items, limit, work) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

async function retried(work) {
  for (const ms of RETRY_MS) {
    try {
      return await work();
    } catch (err) {
      if (!IN_USE.includes(err.code) && err.code !== 'ENOTEMPTY') throw err;
    }
    await wait(ms);
  }
  return work();
}

// Deletes a folder and all in it. Node's own fs.rm is not used because it cannot empty a read-only
// folder (Go's module cache is full of them), and because it stops at the first failure.
// Links are removed, never entered. A folder on another disk is a mount, so it is left alone.
// Returns the paths that would not go.
async function deleteTree(root, fsp = fs.promises) {
  const failed = [];
  const { dev } = await fsp.lstat(root, { bigint: true });

  async function attempt(target, work) {
    try {
      await (failed.length < PATIENCE ? retried(work) : work());
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return true;
      failed.push(target);
      return false;
    }
  }

  // Windows can also mount a folder by volume name. lstat calls that an ordinary folder, even when
  // it leads back to the same disk, so what a dirent calls a link has to be where it seems to be.
  async function leadsElsewhere(folder) {
    const [real, parent] = await Promise.all([fsp.realpath(folder), fsp.realpath(path.dirname(folder))]);
    return real !== path.join(parent, path.basename(folder));
  }

  async function removeEntry(dir, entry, depth) {
    const target = path.join(dir, entry.name);
    let info;
    try {
      info = await fsp.lstat(target, { bigint: true });
      if (info.isDirectory() && (info.dev !== dev || (entry.isSymbolicLink() && await leadsElsewhere(target)))) {
        failed.push(target);
        return false;
      }
    } catch (err) {
      if (err.code === 'ENOENT') return true;
      failed.push(target);
      return false;
    }
    return info.isDirectory() ? removeFolder(target, info, depth) : attempt(target, () => fsp.unlink(target));
  }

  async function removeFolder(dir, info, depth) {
    let entries;
    try {
      if ((info.mode & 0o700n) !== 0o700n) await fsp.chmod(dir, 0o700);
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return true;
      failed.push(dir);
      return false;
    }
    let empty = true;
    const remove = async (entry) => { empty = (await removeEntry(dir, entry, depth + 1)) && empty; };
    // Side by side only near the top: at every level it would multiply into thousands at once.
    const [files, folders] = [entries.filter((e) => e.isFile()), entries.filter((e) => !e.isFile())];
    await pool(files, FILES_AT_ONCE, remove);
    await pool(folders, depth < 2 ? FOLDERS_AT_ONCE : 1, remove);
    return empty && attempt(dir, () => fsp.rmdir(dir));
  }

  await removeFolder(root, await fsp.lstat(root, { bigint: true }), 0);
  return failed;
}

const files = (n) => (n === 1 ? '1 file or folder' : `${n} files or folders`);
const refuse = (message, extra) => ({ ok: false, message, freed: 0, ...extra });

// verify(item) -> { ok, reason }, measure(folder) -> { bytes, files }, trash(folder) moves it to the bin.
// clean() results may also carry, for the list to stay true:
//   gone: the folder was not there any more
//   left: { path, bytes, files }, what a deletion that failed halfway left behind
function createCleaner({ verify, measure, trash, platform = process.platform, fsys = fs }) {
  const fsp = fsys.promises;
  const bin = platform === 'win32' ? 'Recycle Bin' : 'Trash';

  // null when it is not there, or is not a folder of its own (a link, a file).
  async function lookAt(folder) {
    try {
      const info = await fsp.lstat(folder, { bigint: true });
      return info.isDirectory() ? info : null;
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
      throw err;
    }
  }

  async function exists(target) {
    try {
      await fsp.lstat(target);
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
  }

  // A name nothing has yet: an older leftover is never merged with or replaced.
  async function hiddenPath(folder) {
    const base = path.join(path.dirname(folder), `.disk-cleaner-${idOf(folder)}`);
    let candidate = base;
    for (let n = 2; await exists(candidate); n++) candidate = `${base}-${n}`;
    return candidate;
  }

  async function check(item) {
    let verdict;
    try {
      verdict = await verify(item);
    } catch (err) {
      return `Could not check it again, so nothing was deleted: ${err.message}`;
    }
    return verdict && verdict.ok === true ? null : (verdict && verdict.reason) || 'It no longer looks safe to delete.';
  }

  const sameFolder = (a, b) => Boolean(a && b) && a.dev === b.dev && a.ino === b.ino;

  async function moveToTrash(item, before) {
    if (!sameFolder(before, await lookAt(item.path))) return refuse(`${item.name} changed while it was checked. Nothing was deleted.`);
    try {
      await trash(item.path);
    } catch (err) {
      return refuse(`Could not move ${item.name} to the ${bin}. It may be in use, or too large for it. (${err.message})`);
    }
    return { ok: true, message: `Moved ${item.name} to the ${bin}. The space comes back when it is emptied.`, freed: 0 };
  }

  async function setAside(item, before) {
    const hidden = await hiddenPath(item.path);
    try {
      await retried(() => fsp.rename(item.path, hidden));
    } catch (err) {
      return { problem: IN_USE.includes(err.code)
        ? `${item.name} is in use or protected, so nothing was deleted. Close the editor, terminal or dev server that has it open and try again.`
        : `Could not set ${item.name} aside, so nothing was deleted: ${err.message}` };
    }
    // The folder that was checked must be the one that moved.
    if (sameFolder(before, await lookAt(hidden).catch(() => null))) return { hidden };
    const now = await putBack(item.path, hidden);
    return { problem: `${item.name} changed while it was checked. Nothing was deleted.${now === item.path ? '' : ` It is now in ${now}`}` };
  }

  // Nobody checked this folder, so it must not keep the name of a leftover: the next scan would
  // offer it for deletion. Returns where it ended up.
  async function putBack(original, hidden) {
    for (const target of [original, `${original}.kept-by-disk-cleaner`]) {
      try {
        if (await exists(target)) continue;
        await retried(() => fsp.rename(hidden, target));
        return target;
      } catch { /* try the next name */ }
    }
    return hidden;
  }

  async function reportLeft(item, hidden, failed) {
    let rest;
    try {
      rest = await measure(hidden);
    } catch {
      rest = { bytes: null, files: null };
    }
    const known = Number.isFinite(item.bytes) && Number.isFinite(rest.bytes);
    return {
      ok: false,
      message: `${files(failed.length)} could not be deleted, because a program has them open or they are protected. What is left is in ${hidden}`,
      freed: known ? Math.max(0, item.bytes - rest.bytes) : 0,
      left: { path: hidden, bytes: rest.bytes, files: rest.files },
    };
  }

  async function cleanOne(item, toTrash) {
    if (!item || typeof item.path !== 'string' || !path.isAbsolute(item.path)) return refuse('That is not a folder to delete.');
    const before = await lookAt(item.path);
    if (!before) return refuse(`${item.name} is not there any more.`, { gone: true });
    const problem = await check(item);
    if (problem) return refuse(problem);
    if (toTrash) return moveToTrash(item, before);

    const moved = await setAside(item, before);
    if (moved.problem) return refuse(moved.problem);
    const failed = await deleteTree(moved.hidden, fsp);
    if (failed.length) return reportLeft(item, moved.hidden, failed);
    return { ok: true, message: `Deleted ${item.name}.`, freed: item.bytes || 0 };
  }

  return {
    async clean(item, { toTrash = false } = {}) {
      try {
        return await cleanOne(item, toTrash);
      } catch (err) {
        return refuse(`Could not delete ${(item && item.name) || 'it'}: ${err.message}`);
      }
    },
  };
}

module.exports = { createCleaner, deleteTree, idOf };
