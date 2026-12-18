// cumoh: peer stats
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const VERSION = "0.3.7";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

type Key = [number, number, number, number, (string | number)[]];

/** Sort key: pre-releases sort before the release with the same core version. */
export function key(v: string): Key | null {
  const m = SEMVER.exec(v);
  if (!m) return null;
  const ids = m[4] ? m[4].split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : x)) : [];
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? 0 : 1, ids];
}

export function compare(a: Key, b: Key): number {
  for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return (a[i] as number) < (b[i] as number) ? -1 : 1;
  for (let i = 0; i < Math.min(a[4].length, b[4].length); i++) {
    const x = a[4][i], y = b[4][i];
    if (x === y) continue;
    if (typeof x === typeof y) return x < y ? -1 : 1;
    return typeof x === "number" ? -1 : 1; // numeric identifiers sort before alphanumeric ones
  }
  return Math.sign(a[4].length - b[4].length);
}

export interface Result { status: "pass" | "note" | "repair"; note: string; fixed: string }

export function check(raw: string): Result {
  const v = raw.trim();
  const mk = (status: Result["status"], note: string, fixed = v): Result => ({ status, note, fixed });
  const caret = /^([\^~])(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (caret) {
    const [, op, a, b, c] = caret;
    const hi = op === "~" ? `${a}.${Number(b) + 1}.0` : a !== "0" ? `${Number(a) + 1}.0.0` : b !== "0" ? `0.${Number(b) + 1}.0` : `0.0.${Number(c) + 1}`;
    return mk("note", `caret ranges treat 0.x versions differently from 1.x and above: ${v} means >=${a}.${b}.${c} <${hi}`);
  }
  if (/^v\d/i.test(v) && SEMVER.test(v.slice(1))) return mk("repair", "a leading v is common in tags but not part of the semver grammar", v.slice(1));
  if (/(^|\.)0\d/.test(v.split(/[-+]/)[0])) return mk("note", "leading zeros in numeric fields are invalid");
  const m = SEMVER.exec(v);
  if (!m) return mk("note", "not a valid semantic version");
  if (m[4]) return mk("note", `pre-release versions sort before the release with the same core version (${m[1]}.${m[2]}.${m[3]})`);
  if (m[5]) return mk("pass", "build metadata after + is ignored for precedence");
  return mk("pass", "valid release version");
}

export function run(argv: string[]): number {
  let silent = false, ndjson = false, stdin = false, write = false, limit = Infinity, file = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--silent") silent = true;
    else if (a === "--write") write = true;
    else if (a === "-") stdin = true;
    else if (a === "--limit") {
      limit = Number(argv[++i]);
      if (!Number.isInteger(limit) || limit < 1) { console.error("cumoh: --limit needs a positive integer"); return 2; }
    } else if (a === "--format") {
      if (argv[++i] !== "ndjson") { console.error("cumoh: --format only supports ndjson"); return 2; }
      ndjson = true;
    } else if (a.startsWith("--")) { console.error(`cumoh: unknown option ${a}`); return 2; }
    else file = a;
  }
  if (!stdin && !file) { console.error("usage: cumoh FILE"); return 2; }
  let text: string;
  try { text = readFileSync(stdin ? 0 : file, "utf8"); }
  catch { console.error(`cumoh: cannot read ${stdin ? "stdin" : file}`); return 2; }
  const rows = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#")).slice(0, limit);
  let found = 0, pre = 0;
  const seen: Key[] = [], fixed: string[] = [];
  rows.forEach((row, idx) => {
    const r = check(row);
    const k = key(r.fixed);
    let note = r.note, status = r.status;
    if (k) {
      if (k[3] === 0) pre++;
      const dup = seen.findIndex((s) => compare(s, k) === 0);
      if (dup >= 0 && status === "pass") { status = "note"; note = `same precedence as version #${dup + 1}`; }
    }
    seen.push(k ?? ([0, 0, 0, 0, []] as Key));
    fixed.push(r.fixed);
    if (status !== "pass") found++;
    if (!silent) console.log(ndjson ? JSON.stringify({ version: idx + 1, status, note }) : `cumoh [${status}] version #${idx + 1}: ${note}`);
  });
  const valid = rows.map((r) => key(check(r).fixed)).filter((k): k is Key => k !== null).sort(compare);
  if (rows.length && !silent) {
    const fmt = (k: Key) => `${k[0]}.${k[1]}.${k[2]}${k[3] === 0 ? "-" + k[4].join(".") : ""}`;
    const s = { total: rows.length, valid: valid.length, prerelease: pre, oldest: valid.length ? fmt(valid[0]) : null, newest: valid.length ? fmt(valid[valid.length - 1]) : null };
    console.log(ndjson ? JSON.stringify({ stats: s }) : `cumoh [pass] peer stats: ${s.total} versions, ${s.valid} valid, ${s.prerelease} pre-release, oldest ${s.oldest}, newest ${s.newest}`);
  }
  if (write) {
    const out = fixed.join("\n") + "\n";
    if (stdin) process.stdout.write(out);
    else writeFileSync(`${file}.fixed`, out);
  }
  return found ? 1 : 0;
}

export function selfTest(): void {
  const eq = (a: unknown, b: unknown) => { if (a !== b) throw new Error(`${a} !== ${b}`); };
  eq(check("1.2.3").status, "pass");
  eq(check("v1.2.3").fixed, "1.2.3");
  eq(check("01.2.3").status, "note");
  eq(check("^0.2.3").note.includes("<0.3.0"), true);
  eq(check("1.0.0-rc.1").status, "note");
  eq(compare(key("1.0.0-alpha")!, key("1.0.0")!), -1);
  eq(compare(key("1.0.0-2")!, key("1.0.0-alpha")!), -1);
  eq(compare(key("1.0.0+a")!, key("1.0.0+b")!), 0);
  eq(run([]), 2);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) { selfTest(); console.log("self-test ok"); process.exit(0); }
  process.exitCode = run(args);
}
