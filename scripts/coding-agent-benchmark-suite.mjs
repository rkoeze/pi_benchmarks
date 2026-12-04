// Shared conventions for comparing fresh sessions across Pi releases.
export function positiveInteger(value, source) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${source} must be a positive integer`);
  return value;
}

// Rotate the starting version so one release doesn't always get the cold/last slot.
export function roundOrder(targets, round) {
  const offset = round % targets.length;
  return [...targets.slice(offset), ...targets.slice(0, offset)];
}

export function median(sorted) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
