// Starts the worker threads. scan() and clean() have the shapes of Core's scan and the cleaner's
// clean, so the demo world can stand in for them.
//
// To the worker:   { type: 'stop' }, { type: 'trashed' }, { type: 'refused', error }
// From the worker: { type: 'item' | 'progress' | 'trash' | 'done' | 'failed', data }
const path = require('path');
const { Worker } = require('worker_threads');

const WORKER = path.join(__dirname, 'scan-worker.js');
const STOP_MS = 3000; // a scan stuck in one slow call is ended the hard way after this
const CORE = path.join(__dirname, '..', 'core');
const MODULES = { scan: path.join(CORE, 'scan.js'), verify: path.join(CORE, 'verify.js'), measure: path.join(CORE, 'measure.js') };

const aborted = () => Object.assign(new Error('The scan was stopped.'), { name: 'AbortError' });

// trash(folder) -> Promise, Electron's shell.trashItem.
function createRunner({ trash, modules = MODULES, workerFile = WORKER, stopMs = STOP_MS }) {
  const running = new Set();

  // Settles exactly once, whatever happens to the worker: an answer, a crash or a silent exit.
  function start(job, options, listeners) {
    const worker = new Worker(workerFile, { workerData: { job, options, modules } });
    running.add(worker);
    const result = new Promise((resolve, reject) => {
      worker.on('message', ({ type, data }) => {
        if (type === 'done') resolve(data);
        else if (type === 'failed') reject(Object.assign(new Error(data.message), { name: data.name }));
        else if (listeners[type]) listeners[type](data, worker);
      });
      worker.on('messageerror', reject);
      worker.on('error', reject);
      worker.on('exit', () => {
        running.delete(worker);
        reject(new Error('The worker ended without an answer.'));
      });
    });
    return { worker, result };
  }

  return {
    async scan({ signal, onItem, onProgress, ...options }) {
      if (signal && signal.aborted) throw aborted();
      const { worker, result } = start('scan', options, { item: onItem, progress: onProgress });
      let timer = null;
      const stop = () => {
        worker.postMessage({ type: 'stop' });
        timer = setTimeout(() => worker.terminate(), stopMs);
      };
      if (signal) signal.addEventListener('abort', stop, { once: true });
      try {
        return await result;
      } catch (err) {
        throw signal && signal.aborted ? aborted() : err;
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', stop);
      }
    },

    // Never throws, like the cleaner. The worker cannot name the folder to trash: it is always the
    // one it was started for.
    async clean(item, { toTrash, roots, ignore, home }) {
      const listeners = {
        async trash(_data, worker) {
          try {
            await trash(item.path);
            worker.postMessage({ type: 'trashed' });
          } catch (err) {
            worker.postMessage({ type: 'refused', error: err.message });
          }
        },
      };
      try {
        return await start('clean', { item, toTrash, roots, ignore, home }, listeners).result;
      } catch (err) {
        return { ok: false, freed: 0, message: `Cleaning ${item.name} broke off: ${err.message} Scan again to see what is left.` };
      }
    },

    close: () => Promise.all([...running].map((worker) => worker.terminate())),
  };
}

module.exports = { createRunner };
