// Gate: compare current test results against the known-fails baseline.
// PASS if NO test goes pass(baseline) → fail(now). New tests are allowed.
// Usage: node tests/__baseline__/verify-no-regression.mjs <current-results.json>
//
// known-fails.txt holds one "tests/<file> :: <full test name>" per line; "#" lines are comments.
// Baseline entries whose test now passes are reported as stale, so the file can be pruned.
//
// Fork-local (was upstream): the file path used to be derived with `f.name.split("/app/")`, which only
// works inside the Docker image; on a plain checkout every key became "undefined :: ..." and all known
// failures looked like regressions. Keys are now anchored on the tests directory, so a checkout, another
// checkout, and the container image all produce identical keys.
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const here = dirname(fileURLToPath(import.meta.url)); // <repo>/tests/__baseline__
const testsRoot = resolve(here, ".."); // <repo>/tests - same layout in-container (/app) and on a checkout

const knownFails = new Set(
  readFileSync(resolve(here, "known-fails.txt"), "utf8")
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("#"))
);

const resultsPath = process.argv[2];
if (!resultsPath) {
  console.error("Missing results.json path");
  process.exit(2);
}

// vitest reports absolute paths; the baseline stores repo-relative ones ("tests/<file> :: <name>").
// Anchor on the tests directory rather than a hard-coded "/app/" prefix, so results from this
// checkout, from another checkout, or from inside the container all key the same way.
const toRepoRel = (p) => {
  const norm = p.replaceAll("\\", "/");
  if (norm.startsWith(testsRoot + "/")) return "tests/" + norm.slice(testsRoot.length + 1);
  const i = norm.indexOf("/tests/");
  return i >= 0 ? norm.slice(i + 1) : norm;
};

const r = JSON.parse(readFileSync(resultsPath, "utf8"));
const nowFails = (r.testResults ?? []).flatMap((f) => {
  const rel = toRepoRel(f.name);
  const failed = (f.assertionResults ?? []).filter((a) => a.status === "failed");
  const keys = failed.map((a) => `${rel} :: ${a.fullName}`);
  // A suite that cannot load, or that contains no collectable tests, fails at FILE level: vitest 4
  // sets status="failed" plus a message but emits no failed assertion. Without this the gate is blind
  // to broken imports and to test files written for a different runner.
  if (f.status === "failed" && failed.length === 0) keys.push(`${rel} :: <suite failed to load>`);
  return keys;
});
const nowFailSet = new Set(nowFails);

const regressions = [...nowFailSet].filter((f) => !knownFails.has(f));
const stale = [...knownFails].filter((f) => !nowFailSet.has(f));

if (regressions.length) {
  console.error(`\n❌ REGRESSION: ${regressions.length} test pass→fail:\n`);
  regressions.forEach((f) => console.error("  - " + f));
} else {
  console.log(
    `✅ No regression. (now fails=${nowFailSet.size}, baseline known=${knownFails.size}, all known)`
  );
}

if (stale.length) {
  console.log(`\n⚠️  ${stale.length} baseline entries now PASS — prune from known-fails.txt:`);
  stale.forEach((f) => console.log("  - " + f));
}

process.exit(regressions.length ? 1 : 0);
