const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB'];

// 1024 to the unit, as Explorer counts: 1.5 GB, 12 MB, 0 bytes.
function formatBytes(bytes) {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit > 0 && value < 10 ? 1 : 0;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

module.exports = { formatBytes, plural };
