import { createHash } from "node:crypto";

// Seed by payload identity so timings and compactions never affect the workload.
export function payload(bytes, seed, kind, ordinal, argument = "") {
  let state = createHash("sha256").update(JSON.stringify([seed, kind, ordinal, argument])).digest().readUInt32LE(0) || 1;
  const buffer = Buffer.allocUnsafe(bytes);
  for (let index = 0; index < bytes; index++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    buffer[index] = 32 + ((state >>> 0) % 95);
  }
  const text = buffer.toString("ascii");
  // A leading slash can invoke a Pi command instead of starting a model turn.
  return kind === "prompt" ? text.replace(/^\//, ".") : text;
}
