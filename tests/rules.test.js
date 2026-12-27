const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { matchRule, mayMatch, RULES } = require('../src/core/rules');

const root = path.resolve('/code');

// match('shop/dist', { shop: [...names], 'shop/dist': [...] }), with paths below the root.
function match(folder, tree) {
  const names = new Map(Object.entries(tree).map(([dir, list]) => [path.join(root, dir), list]));
  const full = path.join(root, folder);
  const parent = path.dirname(full);
  return matchRule({ parent, name: path.basename(full), beside: names.get(parent) || [], root, look: async (dir) => names.get(dir) || null });
}

// folder name, names beside it, names inside it, rule
const CASES = [
  ['node_modules', ['package.json'], [], 'node_modules'],
  ['node_modules', ['index.js'], ['react'], null],
  ['NODE_MODULES', ['package.json'], [], null],
  ['.next', ['package.json'], [], 'next'],
  ['.next', [], ['cache'], null],
  ['.turbo', ['package.json'], ['cache'], 'turbo'],
  ['.turbo', ['package.json'], ['config.json'], null],
  ['dist', ['package.json'], ['index.html', 'assets'], 'js-build'],
  ['dist', ['package.json'], ['index.js', 'index.d.ts'], 'js-build'],
  ['dist', ['package.json'], ['index.js', 'index.ts'], null],
  ['dist', ['package.json'], ['index.js', 'data.sqlite'], null],
  ['dist', ['package.json'], ['index.js', '.env'], null],
  ['dist', ['package.json'], ['thesis.docx', 'index.html'], null],
  ['dist', ['package.json'], [], null],
  ['dist', ['README.md'], ['index.html'], null],
  ['build', ['package.json'], ['icon.ico', 'installer.nsh', 'a.js'], null],
  ['build', ['package.json'], ['static', 'index.html'], 'js-build'],
  ['build', ['build.gradle', 'package.json'], ['libs', 'classes'], 'gradle-build'],
  ['build', ['build.gradle'], ['notes.txt'], null],
  ['build', ['CMakeLists.txt'], ['CMakeCache.txt'], 'cmake'],
  ['build', ['CMakeLists.txt'], ['CMakeCache.txt', 'CMakeLists.txt'], null],
  ['build', ['pubspec.yaml', '.dart_tool'], ['app'], 'flutter-build'],
  ['coverage', ['package.json'], ['lcov.info'], 'coverage'],
  ['coverage', ['package.json'], ['policy.pdf'], null],
  ['target', ['pom.xml'], ['classes'], 'maven-target'],
  ['target', ['pom.xml'], ['customers.csv'], null],
  ['target', ['Cargo.toml'], ['.rustc_info.json', 'debug'], 'cargo-target'],
  ['target', ['Cargo.toml'], ['main.rs'], null],
  ['target', ['Ballerina.toml'], ['bin', 'cache'], 'ballerina-target'],
  ['target', ['Ballerina.toml'], ['bin', 'notes.md'], null],
  ['.gradle', ['settings.gradle.kts'], [], 'gradle-project'],
  ['obj', ['Shop.csproj'], ['project.assets.json'], 'dotnet-obj'],
  ['obj', ['Shop.csproj'], ['chair.obj'], null],
  ['bin', ['Shop.csproj', 'obj'], ['Debug', 'Release'], 'dotnet-bin'],
  ['bin', ['Shop.csproj', 'obj'], ['Debug', 'deploy.ps1'], null],
  ['bin', ['Shop.csproj'], ['Debug'], null],
  ['.venv', ['requirements.txt'], ['pyvenv.cfg'], 'python-venv'],
  ['venv', ['pyproject.toml'], ['pyvenv.cfg'], 'python-venv'],
  ['.venv', ['main.py'], ['pyvenv.cfg'], null],
  ['venv', ['requirements.txt'], ['map.txt'], null],
  ['venv', ['requirements.txt'], ['Include', 'Lib', 'Scripts', 'share', 'etc', 'pyvenv.cfg', '.gitignore'], 'python-venv'],
  ['.venv', ['uv.lock', 'pyproject.toml'], ['bin', 'lib', 'lib64', 'include', '.lock', 'CACHEDIR.TAG', 'pyvenv.cfg'], 'python-venv'],
  ['venv', ['requirements.txt'], ['Lib', 'Scripts', 'pyvenv.cfg', 'manage.py', 'mysite'], null],
  ['__pycache__', ['a.py'], ['a.cpython-312.pyc'], 'pycache'],
  ['__pycache__', ['a.py'], ['a.cpython-312.pyc', 'notes.txt'], null],
  ['.pytest_cache', [], ['CACHEDIR.TAG'], 'pytest-cache'],
  ['.mypy_cache', [], ['3.12'], null],
  ['.tox', ['tox.ini'], [], 'tox'],
  ['vendor', ['composer.json'], ['autoload.php', 'composer'], 'composer-vendor'],
  ['vendor', ['composer.json'], ['my-library'], null],
  ['vendor', ['go.mod'], ['modules.txt'], null],
  ['.dart_tool', ['pubspec.yaml'], [], 'dart_tool'],
  ['Pods', ['Podfile'], ['Manifest.lock'], 'cocoapods'],
  ['.terraform', ['main.tf'], ['providers'], null],
  ['.disk-cleaner-0123456789ab', [], [], 'leftover'],
  ['.disk-cleaner-0123456789ab-2', [], [], 'leftover'],
  ['.disk-cleaner-notes', [], [], null],
  ['.disk-cleaner-0123456789ab-2x', [], [], null],
];

