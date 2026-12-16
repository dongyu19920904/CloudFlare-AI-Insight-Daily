import { extractFeedItems } from './dataSources/rss-news.js';
import { stripHtml } from './helpers.js';
import { isSimilarReplayTitle, normalizeReplayUrl } from './dailyPromptSelection.js';

// LearnPrompt supplies discovery keys only. Never request a URL from its JSON.
const BRIEF = 'https://news.learnprompt.pro/data/daily-brief.json';
const FEEDS = [
  { name: 'GitHub Changelog', url: 'https://github.blog/changelog/feed/', path: /^(?:blog\.github\.com|github\.blog)\/changelog\// },
  { name: 'Google AI Blog', url: 'https://blog.google/innovation-and-ai/technology/ai/rss/', path: /^blog\.google\/innovation-and-ai\// },
  { name: 'OpenAI News', url: 'https://openai.com/news/rss.xml', path: /^openai\.com\/(?:index|business\/customer-stories)\// },
];
const HOUR = 3600000;

function storyKey(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
    return (u.hostname + u.pathname.replace(/\/+$/, '')).replace(/^blog\.github\.com\//, 'github.blog/');
  } catch { return ''; }
}

async function boundedText(url, signal, maxBytes, fetchImpl) {
  const response = await fetchImpl(url, { signal, redirect: 'error' });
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

function fromFeed(xml, feed, keys, now) {
  if (!/<rss\b/i.test(xml) || !/<\/rss>/i.test(xml)) return [];
  return extractFeedItems(xml, { requireDate: true, limit: 60 }).flatMap(item => {
    const key = storyKey(item.link);
    const published = Date.parse(item.publishedAt);
    if (!keys.has(key) || !feed.path.test(key) || !Number.isFinite(published) ||
        published > now || now - published > 48 * HOUR) return [];
    const title = stripHtml(item.title);
    const html = item.description.replace(/<p>\s*The post <a\b[\s\S]*$/i, '');
    const description = stripHtml(html.replace(/<img\b[^>]*>/gi, '')).slice(0, 700);
    if (!title || description.length < 70 || description === title) return [];
    const image = html.match(/<img\b[^>]*\bsrc="(https:\/\/storage\.googleapis\.com\/gweb-uniblog-publish-prod\/[\w./-]+)"/i)?.[1];
    const content = image && feed.name === 'Google AI Blog' ? '<img src="' + image + '">' + description : description;
    return [{ id: key, type: 'news', title, description, source: feed.name, url: item.link,
      published_date: new Date(published).toISOString(), details: { content_html: content, sourceKind: 'radar-official' } }];
  });
}

// Prefer a change or a reproducible use case over an essay from the same publisher.
function utility(item) {
  const text = item.title + ' ' + item.description;
  if (/\b(?:now supports?|now available|you can now|launch(?:es|ing)?|preview|introduc\w+|roll(?:ing)? out)\b/i.test(text)) return 2;
  return /\b(?:built with|code review|copilot|codex|gemini|chatgpt|agent mode|sdk)\b/i.test(text) ? 1 : 0;
}

export async function loadDailyRadar(existing, previous = [], {
  fetchImpl = fetch, now = Date.now(), deadlineMs = 4000,
} = {}) {
  const signal = AbortSignal.timeout(deadlineMs);
  const stats = { requests: 0, matched: 0, failedFeeds: 0, added: 0 };
  const get = (url, limit) => {
    stats.requests++;
    return boundedText(url, signal, limit, fetchImpl);
  };
  try {
    const brief = JSON.parse(await get(BRIEF, 400000));
    const age = now - Date.parse(brief?.generated_at);
    if (!Number.isFinite(age) || age < 0 || age > 24 * HOUR || brief.window_hours !== 24 ||
        !Array.isArray(brief.items) || brief.items.length > 20 || brief.total_items !== brief.items.length) {
      return { items: [], stats: { ...stats, status: 'invalid-or-stale' } };
    }
    const keys = new Set(brief.items.map(item => storyKey(item?.primary_url)).filter(Boolean));
    const feeds = FEEDS.filter(feed => [...keys].some(key => feed.path.test(key)));
    const groups = await Promise.all(feeds.map(async feed => {
      try {
        const xml = await get(feed.url, 1500000);
        return fromFeed(xml, feed, keys, now);
      } catch { stats.failedFeeds++; return []; }
    }));
    const items = [];
    const known = [...existing, ...previous];
    for (const group of groups) {
      stats.matched += group.length;
      const pick = group.sort((a, b) => utility(b) - utility(a)).find(item =>
        utility(item) && !known.some(other =>
          replayKey(other) === replayKey(item) || isSimilarReplayTitle(item.title, other.title)));
      if (pick) {
        items.push(pick);
        known.push(pick);
      }
    }
    return { items, stats: { ...stats, added: items.length, status: 'ok' } };
  } catch {
    return { items: [], stats: { ...stats, status: signal.aborted ? 'timeout' : 'unavailable' } };
  }
}
