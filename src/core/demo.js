// A pretend machine for `npm run demo`, screenshots and window tests. It touches no files.
// Shapes follow docs/CONTRACT.md.
const crypto = require('node:crypto');

const DAY = 86_400_000;
const MB = 1024 ** 2;
const GB = 1024 ** 3;
const HOME = 'C:\\Users\\you';
const NO_GIT = 'Not in a git repo, so check that nothing here was written by hand.';

const RULES = {
  node_modules: { kind: 'dependencies', tool: 'npm', how: 'npm install', download: true },
  '.venv': { kind: 'dependencies', tool: 'Python', how: 'pip install -r requirements.txt', download: true },
  vendor: { kind: 'dependencies', tool: 'Composer', how: 'composer install', download: true },
  '.next': { kind: 'build', tool: 'Next.js', how: 'next build', download: false },
  dist: { kind: 'build', tool: 'Vite', how: 'npm run build', download: false },
  target: { kind: 'build', tool: 'Maven', how: 'mvn package', download: false },
  build: { kind: 'build', tool: 'Gradle', how: 'gradle build', download: false },
  bin: { kind: 'build', tool: '.NET', how: 'dotnet build', download: false },
  coverage: { kind: 'build', tool: 'Jest', how: 'npm test -- --coverage', download: false },
  '.turbo': { kind: 'cache', tool: 'Turborepo', how: 'the next build makes it again', download: false },
  __pycache__: { kind: 'cache', tool: 'Python', how: 'the next run makes it again', download: false },
};

// project, folder under home, folder name, megabytes, files, days since the project was worked on
const PROJECTS = [
  ['storefront', 'code', 'node_modules', 1480, 71_204, 128],
  ['storefront', 'code', '.next', 912, 4_310, 128],
  ['ride-share', 'code', 'node_modules', 1130, 58_911, 2],
  ['ride-share', 'code', '.turbo', 388, 1_204, 2],
  ['weather-ml', 'code', '.venv', 2210, 38_120, 214],
  ['food-market', 'projects', 'node_modules', 864, 46_020, 47],
  ['food-market', 'projects', 'dist', 74, 212, 47],
  ['ledger', 'source\\repos', 'target', 540, 2_860, 9],
  ['bank-kiosk', 'source\\repos', 'bin', 296, 1_120, 391, { caution: NO_GIT }],
  ['photo-booth', 'projects', 'node_modules', 702, 39_411, 402],
  ['photo-booth', 'projects', 'build', 341, 1_904, 402, { caution: NO_GIT }],
  ['portfolio', 'code', 'node_modules', 418, 24_300, 0.4],
  ['portfolio', 'code', 'dist', 18, 96, 0.4],
  ['chat-app', 'code', 'node_modules', 633, 35_870, 76],
  ['task-crud', 'projects', 'vendor', 187, 9_480, 163],
  ['task-crud', 'projects', 'node_modules', 226, 13_050, 163],
  ['android-notes', 'code', 'build', 820, 6_110, 88, { busy: true }],
  ['thesis-scripts', 'OneDrive\\Documents', '.venv', 610, 12_400, 34],
  ['thesis-scripts', 'OneDrive\\Documents', '__pycache__', 6, 88, 34],
  ['mini-compiler', 'code', 'target', 122, 903, 5],
  ['mini-compiler', 'code', 'coverage', 9, 310, 5],
  ['hackathon-2024', 'projects', 'node_modules', 958, 51_730, 733],
  ['recipe-box', 'code', 'node_modules', 274, 17_009, 57],
  ['recipe-box', 'code', 'dist', 11, 40, 57],
];

// name, path under home, tool, megabytes, files, days, how to get it back
const CACHES = [
  ['npm cache', 'AppData\\Local\\npm-cache', 'npm', 1890, 22_412, 1, 'npm fills it again as it installs'],
  ['Gradle cache', '.gradle\\caches', 'Gradle', 2650, 18_022, 88, 'the next Gradle build fills it again'],
  ['pip cache', 'AppData\\Local\\pip\\Cache', 'pip', 720, 3_120, 34, 'pip fills it again as it installs'],
  ['Maven repository', '.m2\\repository', 'Maven', 1240, 15_230, 9, 'the next Maven build fills it again',
    { caution: 'Anything put here with mvn install has to be built again.' }],
  ['Cypress binaries', 'AppData\\Local\\Cypress\\Cache', 'Cypress', 690, 1_822, 211, 'npx cypress install'],
  ['Playwright browsers', 'AppData\\Local\\ms-playwright', 'Playwright', 1010, 2_301, 76, 'npx playwright install'],
  ['Electron downloads', 'AppData\\Local\\electron\\Cache', 'Electron', 455, 8, 1, 'the next install fetches it again'],
];

