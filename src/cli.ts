#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { analyze } from "./analyze.js";
import { analyzeDotLottie, fixDotLottie } from "./dotlottie.js";
import { fix } from "./fix.js";
import type { AnalysisReport } from "./types.js";

const isLottieFile = (f: string) => f.toLowerCase().endsWith(".lottie");

function analyzeFile(f: string): AnalysisReport {
  return isLottieFile(f)
    ? analyzeDotLottie(readFileSync(f))
    : analyze(readFileSync(f, "utf8"));
}

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) =>
  useColor ? `\x1b[${code}m${s}\x1b[0m` : s;
const c = {
  red: paint("31"),
  green: paint("32"),
  yellow: paint("33"),
  dim: paint("2"),
  bold: paint("1"),
};

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

const HELP = `lottie-doctor — diagnose and repair broken Lottie files (.json and .lottie)

Usage:
  lottie-doctor check <files...> [--max-size <KB>] [--json]
  lottie-doctor fix <file> [-o <out>] [--write] [--precision <n>] [--strip-meta]

check   Report encoding/size problems. Exits 1 if any file fails (great for CI).
fix     Repair a file. Fixes mojibake + NFC by default; size flags are opt-in.
        Works on raw .json and dotLottie .lottie (ZIP) archives.

Options:
  -o, --output <path>   Write fixed output here (default: <name>.fixed.json)
  -w, --write           Overwrite the input file in place
  -p, --precision <n>   Round numbers to n decimals (shrinks file)
      --strip-meta      Drop editor-only metadata (mn, ix)
      --max-size <KB>   check: fail if a file exceeds this size
      --json            check: emit machine-readable JSON
  -h, --help            Show this help
`;

function reportLines(name: string, r: AnalysisReport, maxSizeKb?: number): {
  lines: string[];
  failed: boolean;
} {
  const lines: string[] = [];
  let failed = false;

  const oversize = maxSizeKb != null && r.sizeBytes > maxSizeKb * 1024;
  lines.push(
    `${c.bold(name)}  ${oversize ? c.red(fmtBytes(r.sizeBytes)) : c.dim(fmtBytes(r.sizeBytes))}`,
  );

  if (r.encoding.mojibake > 0) {
    failed = true;
    lines.push(
      `  ${c.red("✖ encoding")}   ${r.encoding.mojibake} double-encoded string(s) (mojibake) — corrupted text`,
    );
  }
  if (r.encoding.nonNfc > 0) {
    failed = true;
    lines.push(
      `  ${c.red("✖ encoding")}   ${r.encoding.nonNfc} decomposed string(s) (NFD) — not NFC-normalized`,
    );
  }
  const sample = r.encoding.samples[0];
  if (sample) {
    lines.push(`       ${c.dim(`e.g. "${sample.before}" → "${sample.after}"`)}`);
  }
  if (oversize) {
    lines.push(
      `  ${c.red("✖ size")}       ${fmtBytes(r.sizeBytes)} exceeds limit of ${maxSizeKb} KB`,
    );
  }
  if (r.embeddedImages.count > 0) {
    lines.push(
      `  ${c.yellow("⚠ images")}     ${r.embeddedImages.count} embedded image(s) (~${fmtBytes(r.embeddedImages.approxBytes)}) — consider externalizing`,
    );
  }
  if (r.precision.overLimit > 0) {
    lines.push(
      `  ${c.yellow("⚠ precision")}  ${r.precision.overLimit} number(s) over ${r.precision.maxDecimals} decimals — try ${c.dim("fix --precision " + r.precision.maxDecimals)}`,
    );
  }
  if (r.encoding.mojibake === 0 && r.encoding.nonNfc === 0 && !oversize) {
    lines.push(`  ${c.green("✔ healthy")}`);
  }
  return { lines, failed };
}

function cmdCheck(
  files: string[],
  opts: { maxSize?: number; json: boolean },
): number {
  if (files.length === 0) {
    console.error(c.red("error: no files given to check"));
    return 2;
  }
  const reports = files.map((f) => ({ file: f, report: analyzeFile(f) }));

  if (opts.json) {
    console.log(JSON.stringify(reports, null, 2));
    return reports.some(
      (r) => r.report.encoding.mojibake > 0 || r.report.encoding.nonNfc > 0,
    )
      ? 1
      : 0;
  }

  let anyFailed = false;
  for (const { file, report } of reports) {
    const { lines, failed } = reportLines(basename(file), report, opts.maxSize);
    anyFailed = anyFailed || failed;
    console.log(lines.join("\n"));
    if (failed) console.log(`  ${c.dim(`→ run: lottie-doctor fix ${file}`)}`);
    console.log();
  }
  return anyFailed ? 1 : 0;
}

function cmdFix(
  file: string | undefined,
  opts: {
    output?: string;
    write: boolean;
    precision: number | null;
    stripMeta: boolean;
  },
): number {
  if (!file) {
    console.error(c.red("error: fix needs a file"));
    return 2;
  }
  const fixOpts = { precision: opts.precision, stripMeta: opts.stripMeta };
  let report;
  let serialized: string | Uint8Array;
  let defaultOut: string;

  if (isLottieFile(file)) {
    const result = fixDotLottie(readFileSync(file), fixOpts);
    report = result.report;
    serialized = result.data;
    defaultOut = file.replace(/\.lottie$/i, "") + ".fixed.lottie";
  } else {
    const result = fix(readFileSync(file, "utf8"), fixOpts);
    report = result.report;
    serialized = JSON.stringify(result.data);
    defaultOut = file.replace(/\.json$/i, "") + ".fixed.json";
  }

  const out = opts.write ? file : (opts.output ?? defaultOut);
  writeFileSync(out, serialized);

  const delta = report.sizeBefore - report.sizeAfter;
  const pct =
    report.sizeBefore > 0 ? ((delta / report.sizeBefore) * 100).toFixed(1) : "0.0";

  console.log(`${c.green("✔")} ${basename(file)} → ${c.bold(basename(out))}`);
  console.log(
    `  encoding   ${report.encoding.fixed} string(s) repaired (mojibake / NFC)`,
  );
  if (report.encoding.samples[0]) {
    const s = report.encoding.samples[0];
    console.log(`  ${c.dim(`           "${s.before}" → "${s.after}"`)}`);
  }
  if (report.precision) {
    console.log(`  precision  ${report.precision.rounded} number(s) rounded`);
  }
  if (report.stripMeta) {
    console.log(`  metadata   ${report.stripMeta.removed} key(s) removed`);
  }
  console.log(
    `  size       ${fmtBytes(report.sizeBefore)} → ${fmtBytes(report.sizeAfter)} (${c.green(`-${pct}%`)})`,
  );
  return 0;
}

function main(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: "string", short: "o" },
      write: { type: "boolean", short: "w", default: false },
      precision: { type: "string", short: "p" },
      "strip-meta": { type: "boolean", default: false },
      "max-size": { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }

  const [command, ...rest] = positionals;
  switch (command) {
    case "check":
      return cmdCheck(rest, {
        maxSize: values["max-size"] ? Number(values["max-size"]) : undefined,
        json: values.json,
      });
    case "fix":
      return cmdFix(rest[0], {
        output: values.output,
        write: values.write,
        precision: values.precision != null ? Number(values.precision) : null,
        stripMeta: values["strip-meta"],
      });
    default:
      console.error(c.red(`unknown command: ${command}`));
      console.log(HELP);
      return 2;
  }
}

process.exit(main());
