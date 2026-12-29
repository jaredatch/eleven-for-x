// Sends a tagged release to both stores, as an update to the listings that are already there.
//   node scripts/stores.ts submit   uploads the version in package.json for review
//   node scripts/stores.ts status   what each store is serving and reviewing; changes nothing
//
//   --only chrome|firefox   one store
//   --notes <file>          submit: AMO's notes for reviewers ({version} and {sha256} are filled in)
//
// The zips are the ones the Release workflow attached to the GitHub release for this version (a
// draft will do), fetched with `gh`, so what is submitted is what was built from the tag.
// Running `submit` again is safe: a store that already has the version isn't sent it twice.
//
// Credentials come from the environment, which `npm run stores` fills from .env.local. That can be
// a file 1Password mounts, so that none are kept on disk (see .env.local.example).

import { spawnSync } from 'node:child_process';
import { createHash, createHmac, createSign, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const AMO = 'https://addons.mozilla.org/api/v5/addons';
const AMO_ID = 'eleven-for-x@extension';
/** AMO's limit on the notes for reviewers. */
const AMO_NOTES_MAX = 3000;

const CWS = 'https://chromewebstore.googleapis.com';
const CWS_ID = 'dgndddgdinikieokoidmgpdbcipolmka';
const CWS_SCOPE = 'https://www.googleapis.com/auth/chromewebstore';

const POLL_MS = 5000;
const POLL_TRIES = 120; // Ten minutes.

export interface Release {
  version: string;
  /** This version's section of CHANGELOG.md. */
  changes: string;
  /** AMO's notes for reviewers, filled in. */
  notes: string;
  chrome: string;
  firefox: string;
  source: string;
}

type Json = Record<string, unknown>;
type Env = Record<string, string | undefined>;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function need(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set (see .env.local.example)`);
  return value;
}

/** A signed token (JWT): `sign` turns the encoded header and claims into a signature. */
function token(alg: string, claims: Json, sign: (input: string) => Buffer): string {
  const encode = (part: Json) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const input = `${encode({ alg, typ: 'JWT' })}.${encode(claims)}`;
  return `${input}.${sign(input).toString('base64url')}`;
}

/** Sends a request and reads the JSON back. A 404 is null where `missing` allows it. */
async function call(url: string, init: RequestInit, missing = false): Promise<Json | null> {
  const response = await fetch(url, init);
  if (missing && response.status === 404) return null;
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${url}: HTTP ${response.status}\n${text}`);
  }
  return text ? (JSON.parse(text) as Json) : {};
}

const zipPart = (file: string) => new Blob([readFileSync(file)], { type: 'application/zip' });

/** The section for `version` in a changelog, without its heading or the links at the end. */
export function changelogSection(changelog: string, version: string): string {
  const lines: string[] = [];
  let on = false;
  for (const line of changelog.split('\n')) {
    if (line.startsWith('## [')) on = line.startsWith(`## [${version}]`);
    else if (/^\[[^\]]+\]: /.test(line)) on = false;
    else if (on) lines.push(line);
  }
  return lines.join('\n').trim();
}

/** Fills in the notes for reviewers, and refuses what AMO would. */
export function reviewerNotes(template: string, version: string, sha256: string): string {
  const notes = template.replaceAll('{version}', version).replaceAll('{sha256}', sha256).trim();
  if (notes.length > AMO_NOTES_MAX) {
    throw new Error(
      `The notes for reviewers are ${notes.length} characters, over ${AMO_NOTES_MAX}`,
    );
  }
  return notes;
}

const CHANGELOG_URL = 'https://github.com/jaredatch/eleven-for-x/blob/master/CHANGELOG.md';

/**
 * A version's release notes as AMO takes them: headings in bold, and no more than its 3,000
 * characters. A longer section ends at the last whole line that fits, with a link to the rest.
 */
