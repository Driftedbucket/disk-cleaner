const path = require('path');

// What may be listed inside a project, and the evidence that it can be made again.
//
// A rule matches on the exact folder name, on what lies beside the folder, and often on what lies
// inside it. Only names are looked at, never file contents: opening a file in a OneDrive folder can
// download it. Names are compared with their case even on Windows, as tools always write the same.
//
// Left out on purpose:
// - Terraform's .terraform: it can hold the backend settings and the chosen workspace.
// - .ipynb_checkpoints, .cache, tmp, logs: they can hold the only copy of something.
// - .NET Framework web projects, whose bin holds DLLs copied there by hand.

const has = (...names) => (list) => names.some((name) => list.includes(name));
const some = (pattern) => (list) => list.some((name) => pattern.test(name));
const either = (...tests) => (list) => tests.some((test) => test(list));

const LOCKS = [
  ['pnpm', ['pnpm-lock.yaml']],
  ['yarn', ['yarn.lock']],
  ['bun', ['bun.lock', 'bun.lockb']],
  ['npm', ['package-lock.json', 'npm-shrinkwrap.json']],
];
// Written into node_modules by the tool that made it, so better proof than a lockfile.
const MARKS = [
  ['pnpm', ['.modules.yaml', '.pnpm']],
  ['yarn', ['.yarn-integrity', '.yarn-state.yml']],
  ['npm', ['.package-lock.json']],
];
const firstOf = (table, list) => table.find(([, names]) => has(...names)(list))?.[0];

// The package manager of a JS project. A package in a monorepo has its lockfile further up.
async function packageManager({ parent, beside, look, root }) {
  const mark = firstOf(MARKS, await look(path.join(parent, 'node_modules')) || []);
  let lock = firstOf(LOCKS, beside);
  for (let dir = parent; !lock && dir !== root && dir !== path.dirname(dir);) {
    dir = path.dirname(dir);
    lock = firstOf(LOCKS, await look(dir) || []);
  }
  return { tool: mark || lock || 'npm', locked: Boolean(lock) };
}

async function restoreNodeModules(place) {
  const { tool, locked } = await packageManager(place);
  return {
    tool,
    restore: { how: `${tool} install`, download: true },
    caution: locked ? null : 'There is no lockfile, so installing again may bring other versions.',
  };
}

const BUNDLERS = [
  ['Next.js', /^next\.config\./], ['Vite', /^(electron\.)?vite\.config\./], ['Angular', /^angular\.json$/],
  ['webpack', /^webpack\.config\./], ['Rollup', /^rollup\.config\./], ['Parcel', /^\.parcelrc$/],
  ['TypeScript', /^tsconfig\.json$/],
];

async function restoreBuild(place) {
  const inside = await place.look(path.join(place.parent, place.name)) || [];
  if (some(/^(builder-(debug|effective-config)\.ya?ml|(win|linux|mac)(-\w+)?-unpacked)$/)(inside)) {
    const installers = some(/\.(exe|msi|dmg|zip|AppImage|deb|rpm|snap)$/)(inside);
    return {
      tool: 'electron-builder',
      restore: { how: 'npx electron-builder', download: false },
      caution: installers ? 'Holds installers. Building again makes only the current version.' : null,
    };
  }
  const manager = (await packageManager(place)).tool;
  const bundler = BUNDLERS.find(([, pattern]) => some(pattern)(place.beside));
  // A server run from its own output often stores uploads there. A source folder of that name ends up here too.
  const caution = some(/^uploads?$/i)(inside) ? 'Has an uploads folder, so check that it holds no files people sent.' : null;
  return { tool: bundler ? bundler[0] : manager, restore: { how: `${manager} run build`, download: false }, caution };
}

// `dist`, `build` and `out` are also names people give to folders of their own, so the contents must
// look like output, with nothing at the top that looks written by hand or like stored data.
// electron-builder reads icons and installer scripts from `build`, for one.
const OUTPUT = /^(index\.html|assets|static|_next|win-unpacked|linux-unpacked|mac|mac-arm64|latest.*\.yml|asset-manifest\.json)$|\.(js|mjs|cjs|css|map|d\.ts|blockmap)$/i;
const HANDMADE = /^(src|test|tests|scripts|Dockerfile|Makefile|\.env.*|icon\..*|icons|entitlements.*|installer\..*|.*\.config\..*|gulpfile.*)$|(?<!\.d)\.tsx?$|\.(jsx|vue|svelte|scss|sass|less|py|sh|bat|ps1|gyp|nsh|plist|sql|sqlite3?|db|docx?|xlsx?|pptx?|psd|pem|key)$/i;
const looksBuilt = (list) => some(OUTPUT)(list) && !some(HANDMADE)(list);

