import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { handleScheduledDaily } from '../artifacts/scheduled-dry-run.mjs';
import { withWorkerConfigDefaults } from '../src/workerConfig.js';
import { extractGithubTopProjectsFromMarkdown, RECENT_GITHUB_TOP_PROJECTS_KEY } from '../src/githubTopProjectDedupe.js';
import { rememberPublishedDailyFaq } from '../src/dailyStandaloneFaq.js';
import { reviewPreviewEvents, reviewDailyRevision } from './dailyPreviewEvents.mjs';

const date = process.env.TARGET_DATE;
const revisionPath = process.env.DAILY_REVIEW_BASELINE;
const earlierEdition = revisionPath ? await readFile(revisionPath,'utf8') : null;
if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('TARGET_DATE required');
const dir = 'artifacts/grounding-preview';
await mkdir(dir, { recursive: true });
const originalFetch = globalThis.fetch;
const sourceCacheAccess = process.env.SOURCE_CACHE_ACCESS || 'worker';
let data;
if (sourceCacheAccess === 'cloudflare-kv') {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, SOURCE_CACHE_NAMESPACE: namespace } = process.env;
  if (!token || !/^[a-f0-9]{32}$/.test(account || '') || !/^[a-f0-9]{32}$/.test(namespace || '')) {
    throw new Error('Authenticated source cache configuration is missing or invalid');
  }
  data = { date };
  for (const category of ['news', 'project', 'paper', 'socialMedia']) {
    const key = encodeURIComponent(`${date}-${category}`);
    const response = await originalFetch(`https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${namespace}/values/${key}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000), redirect: 'error',
    });
    if (response.status === 404) data[category] = [];
    else {
      if (!response.ok) throw new Error(`Authenticated source cache ${category}: HTTP ${response.status}`);
      data[category] = await response.json();
      if (!Array.isArray(data[category])) throw new Error(`Invalid cached array: ${category}`);
    }
  }
} else if (sourceCacheAccess === 'worker') {
  const response = await originalFetch(`https://cloudflare-ai-lnsight-daily.sabrinamisan090.workers.dev/getContent?date=${date}`, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`Source cache: HTTP ${response.status}`);
  data = await response.json();
} else throw new Error('Unknown source cache access mode');
const vars = withWorkerConfigDefaults(JSON.parse(await readFile('artifacts/worker-vars.json', 'utf8')));
if (process.env.REFRESH_NEWS_CACHE === 'true') {
  if (!process.env.TEST_TRIGGER_SECRET) throw new Error('News cache refresh requires the existing trigger credential');
  const refreshUrl = new URL('/testFetchCategory', process.env.SOURCE_REFRESH_BASE_URL || 'https://cloudflare-ai-lnsight-daily.sabrinamisan090.workers.dev');
  for (const [key, value] of Object.entries({ key: process.env.TEST_TRIGGER_SECRET, date, category: 'news' })) refreshUrl.searchParams.set(key, value);
  const refreshed = await originalFetch(refreshUrl, { signal: AbortSignal.timeout(180000), redirect: 'error' });
  if (!refreshed.ok || !(await refreshed.json()).success) throw new Error(`News cache refresh failed: HTTP ${refreshed.status}`);
  const snapshot = await originalFetch(`https://cloudflare-ai-lnsight-daily.sabrinamisan090.workers.dev/getContent?date=${date}`, { signal: AbortSignal.timeout(45000) });
  if (!snapshot.ok) throw new Error(`Refreshed source snapshot: HTTP ${snapshot.status}`);
  data.news = (await snapshot.json()).news;
  if (!Array.isArray(data.news)) throw new Error('Invalid refreshed news array');
  await writeFile(`${dir}/refreshed-news.json`, JSON.stringify(data.news, null, 2));
  console.log(`Existing Worker refreshed the news cache: ${data.news.length} items; articles unchanged`);
}
// Reproduce production's recent-project exclusions instead of previewing with an empty KV.
const recentProjects = [];
const recentEditions = [];
const faqHistory = new Map();
for (let offset = 1; offset <= 7; offset++) {
  const previous = new Date(`${date}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - offset);
  const day = previous.toISOString().slice(0, 10);
  // Read-only replay fixture: immutable public edition verified by content hash.
  const ref = '3dbc1017535f3a8fd7081074672fb898ac523434';
  const expected = {
  "2026-12-21": "101e087a7303b0e377c56dcde5660009d18a3023e964361adfe4f866c134c37d",
  "2026-12-22": "19880dd99aa77a15ba350c3f43ba258c45b6ef5bdf91b20f48c027a1a385dd3d",
  "2026-12-23": "88d082009a4b8f95733c27f1c901e9fcc2dc4fb745ab9970b0db6e12554450c1",
  "2026-12-24": "88cfc9dcbbfd08038925088534cd688400f0da4c0a3cc8cf653dfd6a31efbc94",
  "2026-12-25": "a5d605494882f12f87b2a3a7496e6e6f21aafe734cabfe8d4683bedbd7ca3a86",
  "2026-12-26": "29a3f346fc77f2fdafdb51cd9358fd5a308a25d8cdd426076d5dc3f0d4f9f863",
  "2026-12-27": "69fbf55adfee4c80b24f0e004cd49021f4dcdd95e9301f63465d6fe7f1bdffb0"
};
  const { createHash } = await import('node:crypto');
  let markdown;
  for (const url of [
    'https://raw.githubusercontent.com/dongyu19920904/Hextra-AI-Insight-Daily/'+ref+'/daily/'+day+'.md',
    'https://api.github.com/repos/dongyu19920904/Hextra-AI-Insight-Daily/contents/daily/'+day+'.md?ref='+ref
  ]) {
    const response = await originalFetch(url, {headers:{Accept:'application/vnd.github.raw+json'},redirect:'error',signal:AbortSignal.timeout(15000)}).catch(()=>null);
    if (!response || response.status>=500) continue;
    if (!response.ok) throw new Error('History '+day+' HTTP '+response.status);
    const body = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(body).digest('hex') !== expected[day]) throw new Error('Published history changed: '+day);
    markdown = body.toString('utf8');
    break;
  }
  if (!markdown) throw new Error('Missing edition '+day);
  recentProjects.push(...extractGithubTopProjectsFromMarkdown(markdown, day));
  recentEditions.push({day, markdown});
}
// Reuse the already-read editions; history preparation writes only to this in-memory map.
for (const {day, markdown} of recentEditions.reverse()) {
  await rememberPublishedDailyFaq({get: async key => faqHistory.get(key),
    put: async (key, value) => {faqHistory.set(key, value);}}, day, markdown);
}
let modelCalls = 0;
const prompts = [];
globalThis.fetch = async (url, options = {}) => {
  const method = String(options.method || 'GET').toUpperCase();
  const target = new URL(typeof url === 'string' ? url : url.url || url.href);
  if (method !== 'GET' && method !== 'HEAD') {
    if (method !== 'POST' || target.origin !== new URL(vars.ANTHROPIC_API_URL).origin) throw new Error(`Dry-run blocked write: ${method} ${target.hostname}`);
    modelCalls++;
    const body = JSON.parse(options.body);
    prompts.push(body.messages?.at(-1)?.content);
    // Model request content is public source data; never save request headers or keys.
    await writeFile(`${dir}/model-input-${modelCalls}.json`, JSON.stringify(body, null, 2));
  }
  return originalFetch(url, options);
};
const env = { ...vars, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, ANTHROPIC_BACKUP_API_KEY: process.env.ANTHROPIC_API_KEY,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN,
  DATA_KV: {
    async get(key) {
      if (key === RECENT_GITHUB_TOP_PROJECTS_KEY) return JSON.stringify(recentProjects);
      if (faqHistory.has(key)) return faqHistory.get(key);
      if (key.startsWith(`${date}-`)) {
        const category = key.slice(date.length + 1);
        if (Array.isArray(data[category])) return JSON.stringify(data[category]);
      }
      return null;
    },
    async put() { throw new Error('Dry-run blocked KV write'); },
  },
};
let debug;
const cutoff = Date.now();
try {
  debug = await handleScheduledDaily({}, env, { waitUntil() {} }, date, { dryRun: true, preferCachedData: true });
} finally { globalThis.fetch = originalFetch; }
await writeFile(`${dir}/preview.md`, debug.dailyPreviewMarkdown || '');
const events = reviewPreviewEvents(debug.dailyPreviewMarkdown || '', prompts);
// Same-day redesigns need the actual earlier edition, not yesterday's issue.
const comparison = reviewDailyRevision({
  baseline: earlierEdition ?? recentEditions.at(-1)?.markdown,
  markdown: debug.dailyPreviewMarkdown || '', prompt: prompts.find(p => /^TOP 候选 1:/m.test(p)), cutoff
});
comparison.basis = revisionPath ? 'provided-edition' : recentEditions.at(-1)?.day || 'missing';
await writeFile(dir+'/reader-review.json', JSON.stringify(comparison,null,2));
console.log('Editorial comparison (not an approval)',comparison.status,comparison.basis,comparison.unresolved);
await writeFile(`${dir}/report.json`, JSON.stringify({ revision: process.env.GITHUB_SHA || null,
  published: false, sourceCacheAccess, modelCalls, events, debug }, null, 2));
console.log(JSON.stringify({ published: false, modelCalls, wouldPublish: debug.dailyWouldPublish,
  events, radar: debug.dailyRadar, grounding: debug.dailyArticleGrounding, issues: debug.dailyValidationIssues }, null, 2));
if (!debug.dailyWouldPublish) throw new Error('Full daily dry-run did not pass existing validation');
if (!events.matched) throw new Error('No preview articles matched the original candidate inputs');
if (events.duplicates.length) throw new Error('Review duplicate events across the generated news sections');
if (revisionPath && comparison.unresolved.length) throw new Error('Revision not proven: '+comparison.unresolved.join(', '));
if (/Meta.{0,30}音乐|Muse.{0,30}音乐生成/.test(debug.dailyPreviewMarkdown || '')) throw new Error('Meta category regression');
if (/HN[^。\n]{0,50}(?:点赞|评论|点数|热度)|Hacker News[^。\n]{0,50}(?:点赞|评论|点数|热度)/i.test(debug.dailyPreviewMarkdown || '')) throw new Error('Discussion metadata leaked into the news');
