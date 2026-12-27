const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } = require('electron');
const { createSettings } = require('../core/settings');
const { createRunner } = require('./scan-runner');
const { createSession } = require('./session');
const { createOpener } = require('./open');
const { trayTemplate, tooltip } = require('./tray-menu');

const ROOT = path.join(__dirname, '..', '..');
const ICON = path.join(ROOT, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const APP_ID = 'com.diskcleaner.app'; // must match build.appId
const DEMO = process.argv.includes('--demo');
const SHOT = process.argv.find((a) => a.startsWith('--screenshot='));

let win = null;
let tray = null;
let session = null;
let engine = null;
let home = os.homedir();
let platform = process.platform;
let placement = null;
let quitting = false;

const state = () => ({ ...session.state(), demo: DEMO, platform, home });

function onUpdate() {
  if (win && !win.isDestroyed()) win.webContents.send('state', state());
  updateTray();
}

// A pretend machine. Its settings are real, but start afresh each time in a folder of their own.
// The world may name its own home and roots, so that no screenshot shows a real user name.
function createDemo() {
  const world = require('../core/demo').createDemoWorld();
  home = world.home || home;
  if (path.win32.parse(home).root.includes(':')) platform = 'win32';
  const dir = path.join(app.getPath('temp'), 'disk-cleaner-demo');
  fs.rmSync(path.join(dir, 'settings.json'), { force: true });
  engine = world;
  session = createSession({
    settings: createSettings({ file: path.join(dir, 'settings.json'), home, platform, defaultRoots: world.roots || [path.join(home, 'code')] }),
    engine,
    home,
    disk: async () => world.disk(),
    openFolder: async () => ({ ok: true, message: 'Demo mode: nothing was opened.' }),
    onUpdate,
    platform,
  });
}

function createReal() {
  engine = createRunner({ trash: shell.trashItem });
  session = createSession({
    settings: createSettings({ file: path.join(app.getPath('userData'), 'settings.json'), home }),
    engine,
    home,
    openFolder: createOpener({ openPath: shell.openPath }),
    onUpdate,
  });
}

// Only our own window's page may ask for anything. It can navigate nowhere else, so this is a
// second lock: should some other page or frame ever load, it gets no answers.
function fromOurWindow(event) {
  return Boolean(win && !win.isDestroyed() && event.sender === win.webContents
    && event.senderFrame && event.senderFrame === win.webContents.mainFrame
    && event.senderFrame.url.startsWith('file:'));
}

function handle(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromOurWindow(event)) throw new Error('disk-cleaner answers only its own window.');
    return listener(...args);
  });
}

async function pickRoot() {
  const picked = await dialog.showOpenDialog(win, { title: 'Add a folder to scan', properties: ['openDirectory'] });
  if (picked.canceled || !picked.filePaths.length) return session.state().settings;
  try {
    return session.addRoot(picked.filePaths[0]);
  } catch (err) {
    await dialog.showMessageBox(win, { type: 'info', message: 'This folder cannot be scanned.', detail: err.message });
    return session.state().settings;
  }
}

function registerIpc() {
  handle('state:get', state);
  handle('scan:start', () => { session.rescan(); });
  handle('scan:stop', () => session.stopScan());
  handle('items:clean', (ids) => session.clean(ids));
  handle('items:open', (id) => session.openFolder(id));
  handle('items:ignore', (id) => session.ignoreItem(id));
  handle('settings:unignore', (folder) => session.unignore(folder));
  handle('settings:addRoot', pickRoot);
  handle('settings:removeRoot', (folder) => session.removeRoot(folder));
  handle('settings:oldDays', (days) => session.setOldDays(days));
  handle('settings:toTrash', (on) => session.setToTrash(on));
}

let trayShows = null;

// Rebuilt only when it would say something else: an open menu closes when it is replaced.
function updateTray() {
  if (!tray) return;
  const latest = session.state();
  const template = trayTemplate(latest, { show: showWindow, rescan: () => session.rescan(), quit: () => app.quit() });
  const says = JSON.stringify(template);
  if (says === trayShows) return;
  trayShows = says;
  tray.setToolTip(tooltip(latest));
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray.png')));
  tray.on('click', showWindow);
  updateTray();
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 780,
    ...placement,
    minWidth: 720,
    minHeight: 520,
    title: 'disk-cleaner',
    backgroundColor: '#14171c',
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html')).catch((err) => console.error('disk-cleaner: window did not load:', err.message));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  // Closing frees the window and its renderer. The tray icon stays, and so does the list.
  win.on('close', () => { placement = win.getNormalBounds(); });
  win.on('closed', () => { win = null; });

  if (SHOT) scheduleScreenshot(path.resolve(SHOT.slice('--screenshot='.length)));
}

// Dev aid for README images and smoke tests: captures the window after a while, then quits.
// DISK_CLEANER_SCRIPT runs in the page first, to bring the window into the wanted state.
function scheduleScreenshot(file) {
  const delay = Number(process.env.DISK_CLEANER_SHOT_DELAY) || 6000;
  win.webContents.on('console-message', (event) => console.log('window:', event.message));
  if (process.env.DISK_CLEANER_SCRIPT) {
    setTimeout(() => win.webContents.executeJavaScript(process.env.DISK_CLEANER_SCRIPT).catch(console.error), delay / 2);
  }
  setTimeout(async () => {
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    app.quit();
  }, delay);
}

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

// Windows stops painting covered windows, and a capture would then wait forever.
if (SHOT) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => { if (session) showWindow(); });

app.whenReady().then(() => {
  if (!primary) return;
  if (DEMO) createDemo();
  else createReal();
  registerIpc();
  createWindow();
  createTray();
  session.scan();
});
app.on('activate', () => { if (session) showWindow(); });
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  if (session) session.close();
  if (engine && engine.close) engine.close();
});
app.on('window-all-closed', () => { if (quitting || !tray) app.quit(); });
