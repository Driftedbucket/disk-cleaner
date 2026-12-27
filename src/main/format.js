const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB'];

// 1024 to the unit, as Explorer counts, and rounded as in the window: 1.5 GB, 12 MB, 0 bytes.
function formatBytes(bytes) {
  let value = bytes;
  let unit = 0;
  while (value >= 999.5 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const oneDecimal = unit >= 3 ? value < 100 : unit > 0 && value < 10;
  return `${value.toFixed(oneDecimal ? 1 : 0).replace(/\.0$/, '')} ${UNITS[unit]}`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

module.exports = { formatBytes, plural };
