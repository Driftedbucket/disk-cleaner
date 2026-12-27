// The tray menu and tooltip as plain data, so they can be tested without Electron. Nothing is ever
// deleted from here: that takes the window, where each folder can be seen first.
const { formatBytes, plural } = require('./format');

function headline({ summary, scanning, lastScan }) {
  if (summary.count) return `${formatBytes(summary.bytes)} could be freed in ${plural(summary.count, 'folder')}`;
  if (scanning) return 'Looking for folders';
  return lastScan ? 'Nothing to free' : 'Not scanned yet';
}

const tooltip = (state) => `disk-cleaner: ${headline(state)}`;

function trayTemplate(state, { show, rescan, quit }) {
  const { summary, scanning, settings } = state;
  const old = summary.oldCount
    ? [{ label: `${formatBytes(summary.oldBytes)} of it unused for ${plural(settings.oldDays, 'day')}`, enabled: false }]
    : [];
  return [
    { label: headline(state), enabled: false },
    ...old,
    { type: 'separator' },
    { label: scanning ? 'Scanning…' : 'Rescan', enabled: !scanning, click: rescan },
    { label: 'Show disk-cleaner', click: show },
    { label: 'Quit', click: quit },
  ];
}

module.exports = { trayTemplate, tooltip };
