#!/usr/bin/env node
// Command line for the Castreel skills. Needs Node.js 18.3+ and nothing else.
// The same file ships in every Castreel skill so each one installs on its own.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const HELP = `Usage: node castreel.mjs <command> [options]

  login                 Start signing in. Prints a link and a code.
  login --finish        Finish signing in after the link is approved.
  account               Show the plan, renders left this month, and voices.
  logout                Sign out and revoke this computer's access.

  short                 Render a Short. Uses one render from the plan.
      --title TEXT --script-file PATH [--voice ID] [--speed 0.75-1.5]
      [--visuals photos|ai|solid] [--music none|lofi|cinematic|upbeat]
  podcast               Render a podcast. Uses one render from the plan.
      --title TEXT --script-file PATH [--voice ID] [--speed 0.75-1.5]
  wait DRAFT            Wait for a render, then print its preview link.
  publish DRAFT         Publish a finished draft for everyone to see.
      --description TEXT [--title TEXT] [--no-rss]

  --account NAME        Use a separate Castreel account, such as "work".`;

const SERVER = (process.env.CASTREEL_URL || "https://shorts.leesiyuan.com").replace(/\/+$/, "");
const DRAFT_MS = 24 * 60 * 60 * 1000;
const VISUALS = { photos: "cc0_photos", ai: "ai_storyboard", solid: "solid" };
const DEVICES = { darwin: "Mac", linux: "Linux", win32: "Windows" };

/** A problem to explain in one line rather than with a stack trace */
class Problem extends Error {}

const print = (data) => console.log(JSON.stringify(data, null, 2));

const { values: opts, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        account: { type: "string", default: "default" },
        finish: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        title: { type: "string" },
        description: { type: "string" },
        "script-file": { type: "string" },
        voice: { type: "string", default: "af_heart" },
        speed: { type: "string" },
        visuals: { type: "string", default: "photos" },
        music: { type: "string", default: "none" },
        "no-rss": { type: "boolean" },
      },
    });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
})();

// --- Saved sign-in, one private file per account ----------------------------

const folder = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "castreel");
const file = join(folder, `${opts.account}.json`);

function load() {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    // Never send a sign-in to a different server than the one that issued it
    return saved.server === SERVER ? saved : {};
  } catch {
    return {};
  }
}

function save(state) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify({ ...state, server: SERVER }, null, 2), { mode: 0o600 });
}

// --- Talking to Castreel -----------------------------------------------------

async function send(method, path, { token, body } = {}) {
  let res;
  try {
    res = await fetch(SERVER + path, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(110_000),
    });
  } catch (error) {
    throw new Problem(
      error.name === "TimeoutError"
        ? "Castreel took too long to answer. If you were rendering or publishing, run `account` and check your profile before trying again."
        : `Could not reach ${SERVER}. Check your connection.`
    );
  }
  return { status: res.status, ok: res.ok, data: await res.json().catch(() => ({})) };
}

async function call(method, path, body) {
  const { token } = load();
  const signIn = "Not signed in to Castreel. Run `login` first.";
  if (!token) throw new Problem(signIn);
  const { ok, status, data } = await send(method, path, { token, body });
  if (status === 401) throw new Problem(signIn);
  if (!ok) throw new Problem(data.error || `Castreel returned an error (${status}).`);
  return data;
}

// --- Commands ----------------------------------------------------------------

async function login() {
  const state = load();
  if (!opts.finish) {
    const { ok, status, data } = await send("POST", "/api/agent/device/code", {
      body: { name: `Agent on ${DEVICES[process.platform] ?? process.platform}` },
    });
    if (!ok) throw new Problem(data.error || `Could not start sign-in (${status}).`);
    save({ ...state, pending: data.device_code });
    return print({
      link: data.verification_uri_complete,
      code: data.user_code,
      next: "Show the link and code to the user. Once they approve it, run `login --finish`. The code lasts 10 minutes.",
    });
  }

  if (!state.pending) throw new Problem("No sign-in to finish. Run `login` first.");
  const until = Date.now() + 90_000;
  for (;;) {
    const { data } = await send("POST", "/api/agent/device/token", {
      body: { device_code: state.pending },
    });
    if (data.access_token) {
      save({ token: data.access_token });
      const account = await call("GET", "/api/agent/account");
      return print({ signedInAs: account.name, plan: account.plan });
    }
    if (data.error === "authorization_pending") {
      if (Date.now() > until) {
        return print({ status: "Not approved yet. Run `login --finish` again once it is." });
      }
      await sleep(5000);
      continue;
    }
    save({ ...state, pending: undefined });
    if (data.error === "access_denied") throw new Problem("Sign-in was declined.");
    if (data.error === "expired_token") throw new Problem("The code expired. Run `login` again.");
    throw new Problem(data.error || "Could not finish signing in.");
  }
}

async function logout() {
  const { token } = load();
  if (token) {
    const { ok } = await send("DELETE", "/api/agent/tokens", { token });
    if (!ok) throw new Problem("Could not sign out. Please try again.");
  }
  rmSync(file, { force: true });
  print({ signedOut: true });
}

function readScript() {
  if (!opts["script-file"]) throw new Problem("Add --script-file with the path to the script.");
  let script;
  try {
    script = readFileSync(opts["script-file"], "utf8").trim();
  } catch {
    throw new Problem(`Could not read ${opts["script-file"]}.`);
  }
  if (!script) throw new Problem("The script is empty.");
  return script;
}

async function render(kind) {
  if (!opts.title?.trim()) throw new Problem("Add --title.");
  if (!VISUALS[opts.visuals]) throw new Problem("--visuals must be photos, ai, or solid.");
  const script = readScript();
  const speed = opts.speed === undefined ? 1 : Number(opts.speed);
  if (!Number.isFinite(speed)) throw new Problem("--speed must be a number, such as 1.1.");

  const common = { input: script, voice: opts.voice, speed };
  const { jobId, visualFallbackNote } =
    kind === "short"
      ? await call("POST", "/api/ai/short", {
          ...common,
          title: opts.title,
          visualMode: VISUALS[opts.visuals],
          bgMusic: opts.music,
        })
      : await call("POST", "/api/ai/audio", common);
  if (!jobId) throw new Problem("This Castreel server can't render in the background.");

  // Kept so `publish` doesn't need everything typed again
  const state = load();
  const recent = Object.entries(state.drafts ?? {}).filter(
    ([, draft]) => Date.now() - draft.at < DRAFT_MS
  );
  save({
    ...state,
    drafts: {
      ...Object.fromEntries(recent),
      [jobId]: { kind, title: opts.title, script, voice: opts.voice, at: Date.now() },
    },
  });
  print({
    draft: jobId,
    ...(visualFallbackNote ? { note: visualFallbackNote } : {}),
    next: `Run \`wait ${jobId}\`. Rendering usually takes one to three minutes.`,
  });
}

