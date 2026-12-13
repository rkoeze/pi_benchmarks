// Shared conventions for comparing fresh sessions across Pi releases.
export function positiveInteger(value, source) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${source} must be a positive integer`);
  return value;
}

export function workloadName({ name, imageCase }) {
  return imageCase ? `${name}-${imageCase.id}` : name;
}

export function checkPeakRss(readings) {
  const { ready, settled } = readings ?? {};
  if (!Number.isSafeInteger(ready) || ready <= 0 || !Number.isSafeInteger(settled) || settled < ready) {
    throw new Error("Invalid peak RSS readings (expected positive ready KiB and settled KiB >= ready)");
  }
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

export function range(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? { min: sorted[0], median: median(sorted), max: sorted.at(-1) } : null;
}

// Use the configured release order (and baseline), never the order in which trials finished.
export function trialsByRelease(releases, trials) {
  return releases.map(release => {
    const attempts = trials.filter(t => t.piVersion === release);
    return { release, started: attempts.length, completed: attempts.filter(t => t.outcome === "completed") };
  });
}
