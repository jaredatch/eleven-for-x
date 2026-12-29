// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import {
  changelogSection,
  type Release,
  releaseNotes,
  reviewerNotes,
  submitChrome,
  submitFirefox,
} from '../scripts/stores.ts';

const dir = mkdtempSync(join(tmpdir(), 'eleven-stores-'));
const zip = (kind: string) => {
  const file = join(dir, `${kind}.zip`);
  writeFileSync(file, kind);
  return file;
};
const release: Release = {
  version: '1.1.0',
  changes: '### Fixed\n\n- A thing.',
  notes: 'Notes',
  chrome: zip('chrome'),
  firefox: zip('firefox'),
  source: zip('source'),
};
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const env = {
  AMO_JWT_ISSUER: 'issuer',
  AMO_JWT_SECRET: 'secret',
  CWS_PUBLISHER_ID: 'pub',
  CWS_SERVICE_ACCOUNT: Buffer.from(
    JSON.stringify({
      client_email: 'robot@example.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
  ).toString('base64'),
};

/** Answers each request in turn, and keeps what was asked. */
function answer(...answers: (object | number)[]) {
  const asked: { what: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    asked.push({ what: `${init.method ?? 'GET'} ${new URL(url).pathname}`, body: init.body });
    const next = answers.shift();
    if (next === undefined) throw new Error(`Not expected: ${url}`);
    return typeof next === 'number'
      ? new Response('no', { status: next })
      : new Response(JSON.stringify(next));
  });
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

test('changelogSection takes one version, without its heading', () => {
  const text =
    '# C\n\n## [1.1.0] - 2026-12-21\n\n- New\n\n## [1.0.0] - x\n\n- Old\n\n[1.0.0]: http';
  expect(changelogSection(text, '1.1.0')).toBe('- New');
  expect(changelogSection(text, '1.0.0')).toBe('- Old');
  expect(changelogSection(text, '1.1')).toBe('');
  expect(changelogSection(readFileSync('CHANGELOG.md', 'utf8'), '1.0.0')).toContain('Catch-up');
});

test('reviewerNotes fills in the version and hash, and stops at the limit', () => {
  expect(reviewerNotes('v{version} {sha256} {version}\n', '1.1.0', 'abc')).toBe('v1.1.0 abc 1.1.0');
  expect(() => reviewerNotes('x'.repeat(3001), '1.1.0', 'abc')).toThrow('3001');
});

test('Firefox: validates, creates the version with its source, then sends the notes', async () => {
  const asked = answer(404, { uuid: 'u' }, { uuid: 'u', processed: true, valid: true }, {}, {});
  expect(await submitFirefox(release, env, 0)).toBe('submitted for review');
  const addon = '/api/v5/addons/addon/eleven-for-x%40extension/versions/';
  expect(asked.map(({ what }) => what)).toEqual([
    `GET ${addon}v1.1.0/`,
    'POST /api/v5/addons/upload/',
    'GET /api/v5/addons/upload/u/',
    `POST ${addon}`,
    `PATCH ${addon}v1.1.0/`,
  ]);
  expect([...((asked.at(3)?.body as FormData | undefined) ?? new FormData()).keys()]).toEqual([
    'upload',
    'source',
  ]);
  expect(JSON.parse(String(asked[4]?.body))).toEqual({
    release_notes: { 'en-US': '**Fixed**\n\n- A thing.' },
    approval_notes: 'Notes',
  });
});

test('Firefox: a rejected upload creates no version', async () => {
  const asked = answer(404, { uuid: 'u', processed: true, valid: false, validation: 'bad' });
  await expect(submitFirefox(release, env, 0)).rejects.toThrow('bad');
  expect(asked).toHaveLength(2);
});

test('Firefox: a version that is there is not uploaded again', async () => {
  const asked = answer({ version: '1.1.0' }, {});
  await submitFirefox(release, env, 0);
  expect(asked.map(({ what }) => what.split(' ')[0])).toEqual(['GET', 'PATCH']);
});

const published = {
  publishedItemRevisionStatus: {
    state: 'PUBLISHED',
    distributionChannels: [{ crxVersion: '1.0.0' }],
  },
};

test('Chrome: uploads, waits for processing, then submits', async () => {
  const asked = answer(
    { access_token: 't' },
    published,
    { uploadState: 'IN_PROGRESS' },
    { lastAsyncUploadState: 'SUCCEEDED' },
    { state: 'PENDING_REVIEW', warningInfo: { warnings: [{ reason: 'R', description: 'D' }] } },
  );
  expect(await submitChrome(release, env, 0)).toBe('submitted: PENDING_REVIEW\n  R: D');
  const item = 'v2/publishers/pub/items/dgndddgdinikieokoidmgpdbcipolmka';
  expect(asked.map(({ what }) => what)).toEqual([
    'POST /token',
    `GET /${item}:fetchStatus`,
    `POST /upload/${item}:upload`,
    `GET /${item}:fetchStatus`,
    `POST /${item}:publish`,
  ]);
});

test('Chrome: a failed upload is not submitted', async () => {
  const asked = answer({ access_token: 't' }, published, { uploadState: 'FAILED' });
  await expect(submitChrome(release, env, 0)).rejects.toThrow('FAILED');
  expect(asked).toHaveLength(3);
});

test('Chrome: a version already in review is left alone', async () => {
  const asked = answer(
    { access_token: 't' },
    {
      ...published,
      submittedItemRevisionStatus: {
        state: 'PENDING_REVIEW',
        distributionChannels: [{ crxVersion: '1.1.0' }],
      },
    },
  );
  expect(await submitChrome(release, env, 0)).toBe('already there: PENDING_REVIEW');
  expect(asked).toHaveLength(2);
});

test('releaseNotes bolds headings and ends a long section at a whole item', () => {
  expect(releaseNotes('### Fixed\n\n- One')).toBe('**Fixed**\n\n- One');
  const item = `- ${'x'.repeat(398)}`;
  const long = `### A\n\n${Array(6).fill(item).join('\n')}\n\n### B\n\n${Array(6).fill(item).join('\n')}`;
  const notes = releaseNotes(long);
  expect(notes.length).toBeLessThanOrEqual(3000);
  expect(notes).toMatch(/x\n\nThe rest is in the changelog: https:\/\/\S+$/);
  expect(notes).toContain('**B**\n\n- x');
  const real = releaseNotes(changelogSection(readFileSync('CHANGELOG.md', 'utf8'), '1.3.0'));
  expect(real.length).toBeLessThanOrEqual(3000);
});
