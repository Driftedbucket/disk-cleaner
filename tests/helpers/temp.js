const fs = require('fs');
const os = require('os');
const path = require('path');

// A folder of the test's own, by its real path: macOS hands out temp folders behind a link.
function tempDir(t, name = 'test') {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `disk-cleaner-${name}-`)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

// write(dir, { 'a/b.js': 'text' })
function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

module.exports = { tempDir, write };
