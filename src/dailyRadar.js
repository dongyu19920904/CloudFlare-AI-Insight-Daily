import { extractFeedItems, extractTag } from './dataSources/rss-news.js';
import { extractDailyMarkdownLinks, extractNumberedDailyItems } from './dailyMarkdownItems.js';
import { extractDailyArticleEvidence } from './dailyNewsGrounding.js';
import { stripHtml } from './helpers.js';
import { isSimilarReplayTitle, normalizeReplayUrl } from './dailyPromptSelection.js';

// LearnPrompt supplies discovery keys only. Never request a URL from its JSON.
const BRIEF = 'https://news.learnprompt.pro/data/daily-brief.json';
const DAY = 'https://news.learnprompt.pro/data/latest-24h.json';
const CHATGPT_NOTES = 'https://help.openai.com/en/articles/6825453-chatgpt-release-notes';
const FEEDS = [
  { name: 'GitHub Changelog', url: 'https://blog.github.com/changelog/feed/', path: /^github\.blog\/changelog\// },
  { name: 'Google AI Blog', url: 'https://blog.google/innovation-and-ai/technology/ai/rss/', path: /^blog\.google\/innovation-and-ai\// },
  { name: 'OpenAI News', url: 'https://openai.com/news/rss.xml', path: /^openai\.com\/(?:index|business\/customer-stories)\// },
  { name: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml', path: /^deepmind\.google\/blog\// },
  { name: 'NVIDIA Developer', url: 'https://developer.nvidia.com/blog/feed/', path: /^developer\.nvidia\.com\/blog\//, atom: true },
  { name: 'ChatGPT Release Notes', url: CHATGPT_NOTES, path: /^help\.openai\.com\/en\/articles\/6825453-chatgpt-release-notes$/ },
  { name: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', path: /^www\.theverge\.com\//, atom: true, media: true },
  { name: 'TechCrunch', url: 'https://techcrunch.com/category/artificial-intelligence/feed/', path: /^techcrunch\.com\/\d{4}\/\d{2}\/\d{2}\//, media: true },
  { name: 'The Decoder', url: 'https://the-decoder.com/feed/', path: /^the-decoder\.com\/[a-z0-9-]+$/, media: true },
  { name: 'WIRED', url: 'https://www.wired.com/feed/rss', path: /^www\.wired\.com\/story\/[a-z0-9-]+$/, media: true },
];
const HOUR = 3600000;

function storyKey(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
    return (u.hostname + u.pathname.replace(/\/+$/, '')).replace(/^blog\.github\.com\//, 'github.blog/');
  } catch { return ''; }
}

async function boundedText(response, maxBytes) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw Error('bad-response');
  }
  const reader = response.body.getReader();
  let text = '';
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      maxBytes -= value.byteLength;
      if (maxBytes < 0) throw Error('response-limit');
      text += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); }
}

function replayKey(item) {
  return (item.urlKey || normalizeReplayUrl(item.url)).replace(/^blog\.github\.com\//, 'github.blog/');
}

function sourceEntries(xml, feed) {
  if (feed.url === CHATGPT_NOTES) {
    // One rolling URL covers many releases. Use its newest dated section, not a repost's title or time.
    const section = xml.match(/<h1>([A-Z][a-z]+ \d{1,2}, \d{4})<\/h1>\s*<h2>(.*?)<\/h2>([\s\S]*?)(?=<h[12]>)/);
    if (!section) return [];
    return [{ title: stripHtml(section[2]), link: CHATGPT_NOTES,
      publishedAt: section[1] + ' 00:00:00 GMT', description: section[3] }];
  }
  if (feed.atom && /<feed\b/i.test(xml) && /<\/feed>/i.test(xml)) {
    return Array.from(xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi), ([, block]) => ({
      title: extractTag(block, ['title']), publishedAt: extractTag(block, ['published']),
      link: block.match(/<link\b(?=[^>]*\brel=["']alternate["'])[^>]*\bhref=["']([^"']+)["']/i)?.[1],
      description: extractTag(block, ['content', 'summary']),
    })).slice(0, 60);
  }
  return /<rss\b/i.test(xml) && /<\/rss>/i.test(xml) ? extractFeedItems(xml, { requireDate: true, limit: 60 }) : [];
}

function fromFeed(xml, feed, keys, now) {
  return sourceEntries(xml, feed).flatMap(item => {
    const key = storyKey(item.link);
    const published = Date.parse(item.publishedAt);
    if (!keys.has(key) || !feed.path.test(key) || !Number.isFinite(published) ||
        published > now || now - published > 48 * HOUR) return [];
    const title = stripHtml(item.title);
    const html = item.description.replace(/<p>\s*The (?:post|article) <a\b[\s\S]*$/i, '');
    const description = stripHtml(html.replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, '')
      .replace(/<(?:img|video)\b[^>]*>/gi, '')).replace(/(?:\[…\]|…)\s*Read the full story.*$/i, '').slice(0, 900);
    if (!title || description.length < 70 || description === title) return [];
    const image = html.match(/<img\b[^>]*\bsrc="(https:\/\/(?:storage\.googleapis\.com\/gweb-uniblog-publish-prod|developer-blogs\.nvidia\.com\/wp-content\/uploads)\/[\w./-]+)"/i)?.[1];
    const content = image && !feed.media ? '<img src="' + image + '">' + description : description;
    return [{ id: key, type: 'news', title, description, source: feed.name, url: item.link,
      published_date: new Date(published).toISOString(), details: { content_html: content,
        sourceKind: feed.media ? 'radar-media' : 'radar-official' } }];
  });
}

// Rank an actual change to a user's workflow over brand mentions and opinion pieces.
// Scoring is based only on text recovered at the publisher, never on radar's translation.
function utility(item) {
  const text = item.title + ' ' + item.description;
  if (!/\b(?:AI|agents?|ChatGPT|Codex|Gemini|Claude|Copilot|LLMs?|models?|GPT|machine learning|generative|DeepSeek)\b/i.test(text)) return 0;
  // A concrete, demonstrated output is stronger than a forecast in a headline.
  if (/\b(?:using|used|with)\s+(?:an?\s+)?(?:AI|ChatGPT|Gemini|Claude|Codex)\b/i.test(item.description) &&
      /\b(?:built|made|making|created|printed|designed|produced)\s+(?!it\b|a\s+(?:claim|prediction)\b)/i.test(item.description)) return 2;
  // Within the same publisher prefer a measured human comparison over a generic announcement.
  if (/\b(?:study|experiment|testing|evaluation)\b/i.test(text) &&
      /\b(?:human|humans|manually|by hand)\b/i.test(text) &&
      /\d(?:\.\d+)?\s*(?:%|percent\b)/i.test(text) &&
      /\b(?:preferred|lost to|outperformed|misclassified|false positives?|rated)\b/i.test(text)) return 4;
  if (/\b(?:now (?:lets?|available|supports?|free)|you can now|rolling out|rolls out|deprecat\w*|retiring|generally available|can now|early access|experimental preview)\b/i.test(text)) return 3;
  if (/\b(?:launch\w*|preview|introduc\w+|built with|code review|open[- ](?:weight|source)|decision model|agentic|new model|brings|now in|released?)\b/i.test(text)) return 2;
  return /\b(?:outage|benchmark|study|findings|researchers|measured|study shows)\b/i.test(text) ? 1 : 0;
}

export async function loadDailyRadar(existing, previous = [], {
  fetchImpl = fetch, now = Date.now(), deadlineMs = 5500,
} = {}) {
  const signal = AbortSignal.timeout(deadlineMs);
  const stats = { requests: 0, responses: 0, matched: 0, failedFeeds: 0, added: 0 };
  const get = async (url, limit) => {
    stats.requests++;
    // Workers on our compatibility date rejects redirect: 'error' before sending.
    // Never follow a redirect outside the allowlist; boundedText rejects all 3xx.
    const response = await fetchImpl(url, { signal, redirect: 'manual' });
    stats.responses++;
    return boundedText(response, limit);
  };
  const pending = new Map();
  async function discover(url, limit, count, field) {
    const index = JSON.parse(await get(url, limit));
    const age = now - Date.parse(index?.generated_at);
    if (!Number.isFinite(age) || age < 0 || age > 24 * HOUR || index.window_hours !== 24 ||
        !Array.isArray(index.items) || index.items.length > count || index.total_items !== index.items.length) return null;
    const keys = new Set(index.items.map(item => storyKey(item?.[field])).filter(Boolean));
    // Start overlapping a verified feed as soon as either index arrives. One GET per publisher.
    for (const feed of FEEDS) {
      if (pending.has(feed) || ![...keys].some(key => feed.path.test(key))) continue;
      pending.set(feed, get(feed.url, 1500000).catch(() => null));
    }
    return keys;
  }
  const [brief, day] = await Promise.all([
    discover(BRIEF, 400000, 20, 'primary_url').catch(() => null),
    discover(DAY, 3000000, 1200, 'url').catch(() => null),
  ]);
  stats.brief = brief?.size || 0;
  stats.day = day?.size || 0;
  if (!brief && !day) return { items: [], stats: { ...stats, status: signal.aborted ? 'timeout' : 'invalid-or-stale' } };
  const keys = new Set([...(brief || []), ...(day || [])]);
  const items = [];
  const known = [...existing, ...previous];
  for (const feed of FEEDS) {
    if (!pending.has(feed)) continue;
    try {
      const xml = await pending.get(feed);
      const complete = feed.atom ? /<\/feed>/i : feed.url === CHATGPT_NOTES ? /<\/h1>/i : /<\/rss>/i;
      if (!xml || !complete.test(xml)) {
        stats.failedFeeds++;
        continue;
      }
      const group = fromFeed(xml, feed, keys, now);
      stats.matched += group.length;
      const ranked = group.map(item => {
        const value = utility(item);
        const featured = brief?.has(item.id);
        const ageHours = (now - Date.parse(item.published_date)) / HOUR;
        const modelAccess = /\b(?:now available in|now free|now lets|now supports computer use)\b/i.test(item.title);
        item.details.radarScore = value * 16 + (featured ? 6 : 0) + (feed.media ? 0 : 8) + (modelAccess ? 14 : 0)
          + (ageHours <= 24 ? 6 : 0) + (item.description.length >= 240 ? 5 : 0);
        return { item, value };
      }).filter(({value}) => value > 0).sort((a,b) => b.item.details.radarScore - a.item.details.radarScore);
      const pick = ranked.find(({item}) => !known.some(other => {
        if (isSimilarReplayTitle(item.title, other.title)) return true;
        if (replayKey(other) !== replayKey(item)) return false;
        // Only this rolling page has a publisher date per entry. An old
        // edition cannot have covered a later release under the same URL.
        const newerEntry = feed.url === CHATGPT_NOTES && previous.includes(other) &&
          /^\d{4}-\d{2}-\d{2}$/.test(other.editionDate) && item.published_date.slice(0, 10) > other.editionDate;
        return !newerEntry;
      }))?.item;
      if (pick) {
        items.push(pick);
        known.push(pick);
      }
    } catch { stats.failedFeeds++; }
  }
  // Only read article paths from the matching publisher feed, never a URL supplied by the index.
  const readers = items.filter(item =>
    /^https:\/\/(?:techcrunch\.com\/\d{4}\/\d{2}\/\d{2}|developer\.nvidia\.com\/blog|www\.theverge\.com\/[\w-]+\/\d+)\/[\w-]+\/?$/.test(item.url));
  stats.articlesRead = 0;
  await Promise.all(readers.map(async item => {
    if (signal.aborted) return;
    try {
      const html = await get(item.url, 850000);
      const evidence = extractDailyArticleEvidence(html.replace(/<p\b[^>]*>Posts from this (?:topic|author) will be added[^<]*<\/p>/gi, ''), item.url);
      if (evidence?.kind !== 'article-excerpt' || !isSimilarReplayTitle(item.title, evidence.title)) return;
      const excerpt = [...new Set(evidence.excerpt.split('\n').filter(line => !/daily email digest|posts from this (topic|author)/i.test(line)))].join(' ');
      if (excerpt.length <= item.description.length) return;
      item.details.articleEvidence = { ...evidence, excerpt: excerpt.replace(/&#8217;/g, "'") };
      stats.articlesRead++;
    } catch { /* Keep the dated publisher excerpt. */ }
  }));
  return { items, stats: { ...stats, added: items.length, status: 'ok' } };
}

// Count links in the finished editorial sections, not in the prompt, FAQ or footer.
export function radarCoverage(markdown, news = []) {
  const candidates = new Map(news.filter(item => item.details?.radarScore)
    .map(item => [storyKey(item.url), item.source]));
  const body = markdown.split(/^##[ \t]+[^\n]*(?:相关问题|FAQ|AI\s*趣闻)/mi)[0];
  const focus = body.split(/(?=^##[ \t]+)/m).find(section => /^##[ \t]+[^\n]*今日焦点/.test(section));
  // The primary study may precede the radar publisher in a single TOP item.
  const top = new Set(extractNumberedDailyItems(focus)
    .flatMap(item => extractDailyMarkdownLinks(item.block).map(link => storyKey(link.url))));
  const articles = [...new Set(extractDailyMarkdownLinks(body).map(link => storyKey(link.url)))]
    .filter(key => candidates.has(key)).map(key => ({ source: candidates.get(key), key, top: top.has(key) }));
  return { inTop: articles.filter(row => row.top).length, inBody: articles.length, articles };
}
