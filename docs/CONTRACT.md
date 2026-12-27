# Contract between the parts

disk-cleaner is built by several people at once. This file fixes the shapes they share, so each part
can be written and tested against it alone. Change it in its own commit, and tell the others.

## Layout and owners

| Path | Owner | What |
|---|---|---|
| `src/core/rules.js`, `caches.js`, `discover.js`, `measure.js`, `git.js`, `age.js`, `paths.js`, `scan.js`, `verify.js` | Core | Finding folders, proving they can be rebuilt, measuring them |
| `src/core/settings.js`, `cleaner.js`, `store.js`, `src/main/*` | Platform | The app around the scanner, and all deleting |
| `src/renderer/*`, `src/core/demo.js` | Frontend | The window and the pretend machine |
| `.github/*`, `assets/*`, `scripts/*`, `README.md`, `CHANGELOG.md`, `NOTES.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/ARCHITECTURE.md` | Release | CI, installers, icons, docs |

Plain CommonJS, Node 22+, no runtime dependencies, tests on `node --test` in `tests/`. Tests that
touch files work in their own `fs.mkdtemp` folder, never in a real project or cache.

## Safety rules

These outrank every feature.

1. **Only what can be rebuilt.** A folder is listed only when a rule matches its name *and* evidence
   beside it (`node_modules` needs a `package.json` beside it). A name alone is never enough.
2. **Never tracked files.** A folder with any file tracked by git is not listed, a shared cache included.
3. **Never a nested repository.** A project folder holding a `.git` anywhere inside is not listed.
4. **Links are never followed** and never listed: symlinks, and Windows junctions. Deleting a folder
   removes a link inside it, never what the link points at.
5. **The window names items by id.** The main process looks them up in its own list. No path from
   the window is ever deleted.
6. **Everything is checked again at the moment of deleting** (`verifyItem`), because the disk may
   have changed since the scan.
7. **All or nothing.** The folder is first renamed beside itself, which fails whole when a program
   has it open. Only a renamed folder is deleted.

On Windows, `Dirent.isSymbolicLink()` is also true for ordinary OneDrive folders, which are reparse
points too. Whatever a dirent calls a link must be checked with `lstat` before it is skipped. A folder
mounted by volume name passes `lstat` as an ordinary folder, so its `realpath` is compared as well.

## Item

```js
{
  id: 'a1b2c3d4e5f6',          // first 12 hex of sha1(path), stable between scans
  path: 'C:\\Users\\me\\code\\shop\\node_modules',
  name: 'node_modules',        // folder name, or the cache's name: 'npm cache'
  kind: 'dependencies',        // 'dependencies' | 'build' | 'cache'
  rule: 'node_modules',        // id of the rule that matched
  tool: 'npm',                 // 'npm' 'pnpm' 'yarn' 'Next.js' 'Maven' 'Gradle' 'pip' ...
  scope: 'project',            // 'project' | 'global' (a tool's shared cache in the home folder)
  project: { name: 'shop', root: 'C:\\Users\\me\\code\\shop' } | null,   // null when global
  bytes: 412345678 | null,     // what deleting it would free; null until measured
  files: 31022 | null,
  lastUsed: 1734567890000 | null,   // ms; see Age
  old: true,                   // lastUsed is older than settings.oldDays
  restore: { how: 'npm install', download: true },   // download: getting it back needs the network
  caution: null | 'Not in a git repo, so check that nothing here was written by hand.',
  status: 'measuring',         // 'measuring' | 'ready' | 'cleaning' | 'error'
  error: null | 'Some files could not be read.',
}
```

**bytes** is the space that would really come back, not the sum of file sizes. Use allocated size
(`stat.blocks * 512`), so OneDrive files that are only in the cloud count as nothing. A file with
hard links outside the folder (pnpm) frees nothing; one whose links are all inside counts once.

**Age.** For a project folder, `lastUsed` is when the *project* was last worked on: the newest
mtime among its own files, leaving out matched folders, `.git` and anything a tool rewrites by itself, bounded in depth and count. For a global cache it is
the newest mtime of the folder and its top two levels.

`old` is worked out from `lastUsed` and the current `oldDays`, so changing the setting needs no scan.

## Core

