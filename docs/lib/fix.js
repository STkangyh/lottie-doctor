import { DATA_URI, byteLength, repairMojibake, truncate } from "./util.js";
/**
 * Editor-only metadata keys safe to drop for production playback.
 * Kept deliberately conservative: `mn` (After Effects match name) and `ix`
 * (property index) carry no runtime meaning for renderers.
 */
const META_KEYS = new Set(["mn", "ix"]);
function mutate(node, m) {
    if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++)
            node[i] = mutateValue(node[i], m);
        return;
    }
    if (node && typeof node === "object") {
        const rec = node;
        for (const k of Object.keys(rec)) {
            if (m.dropKey(k)) {
                delete rec[k];
                continue;
            }
            rec[k] = mutateValue(rec[k], m);
        }
    }
}
function mutateValue(v, m) {
    if (typeof v === "string")
        return m.string(v);
    if (typeof v === "number")
        return m.number(v);
    if (v && typeof v === "object") {
        mutate(v, m);
        return v;
    }
    return v;
}
/**
 * Repair (and optionally shrink) a Lottie file.
 *
 * By default this losslessly repairs broken text — double-encoded mojibake
 * (UTF-8 misread as Latin-1) followed by Unicode NFC normalization. Pass
 * `precision` and/or `stripMeta` to also reduce file size. The input is never
 * mutated; a fixed copy is returned.
 *
 * @param input Raw JSON text or an already-parsed Lottie object.
 */
export function fix(input, options = {}) {
    const { repair = true, normalize = true, precision = null, stripMeta = false, } = options;
    const sizeBefore = byteLength(input);
    const data = typeof input === "string" ? JSON.parse(input) : structuredClone(input);
    let fixed = 0;
    const samples = [];
    let rounded = 0;
    let removed = 0;
    const factor = precision != null ? 10 ** precision : 0;
    mutate(data, {
        string(s) {
            if (DATA_URI.test(s))
                return s;
            let out = s;
            if (repair)
                out = repairMojibake(out);
            if (normalize)
                out = out.normalize("NFC");
            if (out !== s) {
                fixed++;
                if (samples.length < 5)
                    samples.push({ before: truncate(s), after: truncate(out) });
            }
            return out;
        },
        number(n) {
            if (precision == null || Number.isInteger(n))
                return n;
            const r = Math.round(n * factor) / factor;
            if (r !== n)
                rounded++;
            return r;
        },
        dropKey(key) {
            if (stripMeta && META_KEYS.has(key)) {
                removed++;
                return true;
            }
            return false;
        },
    });
    return {
        data,
        report: {
            encoding: { fixed, samples },
            precision: precision != null ? { rounded } : null,
            stripMeta: stripMeta ? { removed } : null,
            sizeBefore,
            sizeAfter: byteLength(data),
        },
    };
}
//# sourceMappingURL=fix.js.map