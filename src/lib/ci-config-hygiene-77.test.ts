import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Sprint #77: CI workflow hygiene, bundle guard silent-pass fixes, and outage check signal cleanup.

const root = path.resolve(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

describe("sprint 77: GitHub Actions quality workflow", () => {
  const workflow = read(".github/workflows/quality.yml");

  test("uses explicit least-privilege read-only permissions", () => {
    assert.match(workflow, /^permissions:\n {2}contents: read\n/m);
    assert.doesNotMatch(workflow, /contents: write|permissions: write-all/);
  });

  test("cancels superseded pull request runs but never cancels main runs mid-flight", () => {
    assert.match(
      workflow,
      /^concurrency:\n {2}group: .+\n {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}\n/m,
    );
    assert.doesNotMatch(workflow, /cancel-in-progress: true/);
  });

  test("bounds the job with timeout-minutes", () => {
    const match = workflow.match(/^ {4}timeout-minutes: (\d+)$/m);
    assert.ok(match, "timeout-minutes is set on the quality job");
    const minutes = Number(match?.[1]);
    assert.ok(minutes > 0 && minutes <= 30, "timeout-minutes is between 1 and 30, got " + minutes);
  });

  test("runs every quality gate: lint, test, typecheck, build, bundles and outage", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    for (const gate of ["lint", "test", "typecheck", "build", "check:bundles", "check:outage"]) {
      assert.ok(pkg.scripts[gate], "package.json defines " + gate);
      assert.match(workflow, new RegExp("run: bun run " + gate.replace(":", "\\:") + "\\s*$", "m"), gate);
    }
    assert.match(workflow, /bun install --frozen-lockfile/);
    assert.doesNotMatch(workflow, /continue-on-error/);
  });
});

const BUNDLE_SCRIPT = path.join(root, "scripts/check-bundle-isolation.mjs");

function bundleFixture(overrides: Record<string, string | null>) {
  const files: Record<string, string> = {
    "index-a.js": "",
    "site-header-a.js": "",
    "sheet-a.js": "",
    "products._slug-a.js": "",
    "checkout-a.js": "",
    "track-order-a.js": "",
    "support-a.js": "",
    "order._orderNumber-a.js": "",
    "vendor-a.js": "",
    "supabase-a.js": "",
    "esm-a.js": "",
  };
  for (const [name, source] of Object.entries(overrides)) {
    if (source === null) delete files[name];
    else files[name] = source;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "mtdgc-bundles-77-"));
  for (const [name, source] of Object.entries(files)) writeFileSync(path.join(dir, name), source);
  return dir;
}

function runBundle(dir: string) {
  const result = spawnSync(process.execPath, [BUNDLE_SCRIPT, dir], { encoding: "utf8" });
  return { code: result.status, out: (result.stdout ?? "") + (result.stderr ?? "") };
}

