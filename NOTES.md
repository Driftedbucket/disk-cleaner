# Notes: decisions and why

- **Attic theme.** [agent-peek](https://github.com/Driftedbucket/agent-peek) is an aquarium, [port-peek](https://github.com/Driftedbucket/port-peek) a harbour and [repo-radar](https://github.com/Driftedbucket/repo-radar) a radar; disk-cleaner is an attic full of dusty boxes nobody has opened in months.
- **Stack.** Electron with plain HTML, CSS and JavaScript, no runtime dependencies, tests on Node's own runner. Same as the other three.
- **A name is never enough.** People keep real work in folders called `build` and `dist`. A folder needs a known name and evidence beside it, such as `package.json` beside `node_modules`.
- **git decides what is yours.** If any file in a folder is tracked, someone meant to keep it, whatever the folder is called. A git that is missing or fails counts as "not known", never as "not tracked", and the item says so.
- **A nested repo rules a folder out.** It can hold commits that exist nowhere else.
- **Links are never followed.** pnpm fills `node_modules` with links, and a junction can point at another project. A link inside a deleted folder is removed; its target is not touched.
- **OneDrive folders look like links on Windows.** They are reparse points too, and `Dirent.isSymbolicLink()` is true for them. Whatever a dirent calls a link is checked with `lstat` before it is skipped, or everything in OneDrive would be missing.
- **The window names items by id.** The main process looks the id up in its own list, so no path from the window can ever be deleted.
- **Everything is checked again before deleting.** Minutes can pass between a scan and a click. The second check trusts only the item's path and rule, and reads the rest from the disk.
- **Rename first, delete second.** Deleting a folder in place while a program uses it stops halfway and leaves a broken `node_modules`. A rename works whole or fails whole. An interrupted delete leaves a `.disk-cleaner-<id>` folder, which the next scan lists.
- **Permanent by default.** The point is to get space back, and a folder in the Recycle Bin still takes it. Everything listed can be rebuilt. The bin is there for anyone who prefers it, and then nothing counts as freed until it is emptied.
- **Size means space freed.** Allocated size, not file length, and a file with a hard link outside the folder counts as nothing. A big number that frees nothing is worse than a small honest one.
- **Age belongs to the project.** `node_modules` keeps the date it was installed, however busy the project is. So the newest file of the project itself decides, leaving out the folders that would be deleted, `.git`, and anything a tool rewrites by itself.
- **No timer.** Walking a disk is slow and keeps it busy. A scan runs at start, on request, and when the folders change.
- **Scans run in a worker thread.** The window stays smooth while hundreds of thousands of files are measured.
- **`AppData` and `Library` are skipped by the walk.** Programs keep their own `node_modules` there. Known caches inside them are looked up by name instead.

## Known gaps

- **Evidence is not proof.** A build folder outside git could hold something written by hand. It is listed with a warning, not hidden.
- **Age is a good guess.** The search through a project's files is bounded in depth and count, so a very deep edit can be missed. A checkout or a sync that touches files makes a project look recently used.
- **Shared stores are counted folder by folder.** If the pnpm store and every project linked to it are deleted together, more comes back than the list said, because each one alone frees nothing for a shared file.
- **A folder can change between the check and the rename.** The gap is short, but it is not zero.
- **A leftover is known by its name.** Any folder called `.disk-cleaner-` and twelve hex digits is listed as one.
- **Linux bind mounts from the same disk look like ordinary folders.** One inside a listed folder would be emptied with it.
- **Only git is checked.** Folders tracked by Mercurial or Subversion are not recognised as such.
- **Cleaning a cache slows the next install**, and rebuilding what is marked as a download needs the network.
- **The disk figure covers one drive**, the one holding the home folder. Code folders on another drive free space there.
- **The window has only been used on Windows.** On macOS and Linux the scanner and cleaner are covered by the CI tests, not by daily use.
