// Compiles the account lists (Clankwall, Blocked for AI Reply) behind Eleven's bot filter into the one small feed the extension
// downloads (src/core/lists.ts). .github/workflows/lists.yml runs this daily and publishes the
// result on the `lists` branch, so users never hit a list author's server.
//   node scripts/lists.ts [outfile]   default: release/lists/accounts-v1.json

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type AccountList, type Feed, parseFeed } from '../src/core/lists.ts';

const CLANKWALL = 'https://clankwall.vogel.dev/api/accounts.ndjson';
const LEVELSIO = 'https://blockedforaireply.levels.io/api/accounts.json';
/**
 * Fewer accounts than this from a source means it is broken: publish nothing, keep yesterday's
 * feed.
 */
const MIN_ACCOUNTS = { Clankwall: 500, levelsio: 100 };

/**
 * Clankwall (https://clankwall.vogel.dev) scores sampled replies and flags the ones that read
 * as spam; some of those it also marks as AI-written. One line per account. A flag isn't
 * proof, and many accounts are listed on a single reply.
 *
 * Strict keeps repeated evidence: three or more flagged replies, making up at least half of
 * the replies sampled. An account goes on the AI list when at least half of its flagged
 * replies were marked AI-written, and on the spam list otherwise.
 */
export function clankwall(ndjson: string): AccountList[] {
  const source = 'https://clankwall.vogel.dev';
  const spam: AccountList = { source, reason: 'spam', strict: '', rest: '' };
  const ai: AccountList = { source, reason: 'ai', strict: '', rest: '' };
  for (const line of ndjson.split('\n')) {
    if (!line.trim()) continue;
    const account = JSON.parse(line) as Record<string, unknown>;
    const { id } = account;
    if (typeof id !== 'string' || !/^\d+$/.test(id)) {
      throw new Error(`Clankwall: unexpected account ${line}`);
    }
    const aiFlags = Number(account.ai_flags) || 0;
    const flags = Math.max(Number(account.spam_flags) || 0, aiFlags);
    const sampled = Number(account.sampled) || 0;
    const list = aiFlags * 2 >= flags && aiFlags > 0 ? ai : spam;
    const tier = flags >= 3 && flags * 2 >= sampled ? 'strict' : 'rest';
    list[tier] += `${list[tier] && '\n'}${id}`;
  }
  return [spam, ai];
}

/**
 * Blocked for AI Reply (https://blockedforaireply.levels.io): the accounts @levelsio blocked.
 * Two kinds are taken, both strict (decided 2026-11-19): "confirmed", blocked with a
 * public reply saying why (each with the reply it was for), and "likely", blocked silently and
 * guessed to be AI repliers because the account was created in 2023 or later. Nobody reviewed
 * the likely ones. Removals go through the site's own appeals and reach the feed the next day.
 *
 * Left out: "unreviewed" (older silent blocks: anyone he ever blocked, for any reason), and
 * "flagged" (AI-style writing found by an outside check, with no block behind it).
 *
 * The kind is each account's `status`. The site has renamed that field before (it was
 * `levelsio`), which reads here as no accounts at all and stops the publish (MIN_ACCOUNTS).
 */
export function levelsio(json: string): AccountList[] {
  const source = 'https://blockedforaireply.levels.io';
  const ai: AccountList = { source, reason: 'ai', strict: '', rest: '' };
  const spam: AccountList = { source, reason: 'spam', strict: '', rest: '' };
  const { accounts } = JSON.parse(json) as { accounts?: unknown };
  if (!Array.isArray(accounts)) throw new Error('levelsio: no accounts');
  for (const account of accounts as Record<string, unknown>[]) {
    const id = account?.id;
    if (typeof id !== 'string' || !/^\d+$/.test(id)) {
      throw new Error(`levelsio: unexpected account ${JSON.stringify(account)}`);
    }
    if (account.status !== 'confirmed' && account.status !== 'likely') continue;
    const list = account.reason === 'spam' ? spam : ai;
    list.strict += `${list.strict && '\n'}${id}`;
  }
  return [ai, spam];
}

const count = (ids: string) => (ids ? ids.split('\n').length : 0);

/** One source's lists, or an error when it is down or has too few accounts to be right. */
async function compile(
  name: keyof typeof MIN_ACCOUNTS,
  url: string,
  parse: (body: string) => AccountList[],
): Promise<AccountList[]> {
  const response = await fetch(url, {
    headers: { 'user-agent': 'eleven-lists (+https://github.com/jaredatch/eleven-for-x)' },
  });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const lists = parse(await response.text());
  const total = lists.reduce((n, list) => n + count(list.strict) + count(list.rest), 0);
  if (total < MIN_ACCOUNTS[name])
    throw new Error(`${name}: only ${total} accounts, not publishing`);
  return lists;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ?? 'release/lists/accounts-v1.json';
  // Clankwall first: an account on both keeps Clankwall's reason (see accountsIn).
  const lists = [
    ...(await compile('Clankwall', CLANKWALL, clankwall)),
    ...(await compile('levelsio', LEVELSIO, levelsio)),
  ];

  const feed: Feed = { version: 1, updated: new Date().toISOString(), lists };
  if (!parseFeed(feed)) throw new Error('The compiled feed is not one the extension would accept');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(feed));
  for (const list of lists) {
    const from = new URL(list.source).hostname;
    console.log(`${from} ${list.reason}: ${count(list.strict)} strict + ${count(list.rest)} more`);
  }
  console.log(`Wrote ${out}`);
}