function draftId() {
  const id = positionals[1];
  if (!/^[a-f0-9]{24}$/.test(id ?? "")) throw new Problem("Add the draft ID printed when rendering.");
  return id;
}

async function wait() {
  const id = draftId();
  const until = Date.now() + 95_000;
  for (;;) {
    const job = await call("GET", `/api/jobs/${id}`);
    if (job.status === "ready") {
      return print({
        draft: id,
        preview: job.url,
        seconds: Math.round(job.durationSec),
        next: "Show the preview link to the user. Publish only after they approve it. Drafts are kept for 24 hours.",
      });
    }
    if (job.status === "failed") {
      throw new Problem(`Rendering failed: ${job.error || "unknown error"}. It didn't use up a render.`);
    }
    if (Date.now() > until) return print({ status: `Still rendering. Run \`wait ${id}\` again.` });
    await sleep(5000);
  }
}

async function publish() {
  const id = draftId();
  const draft = load().drafts?.[id];
  if (!draft) throw new Problem("This draft wasn't made with this account on this computer.");
  const title = opts.title ?? draft.title;
  const description = opts.description?.trim();
  if (!description) throw new Problem("Add --description.");

  const isShort = draft.kind === "short";
  const { _id } = isShort
    ? await call("POST", "/api/shorts", {
        jobId: id,
        title,
        description,
        script: draft.script,
        voiceType: draft.voice,
      })
    : await call("POST", "/api/podcasts", {
        jobId: id,
        podcastTitle: title,
        podcastDescription: description,
        voicePrompt: draft.script,
        voiceType: draft.voice,
        includeInSpotifyRss: !opts["no-rss"],
      });
  print({ published: `${SERVER}/${isShort ? "shorts" : "podcasts"}/${_id}` });
}

const commands = {
  login,
  logout,
  account: async () => print(await call("GET", "/api/agent/account")),
  short: () => render("short"),
  podcast: () => render("podcast"),
  wait,
  publish,
};

try {
  const command = commands[positionals[0]];
  if (opts.help || !positionals[0]) console.log(HELP);
  else if (!command) throw new Problem(`Unknown command "${positionals[0]}". Run with --help.`);
  else if (!/^[\w-]{1,32}$/.test(opts.account)) {
    throw new Problem("--account can use up to 32 letters, numbers, dashes, and underscores.");
  } else await command();
} catch (error) {
  console.error(error instanceof Problem ? error.message : error);
  process.exitCode = 1;
}
