# Changelog

## 1.0.0 (2026-12-27)

The first release.

- Finds `node_modules`, build folders and caches under your code folders, and the shared caches tools
  keep in your home folder.
- Lists a folder only when its name matches a rule and there is evidence of what it is. Folders with
  files tracked by git, folders holding another repo, and links are never listed.
- Shows the space each would really free: hard links kept alive elsewhere and cloud-only OneDrive
  files count as nothing.
- Marks what is old by when the project was last worked on: over 30 days, or 1 to 3650 in the
  settings.
- Says how to get each folder back, and whether that needs a download.
- Deletes the folders you pick, after asking and after checking every rule again. Permanent by
  default, with the Recycle Bin as an option.
- Opens a folder, ignores it from then on, and lets you choose where to look.
- A demo mode with a pretend machine.
