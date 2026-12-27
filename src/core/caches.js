const fsp = require('fs/promises');
const path = require('path');
const { contains, isMisread, isRealFolder, keyOf, overlaps, realOrSame } = require('./paths');
const { LEFTOVER, LEFTOVER_RESTORE } = require('./rules');

// The shared caches of developer tools: where each tool keeps one, and what must lie inside before
// it is believed. The second matters most for places named by an environment variable, which could
// point anywhere: there, one stranger among the contents is enough to leave the folder alone.
//
// Listed as deep as needed to spare what lies beside the cache: settings, sign-ins, installed
// programs. Hence npm's _cacache and not all of npm-cache, and Dart's hosted and not .pub-cache with
// its activated tools, and Poetry's downloads but not its virtual environments.

const any = (pattern) => (list) => list.some((name) => pattern.test(name));
const only = (pattern) => (list) => list.length > 0 && list.every((name) => pattern.test(name));
const both = (...tests) => (list) => tests.every((test) => test(list));

const AGAIN = 'the tool downloads it again when needed';

const CACHES = [
  {
    id: 'npm-cache', tool: 'npm', inside: any(/^(content-v2|index-v5)$/),
    at: ({ join, env, local, home, windows }) => [join(env('npm_config_cache'), '_cacache'), join(windows ? join(local, 'npm-cache') : join(home, '.npm'), '_cacache')],
  },
  {
    id: 'yarn-cache', tool: 'yarn', inside: only(/^v\d+$|^\.tmp$|^npm-.+-[0-9a-f]{40}|-(npm|patch|https|virtual)-.+\.zip$/),
    at: ({ join, env, local, caches, home, mac, windows }) => [
      env('YARN_CACHE_FOLDER'),
      windows ? join(local, 'Yarn', 'Cache') : join(caches, mac ? 'Yarn' : 'yarn'),
      windows ? join(local, 'Yarn', 'Berry', 'cache') : join(home, '.yarn', 'berry', 'cache'),
    ],
  },
  {
    id: 'pnpm-store', tool: 'pnpm', name: 'pnpm store', inside: only(/^v\d+$/),
    caution: 'Files still linked into projects free nothing, and a project using a global virtual store needs pnpm install again.',
    at: ({ join, env, local, home, mac, windows, data }) => [
      env('npm_config_store_dir'),
      windows ? join(local, 'pnpm', 'store') : mac ? join(home, 'Library', 'pnpm', 'store') : join(data, 'pnpm', 'store'),
      join(home, '.pnpm-store'),
    ],
  },
  {
    id: 'pnpm-cache', tool: 'pnpm', inside: both(any(/^metadata/), only(/^(metadata|dlx)[\w.-]*$|\.jsonl?$/)),
    at: ({ join, env, local, caches, windows }) => [env('npm_config_cache_dir'), windows ? join(local, 'pnpm-cache') : join(caches, 'pnpm')],
  },
  {
    id: 'bun-cache', tool: 'bun', inside: both(any(/@@@\d+$|\.npm$/), only(/@@@\d+$|\.npm$|.@\d|^@[\w.-]+$|^\./)),
    at: ({ join, env, home }) => [env('BUN_INSTALL_CACHE_DIR'), join(env('BUN_INSTALL'), 'install', 'cache'), join(home, '.bun', 'install', 'cache')],
  },
  {
    id: 'pip-cache', tool: 'pip', inside: only(/^(http|http-v2|wheels|selfcheck|selfcheck\.json|CACHEDIR\.TAG)$/),
    at: ({ join, env, local, caches, windows }) => [env('PIP_CACHE_DIR'), windows ? join(local, 'pip', 'Cache') : join(caches, 'pip')],
  },
  {
    id: 'uv-cache', tool: 'uv', inside: both(any(/^CACHEDIR\.TAG$/), any(/-v\d+$/)),
    at: ({ join, env, local, xdgCache, windows }) => [env('UV_CACHE_DIR'), windows ? join(local, 'uv', 'cache') : join(xdgCache, 'uv')],
  },
  {
    id: 'poetry-cache', tool: 'Poetry', inside: only(/^repositories$/),
    at: (place) => poetry(place).map((dir) => place.join(dir, 'cache')),
  },
  {
    id: 'poetry-artifacts', tool: 'Poetry', name: 'Poetry downloads', inside: only(/^[0-9a-f]{2}$/),
    at: (place) => poetry(place).map((dir) => place.join(dir, 'artifacts')),
  },
  {
    id: 'gradle-caches', tool: 'Gradle', inside: any(/^(modules|jars|transforms|build-cache)-\d+$/),
    at: ({ join, env, home }) => [join(env('GRADLE_USER_HOME'), 'caches'), join(home, '.gradle', 'caches')],
  },
  {
    id: 'gradle-dists', tool: 'Gradle', name: 'Gradle versions', inside: only(/^gradle-\d.*-(bin|all)$|^CACHEDIR\.TAG$/),
    at: ({ join, env, home }) => [join(env('GRADLE_USER_HOME'), 'wrapper', 'dists'), join(home, '.gradle', 'wrapper', 'dists')],
  },
  {
    id: 'maven-repository', tool: 'Maven', name: 'Maven repository', inside: any(/^(org|com|io)$/),
    caution: 'Anything put here with mvn install, and in no online repository, has to be built again from its own project.',
    at: ({ join, home }) => [join(home, '.m2', 'repository')],
  },
  {
    id: 'nuget-packages', tool: 'NuGet', name: 'NuGet packages',
    // Folders named after packages prove nothing; the mark is two levels down.
    inside: async (list, { dir, look, join }) => {
      const sample = list.filter((name) => !name.startsWith('.')).slice(0, 8);
      for (const name of sample) {
        const [version] = await look(join(dir, name)) || [];
        if (!version || !(await look(join(dir, name, version)) || []).includes('.nupkg.metadata')) return false;
      }
      const versions = await Promise.all(list.filter((name) => !name.startsWith('.')).map((name) => look(join(dir, name))));
      return sample.length > 0 && versions.every((names) => names?.every((name) => /^\d+\.\d/.test(name)));
    },
    at: ({ join, env, home }) => [env('NUGET_PACKAGES'), join(home, '.nuget', 'packages')],
  },
  {
    id: 'nuget-http', tool: 'NuGet', name: 'NuGet HTTP cache', inside: only(/^[0-9a-f]{40}\$/),
    at: ({ join, env, local, data, windows }) => [
      env('NUGET_HTTP_CACHE_PATH'), join(windows ? local : data, 'NuGet', 'v3-cache'), join(windows ? local : data, 'NuGet', 'http-cache'),
    ],
  },
  {
    id: 'cargo-registry', tool: 'Cargo', name: 'Cargo registry', inside: both(any(/^(cache|index|src)$/), only(/^(cache|index|src|CACHEDIR\.TAG)$/)),
    at: ({ join, env, home }) => [join(env('CARGO_HOME'), 'registry'), join(home, '.cargo', 'registry')],
  },
  {
    id: 'go-build', tool: 'Go', name: 'Go build cache', inside: only(/^([0-9a-f]{2}|README|trim\.txt|testexpire\.txt|fuzz|log\.txt)$/),
    how: 'the next go build makes it again', download: false,
    at: ({ join, env, local, caches, windows }) => [env('GOCACHE'), join(windows ? local : caches, 'go-build')],
  },
  {
    id: 'go-mod', tool: 'Go', name: 'Go module cache',
    inside: async (list, { dir, look, join }) => list.includes('cache') && list.every((name) => name === 'cache' || name.includes('.'))
      && (await look(join(dir, 'cache')) || []).includes('download'),
    at: ({ join, env, home, delimiter }) => [
      env('GOMODCACHE'), join((env('GOPATH') || '').split(delimiter)[0], 'pkg', 'mod'), join(home, 'go', 'pkg', 'mod'),
    ],
  },
  {
    id: 'composer-cache', tool: 'Composer', inside: both(any(/^(files|repo)$/), only(/^(files|repo|vcs|\.htaccess)$/)),
    at: ({ join, env, local, caches, windows }) => [
      env('COMPOSER_CACHE_DIR'), join(env('COMPOSER_HOME'), 'cache'), join(windows ? local : caches, windows ? 'Composer' : 'composer'),
    ],
  },
  {
    id: 'electron-cache', tool: 'Electron', inside: only(/^[0-9a-f]{64}$|^electron-v.+\.zip$|^SHASUMS256/),
    at: ({ join, env, local, caches, windows }) => [env('electron_config_cache'), windows ? join(local, 'electron', 'Cache') : join(caches, 'electron')],
  },
  {
    id: 'electron-builder-cache', tool: 'electron-builder', inside: both(
      any(/^(nsis|winCodeSign|appimage|fpm|wine|dmg|snap)(-|$)/i),
      only(/^(downloads|(nsis|winCodeSign|win-codesign|appimage|fpm|wine|dmg|snap|squirrel|wix|zstd|7zip|linux-tools)([-@.].*)?)$/i),
    ),
    at: ({ join, env, local, caches, windows }) => [
      env('ELECTRON_BUILDER_CACHE'), windows ? join(local, 'electron-builder', 'Cache') : join(caches, 'electron-builder'),
    ],
  },
  {
    id: 'playwright-browsers', tool: 'Playwright', name: 'Playwright browsers', inside: only(/^(chromium|firefox|webkit|ffmpeg|winldd|android)[\w-]*-\d+$|^\.links$|^__dirlock$/),
    how: 'npx playwright install', at: ({ join, env, local, caches, windows }) => [env('PLAYWRIGHT_BROWSERS_PATH'), join(windows ? local : caches, 'ms-playwright')],
  },
  {
    id: 'cypress-cache', tool: 'Cypress', inside: only(/^\d+\.\d+\.\d+/), how: 'npx cypress install',
    at: ({ join, env, local, caches, windows }) => [env('CYPRESS_CACHE_FOLDER'), windows ? join(local, 'Cypress', 'Cache') : join(caches, 'Cypress')],
  },
  {
    id: 'puppeteer-browsers', tool: 'Puppeteer', name: 'Puppeteer browsers', inside: only(/^(chrome|chromium|chromedriver|chrome-headless-shell|firefox)$/),
    how: 'npx puppeteer browsers install', at: ({ join, env, home }) => [env('PUPPETEER_CACHE_DIR'), join(home, '.cache', 'puppeteer')],
  },
  {
    id: 'node-gyp', tool: 'node-gyp', name: 'node-gyp headers', inside: only(/^\d+\.\d+\.\d+/),
    at: ({ join, env, local, caches, windows }) => [env('npm_config_devdir'), windows ? join(local, 'node-gyp', 'Cache') : join(caches, 'node-gyp')],
  },
  {
    id: 'pub-cache', tool: 'Dart', name: 'Dart packages', inside: any(/^(pub\.dev|pub\.dartlang\.org)$/),
    at: ({ join, env, local, home, windows }) => [join(env('PUB_CACHE'), 'hosted'), windows ? join(local, 'Pub', 'Cache', 'hosted') : join(home, '.pub-cache', 'hosted')],
  },
  {
    id: 'cocoapods-cache', tool: 'CocoaPods', inside: both(any(/^Pods$/), only(/^(Pods|Git|VERSION|search_index\.json)$/)),
    at: ({ join, env, home, mac }) => [env('CP_CACHE_DIR'), mac ? join(home, 'Library', 'Caches', 'CocoaPods') : null],
  },
];