const idOf = (path) => crypto.createHash('sha1').update(path).digest('hex').slice(0, 12);

function demoItems(now = Date.now(), oldDays = 30) {
  const make = (days, fields, { busy, ...extra } = {}) => {
    const lastUsed = now - days * DAY;
    return { id: idOf(fields.path), ...fields, lastUsed, old: now - lastUsed > oldDays * DAY,
      caution: null, status: 'ready', error: null, ...extra };
  };
  return [
    ...PROJECTS.map(([project, folder, name, mb, files, days, extra]) => {
      const root = `${HOME}\\${folder}\\${project}`;
      const { kind, tool, how, download } = RULES[name];
      return make(days, { path: `${root}\\${name}`, name, kind, rule: name, tool, scope: 'project', project: { name: project, root },
        bytes: mb * MB, files, restore: { how, download } }, extra);
    }),
    ...CACHES.map(([name, folder, tool, mb, files, days, how, extra]) => make(days, {
      path: `${HOME}\\${folder}`, name, kind: 'cache', rule: name.toLowerCase().replace(/ /g, '-'), tool, scope: 'global', project: null,
      bytes: mb * MB, files, restore: { how, download: true } }, extra)),
  ];
}

const BUSY = new Set(PROJECTS.filter((p) => p[6] && p[6].busy)
  .map(([project, folder, name]) => idOf(`${HOME}\\${folder}\\${project}\\${name}`)));

const aborted = () => Object.assign(new Error('The scan was stopped.'), { name: 'AbortError' });

// `pace` 1 takes about five seconds to scan, slow enough to watch the boxes arrive. Tests use 0.
function createDemoWorld({ now = Date.now, pace = 1 } = {}) {
  const born = now();
  const gone = new Set();
  const total = 476 * GB;
  let free = 38.6 * GB;

  function wait(ms, signal) {
    if (signal && signal.aborted) return Promise.reject(aborted());
    return new Promise((resolve, reject) => {
      const stop = () => { clearTimeout(timer); reject(aborted()); };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', stop);
        resolve();
      }, ms * pace);
      if (signal) signal.addEventListener('abort', stop, { once: true });
    });
  }

  return {
    home: HOME,
    platform: 'win32',
    roots: ['code', 'projects', 'source\\repos', 'OneDrive\\Documents'].map((folder) => `${HOME}\\${folder}`),
    disk: () => ({ free, total }),

    async scan({ ignore = [], oldDays = 30, signal, onItem = () => {}, onProgress = () => {} } = {}) {
      const hidden = new Set(ignore.map((p) => p.toLowerCase()));
      // Ids are hashes, so this is as good as shuffled: a walk does not meet folders by size.
      const items = demoItems(born, oldDays)
        .filter((i) => !gone.has(i.id) && !hidden.has(i.path.toLowerCase()))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      let folders = 0;
      for (const [n, item] of items.entries()) {
        await wait(35, signal);
        folders += 90 + ((n * 137) % 160);
        onItem({ ...item, bytes: null, files: null, status: 'measuring' });
        onProgress({ folders, current: item.path, phase: 'finding', done: 0, total: n + 1 });
      }
      for (const [n, item] of items.entries()) {
        onProgress({ folders, current: item.path, phase: 'measuring', done: n, total: items.length });
        await wait(50 + Math.min(180, item.files / 350), signal); // more files, more time
        onItem({ ...item });
      }
      onProgress({ folders, current: null, phase: 'measuring', done: items.length, total: items.length });
      return items.map((i) => ({ ...i })).sort((a, b) => b.bytes - a.bytes);
    },

    async clean(item, { toTrash = false } = {}) {
      await wait(500 + Math.min(900, (item.files || 0) / 60));
      if (gone.has(item.id)) return { ok: false, message: 'It is already gone.', freed: 0 };
      if (BUSY.has(item.id)) return { ok: false, message: 'A program has it open. Close it and try again.', freed: 0 };
      gone.add(item.id);
      if (toTrash) return { ok: true, message: 'Moved to the Recycle Bin.', freed: 0 };
      free += item.bytes;
      return { ok: true, message: 'Deleted.', freed: item.bytes };
    },
  };
}

module.exports = { createDemoWorld, demoItems, HOME, DAY };