```js
const { scan } = require('./scan');
await scan({ roots, home, env, platform, ignore, oldDays, now, signal, onItem, onProgress })  // -> Item[]
// onItem(item): once when found (status 'measuring'), again when measured. Never throws for one
// bad folder. onProgress({ folders, current, phase: 'finding' | 'measuring', done, total }) at most ten times a second.
// signal: an AbortSignal; rejects with AbortError.

const { verifyItem } = require('./verify');
await verifyItem(item, { roots, ignore, home, env, platform })   // -> { ok: true } | { ok: false, reason }
// Applies every safety rule again from scratch, straight from the disk. It trusts nothing in the
// item but its path and rule: the path must be inside a root, or be a known cache location.
// A caution that applies now and is not the item's own is a refusal: the user has not seen it.

const { measure } = require('./measure');
await measure(folder, { signal })                        // -> { bytes, files, hasRepo, hasMount, unreadable }
```

The walk stops at a matched folder and does not look inside it. It also skips `.git`, and in the
home folder `AppData` and `Library`. A build folder outside git gets a `caution`, and so does one that
holds a database or an `.env` file at any depth. A git that is missing
or fails counts as "not known", never as "not tracked": the item gets a `caution`.
Git runs through `execFile`, never a shell, with `-c core.fsmonitor=false`,
`GIT_OPTIONAL_LOCKS=0` and no inherited `GIT_DIR`-style variables.

Leftovers named `.disk-cleaner-<id>`, or `.disk-cleaner-<id>-<n>` when that name was taken, from an interrupted clean are listed too (rule `leftover`,
kind `cache`), so they are never stranded.

## Platform

```js
const { createCleaner } = require('./cleaner');
const cleaner = createCleaner({ verify, measure, trash, platform });
await cleaner.clean(item, { toTrash })     // -> { ok, message, freed }, never throws
```

`clean`: verify, then rename to `.disk-cleaner-<id>` in the same parent, then delete that. With
`toTrash` it goes to the Recycle Bin instead, under its own name, and `freed` is 0 until the bin is
emptied. Results may also carry `gone` (the folder was no longer there) and `left` (`{ path, bytes, files }`,
what a partial failure left behind) for the store; the window never sees them. Deleting must cope with read-only files. If deleting fails halfway, the message says what
is left, and where.

Scans run in a worker thread, so the window never stutters. A scan runs at start, on request, and
after a change of roots; there is no timer, because walking a disk is not free.

Settings live in `userData/settings.json`: `{ roots: string[], oldDays: 30, ignore: string[], toTrash: false }`.
Default roots are the usual code folders that exist: `~/source/repos`, `~/code`, `~/projects`,
`~/dev`, `~/Documents`, `~/OneDrive/Documents`. `ignore` holds absolute folder paths.
A root may not contain, or lie inside, system or program folders: installed apps look like projects.

### State (what the window gets)

```js
{
  items: [Item],               // largest first; unmeasured last
  summary: {                   // measured items only
    bytes, count, oldBytes, oldCount,
    kinds: { dependencies: { bytes, count }, build: { bytes, count }, cache: { bytes, count } },
  },
  scanning: true,
  progress: { folders, current, phase, done, total } | null,
  lastScan: 1734567890000 | null,
  error: null | 'The scan stopped: ...',
  disk: { free, total } | null,   // the drive holding the home folder
  freed: 0,                    // bytes freed since the app started
  settings: { roots, oldDays, ignore, toTrash },
  demo: false, platform: 'win32', home: 'C:\\Users\\me',
}
```

State is sent at most five times a second.

### Window API (preload, `window.diskCleaner`)

```js
getState()                 // -> State
onState(cb)                // -> unsubscribe
rescan()
stopScan()
clean(ids)                 // -> { ok, message, freed, results: [{ id, ok, message, freed }] }
openFolder(id)             // -> Result
ignoreItem(id)             // adds its path to ignore -> settings
unignore(path)             // -> settings
addRoot()                  // folder picker -> settings
removeRoot(path)           // -> settings
setOldDays(days)           // whole number 1 to 3650 -> settings
setToTrash(on)             // -> settings
```

`Result` is `{ ok, message }`. The window asks for confirmation before `clean`; the main process
refuses to clean while a scan is running or another clean is under way.

### Demo

`src/core/demo.js` exports `createDemoWorld()` -> `{ scan(options), clean(item, options), disk() }`
with the same shapes as `scan` and `cleaner.clean`. It touches no files.

### Command line, for development

`--demo`; `--screenshot=<file>` captures the window after `DISK_CLEANER_SHOT_DELAY` ms (6000) and
quits; `DISK_CLEANER_SCRIPT` runs in the page at half that time.
