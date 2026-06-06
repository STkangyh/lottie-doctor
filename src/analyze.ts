import type { AnalysisReport } from "./types.js";
import {
  DATA_URI,
  byteLength,
  countEmbeddedImages,
  decimals,
  repairMojibake,
  truncate,
  walk,
} from "./util.js";

/** Options for {@link analyze}. */
export interface AnalyzeOptions {
  /** Flag numbers with more than this many decimals as bloat. Default: `3`. */
  maxDecimals?: number;
}

/**
 * Diagnose a Lottie file without modifying it.
 *
 * Reports decomposed/garbled Unicode text (the thing size optimizers ignore),
 * embedded raster images, and floating-point precision bloat.
 *
 * @param input Raw JSON text or an already-parsed Lottie object.
 */
export function analyze(
  input: string | object,
  options: AnalyzeOptions = {},
): AnalysisReport {
  const maxDecimals = options.maxDecimals ?? 3;
  const obj: unknown = typeof input === "string" ? JSON.parse(input) : input;

  let mojibake = 0;
  let nonNfc = 0;
  const samples: Array<{ before: string; after: string }> = [];
  let overLimit = 0;

  walk(obj, {
    onString(s) {
      if (DATA_URI.test(s)) return;
      const repaired = repairMojibake(s);
      if (repaired !== s) {
        mojibake++;
        if (samples.length < 5)
          samples.push({
            before: truncate(s),
            after: truncate(repaired.normalize("NFC")),
          });
      } else if (s.normalize("NFC") !== s) {
        nonNfc++;
        if (samples.length < 5)
          samples.push({ before: truncate(s), after: truncate(s.normalize("NFC")) });
      }
    },
    onNumber(n) {
      if (decimals(n) > maxDecimals) overLimit++;
    },
  });

  return {
    sizeBytes: byteLength(input),
    encoding: { mojibake, nonNfc, samples },
    embeddedImages: countEmbeddedImages(obj),
    precision: { overLimit, maxDecimals },
  };
}
