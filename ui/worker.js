// The Worker behind the memo page's /api/*: reads the private memory store from GitHub with a
// read-only token and serves only the files the page needs. Every request must carry a valid
// Cloudflare Access token for this Worker's Access application; without the settings below it
// serves nothing. The page itself (public/) is static assets that hold no data.
//
// The Access token is checked here although Access already sits in front of the Worker: if Access
// is ever turned off, the API refuses instead of serving the store to anyone. ctx.access cannot do
// this check, since a Worker with static assets never receives it.
//
// Settings, each set with `wrangler secret put <name>` so that a deploy keeps them:
//   STORE_REPO          owner/name of the private memory repository
//   GITHUB_TOKEN        fine-grained token for that repository only, Contents: read-only
//   ACCESS_TEAM_DOMAIN  https://<team>.cloudflareaccess.com
//   ACCESS_AUD          the AUD tag of the Access application that protects this Worker

const ALLOWED = [
  /^(context|projects\/[^/]+)\/(entries\.jsonl|signals\.tsv)$/u,
  /^projects\/[^/]+\/sessions\/\d{4}-\d{2}\/[^/]+\.json$/u,
];

class Failure extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function settings(env) {
  const missing = ["STORE_REPO", "GITHUB_TOKEN", "ACCESS_TEAM_DOMAIN", "ACCESS_AUD"].filter(name => !env[name]);
  if (missing.length) throw new Failure(500, `The Worker is missing ${missing.join(", ")}; set each with wrangler secret put.`);
  if (!/^[\w.-]+\/[\w.-]+$/u.test(env.STORE_REPO)) throw new Failure(500, "STORE_REPO must be owner/name.");
  return { repo: env.STORE_REPO, token: env.GITHUB_TOKEN, team: env.ACCESS_TEAM_DOMAIN.replace(/\/+$/u, ""), aud: env.ACCESS_AUD };
}

const base64url = text => Uint8Array.from(atob(text.replace(/-/gu, "+").replace(/_/gu, "/").padEnd(Math.ceil(text.length / 4) * 4, "=")), char => char.charCodeAt(0));
const json = bytes => JSON.parse(new TextDecoder().decode(bytes));

// Checks the Access JWT: RS256 signature against the team's current keys, issuer, audience, time.
async function verifyAccess(request, { team, aud }) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) throw new Failure(403, "No Cloudflare Access token. Put this site behind a Cloudflare Access application.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Failure(403, "Malformed Access token.");
  const [head, body, signature] = parts;
  const header = json(base64url(head));
  const claims = json(base64url(body));
  if (header.alg !== "RS256") throw new Failure(403, `Unexpected Access token algorithm ${header.alg}.`);
  const response = await fetch(`${team}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Failure(502, `Could not fetch the Access keys (${response.status}).`);
  const jwk = (await response.json()).keys?.find(key => key.kid === header.kid);
  if (!jwk) throw new Failure(403, "The Access token was signed with an unknown key.");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64url(signature), new TextEncoder().encode(`${head}.${body}`));
  if (!valid) throw new Failure(403, "The Access token signature does not verify.");
  const seconds = Date.now() / 1000;
  if (claims.iss !== team) throw new Failure(403, "The Access token is for another team.");
  if (!(Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes(aud)) throw new Failure(403, "The Access token is for another application.");
  if (typeof claims.exp !== "number" || claims.exp <= seconds) throw new Failure(403, "The Access token has expired; reload the page.");
  if (typeof claims.nbf === "number" && claims.nbf > seconds + 60) throw new Failure(403, "The Access token is not valid yet.");
}

async function github(path, { token }, accept = "application/vnd.github+json") {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: accept, "User-Agent": "sumistack-memo-page", "X-GitHub-Api-Version": "2022-11-28" },
  });
  if (!response.ok) throw new Failure(502, `GitHub answered ${response.status} for ${path}: ${(await response.text()).slice(0, 200)}`);
  return response;
}

// The newest commit of the default branch and the allowed files in it.
async function tree(config) {
  const repo = await (await github(`/repos/${config.repo}`, config)).json();
  const commit = await (await github(`/repos/${config.repo}/commits/${encodeURIComponent(repo.default_branch)}`, config)).json();
  const listing = await (await github(`/repos/${config.repo}/git/trees/${commit.commit.tree.sha}?recursive=1`, config)).json();
  if (listing.truncated) throw new Failure(502, "GitHub truncated the repository listing; the page cannot see every file.");
  const files = listing.tree.filter(item => item.type === "blob" && ALLOWED.some(pattern => pattern.test(item.path))).map(item => item.path);
  return { sha: commit.sha, date: commit.commit.committer.date, files };
}

async function file(url, config) {
  const path = url.searchParams.get("path") || "";
  const ref = url.searchParams.get("ref") || "";
  if (path.split("/").some(part => part === "." || part === "..") || !ALLOWED.some(pattern => pattern.test(path))) {
    throw new Failure(403, `The page does not serve ${path}.`);
  }
  if (!/^[0-9a-f]{40}$/u.test(ref)) throw new Failure(400, "ref must be a commit sha from /api/tree.");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return (await github(`/repos/${config.repo}/contents/${encoded}?ref=${ref}`, config, "application/vnd.github.raw+json")).text();
}

async function handle(request, env) {
  const url = new URL(request.url);
  try {
    if (request.method !== "GET") throw new Failure(405, `The API answers only GET, not ${request.method}.`);
    const config = settings(env);
    await verifyAccess(request, config);
    if (url.pathname === "/api/tree") {
      return new Response(JSON.stringify(await tree(config)), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/file") {
      // A file at a given commit never changes.
      return new Response(await file(url, config), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, max-age=86400" } });
    }
    throw new Failure(404, `No API ${url.pathname}.`);
  } catch (error) {
    const status = error instanceof Failure ? error.status : 500;
    return new Response(JSON.stringify({ error: error.message }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
}

export default { fetch: handle };
