const test = require('node:test');
const assert = require('node:assert');
const { createOpener } = require('../src/main/open');

test('opens a folder, or says why not', async () => {
  const folderExists = () => true;
  assert.equal((await createOpener({ openPath: async () => '', folderExists })('/a')).ok, true);
  assert.deepEqual(await createOpener({ openPath: async () => 'Access denied', folderExists })('/a'),
    { ok: false, message: 'Could not open the folder: Access denied' });
});

test('never opens a file, which would run it', async () => {
  const opened = [];
  const result = await createOpener({ openPath: async (p) => opened.push(p) })(__filename);
  assert.equal(result.ok, false);
  assert.deepEqual(opened, []);
});
