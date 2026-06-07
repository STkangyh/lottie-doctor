import { strFromU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  analyze,
  analyzeDotLottie,
  fix,
  fixDotLottie,
  isDotLottie,
} from "../src/index.js";

/** "온보딩 화면" stored in decomposed (NFD) form. */
const NFD = "온보딩 화면".normalize("NFC").normalize("NFD");
const NFC = "온보딩 화면".normalize("NFC");

/** Double-encoded mojibake: UTF-8 bytes of "손 팔" misread as Latin-1. */
const MOJIBAKE = Buffer.from("손 팔", "utf8").toString("latin1");
/** The exact real-world shape: NFD-decomposed Korean THEN double-encoded. */
const NFD_MOJIBAKE = Buffer.from("손".normalize("NFD"), "utf8").toString("latin1");

function sampleLottie() {
  return {
    v: "5.7.0",
    fr: 30,
    ip: 0,
    op: 60,
    w: 100,
    h: 100,
    nm: NFD,
    assets: [
      { id: "image_0", e: 1, p: "data:image/png;base64,AAAABBBBCCCC", u: "", w: 10, h: 10 },
      { id: "image_1", e: 0, p: "external.png", u: "images/" },
    ],
    layers: [
      {
        ty: 5,
        nm: NFD,
        ks: { p: { a: 0, k: [12.3456789, 0.123456789, 0] } },
      },
    ],
  };
}

describe("analyze", () => {
  it("detects decomposed (non-NFC) strings", () => {
    const r = analyze(sampleLottie());
    expect(r.encoding.nonNfc).toBe(2); // root nm + layer nm
    expect(r.encoding.samples.length).toBeGreaterThan(0);
  });

  it("counts only embedded images, not external refs", () => {
    expect(analyze(sampleLottie()).embeddedImages.count).toBe(1);
  });

  it("flags over-precise numbers", () => {
    const r = analyze(sampleLottie(), { maxDecimals: 3 });
    expect(r.precision.overLimit).toBe(2); // the two long decimals
  });

  it("does not flag clean NFC text", () => {
    const clean = sampleLottie();
    clean.nm = NFC;
    clean.layers[0]!.nm = NFC;
    expect(analyze(clean).encoding.nonNfc).toBe(0);
  });

  it("accepts a raw JSON string", () => {
    const r = analyze(JSON.stringify(sampleLottie()));
    expect(r.encoding.nonNfc).toBe(2);
  });

  it("detects double-encoded mojibake separately from NFD", () => {
    const m = sampleLottie() as Record<string, unknown>;
    m.nm = MOJIBAKE;
    const r = analyze(m);
    expect(r.encoding.mojibake).toBe(1);
  });
});

describe("mojibake repair", () => {
  it("restores UTF-8-misread-as-Latin-1 text", () => {
    const m = sampleLottie() as Record<string, unknown>;
    m.nm = MOJIBAKE;
    const { data, report } = fix(m);
    expect(data.nm).toBe("손 팔");
    expect(report.encoding.fixed).toBeGreaterThan(0);
  });

  it("handles the real-world NFD-then-double-encoded case", () => {
    const m = sampleLottie() as Record<string, unknown>;
    m.nm = NFD_MOJIBAKE;
    const { data } = fix(m);
    expect(data.nm).toBe("손"); // bytes recovered AND recomposed to NFC
  });

  it("leaves legitimate accented text alone (no false positives)", () => {
    const accented = "café résumé".normalize("NFC");
    const m = sampleLottie() as Record<string, unknown>;
    m.nm = accented;
    const { data, report } = fix(m);
    expect(data.nm).toBe(accented); // untouched
    expect(report.encoding.fixed).toBe(1); // only the NFD layer nm is repaired
  });
});

describe("fix", () => {
  it("normalizes decomposed text to NFC", () => {
    const { data, report } = fix(sampleLottie());
    expect(data.nm).toBe(NFC);
    expect((data.nm as string).normalize("NFC")).toBe(data.nm);
    expect(report.encoding.fixed).toBe(2);
  });

  it("does not mutate the caller's object", () => {
    const input = sampleLottie();
    fix(input);
    expect(input.nm).toBe(NFD); // original untouched
  });

  it("leaves embedded base64 image data alone", () => {
    const { data } = fix(sampleLottie());
    const asset = (data.assets as Array<{ p: string }>)[0]!;
    expect(asset.p).toBe("data:image/png;base64,AAAABBBBCCCC");
  });

  it("is idempotent: a second pass finds nothing to fix", () => {
    const { data } = fix(sampleLottie());
    const second = fix(data);
    expect(second.report.encoding.fixed).toBe(0);
  });

  it("rounds numbers when precision is set", () => {
    const { data, report } = fix(sampleLottie(), { precision: 3 });
    const k = (data.layers as Array<{ ks: { p: { k: number[] } } }>)[0]!.ks.p.k;
    expect(k[0]).toBe(12.346);
    expect(report.precision?.rounded).toBe(2);
  });

  it("strips editor metadata only when asked", () => {
    const withMeta = sampleLottie() as Record<string, unknown>;
    (withMeta.layers as Array<Record<string, unknown>>)[0]!.mn = "ADBE Vector Group";
    const { data } = fix(withMeta, { stripMeta: true });
    expect((data.layers as Array<Record<string, unknown>>)[0]!.mn).toBeUndefined();
  });

  it("reports size before and after", () => {
    const { report } = fix(sampleLottie(), { precision: 3 });
    expect(report.sizeAfter).toBeLessThanOrEqual(report.sizeBefore);
  });
});

describe("dotLottie (.lottie)", () => {
  function buildDotLottie() {
    const anim = sampleLottie() as Record<string, unknown>;
    anim.nm = MOJIBAKE; // corrupt the animation's text
    return zipSync({
      "manifest.json": new TextEncoder().encode(
        JSON.stringify({ animations: [{ id: "main" }] }),
      ),
      "animations/main.json": new TextEncoder().encode(JSON.stringify(anim)),
      "images/img_0.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]), // fake PNG
    });
  }

  it("recognizes the ZIP signature", () => {
    expect(isDotLottie(buildDotLottie())).toBe(true);
    expect(isDotLottie(new TextEncoder().encode("{not a zip}"))).toBe(false);
  });

  it("analyzes animations inside the archive", () => {
    const r = analyzeDotLottie(buildDotLottie());
    expect(r.encoding.mojibake).toBeGreaterThan(0);
  });

  it("repairs animations and repacks a valid archive", () => {
    const { data, report } = fixDotLottie(buildDotLottie());
    expect(report.encoding.fixed).toBeGreaterThan(0);
    expect(isDotLottie(data)).toBe(true);

    const files = unzipSync(data);
    const anim = JSON.parse(strFromU8(files["animations/main.json"]!));
    expect(anim.nm).toBe("손 팔"); // repaired
  });

  it("preserves non-animation entries byte-for-byte", () => {
    const before = unzipSync(buildDotLottie());
    const after = unzipSync(fixDotLottie(buildDotLottie()).data);
    expect(after["images/img_0.png"]).toEqual(before["images/img_0.png"]);
    expect(after["manifest.json"]).toEqual(before["manifest.json"]);
  });
});
