const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const listener = (_event, data) => cb(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// Items are named by id only. The main process looks them up in its own list, so the window can
// never have some other folder deleted. See docs/CONTRACT.md.
const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('diskCleaner', {
  onState: (cb) => subscribe('state', cb),
  getState: invoke('state:get'),
  rescan: invoke('scan:start'),
  stopScan: invoke('scan:stop'),
  clean: invoke('items:clean'),
  openFolder: invoke('items:open'),
  ignoreItem: invoke('items:ignore'),
  unignore: invoke('settings:unignore'),
  addRoot: invoke('settings:addRoot'),
  removeRoot: invoke('settings:removeRoot'),
  setOldDays: invoke('settings:oldDays'),
  setToTrash: invoke('settings:toTrash'),
});
