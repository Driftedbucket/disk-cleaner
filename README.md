<p align="center"><img src="assets/logo.svg" width="128" alt="disk-cleaner logo: a ghost peeking out of a dusty cardboard box"></p>

# disk-cleaner

A desktop app that finds old `node_modules`, build folders and caches, and shows how much space each
would free. Pick the ones you are done with and it deletes them. Everything it lists can be made
again by the tool that made it.

Your disk is a haunted attic, and every folder in it is a dusty box.

![The attic, with the folders found and the space each would free](docs/attic.png)

It is the fourth sibling of [agent-peek](https://github.com/Driftedbucket/agent-peek), the aquarium
for Claude Code sessions, [port-peek](https://github.com/Driftedbucket/port-peek), the harbour of
listening ports, and [repo-radar](https://github.com/Driftedbucket/repo-radar), the radar of git
repos with work waiting.

## Run from source

Needs Node.js 22 or newer, and git on your `PATH`.

```sh
git clone https://github.com/Driftedbucket/disk-cleaner.git
cd disk-cleaner
npm install
npm start        # your real folders
npm run demo     # a pretend machine; nothing real is touched
npm test         # works in temp folders only
npm run dist     # installer for your system, in dist/
```

## Install

There is no release yet. Once one is published, the installers will be on the
[releases page](https://github.com/Driftedbucket/disk-cleaner/releases):

| System | File | First start |
|---|---|---|
| Windows | `disk-cleaner-…-win-x64.exe` | SmartScreen warns about an unknown publisher: **More info**, then **Run anyway** |
| macOS | `disk-cleaner-…-mac-arm64.dmg` (Apple silicon) or `-mac-x64.dmg` (Intel) | Blocked at first: allow it in **System Settings > Privacy & Security** |
| Linux | `disk-cleaner-…-linux-x86_64.AppImage` | `chmod +x` the file |

The installers are not signed, which is why systems warn. The window has only been used on Windows;
on macOS and Linux the scanning and deleting are covered by automated tests.

## What it does

- **Finds three kinds of folder.** Installed dependencies such as `node_modules`, build output, and
  caches: the ones inside projects, and the shared ones tools like npm keep in your home folder.
- **Shows what each would free.** Largest first, measured as the space you would really get back.
- **Says what is old.** A project's folder is as old as your last work on the *project*, so
  `node_modules` in something you edited today is not old, whenever it was installed. Old means over
  30 days; you choose the number, from 1 to 3650.
- **Says how to get it back.** Each item names what rebuilds it, such as `npm install`, and whether
  that needs a download.
- **Deletes what you pick**, after asking. Or opens the folder, or ignores it from then on.
- **Lets you choose where to look.** By default it looks in the usual places that exist on your
  machine: `~/source/repos`, `~/code`, `~/projects`, `~/dev`, `~/Documents` and
  `~/OneDrive/Documents`.
- **Lives in the tray.** Close the window and the tray still shows how much could be freed. Nothing
  can be deleted from there. **Quit** in its menu ends the app.

It scans when it starts, when you ask, and when you change the folders. There is no timer, because
walking a disk is not free.

## Is it safe?

**What is listed.** A folder needs two things: a name a rule knows, and evidence that it is what the
name says. `node_modules` is listed only with a `package.json` beside it. For the shared caches, only
the known places in your home folder count.

**What is never listed:**

- A project folder with any file tracked by git.
- A project folder with another git repo anywhere inside it.
- Links: symlinks and Windows junctions. They are never followed either.

**What carries a warning.** A build folder outside git, or one git could not be asked about, says so.
Nothing but its name and the files beside it shows that a tool made it, so look inside before you
delete it. Build folders holding installers, databases, `.env` files or uploads carry one too. **Select
all old** passes over everything with a warning.

**What deleting does:**

1. It checks everything above again, straight from the disk.
2. It renames the folder beside itself, to `.disk-cleaner-` and an id. If a program has a file in it
   open, this can fail; then nothing has been deleted.
3. It deletes the renamed folder. A link inside goes; what it points at stays.

**Deleting is permanent by default.** Turn on the Recycle Bin (Trash on macOS and Linux) in the
settings to be able to put folders back. Space in the bin is not free until you empty it.

A folder in OneDrive is a synced folder: deleting it here deletes it from OneDrive too, as deleting it
in Explorer would.

## Why does Explorer show another size?

disk-cleaner counts what deleting would free, not what the files add up to.

- **Hard links.** pnpm keeps one copy of a file in its store and links it into each project. Deleting
  one project's `node_modules` frees nothing for a file that is still in the store, so it counts as
  nothing. Explorer counts it in full, every time.
- **Cloud-only OneDrive files** take no space on your disk, so they count as nothing.
- **Size on disk.** Files fill whole blocks, so many small files take more than their sizes add up to.
  Compare with **Size on disk** in Explorer's Properties, not with **Size**.

## How it works

```mermaid
flowchart LR
  disk[("your folders<br/>and caches")]
  subgraph WORKER["Scan, in a worker thread"]
    discover["discover<br/>name and evidence"] --> git["git<br/>nothing tracked?"]
    git --> measure["measure<br/>space it would free"]
  end
  subgraph MAIN["Main process"]
    list["list of items"]
    verify["verify<br/>every rule again"] --> cleaner["cleaner<br/>rename, then delete"]
  end
  win["Window"]
  disk -. "reads only" .-> discover
  measure --> list
  list -- state --> win
  win -- "clean, by id" --> list
  list -- item --> verify
  cleaner --> disk
```

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The reasons behind the main
decisions, and the known gaps, are in [NOTES.md](NOTES.md).

## Trouble?

- **A folder will not go.** Something has it open: a dev server, an editor or a terminal. Close it and
  try again.
- **A folder is missing.** Check that it is inside one of the folders it looks in and not ignored.
  After that, it has a tracked file or a git repo inside, or no evidence beside it.
- **Something called `.disk-cleaner-…` is on the disk.** A clean was interrupted there. The next scan
  lists it, so you can finish the job.
- **It frees less than expected.** See [above](#why-does-explorer-show-another-size), and empty the
  Recycle Bin if you use it.

## Privacy

Nothing leaves your computer. The app has no accounts and no telemetry. See [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). The Barlow typeface is under the [SIL Open Font License](src/renderer/fonts/OFL.txt).
