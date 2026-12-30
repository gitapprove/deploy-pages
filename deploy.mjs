// GitApprove/deploy-pages (action.yml): upload a directory as a Pages deployment through the v1 API
// (the protocol: https://gitapprove.com/developers/pages):
//   1. POST /api/v1/repos/{repo}/pages/deployments  { files: { "/path": { hash, size } }, prNumber?, commitSha? }
//      -> { deployment, missing: [hash...] }
//   2. PUT  /api/v1/repos/{repo}/pages/deployments/{id}/files/{hash}   (raw bytes, only the missing ones)
//   3. POST /api/v1/repos/{repo}/pages/deployments/{id}/finalize       -> the ready deployment
// No dependencies (Node 18+). Inputs come as INPUT_* variables; outputs go to $GITHUB_OUTPUT.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const env = process.env;
const dir = env.INPUT_DIRECTORY;
const key = env.INPUT_API_KEY;
const api = (env.INPUT_API_URL || "https://gitapprove.com").replace(/\/+$/, "");
const repo = env.INPUT_REPO || env.GITHUB_REPOSITORY || "";
const CONCURRENCY = 8;

function fail(msg) {
  console.error(`::error::${msg}`);
  process.exit(1);
}
if (!dir) fail("Set `directory` to the folder to publish.");
if (!key) fail("Set `api-key` to a GitApprove API key with the pages:write scope.");
if (!repo) fail("Set `repo` to the GitApprove repository (owner/name).");

function event() {
  try {
    return env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) : {};
  } catch {
    return {};
  }
}
const ev = event();
let prNumber = null;
if (env.INPUT_PR_NUMBER && env.INPUT_PR_NUMBER !== "none") {
  prNumber = Number(env.INPUT_PR_NUMBER);
  // Never taken as "no pull request", which would publish to the live site.
  if (!Number.isSafeInteger(prNumber) || prNumber < 1)
    fail(
      '`pr-number` must be a pull request number, or "none" to publish to the site. Nothing was published.',
    );
} else if (
  !env.INPUT_PR_NUMBER &&
  (env.GITHUB_EVENT_NAME === "pull_request" || env.GITHUB_EVENT_NAME === "pull_request_target")
)
  prNumber = Number(ev.pull_request?.number) || null;
if (env.GITHUB_EVENT_NAME === "pull_request_target")
  fail(
    "Refusing to run in a pull_request_target workflow: it would publish a fork's code with this repository's key.",
  );
const commitSha = (prNumber ? ev.pull_request?.head?.sha : env.GITHUB_SHA) || undefined;

function walk(root) {
  const out = [];
  const visit = (d) => {
    for (const name of readdirSync(d)) {
      if (name === ".git") continue;
      const full = join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) visit(full);
      else if (st.isFile()) out.push(full);
    }
  };
  visit(root);
  return out;
}

const repoPath = encodeURIComponent(repo);
const base = `${api}/api/v1/repos/${repoPath}/pages`;
async function call(method, path, body, raw) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      ...(raw
        ? { "content-type": "application/octet-stream" }
        : body
          ? { "content-type": "application/json" }
          : {}),
      "user-agent": "GitApprove-deploy-pages",
    },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok)
    throw new Error(
      `${method} ${path || "/"} answered ${res.status}: ${json?.error ?? text.slice(0, 300)}`,
    );
  return json;
}

async function main() {
  const files = walk(dir);
  if (files.length === 0) fail(`${dir} has no files.`);
  const byHash = new Map();
  const manifest = {};
  for (const f of files) {
    const bytes = readFileSync(f);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const path = `/${relative(dir, f).split(sep).join("/")}`;
    manifest[path] = { hash, size: bytes.byteLength };
    byHash.set(hash, f);
  }
  console.log(
    `Deploying ${files.length} files to ${repo}${prNumber ? ` (preview of pull request #${prNumber})` : ""}`,
  );
  const started = await call("POST", "/deployments", {
    files: manifest,
    ...(prNumber ? { prNumber } : {}),
    ...(commitSha && /^[0-9a-f]{40}$/.test(commitSha) ? { commitSha } : {}),
  });
  const id = started.deployment.id;
  const missing = started.missing ?? [];
  console.log(`${missing.length} of ${byHash.size} distinct files are new; uploading them.`);
  let next = 0;
  const worker = async () => {
    while (next < missing.length) {
      const hash = missing[next++];
      const file = byHash.get(hash);
      if (!file)
        throw new Error(`The server asked for a file this upload does not have (${hash}).`);
      await call("PUT", `/deployments/${id}/files/${hash}`, null, readFileSync(file));
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const ready = await call("POST", `/deployments/${id}/finalize`);
  for (const w of ready.warnings ?? [])
    console.log(`::warning::${w.file} line ${w.line}: ${w.message}`);
  console.log(`Published: ${ready.url ?? "(the deployment is ready)"}`);
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `url=${ready.url ?? ""}\n`);
    appendFileSync(env.GITHUB_OUTPUT, `deployment-id=${id}\n`);
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
