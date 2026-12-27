// Opt-in, local only. This never reads X, writes KV, or schedules publication.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { knowledgeAuthor, knowledgeEligibility, withReviewedKnowledge } from '../src/dailyKnowledge.js';
import { rankedArticles, reviewedEntries } from './preview-daily-knowledge.mjs';

const source = 'https://xzhishu.com/rankings/articles/ai?range=24h';

export async function discover(path, request = fetch) {
  const res = await request(source, { redirect:'error', signal:AbortSignal.timeout(8000) });
  if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) {
    throw Error('Ranking unavailable: HTTP ' + res.status + ', expected HTML; skip this issue.');
  }
  const text = await res.text();
  const now = Date.now();
  const rows = rankedArticles(text, new Date(now).toISOString());
  if (!rows.length) throw Error('Empty or changed ranking. No snapshot saved.');
  writeFileSync(path, text, {flag:'wx'});
  const groups = {followed:[], public:[], unreviewed:[]};
  for (const row of rows) {
    if (knowledgeEligibility(row, now)) continue;
    groups[knowledgeAuthor(row.author.handle) || 'unreviewed'].push(row);
  }
  return groups;
}

// This is a fragment to merge, never a replacement for the daily author cache.
export async function prepare(snapshot, cutoffText, reviews) {
  if (!/(?:Z|[+-]\d\d:\d\d)$/.test(cutoffText)) throw Error('Explicit publication cutoff required');
  const cutoff = Date.parse(cutoffText);
  const day = new Date(cutoff + 8 * 3600000).toISOString().slice(0, 10);
  const rows = rankedArticles(readFileSync(snapshot,'utf8'), statSync(snapshot).mtime.toISOString());
  const knowledge = [];
  for (const entry of reviewedEntries(rows, reviews, cutoff)) {
    const check = await withReviewedKnowledge('## 相关问题\n', [entry], day, cutoff, () => ({ok:true}));
    if (check.selected && !knowledge.some(x => x.post.id === check.selected)) knowledge.push(entry);
    if (knowledge.length === 3) break;
  }
  return {knowledge};
}

// No automatic replacement of a reviewed draft, nor of the regular author feed.
export function mergeAuthorPack(pack, {knowledge}, day) {
  if (!Array.isArray(pack?.items)) throw Error('Existing daily author data required');
  if (!knowledge.length) return pack;
  if (knowledge.some(entry => entry.edit.day !== day)) throw Error('Mismatched issue');
  if (pack.knowledge != null) {
    if (JSON.stringify(pack.knowledge) === JSON.stringify(knowledge)) return pack;
    throw Error('Another packet is present; reconcile first');
  }
  return {...pack, knowledge};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, snapshot, cutoff, base, output, ...reviews] = process.argv.slice(2);
  if (mode === 'discover' && snapshot && !cutoff) {
    console.log(JSON.stringify(await discover(snapshot)));
  } else if (mode === 'prepare' && snapshot && cutoff && output && reviews.length) {
    const packet = await prepare(snapshot, cutoff, reviews);
    if (packet.knowledge.length) {
      const day = new Date(Date.parse(cutoff) + 8 * 3600000).toISOString().slice(0, 10);
      if (!base.endsWith(day + '-daily-authors.json')) throw Error('Use the dated author cache for this issue');
      const merged = mergeAuthorPack(JSON.parse(readFileSync(base,'utf8').replace(/^\uFEFF/,'')), packet, day);
      writeFileSync(output, JSON.stringify(merged), {flag:'wx',mode:0o600});
    }
    console.log(JSON.stringify({prepared:packet.knowledge.length}));
  } else throw Error('Expected discover <new.html> or prepare <snapshot.html> <cutoff> <YYYY-MM-DD-daily-authors.json> <new.json> <review.json> ...');
}
