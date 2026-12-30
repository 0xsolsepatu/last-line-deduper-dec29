// Last-Line Deduper: keep each distinct line once, at its last occurrence,
// in the order those last occurrences appear. Lines are compared and copied
// byte-exactly; LF is the only line separator.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const inDir = process.argv[2] ?? "/input";
const outDir = process.argv[3] ?? "/output";

const names = readdirSync(inDir);
let id = "";
for (const name of names) {
  if (name.endsWith(".in")) {
    id = name.slice(0, -3);
    break;
  }
}
const buf = readFileSync(inDir + "/" + id + ".in");
const n = buf.length;

// Collect the start offset of every line in one forward byte scan. The file
// ends with a single LF and holds no empty lines, so each LF either starts
// the next line or is the final byte.
// Size the starts array from the line density of a 16 KiB sample so the
// common case never pays for growth copies; growth below covers surprises.
const sampleEnd = Math.min(n, 16384);
let sampleLines = 0;
for (let i = 0; i < sampleEnd; i++) {
  if (buf[i] === 10) sampleLines++;
}
const estLines =
  sampleLines === 0
    ? 1024
    : Math.max(1024, Math.ceil((sampleLines * n * 1.2) / sampleEnd) + 16);
let starts = new Uint32Array(estLines);
let lineCount = 0;
starts[lineCount++] = 0;
for (let i = 0; i < n - 1; i++) {
  if (buf[i] === 10) {
    if (lineCount === starts.length) {
      const grown = new Uint32Array(starts.length * 2);
      grown.set(starts);
      starts = grown;
    }
    starts[lineCount++] = i + 1;
  }
}

// Walk lines backwards: the first time a line is met from the end is its
// last occurrence, so kept lines are collected in reverse output order.
// Membership lives in a flat open-addressing table keyed by a 32-bit hash of
// the raw bytes; a hash hit is only believed after a byte-for-byte compare,
// so crafted hash collisions cost probes, never correctness. Decoding lines
// to strings for a Set was the slow path on the practice file, hence bytes.
let cap = 1024;
while (cap < lineCount * 2) cap <<= 1;
const mask = cap - 1;
const tableStart = new Uint32Array(cap); // start + 1; 0 means empty slot
const tableLen = new Uint32Array(cap);
const tableHash = new Uint32Array(cap);
const kept = new Uint8Array(lineCount);
let outBytes = 0;
for (let k = lineCount - 1; k >= 0; k--) {
  const start = starts[k];
  const end = k + 1 < lineCount ? starts[k + 1] - 1 : n - 1;
  const len = end - start;
  let h = 2166136261 ^ len;
  for (let j = start; j < end; j++) {
    h = Math.imul(h ^ buf[j], 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  const hu = h >>> 0;
  let idx = hu & mask;
  for (;;) {
    const slotStart = tableStart[idx];
    if (slotStart === 0) {
      tableStart[idx] = start + 1;
      tableLen[idx] = len;
      tableHash[idx] = hu;
      kept[k] = 1;
      outBytes += len + 1;
      break;
    }
    if (tableHash[idx] === hu && tableLen[idx] === len) {
      const other = slotStart - 1;
      let same = true;
      for (let j = 0; j < len; j++) {
        if (buf[start + j] !== buf[other + j]) {
          same = false;
          break;
        }
      }
      if (same) break; // an earlier copy of a line already kept
    }
    idx = (idx + 1) & mask;
  }
}

// Copy kept lines out of the original buffer in forward order, byte by
// byte: one pass over the output beats a Buffer.copy call per kept line
// when lines are short. Output bytes are the input bytes plus one LF each.
const out = Buffer.alloc(outBytes);
let pos = 0;
for (let k = 0; k < lineCount; k++) {
  if (kept[k] === 0) continue;
  const start = starts[k];
  const end = k + 1 < lineCount ? starts[k + 1] - 1 : n - 1;
  if (end - start > 64) {
    buf.copy(out, pos, start, end);
    pos += end - start;
  } else {
    for (let j = start; j < end; j++) {
      out[pos++] = buf[j];
    }
  }
  out[pos++] = 10;
}
writeFileSync(outDir + "/" + id + ".out", out);