export function releaseNotes(changes: string): string {
  const notes = changes.replace(/^#+ (.+)$/gm, '**$1**');
  if (notes.length <= AMO_NOTES_MAX) return notes;
  const more = `\n\nThe rest is in the changelog: ${CHANGELOG_URL}`;
  const kept: string[] = [];
  let length = 0;
  for (const line of notes.split('\n')) {
    if (length + line.length + 1 > AMO_NOTES_MAX - more.length) break;
    kept.push(line);
    length += line.length + 1;
  }
  // Never end on a heading or a blank line.
  while (kept.length && !kept[kept.length - 1]?.startsWith('- ')) kept.pop();
  return kept.join('\n') + more;
}

// addons.mozilla.org

function amo(env: Env) {
  const iss = need(env, 'AMO_JWT_ISSUER');
  const secret = need(env, 'AMO_JWT_SECRET');
  // Signed again for each request: a token lasts a minute, and validation can outlast that.
  return (path: string, init: RequestInit = {}, missing = false) => {
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss, jti: randomUUID(), iat, exp: iat + 60 };
    const jwt = token('HS256', claims, (input) =>
      createHmac('sha256', secret).update(input).digest(),
    );
    const headers = { ...(init.headers as Record<string, string>), Authorization: `JWT ${jwt}` };
    return call(`${AMO}${path}`, { ...init, headers }, missing);
  };
}

const amoAddon = `/addon/${encodeURIComponent(AMO_ID)}/`;

export async function submitFirefox(release: Release, env: Env, wait = POLL_MS): Promise<string> {
  const api = amo(env);
  const version = `${amoAddon}versions/v${release.version}/`;
  const exists = await api(version, {}, true);

  if (!exists) {
    const upload = new FormData();
    upload.append('upload', zipPart(release.firefox), basename(release.firefox));
    upload.append('channel', 'listed');
    let state = await api('/upload/', { method: 'POST', body: upload });
    for (let tries = 0; !state?.processed; tries++) {
      if (tries === POLL_TRIES) throw new Error('AMO is still validating the upload: try later');
      await pause(wait);
      state = await api(`/upload/${state?.uuid}/`);
    }
    if (!state.valid) {
      throw new Error(`AMO rejected the upload:\n${JSON.stringify(state.validation, null, 2)}`);
    }

    const create = new FormData();
    create.append('upload', String(state.uuid));
    create.append('source', zipPart(release.source), basename(release.source));
    await api(`${amoAddon}versions/`, { method: 'POST', body: create });
  }

  // On its own because AMO doesn't take these fields in a request that carries a file. Sent for a
  // version that was already there too, in case an earlier run stopped in between.
  await api(version, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      release_notes: { 'en-US': releaseNotes(release.changes) },
      approval_notes: release.notes,
    }),
  });
  return exists ? 'already there; notes sent again' : 'submitted for review';
}

async function statusFirefox(env: Env): Promise<string> {
  const api = amo(env);
  const list = await api(`${amoAddon}versions/?filter=all_with_unlisted&page_size=3`);
  const versions = (list?.results ?? []) as { version: string; file: { status: string } }[];
  return versions.map((item) => `${item.version} ${item.file.status}`).join(', ') || 'no versions';
}

// Chrome Web Store

interface Revision {
  state?: string;
  distributionChannels?: { crxVersion?: string }[];
}

async function cws(env: Env) {
  // In base64, because a JSON file full of quotes doesn't survive every way of writing a .env.
  const key = Buffer.from(need(env, 'CWS_SERVICE_ACCOUNT'), 'base64').toString();
  if (!key.startsWith('{')) throw new Error('CWS_SERVICE_ACCOUNT is not a JSON key in base64');
  const account = JSON.parse(key) as { client_email: string; private_key: string };
  const item = `publishers/${need(env, 'CWS_PUBLISHER_ID')}/items/${CWS_ID}`;
  const aud = 'https://oauth2.googleapis.com/token';
  const iat = Math.floor(Date.now() / 1000);
  const claims = { iss: account.client_email, scope: CWS_SCOPE, aud, iat, exp: iat + 3600 };
  const assertion = token('RS256', claims, (input) =>
    createSign('RSA-SHA256').update(input).sign(account.private_key),
  );
  const grant = await call(aud, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  return (action: string, init: RequestInit = {}, root = '/v2') =>
    call(`${CWS}${root}/${item}:${action}`, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        Authorization: `Bearer ${grant?.access_token}`,
      },
    });
}

