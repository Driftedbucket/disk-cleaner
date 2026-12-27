const os = require('os');
const path = require('path');
const { cacheLastUsed, isOld, projectLastUsed } = require('./age');
const { findCaches } = require('./caches');
const { createBounds, discover } = require('./discover');
const { createGit } = require('./git');
const { measure, survey } = require('./measure');
const { contains, itemId, keyOf, mapLimit, throwIfAborted } = require('./paths');

const PROGRESS_MS = 100;

const NO_REPO = 'Not in a git repo, so check that nothing here was written by hand.';
const NOT_IGNORED = 'Git does not ignore this folder, so check that nothing here was written by hand.';
const GIT_SILENT = 'Git could not say whether it knows this folder, so check before deleting.';
const KEEPSAKE = 'Holds a database or an .env file, which a build may not bring back.';
const UNREADABLE = 'Some files could not be read.';

// One warning is all a row has room for; the gravest goes first.
function cautionFor({ kind, caution }, git, { hasKeepsake = false } = {}) {
  if (kind === 'build' && hasKeepsake) return KEEPSAKE;
  if (git.tracked === null) return GIT_SILENT;
  if (kind === 'build' && git.ignored === null) return GIT_SILENT;
  if (kind === 'build' && !git.repo) return NO_REPO;
  if (kind === 'build' && !git.ignored) return NOT_IGNORED;
  return caution;
}

async function scan({
  roots, home = os.homedir(), env = process.env, platform = process.platform, ignore = [], oldDays = 30, now = Date.now(),
  signal, onItem = () => {}, onProgress = () => {}, git = createGit({ platform }),
}) {
  const progress = { folders: 0, current: null, phase: 'finding', done: 0, total: 0 };
  let lastReport = 0;
  function report(change) {
    Object.assign(progress, change);
    if (Date.now() - lastReport < PROGRESS_MS) return;
    lastReport = Date.now();
    onProgress({ ...progress });
  }

  throwIfAborted(signal);
  const items = [];
  const show = (item) => onItem(structuredClone(item));
  const bounds = await createBounds({ roots, home, ignore, platform });

  function describe({ path: full, name, rule, kind = 'cache', tool, restore, caution, project = null, lastUsed }) {
    return {
      id: itemId(full), path: full, name, kind, rule, tool, scope: project ? 'project' : 'global', project,
      bytes: null, files: null, lastUsed, old: isOld(lastUsed, oldDays, now), restore, caution, status: 'measuring', error: null,
    };
  }

  const caches = await findCaches({ home, env, platform, roots, ignore });
  // A variable can put a cache inside a repo, where Yarn's is often committed.
  const known = await git.classify(caches.map((c) => c.path), { signal });
  await Promise.all(caches.map(async (cache) => {
    const answer = known.get(cache.path);
    if (answer.tracked) return;
    const caution = cautionFor({ kind: 'cache', caution: cache.caution }, answer);
    const item = describe({ ...cache, caution, lastUsed: await cacheLastUsed(cache.path, { now, signal }) });
    items.push(item);
    show(item);
  }));

  const candidates = await discover(bounds, {
    platform, signal, skip: caches.map((c) => c.path), onFolder: (dir) => report({ folders: progress.folders + 1, current: dir }),
  });
  const surveys = await mapLimit(candidates, 4, (c) => {
    report({ current: c.path });
    return survey(c.path, { signal });
  });
  const surveyed = new Map(candidates.map((c, i) => [c.path, surveys[i]]));
  const whole = candidates.filter((c, i) => !surveys[i].hasRepo && !surveys[i].hasMount);
  const answers = await git.classify(whole.map((c) => c.path), { signal });

  const matched = candidates.map((c) => c.path);
  const ages = new Map();
  const quiet = new Map(); // items not shown until they prove big enough
  const usedAt = (root) => {
    if (!ages.has(root)) ages.set(root, projectLastUsed(root, { skip: matched, now, platform, signal }));
    return ages.get(root);
  };
  await mapLimit(whole, 4, async ({ path: full, name, match }) => {
    const answer = answers.get(full);
    if (answer.tracked) return;
    const root = projectRoot(full, answer.repo);
    const project = { name: path.basename(root) || root, root };
    const item = describe({ ...match, path: full, name, project, caution: cautionFor(match, answer, surveyed.get(full)), lastUsed: await usedAt(root) });
    items.push(item);
    if (match.minBytes) quiet.set(item, match.minBytes);
    else show(item);
  });

  // The repo is the project, so work on one part of it keeps the rest from looking abandoned. A
  // repo that reaches beyond the roots, like a home folder under git, is a pile of projects instead.
  function projectRoot(full, repo) {
    const own = repo && !contains(repo, bounds.home, platform) && bounds.roots.some((root) => contains(root, repo, platform));
    return own ? repo : path.dirname(full);
  }

  report({ phase: 'measuring', total: items.length });
  const dropped = new Set();
  await mapLimit(items, 3, async (item) => {
    report({ current: item.path });
    const { bytes, files, hasRepo, unreadable } = await measure(item.path, { signal });
    Object.assign(item, { bytes, files, status: unreadable ? 'error' : 'ready', error: unreadable ? UNREADABLE : null });
    if (hasRepo && item.scope === 'project') {
      // A repo that appeared since the survey.
      dropped.add(item);
      Object.assign(item, { status: 'error', error: 'There is a git repo inside, so it is left alone.' });
    }
    if (bytes < (quiet.get(item) || 0)) dropped.add(item);
    else show(item);
    report({ done: progress.done + 1 });
  });
  return items.filter((item) => !dropped.has(item)).sort((a, b) => b.bytes - a.bytes);
}

module.exports = { cautionFor, scan };
