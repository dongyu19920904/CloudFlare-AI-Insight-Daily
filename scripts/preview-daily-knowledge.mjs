// Offline only. Keep the public ranking snapshot and the approved FxTwitter receipts outside git.
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { knowledgeAuthor, knowledgeEligibility, withReviewedKnowledge } from '../src/dailyKnowledge.js';
import { validateDailyPublication } from '../src/publishValidation.js';

import { rankedArticles } from '../src/knowledgeRanking.js';
export { rankedArticles };

const read = file => readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const json = file => JSON.parse(read(file));
const digest = text => createHash('sha256').update(text).digest('hex');

export function reviewedEntries(rows, reviews, cutoff) {
  const entries = [];
  for (const path of reviews) {
    try {
      const edit = json(path);
      const row = rows.find(x => x.url === edit.url);
      if (!row || !/^https:\/\/x\.com\/\w+\/status\/\d+$/.test(row.url)) continue;
      const post = json(resolve(path, '..', 'knowledge-' + row.url.split('/').pop() + '.json'));
      if (digest(post.article.body) !== edit.reviewedBodyHash ||
          !(Date.parse(post.retrieved_utc) <= cutoff) || Date.parse(post.retrieved_utc) < Date.parse(row.publishedAt)) continue;
      entries.push({ row, post, edit });
    } catch { console.error('Unreadable review or original; skipped.'); }
  }
  return entries;
}

export async function runPreview(args) {
  const [edition, snapshot, cutoffText, ...reviews] = args;
  const markdown = read(edition);
  try {
    const cutoff = Date.parse(cutoffText);
    if (!/(?:Z|[+-]\d\d:\d\d)$/.test(cutoffText) || !Number.isFinite(cutoff)) throw Error('Explicit cutoff required');
    const rows = rankedArticles(read(snapshot), statSync(snapshot).mtime.toISOString());
    const counts = {};
    for (const row of rows) {
      const reason = knowledgeEligibility(row, cutoff) || 'candidate';
      counts[reason] = (counts[reason] || 0) + 1;
    }
    console.error(JSON.stringify({ rows: rows.length, counts, cutoff: cutoffText }));
    if (!reviews.length) {
      for (const row of rows.filter(row => !knowledgeEligibility(row, cutoff))) {
        console.error(JSON.stringify([knowledgeAuthor(row.author.handle) || 'unreviewed',row.url, row.title, row.publishedAt, row.views, row.bookmarks]));
      }
      return markdown;
    }
    const entries = reviewedEntries(rows, reviews, cutoff);
    const summaryText = markdown.split('\x60\x60\x60')[1]?.trim();
    const validate = pageMarkdown => validateDailyPublication({summaryText, pageMarkdown, minimumTopItems:10, hardMinimumTopItems:10});
    if (!validate(markdown).ok) throw Error('Base edition did not pass; left untouched');
    const day = new Date(cutoff + 8 * 3600000).toISOString().slice(0, 10);
    const result = await withReviewedKnowledge(markdown, entries, day, cutoff, validate);
    console.error(JSON.stringify({ checked:entries.length, selected:result.selected, skipped:result.skipped,
      base:digest(markdown), output:digest(result.markdown) }));
    return result.markdown;
  } catch (error) {
    console.error('Knowledge skipped:', error.message);
    return markdown;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(await runPreview(process.argv.slice(2)));
}