const revisions = (status: Json | null) =>
  [status?.publishedItemRevisionStatus, status?.submittedItemRevisionStatus]
    .filter((revision): revision is Revision => Boolean(revision))
    .map(({ state = 'unknown', distributionChannels }) => ({
      state,
      version: distributionChannels?.[0]?.crxVersion ?? '?',
    }));

export async function submitChrome(release: Release, env: Env, wait = POLL_MS): Promise<string> {
  const api = await cws(env);
  const live = new Set(['PENDING_REVIEW', 'STAGED', 'PUBLISHED']);
  const there = revisions(await api('fetchStatus')).find(
    ({ state, version }) => version === release.version && live.has(state),
  );
  if (there) return `already there: ${there.state}`;

  const upload = await api(
    'upload',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: readFileSync(release.chrome),
    },
    '/upload/v2',
  );
  let state = upload?.uploadState;
  // The reference writes this value both ways.
  for (let tries = 0; state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS'; tries++) {
    if (tries === POLL_TRIES) throw new Error('Chrome is still processing the upload: try later');
    await pause(wait);
    state = (await api('fetchStatus'))?.lastAsyncUploadState;
  }
  if (state !== 'SUCCEEDED') throw new Error(`Chrome's upload ended as ${state}`);

  // Goes live by itself once it passes review.
  const published = await api('publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
  });
  const { warnings = [] } = (published?.warningInfo ?? {}) as {
    warnings?: { reason: string; description: string }[];
  };
  const said = warnings.map(({ reason, description }) => `\n  ${reason}: ${description}`);
  return `submitted: ${published?.state}${said.join('')}`;
}

async function statusChrome(env: Env): Promise<string> {
  const status = await (await cws(env))('fetchStatus');
  const flags = ['takenDown', 'warned'].filter((flag) => status?.[flag]);
  const found = revisions(status).map(({ state, version }) => `${version} ${state}`);
  return [...found, ...flags].join(', ') || 'no versions';
}

// The command

/** Fetches the zips the Release workflow built for `version` and gathers what goes with them. */
function gather(version: string, notesFile: string | undefined): Release {
  const changes = changelogSection(readFileSync('CHANGELOG.md', 'utf8'), version);
  if (!changes) throw new Error(`CHANGELOG.md has nothing under ${version}`);
  if (!notesFile) throw new Error('submit needs --notes <file>, the notes for AMO reviewers');
  const dir = join('release', `v${version}`);
  const args = ['release', 'download', `v${version}`, '--dir', dir, '--clobber'];
  const download = spawnSync('gh', [...args, '--pattern', '*.zip'], { stdio: 'inherit' });
  if (download.status !== 0) throw new Error(`No zips on the GitHub release for v${version}`);
  const file = (kind: string) => join(dir, `eleven-${version}-${kind}.zip`);
  const sha256 = createHash('sha256')
    .update(readFileSync(file('firefox')))
    .digest('hex');
  return {
    version,
    changes,
    notes: reviewerNotes(readFileSync(notesFile, 'utf8'), version, sha256),
    chrome: file('chrome'),
    firefox: file('firefox'),
    source: file('source'),
  };
}

if (import.meta.filename === process.argv[1]) {
  const [command = '', ...rest] = process.argv.slice(2);
  const flag = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  const only = rest.includes('--only') ? (flag('--only') ?? '') : undefined;
  if (
    !['submit', 'status'].includes(command) ||
    (only !== undefined && !['chrome', 'firefox'].includes(only))
  ) {
    console.error('node scripts/stores.ts submit|status [--only chrome|firefox]');
    process.exit(1);
  }

  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  const release = command === 'submit' ? gather(version, flag('--notes')) : null;
  const stores = {
    firefox: () => (release ? submitFirefox(release, process.env) : statusFirefox(process.env)),
    chrome: () => (release ? submitChrome(release, process.env) : statusChrome(process.env)),
  };
  // One store failing doesn't keep the release from the other.
  for (const [name, run] of Object.entries(stores)) {
    if (only && only !== name) continue;
    try {
      console.log(`${name}: ${await run()}`);
    } catch (error) {
      console.error(`${name}: FAILED\n${error instanceof Error ? error.message : error}`);
      process.exitCode = 1;
    }
  }
}
