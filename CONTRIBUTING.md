# Contributing

## Who owns what

disk-cleaner is split into Core (finding and measuring folders), Platform (the Electron app around the
scanner, and all deleting), Frontend (the window) and Release (CI, installers, docs).
[docs/CONTRACT.md](docs/CONTRACT.md) lists the paths each part owns and the shapes they share. Stay
inside your paths. If a shared shape has to change, change the contract in its own commit and tell
the others.

## Run and test

```sh
npm ci          # once
npm start       # the app, scanning your real folders
npm run demo    # the app with a pretend machine
npm test        # node --test, no network needed
```

Needs Node.js 22 or newer and git. Tests that touch files work in their own `fs.mkdtemp` folder,
never in a real project or cache. Some make real git repositories, so git needs `user.name`,
`user.email` and ideally `init.defaultBranch` set; CI sets all three.

## Safety comes first

The safety rules in [docs/CONTRACT.md](docs/CONTRACT.md) outrank every feature. A pull request that
breaks one is not merged, however useful it is. When unsure, do not list the folder: a missed cache
costs some space, a wrong one costs someone's work.

## Add a rule

Rules for folders in projects are in `src/core/rules.js`; shared caches in the home folder are in
`src/core/caches.js`. Before adding one, have an answer to each of these:

1. **Which tool makes the folder, and is everything in it made by that tool?** If people also put
   their own files there, it does not qualify.
2. **What command brings it back?** It goes in `restore`, with `download: true` when it needs the
   network. If nothing brings it back exactly, it does not qualify. Login tokens, databases and
   settings are not caches, even in a folder called `cache`.
3. **What evidence beside it proves what it is?** For `node_modules` it is `package.json`. The more
   ordinary the name, the stronger the evidence has to be: `build` and `dist` mean something else in
   every other project. A name alone is never enough.
4. **For a shared cache: where does the tool's own documentation say it lives**, on each system? Link
   it in the pull request. List the cache folder itself, never a parent that also holds settings.

Then write tests for both sides: the folder is found with its evidence, and it is *not* found
without it, with a tracked file inside, or as a link. `verifyItem` must agree with the scan in each
case, because it decides at the moment of deleting. Last, add the rule to the changelog.

## Screenshots

The README picture comes from demo mode, never from a real scan, which would show your own folders:

```sh
DISK_CLEANER_SHOT_DELAY=10000 npx electron . --demo --screenshot=docs/attic.png
```

`DISK_CLEANER_SCRIPT` runs JavaScript in the page halfway through the delay.

## Icons

Edit `assets/logo.svg`, then run `npm run icons` and commit the images it writes. Check that the
16 px one still reads.

## Release

1. Set the version in `package.json` and `package-lock.json` (`npm version --no-git-tag-version`), and
   give the changelog an entry with the same number and the date.
2. Merge that, then push a tag such as `v1.0.1`. The release workflow tests, builds the installers and
   publishes them with that changelog entry.

## Commits

Small commits, each one working. Write the message in the imperative, in plain English, about what
the user gets rather than which file changed:

- Good: `Find Gradle build folders`
- Not: `update rules.js`

Explain the why in the body when it is not obvious.

## Branches and pull requests

1. Branch from `main`: `feat/...`, `fix/...`, `chore/...`, `docs/...`.
2. Open a pull request. CI runs the tests on Windows, macOS and Linux.
3. Merge with a merge commit, not squash, so the small commits stay in the history.
