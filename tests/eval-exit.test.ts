/**
 * `npm run eval -- --mode mock` must end on its own once the results are written,
 * so a scripted or CI eval run never hangs (defect: the process stayed alive,
 * idle, after printing the table).
 *
 * The eval runs here in a scratch folder with the repository's sources and
 * prompts linked in, so it opens its own local PGlite database (.data/pglite)
 * instead of the developer's. It runs twice: the hang showed only once that
 * database already existed from an earlier run.
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "..");
const LIMIT_MS = 45_000;
// Resolved from the repository: the eval runs in a scratch folder with no node_modules.
const tsxLoader = createRequire(import.meta.url).resolve("tsx");

let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "eval-exit-"));
  for (const d of ["sources", "prompts"]) await fs.symlink(path.join(repo, d), path.join(dir, d), "dir");
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function runEval(): Promise<{ code: number | null; ended: boolean; output: string }> {
  return new Promise((resolve) => {
    // The vitest config turns the local database off for tests; the eval's own run keeps it on.
    // spawn leaves out variables whose value is undefined.
    const env: NodeJS.ProcessEnv = { ...process.env, VERCEL: undefined, DATABASE_URL: undefined, TSX_TSCONFIG_PATH: path.join(repo, "tsconfig.json") };
    const child = spawn(
      process.execPath,
      ["--import", tsxLoader, path.join(repo, "eval/run-eval.ts"), "--mode", "mock", "--limit", "3", "--file", path.join(repo, "eval/questions.jsonl")],
      { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ code: null, ended: false, output });
    }, LIMIT_MS);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, ended: true, output });
    });
  });
}

describe("eval runner", () => {
  it(
    "exits by itself after writing results, also when its local database already exists",
    async () => {
      for (const run of ["first", "second"]) {
        const r = await runEval();
        expect({ run, ended: r.ended, code: r.code }, r.output).toEqual({ run, ended: true, code: 0 });
        const json = JSON.parse(await fs.readFile(path.join(dir, "eval/results/latest.json"), "utf8"));
        expect(json).toHaveLength(3);
      }
      // The run must have opened the local database; otherwise this test proves nothing about closing it.
      await expect(fs.stat(path.join(dir, ".data/pglite/PG_VERSION"))).resolves.toBeTruthy();
    },
    2 * LIMIT_MS + 10_000,
  );
});
