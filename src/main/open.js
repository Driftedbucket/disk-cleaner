const fs = require('fs');

function isFolder(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// openPath(folder) -> Promise<string>, '' on success (Electron's shell.openPath). It runs a file it
// is given. The scan found a folder, but by the time of the click it may be gone, or something
// else, so it is checked again.
function createOpener({ openPath, folderExists = isFolder }) {
  return async (folder) => {
    if (!folderExists(folder)) return { ok: false, message: 'That folder is not there any more. Rescan to update the list.' };
    const problem = await openPath(folder);
    return problem ? { ok: false, message: `Could not open the folder: ${problem}` } : { ok: true, message: 'Opened the folder.' };
  };
}

module.exports = { createOpener };