const GRADLE = has('build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts');
const GRADLE_OUTPUT = has(
  'classes', 'libs', 'intermediates', 'outputs', 'generated', 'reports', 'test-results', 'distributions', 'kotlin', 'resources',
);
const DOTNET = some(/\.(cs|fs|vb)proj$/);
const DOTNET_OUTPUT = /^(Debug|Release|x64|x86|ARM64|AnyCPU)$/;
const DOTNET_OBJ = either(has('project.assets.json'), some(/\.(nuget\.(g\.props|g\.targets|dgspec\.json))$/), some(DOTNET_OUTPUT));
const REQUIREMENTS = /^requirements.*\.txt$/;
const PYTHON_DEPS = either(some(REQUIREMENTS), has('pyproject.toml', 'Pipfile'));
// Some people keep the project itself inside its environment, so nothing else may lie there.
const VENV = /^(pyvenv\.cfg|bin|include|lib|lib64|libexec|scripts|share|etc|man|doc|\.gitignore|\.lock|CACHEDIR\.TAG|pip-selfcheck\.json)$/i;
const PACKAGE = has('package.json');
const TAGGED = has('CACHEDIR.TAG'); // the standard mark of a folder that is only a cache

const gradle = (list) => (has('gradlew', 'gradlew.bat')(list) ? 'gradlew build' : 'gradle build');
const flutterOrDart = (list) => (has('android', 'ios')(list) ? 'flutter' : 'dart');

// A cache of a JS tool, rebuilt by the next run.
const jsCache = (name, tool, how) => ({
  id: name.slice(1), kind: 'cache', names: [name], tool, beside: PACKAGE, how, download: false,
});
const jsBuild = (name, tool) => ({
  id: name.slice(1), kind: 'build', names: [name], tool, beside: PACKAGE,
  restore: async (place) => ({ restore: { how: `${(await packageManager(place)).tool} run build`, download: false } }),
});

// Python writes one of these next to nearly every source folder. Below this size they are not worth
// a row each; a project with thousands of them would bury everything else.
const SMALL = 1024 * 1024;

const LEFTOVER = /^\.disk-cleaner-[0-9a-f]{12}(-\d+)?$/;
const LEFTOVER_RESTORE = { how: 'Nothing to restore: a clean had already started on it', download: false };