function poetry({ join, env, local, caches, windows }) {
  return [env('POETRY_CACHE_DIR'), windows ? join(local, 'pypoetry', 'Cache') : join(caches, 'pypoetry')];
}

// Where each cache may be on this machine. Nothing is read from the disk.
function cacheLocations({ home, env = {}, platform = process.platform }) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const windows = platform === 'win32';
  const mac = platform === 'darwin';
  // process.env forgives case on Windows, but a copy of it sent to a worker does not.
  const names = new Map(Object.entries(env).map(([k, v]) => [windows ? k.toUpperCase() : k, v]));
  // npm passes its settings on in either case.
  const lookup = (name) => names.get(windows ? name.toUpperCase() : name) || (name.startsWith('npm_') ? names.get(name.toUpperCase()) : undefined);
  const absolute = (p) => (p && paths.isAbsolute(p) ? paths.normalize(p) : null);
  const join = (base, ...rest) => (base ? paths.join(base, ...rest) : null);
  const fromEnv = (name) => (name === 'GOPATH' ? lookup(name) : absolute(lookup(name)));

  const xdgCache = fromEnv('XDG_CACHE_HOME') || join(home, '.cache');
  const place = {
    home, windows, mac, join, xdgCache,
    env: fromEnv,
    delimiter: paths.delimiter,
    local: fromEnv('LOCALAPPDATA') || join(home, 'AppData', 'Local'),
    caches: mac ? join(home, 'Library', 'Caches') : xdgCache,
    data: fromEnv('XDG_DATA_HOME') || join(home, '.local', 'share'),
  };
  return CACHES.flatMap((cache) => [...new Set(cache.at(place).map(absolute).filter(Boolean))].map((dir) => ({ cache, dir })));
}

