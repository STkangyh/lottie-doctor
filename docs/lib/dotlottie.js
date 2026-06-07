import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { analyze } from "./analyze.js";
import { fix } from "./fix.js";
/** ZIP local-file-header magic — `.lottie` files are ZIP archives. */
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
/** Detect a dotLottie (`.lottie`) archive by its ZIP signature. */
export function isDotLottie(bytes) {
    return ZIP_MAGIC.every((b, i) => bytes[i] === b);
}
/** A JSON entry is a Lottie animation if it carries Lottie's hallmark keys. */
function isLottieAnimation(obj) {
    if (!obj || typeof obj !== "object")
        return false;
    const o = obj;
    return Array.isArray(o.layers) || Array.isArray(o.assets) || ("v" in o && "fr" in o);
}
function parseJson(data) {
    try {
        return JSON.parse(strFromU8(data));
    }
    catch {
        return undefined;
    }
}
/**
 * Diagnose every Lottie animation packed inside a `.lottie` (dotLottie) archive.
 * Findings are aggregated across all `*.json` animation entries; `sizeBytes`
 * is the size of the whole archive.
 */
export function analyzeDotLottie(bytes) {
    const files = unzipSync(bytes);
    let mojibake = 0;
    let nonNfc = 0;
    let overLimit = 0;
    let embeddedCount = 0;
    let embeddedBytes = 0;
    let maxDecimals = 3;
    const samples = [];
    for (const [name, data] of Object.entries(files)) {
        if (!name.toLowerCase().endsWith(".json"))
            continue;
        const obj = parseJson(data);
        if (!isLottieAnimation(obj))
            continue;
        const r = analyze(obj);
        mojibake += r.encoding.mojibake;
        nonNfc += r.encoding.nonNfc;
        overLimit += r.precision.overLimit;
        embeddedCount += r.embeddedImages.count;
        embeddedBytes += r.embeddedImages.approxBytes;
        maxDecimals = r.precision.maxDecimals;
        for (const s of r.encoding.samples)
            if (samples.length < 5)
                samples.push(s);
    }
    return {
        sizeBytes: bytes.length,
        encoding: { mojibake, nonNfc, samples },
        embeddedImages: { count: embeddedCount, approxBytes: embeddedBytes },
        precision: { overLimit, maxDecimals },
    };
}
/**
 * Repair (and optionally shrink) every Lottie animation inside a `.lottie`
 * archive, preserving all other entries (manifest, images, themes) byte-for-byte.
 * Returns the repacked archive bytes.
 */
export function fixDotLottie(bytes, options = {}) {
    const files = unzipSync(bytes);
    const out = {};
    let fixed = 0;
    let rounded = 0;
    let removed = 0;
    const samples = [];
    for (const [name, data] of Object.entries(files)) {
        if (name.toLowerCase().endsWith(".json")) {
            const obj = parseJson(data);
            if (isLottieAnimation(obj)) {
                const { data: fixedObj, report } = fix(obj, options);
                fixed += report.encoding.fixed;
                if (report.precision)
                    rounded += report.precision.rounded;
                if (report.stripMeta)
                    removed += report.stripMeta.removed;
                for (const s of report.encoding.samples)
                    if (samples.length < 5)
                        samples.push(s);
                out[name] = strToU8(JSON.stringify(fixedObj));
                continue;
            }
        }
        out[name] = data; // preserve non-animation entries unchanged
    }
    const zipped = zipSync(out, { level: 6 });
    return {
        data: zipped,
        report: {
            encoding: { fixed, samples },
            precision: options.precision != null ? { rounded } : null,
            stripMeta: options.stripMeta ? { removed } : null,
            sizeBefore: bytes.length,
            sizeAfter: zipped.length,
        },
    };
}
//# sourceMappingURL=dotlottie.js.map