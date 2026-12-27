const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { findCaches } = require('./caches');
const { createBounds, look } = require('./discover');
const { createGit } = require('./git');
const { survey } = require('./measure');
const { contains, isRealFolder, realOrSame } = require('./paths');
const { matchRule } = require('./rules');
const { cautionFor } = require('./scan');

const no = (reason) => ({ ok: false, reason });

// The last word before a folder is deleted. Nothing is taken from the item but its path and rule, and
// nothing is remembered from the scan: every rule is applied again to what is on the disk now. The
// item's caution can only add a refusal: a warning that was never shown cannot have been weighed.
// Anything unexpected is a refusal.
async function verifyItem(item, options) {
  try {
    return await check(item || {}, options);
  } catch {
    return no('The folder could not be checked, so it was left alone.');
  }
}

async function check({ path: full, rule, caution: shown = null }, {
  roots = [], home = os.homedir(), env = process.env, platform = process.platform, ignore = [], git = createGit({ platform }),
}) {
  if (typeof full !== 'string' || typeof rule !== 'string') return no('This is not a folder from the list.');
  if (!path.isAbsolute(full) || path.resolve(full) !== full) return no('The path is not a plain, full path.');

  const real = await fsp.realpath(full).catch(() => null);
  if (!real) return no('The folder is gone.');
  if (!await isRealFolder(full)) return no('This is a link or a file, not a folder.');
  // Scans list real paths only, so a difference means a link now sits somewhere on the way.
  if (real !== full) return no('The path leads somewhere else than when it was listed.');

  const caches = await findCaches({ home, env, platform, roots, ignore });
  const cache = caches.find((c) => c.path === full && c.rule === rule);
  if (cache) return askGit({ kind: 'cache', caution: cache.caution });

  const bounds = await createBounds({ roots, home, ignore, platform });
  const root = await openRoot(full, bounds, platform);
  if (!root) return no('The folder is outside the folders being scanned.');
  if (!bounds.mayList(full)) return no('This folder is protected or on the ignore list.');

  const parent = path.dirname(full);
  const name = path.basename(full);
  const match = await matchRule({ parent, name, beside: await look(parent) || [], root, look });
  if (match?.rule !== rule) return no('The project no longer shows that this folder can be rebuilt.');

  const inside = await survey(full);
  const { hasRepo, hasMount, unreadable } = inside;
  if (hasRepo) return no('There is a git repo inside.');
  if (hasMount) return no('Another disk or folder is mounted inside.');
  if (unreadable) return no('Some folders inside could not be read, so they could not be checked.');

  return askGit(match, inside);

  async function askGit(found, surveyed) {
    const answer = (await git.classify([full])).get(full);
    if (answer.tracked) return no('Git tracks files in here.');
    const caution = cautionFor(found, answer, surveyed);
    if (caution && caution !== shown) return no(`${caution} The list did not say so yet: scan again first.`);
    return { ok: true };
  }
}

// A root from which a scan could walk to the folder. Null when every way passes through a folder
// that scans stay out of.
async function openRoot(full, bounds, platform) {
  const parent = path.dirname(full);
  for (const root of bounds.roots) {
    if (!contains(root, parent, platform) || !await isRealFolder(await realOrSame(root))) continue;
    let at = root;
    const open = path.relative(root, parent).split(path.sep).filter(Boolean).every((name) => {
      const allowed = bounds.mayEnter(at, name);
      at = path.join(at, name);
      return allowed;
    });
    if (open) return root;
  }
  return null;
}

module.exports = { verifyItem };