// Folders that hold far more than any cache. The checks on what lies inside should already keep
// them out; this holds even if one of those is wrong.
function protectedFolders({ home, platform }) {
  const inHome = [
    'AppData', 'AppData/Local', 'AppData/LocalLow', 'AppData/Roaming', 'Library', 'Library/Caches', 'Library/Application Support',
    '.cache', '.config', '.local', '.local/share', 'Desktop', 'Documents', 'Downloads', 'Music', 'Pictures', 'Videos', 'Movies',
    'OneDrive', 'OneDrive/Desktop', 'OneDrive/Documents', 'OneDrive/Pictures',
  ];
  return new Set(inHome.map((p) => keyOf(path.join(home, p), platform)));
}

async function look(dir) {
  try {
    return await fsp.readdir(dir);
  } catch {
    return null;
  }
}

// The caches that exist here and look like what they should be.
// -> [{ path, rule, name, tool, restore, caution }], by real path
async function findCaches({ home, env = process.env, platform = process.platform, roots = [], ignore = [] }) {
  const realHome = await realOrSame(home);
  const [realRoots, realIgnored] = await Promise.all([roots, ignore].map((list) => Promise.all(list.map(realOrSame))));
  const guarded = protectedFolders({ home: realHome, platform });

  const safe = (dir) => dir !== path.dirname(dir)
    && !isMisread(dir, platform)
    && !guarded.has(keyOf(dir, platform))
    && ![realHome, ...realRoots].some((kept) => contains(dir, kept, platform))
    && !realIgnored.some((ignored) => overlaps(dir, ignored, platform));

  async function inspect({ cache, dir }) {
    if (!await isRealFolder(dir)) return [];
    const real = await fsp.realpath(dir).catch(() => null);
    const names = real && await look(real);
    if (!names || !safe(real) || names.includes('.git') || !await cache.inside(names, { dir: real, look, join: path.join })) return [];
    const { id, tool, name = `${tool} cache`, how = AGAIN, download = true, caution = null } = cache;
    return [{ path: real, rule: id, name, tool, restore: { how, download }, caution }];
  }

  // What an interrupted clean of a cache left in its place.
  async function leftoversIn(parent) {
    const real = await fsp.realpath(parent).catch(() => null);
    const names = real && await look(real) || [];
    const paths = names.filter((name) => LEFTOVER.test(name)).map((name) => path.join(real, name));
    const folders = await Promise.all(paths.map((full) => isRealFolder(full)));
    return paths.filter((full, i) => folders[i] && safe(full)).map(leftoverAt);
  }

  const locations = cacheLocations({ home: realHome, env, platform });
  const parents = [...new Set(locations.map(({ dir }) => path.dirname(dir)))];
  const found = (await Promise.all([...locations.map(inspect), ...parents.map(leftoversIn)])).flat();

  const byPath = new Map();
  for (const cache of found) if (!byPath.has(keyOf(cache.path, platform))) byPath.set(keyOf(cache.path, platform), cache);
  const unique = [...byPath.values()];
  return unique.filter((a) => !unique.some((b) => a !== b && contains(b.path, a.path, platform)));
}

const leftoverAt = (full) => ({
  path: full, rule: 'leftover', name: path.basename(full), tool: 'disk-cleaner', caution: null, restore: LEFTOVER_RESTORE,
});

module.exports = { CACHES, cacheLocations, findCaches };
