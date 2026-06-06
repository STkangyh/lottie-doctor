import type { EmbeddedImageReport } from "./types.js";

/** Matches a data URI so we never try to normalize huge base64 image blobs. */
export const DATA_URI = /^data:/;

// Web-standard codecs (available in Node 18+ and every browser) keep the
// library isomorphic — the same code powers the CLI and the web playground.
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8");

/** Read-only visitor invoked for every primitive value during a {@link walk}. */
export interface Visitor {
  onString?(s: string): void;
  onNumber?(n: number): void;
}

/** Depth-first walk over all *values* (not keys) in a JSON structure. */
export function walk(node: unknown, v: Visitor): void {
  if (node === null) return;
  if (typeof node === "string") {
    v.onString?.(node);
    return;
  }
  if (typeof node === "number") {
    v.onNumber?.(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const x of node) walk(x, v);
    return;
  }
  if (typeof node === "object") {
    for (const k of Object.keys(node as object)) {
      walk((node as Record<string, unknown>)[k], v);
    }
  }
}

/**
 * Repair double-encoded ("mojibake") text where the original UTF-8 bytes were
 * misread as Latin-1 and re-saved (e.g. Korean `손` → `áá©á«`).
 *
 * Conservative by design — returns the input unchanged unless ALL of:
 *  - every char fits in a byte (≤ U+00FF), and
 *  - at least one C1 control char (U+0080–U+009F) is present — a signature
 *    that legitimate text essentially never has, but misdecoded UTF-8 does, and
 *  - re-interpreting the chars as bytes and decoding as UTF-8 yields no
 *    replacement characters (i.e. it round-trips cleanly).
 */
export function repairMojibake(s: string): string {
  let hasC1 = false;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code > 0xff) return s; // genuine higher-plane text — leave alone
    if (code >= 0x80 && code <= 0x9f) hasC1 = true;
  }
  if (!hasC1) return s;
  // Re-interpret each char as a raw byte, then decode the bytes as UTF-8.
  const bytes = Uint8Array.from(s, (ch) => ch.charCodeAt(0) & 0xff);
  const decoded = UTF8_DECODER.decode(bytes);
  if (decoded.includes("�")) return s; // not cleanly recoverable
  return decoded;
}

/** Apply the full lossless text repair: mojibake fix followed by NFC. */
export function repairText(
  s: string,
  opts: { repair?: boolean; normalize?: boolean } = {},
): string {
  const { repair = true, normalize = true } = opts;
  let out = s;
  if (repair) out = repairMojibake(out);
  if (normalize) out = out.normalize("NFC");
  return out;
}

/** Number of fractional digits in `n` (0 for integers / exponential form). */
export function decimals(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return 0;
  const s = String(n);
  const dot = s.indexOf(".");
  if (dot === -1) return 0; // e.g. "1e-7" — leave alone
  return s.length - dot - 1;
}

/** Truncate a string for terminal display. */
export function truncate(s: string, n = 40): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

/** UTF-8 byte length of a string or of a value's JSON serialization. */
export function byteLength(input: string | object): number {
  const s = typeof input === "string" ? input : JSON.stringify(input);
  return UTF8_ENCODER.encode(s).length;
}

/** Count and size the raster images embedded inside a Lottie's `assets`. */
export function countEmbeddedImages(obj: unknown): EmbeddedImageReport {
  const assets = (obj as { assets?: unknown })?.assets;
  if (!Array.isArray(assets)) return { count: 0, approxBytes: 0 };

  let count = 0;
  let approxBytes = 0;
  for (const a of assets) {
    const p = (a as { p?: unknown; e?: unknown })?.p;
    const e = (a as { e?: unknown })?.e;
    const embedded = e === 1 || (typeof p === "string" && DATA_URI.test(p));
    if (!embedded) continue;
    count++;
    if (typeof p === "string") {
      const comma = p.indexOf(",");
      const b64 = comma >= 0 ? p.slice(comma + 1) : p;
      approxBytes += Math.floor(b64.length * 0.75); // base64 → bytes
    }
  }
  return { count, approxBytes };
}
