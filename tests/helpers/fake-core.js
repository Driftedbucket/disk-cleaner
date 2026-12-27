// Stands in for Core's scan, verify and measure inside a real worker thread. The first root says
// how the scan behaves; the item's rule says what the check answers.
const fs = require('fs');

const item = (n) => ({ id: `id${n}`, name: `item ${n}`, bytes: n, status: 'ready' });

const scans = {
  async normal({ onItem, onProgress, ...rest }) {
    onProgress({ folders: 1, current: '/x', phase: 'measuring', done: 0, total: 2 });
    onItem({ ...item(1), status: 'measuring', bytes: null });
    onItem(item(1));
    return [item(1), { ...item(2), got: { roots: rest.roots, home: rest.home, ignore: rest.ignore, oldDays: rest.oldDays, platform: rest.platform, env: Object.keys(rest.env).some((name) => name.toUpperCase() === 'PATH') } }];
  },
  slow: ({ signal, onItem }) => new Promise((resolve, reject) => {
    onItem(item(1));
    signal.addEventListener('abort', () => reject(signal.reason));
    setInterval(() => {}, 1000);
  }),
  deaf({ onItem }) {
    onItem(item(1));
    return new Promise(() => { setInterval(() => {}, 1000); });
  },
  async throws() { throw new Error('no such luck'); },
  crash: () => new Promise(() => { setTimeout(() => { throw new Error('unexpected'); }, 5); }),
  exit: () => process.exit(0),
};

module.exports = {
  scan: (options) => scans[options.roots[0]](options),
  async verifyItem(it, { roots }) {
    if (it.rule === 'crash') process.exit(1);
    return it.rule === 'bad' ? { ok: false, reason: `Not in ${roots}.` } : { ok: true };
  },
  measure: async (folder) => ({ bytes: 0, files: fs.readdirSync(folder).length }),
};