// The first rule that matches wins, so the ones with the surest evidence come first.
const RULES = [
  {
    id: 'node_modules', kind: 'dependencies', names: ['node_modules'], tool: 'npm', beside: PACKAGE,
    restore: restoreNodeModules,
  },

  jsBuild('.next', 'Next.js'),
  jsBuild('.nuxt', 'Nuxt'),
  jsBuild('.output', 'Nuxt'),
  jsBuild('.svelte-kit', 'SvelteKit'),
  jsCache('.angular', 'Angular', 'the next ng build makes it again'),
  // Turborepo keeps the link to a remote cache in config.json.
  { ...jsCache('.turbo', 'Turborepo', 'the next turbo run makes it again'), inside: (list) => !list.includes('config.json') },
  jsCache('.parcel-cache', 'Parcel', 'the next parcel build makes it again'),
  jsCache('.expo', 'Expo', 'the next expo start makes it again'),

  {
    id: 'cmake', kind: 'build', names: ['build', 'out', /^cmake-build-[\w-]+$/], tool: 'CMake',
    beside: has('CMakeLists.txt'), inside: (list) => list.includes('CMakeCache.txt') && !list.includes('CMakeLists.txt'),
    how: 'cmake -B build && cmake --build build', download: false,
  },
  {
    id: 'gradle-build', kind: 'build', names: ['build'], tool: 'Gradle', beside: GRADLE, inside: GRADLE_OUTPUT,
    how: gradle, download: false,
  },
  {
    id: 'gradle-project', kind: 'cache', names: ['.gradle'], tool: 'Gradle', beside: GRADLE,
    how: 'the next Gradle build makes it again', download: false,
  },
  {
    id: 'flutter-build', kind: 'build', names: ['build'], tool: 'Flutter', beside: (list) => has('pubspec.yaml')(list) && has('.dart_tool')(list),
    inside: (list) => !some(HANDMADE)(list), how: 'flutter build', download: false,
  },
  {
    id: 'dart_tool', kind: 'cache', names: ['.dart_tool'], tool: 'Dart', beside: has('pubspec.yaml'),
    how: (list) => `${flutterOrDart(list)} pub get`, download: true,
  },
  {
    id: 'cargo-target', kind: 'build', names: ['target'], tool: 'Cargo', beside: has('Cargo.toml'),
    inside: has('CACHEDIR.TAG', '.rustc_info.json'), how: 'cargo build', download: false,
  },
  {
    id: 'maven-target', kind: 'build', names: ['target'], tool: 'Maven', beside: has('pom.xml'),
    inside: has('classes', 'test-classes', 'maven-status', 'maven-archiver', 'generated-sources', 'surefire-reports'),
    how: (list) => (has('mvnw', 'mvnw.cmd')(list) ? 'mvnw package' : 'mvn package'), download: false,
  },
  {
    id: 'ballerina-target', kind: 'build', names: ['target'], tool: 'Ballerina', beside: has('Ballerina.toml'),
    inside: (list) => list.length > 0 && list.every((name) => /^(bin|cache|build|bala|caches|resources|dockers?|kubernetes|openapi|report|rerun_test\.json|test_results\.json)$/.test(name)),
    how: 'bal build', download: false,
  },
  {
    id: 'dotnet-obj', kind: 'build', names: ['obj'], tool: '.NET', beside: DOTNET, inside: DOTNET_OBJ,
    how: 'dotnet build', download: false,
  },
  {
    // `bin` is where people keep their own scripts and DLLs too: nothing else may lie in it.
    id: 'dotnet-bin', kind: 'build', names: ['bin'], tool: '.NET', beside: (list) => DOTNET(list) && list.includes('obj'),
    inside: (list) => list.length > 0 && list.every((name) => DOTNET_OUTPUT.test(name)),
    how: 'dotnet build', download: false,
  },
  {
    id: 'js-build', kind: 'build', names: ['dist', 'build', 'out'], tool: 'npm', beside: PACKAGE, inside: looksBuilt,
    restore: restoreBuild,
  },
  {
    id: 'coverage', kind: 'build', names: ['coverage'], tool: 'npm', beside: PACKAGE,
    inside: has('lcov.info', 'lcov-report', 'coverage-final.json', 'clover.xml', 'coverage-summary.json'),
    restore: async (place) => {
      const { tool } = await packageManager(place);
      return { tool, restore: { how: `${tool} test, with coverage on`, download: false } };
    },
  },

  {
    id: 'python-venv', kind: 'dependencies', names: ['.venv', 'venv', 'env'], tool: 'pip', beside: PYTHON_DEPS,
    inside: (list) => list.includes('pyvenv.cfg') && list.every((name) => VENV.test(name)),
    restore: async ({ name, beside }) => {
      if (beside.includes('uv.lock')) return { tool: 'uv', restore: { how: 'uv sync', download: true } };
      if (beside.includes('poetry.lock')) return { tool: 'Poetry', restore: { how: 'poetry install', download: true } };
      if (beside.includes('Pipfile')) return { tool: 'Pipenv', restore: { how: 'pipenv install', download: true } };
      const list = beside.includes('requirements.txt') ? 'requirements.txt' : beside.find((file) => REQUIREMENTS.test(file));
      return { restore: { how: `python -m venv ${name}, then pip install ${list ? `-r ${list}` : '.'}`, download: true } };
    },
  },
  {
    id: 'pycache', kind: 'cache', names: ['__pycache__'], tool: 'Python', beside: some(/\.py$/),
    inside: (list) => list.length > 0 && list.every((name) => /\.py[co](\.\d+)?$/.test(name)),
    how: 'the next Python run makes it again', download: false, minBytes: SMALL,
  },
  ...[['.pytest_cache', 'pytest'], ['.mypy_cache', 'mypy'], ['.ruff_cache', 'Ruff']].map(([name, tool]) => ({
    id: name.slice(1).replace('_', '-'), kind: 'cache', names: [name], tool, beside: () => true, inside: TAGGED,
    how: `the next ${tool} run makes it again`, download: false, minBytes: SMALL,
  })),
  {
    id: 'tox', kind: 'cache', names: ['.tox'], tool: 'tox', beside: has('tox.ini', 'setup.cfg', 'pyproject.toml'),
    how: 'tox', download: true,
  },
  {
    id: 'composer-vendor', kind: 'dependencies', names: ['vendor'], tool: 'Composer', beside: has('composer.json'),
    inside: (list) => list.includes('autoload.php') && list.includes('composer'), how: 'composer install', download: true,
  },
  {
    id: 'cocoapods', kind: 'dependencies', names: ['Pods'], tool: 'CocoaPods', beside: has('Podfile'),
    inside: has('Manifest.lock'), how: 'pod install', download: true,
  },
  {
    // Only this app writes the name, for a folder that passed every check just before.
    id: 'leftover', kind: 'cache', names: [LEFTOVER], tool: 'disk-cleaner', beside: () => true,
    ...LEFTOVER_RESTORE,
  },
];

const nameFits = (rule, name) => rule.names.some((n) => (typeof n === 'string' ? n === name : n.test(name)));

// Cheap test on the name alone, to spare the disk.
const mayMatch = (name) => RULES.some((rule) => nameFits(rule, name));

// place: { parent, name, beside: names in parent, root: the scan root, look }
// look(dir) -> names in a folder, or null when it cannot be read.
// -> { rule, kind, tool, restore, caution, minBytes } or null
async function matchRule(place) {
  const { parent, name, beside, look } = place;
  for (const rule of RULES) {
    if (!nameFits(rule, name) || !rule.beside(beside)) continue;
    if (rule.inside) {
      const inside = await look(path.join(parent, name));
      if (!inside || !rule.inside(inside)) continue;
    }
    const how = typeof rule.how === 'function' ? rule.how(beside) : rule.how;
    const found = { rule: rule.id, kind: rule.kind, tool: rule.tool, restore: { how, download: rule.download }, caution: null, minBytes: rule.minBytes || 0 };
    return rule.restore ? { ...found, ...await rule.restore(place) } : found;
  }
  return null;
}

module.exports = { LEFTOVER, LEFTOVER_RESTORE, RULES, matchRule, mayMatch };