for (const [name, beside, inside, rule] of CASES) {
  const title = `${name} beside ${beside.join(', ') || 'nothing'}, holding ${inside.join(', ') || 'nothing'}: ${rule || 'not listed'}`;
  test(title, async () => {
    const found = await match(`shop/${name}`, { shop: beside, [`shop/${name}`]: inside });
    assert.equal(found?.rule ?? null, rule);
    if (found) assert.ok(found.tool && found.restore.how && typeof found.restore.download === 'boolean');
  });
}

test('every rule but the leftovers asks for evidence', () => {
  for (const rule of RULES.filter((r) => r.id !== 'leftover')) {
    assert.equal(rule.beside([]) && (!rule.inside || rule.inside([])), false, rule.id);
  }
  assert.equal(new Set(RULES.map((r) => r.id)).size, RULES.length);
  assert.equal(mayMatch('src'), false);
});

test('names the package manager that made node_modules', async () => {
  const how = async (beside, inside = [], above = []) => {
    const found = await match('repo/app/node_modules', { repo: above, 'repo/app': ['package.json', ...beside], 'repo/app/node_modules': inside });
    return [found.tool, found.restore.how, Boolean(found.caution)];
  };
  assert.deepEqual(await how(['package-lock.json']), ['npm', 'npm install', false]);
  assert.deepEqual(await how(['pnpm-lock.yaml']), ['pnpm', 'pnpm install', false]);
  assert.deepEqual(await how(['bun.lock']), ['bun', 'bun install', false]);
  assert.deepEqual(await how([], [], ['yarn.lock']), ['yarn', 'yarn install', false], 'lockfile of a monorepo');
  assert.deepEqual(await how(['package-lock.json'], ['.modules.yaml']), ['pnpm', 'pnpm install', false], 'the mark inside wins');
  assert.deepEqual(await how([]), ['npm', 'npm install', true], 'no lockfile');
});

test('warns that older installers do not come back', async () => {
  const found = await match('app/dist', { app: ['package.json'], 'app/dist': ['app Setup 1.0.0.exe', 'latest.yml', 'win-unpacked'] });
  assert.equal(found.tool, 'electron-builder');
  assert.match(found.caution, /current version/);
});
