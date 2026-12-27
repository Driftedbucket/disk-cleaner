# Architecture

How a folder travels from the disk to the window, and from a click to being gone. The shapes named
here are defined in [CONTRACT.md](CONTRACT.md); this page only shows how the parts connect.

```mermaid
flowchart LR
  settings[("settings.json<br/>roots, oldDays, ignore, toTrash")]
  disk[("code folders<br/>and tool caches")]

  subgraph core["Core: src/core, only reads"]
    scan["scan.js<br/>scan(options)"]
    discover["discover.js + rules.js<br/>walk, match name and evidence"]
    caches["caches.js<br/>known shared caches"]
    git["git.js<br/>anything tracked?"]
    age["age.js<br/>project last worked on"]
    measure["measure.js<br/>space it would free"]
    verify["verify.js<br/>every rule again"]
  end

  subgraph main["Platform: src/main and the app parts of src/core"]
    worker["worker thread"]
    store["store.js<br/>items and State"]
    cleaner["cleaner.js<br/>verify, rename, delete"]
    ipc["IPC + preload<br/>window.diskCleaner"]
  end

  window["Window<br/>src/renderer"]

  settings --> worker --> scan
  scan --> discover & caches
  discover --> git --> age --> measure
  caches --> measure
  measure -- "onItem" --> store
  store -- State --> ipc --> window
  window -- "clean(ids)" --> ipc
  ipc -- ids --> store
  store -- items --> cleaner
  cleaner --> verify
  cleaner -- "the only writes" --> disk
  disk -. "reads only" .-> core
```

## Scan path

1. **Discover.** The walk goes through each root and stops at a folder that matches a rule: a known
   name with evidence beside it. It does not look inside a match, never follows links, and skips
   `.git`, ignored folders, and `AppData` and `Library` in the home folder. Shared caches are not
   searched for; their known locations are looked up. Leftovers of an interrupted clean are found too.
2. **Rule out.** A project folder with a file tracked by git is dropped. When git is missing or
   fails, the item stays with a caution, as does a build folder outside git.
3. **Date.** `lastUsed` is the newest file of the project itself, or for a shared cache the newest of
   its top levels. `old` is worked out from it and the current `oldDays`, so changing the setting
   needs no scan.
4. **Measure.** Allocated size, with hard links counted only when all of them are inside the folder.
   A `.git` found on the way rules a project folder out.
5. **Publish.** Each item is sent once when found and again when measured. The store sorts them,
   largest first, adds the summary, and sends the `State` to the window at most five times a second.

The scan runs in a worker thread and can be stopped with an `AbortSignal`. One unreadable folder never
ends it: that item gets an `error` and the rest goes on.

## Clean path

The window sends ids and nothing else. The main process refuses while a scan or another clean is
running, looks each id up in its own list, and for each item:

| Step | What happens | If it fails |
|---|---|---|
| Verify | `verifyItem` applies every safety rule again from the disk. It trusts only the item's path and rule | Nothing has changed; the reason is shown |
| Rename | To `.disk-cleaner-<id>` in the same parent | Something has the folder open; nothing is deleted |
| Delete | The renamed folder, read-only files included, links as links | The message says what is left and where, and the next scan lists it |

With the Recycle Bin on, the folder is verified and then sent to the bin under its own name, so it
can be put back. `freed` stays 0 until the bin is emptied.

Every step returns a result and never throws, so one stubborn folder does not stop the others.

## Demo

`npm run demo` swaps `scan` and `clean` for `createDemoWorld()` from `src/core/demo.js`, which has the
same shapes and touches no files. Everything after it, from the store to the window, is the real app.
