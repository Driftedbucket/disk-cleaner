// Runs one job, a scan or the cleaning of one folder, away from the window's process and its event
// loop. Started by scan-runner.js; the messages between them are listed there.
const { parentPort, workerData } = require('worker_threads');
const { createCleaner } = require('../core/cleaner');

const { job, options, modules } = workerData;
const send = (type, data) => parentPort.postMessage({ type, data });

const jobs = {
  scan({ scan }) {
    const stop = new AbortController();
    parentPort.on('message', ({ type }) => { if (type === 'stop') stop.abort(); });
    return scan({
      ...options, env: process.env, platform: process.platform, now: Date.now(), signal: stop.signal,
      onItem: (item) => send('item', item),
      onProgress: (progress) => send('progress', progress),
    });
  },

  clean({ verifyItem, measure }) {
    const { item, toTrash, roots, ignore, home } = options;
    const verify = (it) => verifyItem(it, { roots, ignore, home, env: process.env, platform: process.platform });
    return createCleaner({ verify, measure, trash: askForTrash }).clean(item, { toTrash });
  },
};

// Only the main process can reach the bin.
function askForTrash() {
  return new Promise((resolve, reject) => {
    parentPort.once('message', ({ type, error }) => {
      if (type === 'trashed') resolve();
      else reject(new Error(error));
    });
    send('trash');
  });
}

async function run() {
  const core = job === 'scan'
    ? { scan: require(modules.scan).scan }
    : { verifyItem: require(modules.verify).verifyItem, measure: require(modules.measure).measure };
  // Electron makes fs treat every .asar file as a folder. A node_modules with Electron in it would
  // be measured wrongly and could never be deleted. This comes after the requires above, which
  // read from inside our own app.asar.
  process.noAsar = true;
  return jobs[job](core);
}

run().then(
  (result) => send('done', result),
  (err) => send('failed', { name: err.name, message: err.message }),
).finally(() => parentPort.close());
