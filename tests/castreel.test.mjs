import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const skillsDir = new URL("../skills/", import.meta.url);
const script = new URL("castreel-shorts/scripts/castreel.mjs", skillsDir).pathname;
const JOB = "a".repeat(24);

/** Runs the script against a fake Castreel, with its own empty config folder. */
async function setup(t, routes) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const key = `${req.method} ${req.url}`;
    requests.push({ key, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
    const [status, data] = routes[key] ?? [404, { error: `No route for ${key}` }];
    res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const home = mkdtempSync(join(tmpdir(), "castreel-"));
  const url = `http://127.0.0.1:${server.address().port}`;
  const run = (args, env = {}) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [script, ...args],
        { env: { PATH: process.env.PATH, XDG_CONFIG_HOME: home, CASTREEL_URL: url, ...env } },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })
      );
    });
  return { requests, run, home };
}

const signInRoutes = {
  "POST /api/agent/device/code": [
    200,
    { device_code: "dev", user_code: "BCDF-2345", verification_uri_complete: "https://x/y" },
  ],
  "POST /api/agent/device/token": [200, { access_token: "cst_secret", token_type: "bearer" }],
  "GET /api/agent/account": [200, { name: "Sam", plan: "Free" }],
};

async function signIn(run, ...extra) {
  await run(["login", ...extra]);
  return run(["login", "--finish", ...extra]);
}

test("every skill ships the same script and valid frontmatter", () => {
  const original = readFileSync(script, "utf8");
  for (const name of readdirSync(skillsDir)) {
    const read = (path) => readFileSync(new URL(`${name}/${path}`, skillsDir), "utf8");
    assert.equal(read("scripts/castreel.mjs"), original, name);
    const [, frontmatter] = read("SKILL.md").split("---\n");
    assert.match(frontmatter, new RegExp(`^name: ${name}$`, "m"));
    assert.ok(/^description: (.+)$/m.exec(frontmatter)[1].length <= 1024);
  }
});

test("signing in saves the token privately and never prints it", async (t) => {
  const { run, home } = await setup(t, signInRoutes);
  const started = await run(["login"]);
  assert.match(started.stdout, /BCDF-2345/);
  const finished = await run(["login", "--finish"]);
  assert.match(finished.stdout, /"signedInAs": "Sam"/);
  assert.doesNotMatch(started.stdout + finished.stdout + finished.stderr, /cst_|"dev"/);
  const file = join(home, "castreel", "default.json");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).token, "cst_secret");
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("accounts are separate, and a token is never sent to another server", async (t) => {
  const { run, requests } = await setup(t, signInRoutes);
  await signIn(run, "--account", "work");
  assert.equal((await run(["account"])).code, 1);
  assert.equal((await run(["account", "--account", "work"])).code, 0);
  assert.equal((await run(["account", "--account", "../work"])).code, 1);

  const before = requests.length;
  const other = await run(["account", "--account", "work"], { CASTREEL_URL: "http://localhost:1" });
  assert.match(other.stderr, /Not signed in/);
  assert.equal(requests.length, before);
});

test("a Short goes from script to published", async (t) => {
  const { run, requests, home } = await setup(t, {
    ...signInRoutes,
    "POST /api/ai/short": [202, { mode: "async", jobId: JOB }],
    [`GET /api/jobs/${JOB}`]: [200, { status: "ready", url: "https://v/1.mp4", durationSec: 31.6 }],
    "POST /api/shorts": [201, { _id: "s1" }],
  });
  await signIn(run);
  const path = join(home, "script.txt");
  writeFileSync(path, 'Dreams "cost" $5 & a `tick`.\n');
  const rendered = await run(["short", "--title", "Dreams", "--script-file", path]);
  assert.match(rendered.stdout, new RegExp(JOB));
  assert.match((await run(["wait", JOB])).stdout, /https:\/\/v\/1\.mp4/);
  assert.equal((await run(["publish", JOB])).code, 1, "needs a description");
  const published = await run(["publish", JOB, "--description", "Why we dream"]);
  assert.match(published.stdout, /\/shorts\/s1/);

  const last = requests.at(-1);
  assert.equal(last.auth, "Bearer cst_secret");
  assert.deepEqual(last.body, {
    jobId: JOB,
    title: "Dreams",
    description: "Why we dream",
    script: 'Dreams "cost" $5 & a `tick`.',
    voiceType: "af_heart",
  });
});

test("errors are one clear line", async (t) => {
  const { run, home } = await setup(t, {
    ...signInRoutes,
    "POST /api/ai/audio": [402, { error: "You've reached your Free limit." }],
    [`GET /api/jobs/${JOB}`]: [401, { error: "x" }],
  });
  await signIn(run);
  const path = join(home, "s.txt");
  writeFileSync(path, "Hello");
  const cases = [
    [["podcast", "--title", "T", "--script-file", path], /^You've reached your Free limit\.\n$/],
    [["wait", JOB], /^Not signed in to Castreel/],
    [["wait", "../../users"], /^Add the draft ID/],
    [["short", "--title", "T", "--script-file", "/nope"], /^Could not read \/nope\.\n$/],
    [["short", "--bogus"], /bogus/],
    [["dance"], /^Unknown command "dance"/],
  ];
  for (const [args, expected] of cases) {
    const { code, stderr } = await run(args);
    assert.equal(code, 1, args.join(" "));
    assert.match(stderr, expected);
    assert.doesNotMatch(stderr, /\n\s+at /);
  }
});
