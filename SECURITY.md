# Security

disk-cleaner deletes folders, so a bug here can cost someone their work. These rules come before every
feature. [docs/CONTRACT.md](docs/CONTRACT.md) has the exact wording the code is held to.

## What it does with your files

- **The scan only reads.** It lists folders, reads sizes and dates, and asks git which files are
  tracked. It changes nothing.
- **Only what can be rebuilt is listed.** A name and evidence beside it, never a name alone.
- **Your work is ruled out.** Project folders with a file tracked by git, or with a git repo anywhere
  inside, are not listed.
- **Links are never followed.** Deleting a folder removes a link inside it, never what it points at.
- **Everything is checked again at the moment of deleting.** The path must be inside one of your
  chosen folders or be a known cache location, and every rule above must still hold.
- **All or nothing.** The folder is renamed first, and only a renamed folder is deleted. If the
  rename fails, nothing is deleted.
- **Only when you press the button, and confirm.** There is no schedule and no automatic cleaning.
- **The window cannot choose a path.** It names items by id, and the main process looks them up in its
  own list.
- **The window is locked down.** It runs sandboxed, without Node, under a content policy that allows
  only the app's own files. It cannot navigate away, and the main process answers no other page.
- **Nothing leaves your machine.** No telemetry, no accounts, no update checks. Settings are kept in
  `settings.json` in the app's user-data folder.

## git runs with care

A repo's own config can name programs for git to run. git is started through `execFile`, never a
shell, with `core.fsmonitor` pinned off, `GIT_OPTIONAL_LOCKS=0` so it never takes a lock, and without
inherited `GIT_DIR`-style variables that would point it at another repo.

## What it does not protect against

Deleting is permanent unless the Recycle Bin is turned on. Another program running as you can change
the disk between the check and the delete. And a build folder outside git carries a warning because
nothing can prove that every file in it was made by a tool: look before deleting one.

## Reporting a problem

A folder that was listed or deleted against these rules counts as a security problem.

Report it privately through
[GitHub's security advisories](https://github.com/Driftedbucket/disk-cleaner/security/advisories/new),
not in a public issue. Say what you did, what happened and which version you used. You will get a
reply within a week.
