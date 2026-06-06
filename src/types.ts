/** A parsed Lottie animation document. */
export type LottieJson = Record<string, unknown>;

/** Findings about broken text in a Lottie file. */
export interface EncodingReport {
  /**
   * Double-encoded ("mojibake") strings: UTF-8 bytes that were misread as
   * Latin-1 and re-saved, e.g. Korean `손` corrupted into `4áá©á«`.
   * Repairable losslessly by re-interpreting the bytes.
   */
  mojibake: number;
  /** Decomposed (NFD) strings that are not in Unicode NFC form. */
  nonNfc: number;
  /** A few example repairs (truncated) for display. */
  samples: Array<{ before: string; after: string }>;
}

/** Findings about raster images embedded directly in the JSON. */
export interface EmbeddedImageReport {
  /** Number of embedded (base64 / `e:1`) image assets. */
  count: number;
  /** Approximate decoded size of the embedded image payloads, in bytes. */
  approxBytes: number;
}

/** Findings about over-precise floating point numbers (export bloat). */
export interface PrecisionReport {
  /** Count of numbers with more than `maxDecimals` fractional digits. */
  overLimit: number;
  /** The decimal threshold used for the check. */
  maxDecimals: number;
}

/** The full diagnosis produced by {@link analyze}. */
export interface AnalysisReport {
  /** UTF-8 byte size of the input. */
  sizeBytes: number;
  encoding: EncodingReport;
  embeddedImages: EmbeddedImageReport;
  precision: PrecisionReport;
}

/** Options controlling which repairs {@link fix} applies. */
export interface FixOptions {
  /** Repair double-encoded (mojibake) text. Default: `true`. */
  repair?: boolean;
  /** Apply Unicode NFC normalization to every string. Default: `true`. */
  normalize?: boolean;
  /** Round numbers to this many decimal places. `null` disables. Default: `null`. */
  precision?: number | null;
  /** Strip editor-only metadata keys (e.g. After Effects match names). Default: `false`. */
  stripMeta?: boolean;
}

/** Summary of what {@link fix} changed. */
export interface FixReport {
  encoding: {
    /** Number of strings normalized to NFC. */
    fixed: number;
    samples: Array<{ before: string; after: string }>;
  };
  /** Present only when `precision` rounding ran. */
  precision: { rounded: number } | null;
  /** Present only when `stripMeta` ran. */
  stripMeta: { removed: number } | null;
  sizeBefore: number;
  sizeAfter: number;
}
