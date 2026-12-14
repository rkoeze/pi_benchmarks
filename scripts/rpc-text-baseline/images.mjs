// Fixture construction and output inspection run in the driver, never in a measured Pi process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { positiveInteger } from "../coding-agent-benchmark-suite.mjs";

const requirePi = createRequire(new URL("../../vendor/pi/packages/coding-agent/package.json", import.meta.url));
const photon = () => requirePi("@silvia-odwyer/photon-node");
export function photonVersion(piRoot) {
  const from = piRoot ? createRequire(join(piRoot, "packages/coding-agent/package.json")) : requirePi;
  return from("@silvia-odwyer/photon-node/package.json").version;
}

export function loadImageCases(scenario, path) {
  const { placement, cases, casesFile } = scenario.imageInputs;
  assert(placement === "prompt", "imageInputs.placement must be prompt");
  assert((cases !== undefined) !== (casesFile !== undefined), "Specify exactly one of imageInputs.cases or casesFile");
  assert(scenario.toolCallsPerPrompt === 0 && scenario.compaction?.enabled === false, "Image prompts require tools and compaction off");
  const limits = scenario.model?.inputLimits?.images?.resize;
  for (const key of ["maxWidth", "maxHeight", "maxBytes", "jpegQuality"]) positiveInteger(limits?.[key], `model.inputLimits.images.resize.${key}`);
  assert(limits.jpegQuality <= 100, "jpegQuality must be at most 100");
  const source = casesFile === undefined ? path : resolve(dirname(path), casesFile);
  const list = casesFile === undefined ? cases : requirePi("yaml").parse(readFileSync(source, "utf8"));
  assert(Array.isArray(list) && list.length, `${source}: expected a non-empty image case list`);
  const ids = new Set();
  let control = false;
  return list.map(item => {
    const { id, label, file, generate } = item;
    assert(typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !ids.has(id), `Invalid or duplicate image case id: ${id}`);
    ids.add(id);
    assert(typeof label === "string" && label.trim(), `${id}: expected a case label`);
    assert(item.control === undefined || typeof item.control === "boolean", `${id}: control must be a boolean`);
    assert([item.control === true, file !== undefined, generate !== undefined].filter(Boolean).length === 1,
      `${id}: specify exactly one of control: true, file or generate`);
    if (item.control) {
      assert(!control, "Only one no-image control is allowed");
      control = true;
    } else if (file !== undefined) {
      assert(typeof file === "string" && file.length, `${id}: expected an image path`);
      return { ...item, file: resolve(dirname(source), file) };
    } else {
      assert(["tiles", "noise", "grainy-gradient"].includes(generate?.pattern), `${id}: unknown image pattern`);
      assert(["png", "jpeg"].includes(generate.format), `${id}: expected png or jpeg`);
      for (const dim of ["width", "height"]) positiveInteger(generate[dim], `${id}.generate.${dim}`);
    }
    return item;
  });
}

// Filter before reading or generating fixtures. Keep the control for same-revision deltas.
export function selectImageCases(scenario, ids) {
  if (!ids?.length) return scenario;
  assert(scenario.imageInputs, `--case requires an image scenario, got ${scenario.name}`);
  const { cases } = scenario.imageInputs;
  for (const id of ids) {
    assert(cases.some(item => item.id === id), `Unknown image case '${id}' for ${scenario.name}`);
  }
  const selected = cases.filter(item => item.control || ids.includes(item.id));
  return { ...scenario, imageInputs: { ...scenario.imageInputs, cases: selected } };
}

function generateImage({ pattern, width, height, format }, seed) {
  // One xorshift32 sample per pixel; the two tile boundaries share exactly the same pattern.
  let state = seed >>> 0 || 1;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      if (pattern === "tiles") {
        const light = ((x >> 6) + (y >> 6)) % 2 === 0;
        rgba[i] = light ? 195 : 30;
        rgba[i + 1] = light ? 220 : 60;
        rgba[i + 2] = light ? 240 : 120;
      } else if (pattern === "noise") {
        rgba[i] = state;
        rgba[i + 1] = state >> 8;
        rgba[i + 2] = state >> 16;
      } else {
        const grain = (state & 31) - 16;
        rgba[i] = 30 + 192 * x / width + grain;
        rgba[i + 1] = 30 + 192 * y / height + grain;
        rgba[i + 2] = 128 + grain;
      }
      rgba[i + 3] = 255;
    }
  }
  const { PhotonImage } = photon();
  const image = new PhotonImage(rgba, width, height);
  try { return Buffer.from(format === "png" ? image.get_bytes() : image.get_bytes_jpeg(90)); }
  finally { image.free(); }
}

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const base64Length = bytes => Math.ceil(bytes.length / 3) * 4;
function describe(bytes) {
  const png = bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  assert(png || bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")), "Expected a PNG or JPEG image");
  const image = photon().PhotonImage.new_from_byteslice(bytes);
  try {
    return { sha256: digest(bytes), mimeType: png ? "image/png" : "image/jpeg", width: image.get_width(), height: image.get_height(),
      base64Length: base64Length(bytes) };
  } finally { image.free(); }
}

// Keep the original base64 string separate from the serializable workload and its fingerprint.
export function prepareWorkloads({ imageInputs, ...scenario }) {
  if (!imageInputs) return [{ scenario }];
  return imageInputs.cases.map(item => {
    const bytes = item.control ? null : item.file ? readFileSync(item.file) : generateImage(item.generate, scenario.seed);
    const input = bytes && describe(bytes);
    const image = bytes && { type: "image", mimeType: input.mimeType, data: bytes.toString("base64") };
    return { scenario: { ...scenario, imageCase: { ...item, input } }, image };
  });
}

export function inspectProviderImages(images) {
  const [image] = images;
  const output = image ? describe(Buffer.from(image.data, "base64")) : null;
  if (image) assert(output.mimeType === image.mimeType && output.base64Length === image.data.length, "Invalid provider image encoding");
  return { imageCount: images.length, output };
}

export function verifyImages({ scenario, image }, observation, baseline) {
  const { input, expect = {} } = scenario.imageCase;
  const { output, imageCount } = observation;
  assert(imageCount === (input ? 1 : 0), `Expected ${input ? 1 : 0} image blocks at faux, got ${imageCount}`);
  if (!input) return;
  const { maxWidth, maxHeight, maxBytes, jpegQuality } = scenario.model.inputLimits.images.resize;
  const fits = img => img.width <= maxWidth && img.height <= maxHeight && img.base64Length < maxBytes;
  assert(fits(output), "Provider image exceeds model limits");
  if (fits(input) || expect.passThrough) assert(isDeepStrictEqual(input, output), "Pass-through image changed");
  for (const key of ["width", "height"]) {
    if (expect[key] !== undefined) assert(output[key] === expect[key], `Expected output ${key} ${expect[key]}, got ${output[key]}`);
  }
  // Prove that the byte-only case needed a lower quality, rather than just a format conversion.
  if (expect.jpegQuality !== undefined) {
    const original = photon().PhotonImage.new_from_byteslice(Buffer.from(image.data, "base64"));
    try {
      assert(input.base64Length >= maxBytes && base64Length(original.get_bytes_jpeg(jpegQuality)) >= maxBytes &&
        expect.jpegQuality < jpegQuality && digest(original.get_bytes_jpeg(expect.jpegQuality)) === output.sha256,
      `Expected byte-limit JPEG fallback at quality ${expect.jpegQuality}`);
    } finally { original.free(); }
  }
  if (baseline) assert(isDeepStrictEqual(output, baseline.output), "Provider image differs from the baseline revision");
}