describe("sprint 77: bundle isolation guard never silently passes", () => {
  test("passes on a complete fixture", () => {
    const result = runBundle(bundleFixture({ "checkout-a.js": 'import{t}from"./vendor-a.js";' }));
    assert.equal(result.code, 0, result.out);
  });

  test("fails when a guarded chunk statically imports a missing chunk file", () => {
    const result = runBundle(bundleFixture({ "checkout-a.js": 'import{t}from"./gone-a.js";' }));
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /FAIL checkout-a\.js statically imports missing chunk: checkout-a\.js -> gone-a\.js/);
  });

  test("fails when a missing intermediate chunk hides the rest of the graph", () => {
    const result = runBundle(
      bundleFixture({
        "checkout-a.js": 'import{t}from"./vendor-a.js";',
        "vendor-a.js": 'import{t}from"./gone-b.js";',
      }),
    );
    assert.equal(result.code, 1, result.out);
    assert.match(result.out, /missing chunk: checkout-a\.js -> vendor-a\.js -> gone-b\.js/);
  });

  test("detects /assets/supabase-*.js and /assets/esm-*.js static imports", () => {
    const supabase = runBundle(bundleFixture({ "checkout-a.js": 'import{n}from"/assets/supabase-a.js";' }));
    assert.equal(supabase.code, 1, supabase.out);
    assert.match(supabase.out, /statically imports Supabase JS: checkout-a\.js -> supabase-a\.js/);
    const sentry = runBundle(bundleFixture({ "index-a.js": 'export{n}from"/assets/esm-a.js";' }));
    assert.equal(sentry.code, 1, sentry.out);
    assert.match(sentry.out, /statically imports Sentry: index-a\.js -> esm-a\.js/);
  });

  test("detects static Supabase imports with ?query suffixes, .mjs names and backtick specifiers", () => {
    for (const source of [
      'import{n}from"./supabase-a.js?v=1";',
      'import{n}from"./supabase-a.mjs";',
      "import{n}from`./supabase-a.js`;",
      'import"/assets/supabase-a.js#x";',
    ]) {
      const result = runBundle(bundleFixture({ "checkout-a.js": source }));
      assert.equal(result.code, 1, source + "\n" + result.out);
      assert.match(result.out, /statically imports Supabase JS/, source);
    }
  });

  test("still allows dynamic import() of Supabase and Sentry", () => {
    const result = runBundle(
      bundleFixture({ "checkout-a.js": 'const a=()=>import("./supabase-a.js");const b=()=>import(`./esm-a.js`);' }),
    );
    assert.equal(result.code, 0, result.out);
  });
});

describe("sprint 77: outage check stops its child server when interrupted", () => {
  const script = read("scripts/check-outage-http.mjs");

  test("registers SIGINT and SIGTERM handlers that kill only the tracked child PID", () => {
    assert.match(script, /proc\.on\(signal/);
    assert.match(script, /\["SIGINT", 130\]/);
    assert.match(script, /\["SIGTERM", 143\]/);
    assert.match(script, /killChildSync\(activeChild\)/);
    assert.match(script, /installSignalCleanup\(\);/);
    assert.doesNotMatch(script, /pkill|killall/);
  });

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    test(signal + " to the check stops the spawned server", async () => {
      const dir = mkdtempSync(path.join(tmpdir(), "mtdgc-outage-77-"));
      const entry = path.join(dir, "hang-server.mjs");
      // Never responds, so the check stays in its startup wait while the child is alive.
      writeFileSync(
        entry,
        'import http from "node:http";\nhttp.createServer(() => {}).listen(Number(process.env.PORT), process.env.HOST);\nsetInterval(() => {}, 1000);\n',
      );
      const check = spawn(process.execPath, [path.join(root, "scripts/check-outage-http.mjs"), entry], {
        cwd: root,
        stdio: ["ignore", "ignore", "ignore"],
      });
      const checkPid = check.pid!;
      let serverPid = 0;
      try {
        const deadline = Date.now() + 10_000;
        while (!serverPid && Date.now() < deadline) {
          const found = spawnSync("ps", ["-o", "pid=", "--ppid", String(checkPid)], { encoding: "utf8" });
          serverPid = Number((found.stdout ?? "").trim().split(/\s+/)[0] ?? 0) || 0;
          if (!serverPid) await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.ok(serverPid > 0, "server child started");
        process.kill(checkPid, signal);
        const exitDeadline = Date.now() + 8_000;
        let alive = true;
        while (Date.now() < exitDeadline) {
          try {
            process.kill(serverPid, 0);
            await new Promise((resolve) => setTimeout(resolve, 100));
          } catch {
            alive = false;
            break;
          }
        }
        assert.equal(alive, false, "server child " + serverPid + " stopped after " + signal);
      } finally {
        for (const pid of [checkPid, serverPid]) {
          if (!pid) continue;
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // already exited
          }
        }
      }
    });
  }
});
