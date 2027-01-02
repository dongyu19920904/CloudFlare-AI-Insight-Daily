import { extractFeedItems, extractTag } from './dataSources/rss-news.js';
import { extractDailyMarkdownLinks, extractNumberedDailyItems } from './dailyMarkdownItems.js';
import { extractDailyArticleEvidence } from './dailyNewsGrounding.js';
import { stripHtml } from './helpers.js';
import { isSimilarReplayTitle, isSameDailyPromptEventTitle, normalizeReplayUrl } from './dailyPromptSelection.js';
import { verifiedPost } from './dailyAuthorFeeds.js';
import { PRODUCT_POSTS } from './dailyProductSignals.js';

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
  { name: 'TechRadar', url: 'https://www.techradar.com/feeds.xml', path: /^www\.techradar\.com\/(?:ai-platforms-assistants|computing|entertainment|phones|pro)\/[\w/-]+$/, media: true },
  { name: 'The Decoder', url: 'https://the-decoder.com/feed/', path: /^the-decoder\.com\/[a-z0-9-]+$/, media: true },
  { name: 'Simon Willison', url: 'https://simonwillison.net/atom/everything/', path: /^simonwillison\.net\/20\d\d\/[A-Z][a-z]{2}\/\d{1,2}\/[a-z0-9-]+$/, atom:true, media:true },
  { name: 'WIRED', url: 'https://www.wired.com/feed/rss', path: /^www\.wired\.com\/story\/[a-z0-9-]+$/, media: true },
];
const HOUR = 3600000;
const AIBASE = 'https://www.aibase.com/zh/news';

function storyKey(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
    if (u.hostname === 'www.aibase.com' && /^\/(?:zh\/)?news\/\d+$/.test(u.pathname)) {
      return 'www.aibase.com/news/' + u.pathname.split('/').pop();
    }
    if (u.hostname === 'news.ycombinator.com' && u.pathname === '/item') {
      const id = u.searchParams.get('id');
      return /^\d+$/.test(id) ? 'news.ycombinator.com/item?id=' + id : '';
    }
    const post = /^(?:twitter|x)\.com\/(\w+)\/status\/(\d{18,20})\/?$/i.exec(u.hostname + u.pathname);
    if (post) return 'x.com/' + post[1].toLowerCase() + '/status/' + post[2];
    return (u.hostname + u.pathname.replace(/\/+$/, '')).replace(/^blog\.github\.com\//, 'github.blog/');
  } catch { return ''; }
}

export async function boundedText(response, maxBytes) {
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

// The Chinese and default pages share an article ID. Cross-check the publisher's
// own list, canonical, headline and dated article, not a radar translation.
async function readAibase(keys, known, get, now, previous) {
  if (![...keys].some(key => /^www\.aibase\.com\/news\/\d+$/.test(key))) return null;
  const seen = new Set(known.map(item => storyKey(item.url)));
  const index = await get(AIBASE, 600000);
  // Only one detail request: choose among the publisher's actual headlines first.
  // Preserve index order on ties. A repeated or speculative lead cannot bury the next demo.
  const candidates = [];
  for (const anchor of index.matchAll(/<a\b[^>]*\bhref="\/(?:zh\/)?news\/(\d{1,10})"/gi)) {
    const key = 'www.aibase.com/news/' + anchor[1];
    if (!keys.has(key) || seen.has(key)) continue;
    const snippet = index.slice(anchor.index + anchor[0].length,anchor.index + 1300).split(/<\/a>|<a\s/i)[0] || '';
    const heading = stripHtml(snippet.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || '').trim();
    if (heading && (/被曝|曝光|传闻|疑似|网传|据传|或将|泄露|复盘/.test(heading) ||
        known.some(other => isSameDailyPromptEventTitle(heading,other.title)) ||
        previous.some(other => isSimilarReplayTitle(heading,other.title)))) continue;
    const rank = /正式上线|开放|降价|取消|免费|新增|下线|支持|恢复|逐帧|教程|实测|体验|可直接|对比/.test(heading) ? 2
      : /ChatGPT|Codex|Gemini|Claude|DeepSeek|Grok|推理|智能体|开源|模型|人工智能|AI\b/i.test(heading) ? 1 : 0;
    candidates.push({ anchor, rank });
  }
  const match = candidates.sort((a,b)=>b.rank-a.rank)[0]?.anchor;
  if (!match) return null;
  const url = AIBASE + '/' + match[1];
  const html = await get(url, 800000);
  const canonical = html.match(/<link\b[^>]*rel="canonical"[^>]*href="([^"]+)"/i)?.[1];
  if (canonical !== url && canonical !== url.slice(8)) return null;
  const title = stripHtml(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '').trim();
  // Apply the replay heuristic to old editions, not unrelated same-day stories
  // that share a generic expression like “编程助手”.
  if (!title || previous.some(other => isSimilarReplayTitle(title, other.title)) ||
      known.some(other => isSameDailyPromptEventTitle(title, other.title))) return null;
  for (const [,frame] of html.matchAll(/<script>self\.__next_f\.push\((\[1,"[^\n]*?"\])\)<\/script>/g)) {
    if (!frame.includes('\\"article\\":{')) continue;
    const record = JSON.parse(frame)[1].split('"article":')[1]?.split('}}]')[0];
    if (!record || !record.startsWith('{"Id":')) continue;
    const article = JSON.parse(record + '}');
    const date = Date.parse(article.addtime);
    if (String(article.Id) !== match[1] || article.title !== title || !/(?:Z|[+-]\d\d:\d\d)$/.test(article.addtime) ||
        !(date <= now && now - date < 48 * HOUR)) continue;
    const htmlBody = typeof article.summary === 'string' ? article.summary : '';
    const description = stripHtml(htmlBody.replace(/<img\b[^>]*>/gi, '')).replace(/\s+/g,' ').trim().slice(0,850);
    if (description.length < 90 || !/智能体|模型|人工智能|AI\s*编程助手|ChatGPT|Codex|Claude|Gemini|DeepSeek|Grok|OpenAI/i.test(title)) continue;
    if (/爆料|传闻|疑似|网传|据传|或将|泄露/.test(title)) continue;
    const walkthrough = /离线教学|预设镜头|上手教程|操作演示/.test(description) &&
      /对比|暂停|导出|批注/.test(description) && /尚不支持|仍需|测试阶段/.test(description);
    const practical = /上线|发布|新增|降价|开放|调整|下线|支持|恢复/.test(title);
    if (!practical && !walkthrough && !/实测|对比|实验|评测|测试|基准/.test(description)) continue;
    const details = { sourceKind:'radar-media', radarScore:walkthrough && now - date < 12 * HOUR ? 64 : practical ? 32 : 16 };
    // Reuse the normal source-matched media path, not an arbitrary card or article URL.
    const thumb = article.thumb;
    if (/^https:\/\/upload\.chinaz\.com\/\d{4}\/\d{4}\/[\w-]{8,100}\.(?:png|jpe?g|webp)$/i.test(thumb) &&
        [...htmlBody.matchAll(/<img\b[^>]*\ssrc=["']([^"']+)["']/gi)].some(m => m[1] === thumb)) {
      details.content_html = '<img src="' + thumb + '">';
    }
    return { type:'news', url, source:'AIbase', title, description, published_date:new Date(date).toISOString(), details };
  }
  return null;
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
  return /<rss\b/i.test(xml) && /<\/rss>/i.test(xml) ? extractFeedItems(xml, { requireDate: true, limit: 60, includeCover: feed.name === 'TechRadar' }) : [];
}

function fromFeed(xml, feed, keys, now) {
  return sourceEntries(xml, feed).flatMap(item => {
    const key = storyKey(item.link);
    const published = Date.parse(item.publishedAt);
    if (!key || !feed.path.test(key) || !Number.isFinite(published) ||
        published > now || now - published > 48 * HOUR) return [];
    const title = stripHtml(item.title);
    // Another publisher can link to a vendor's notice rather than this story.
    // Require the affected brand in the headline, the same vendor host in the
    // discovery set and a recent, dated report from a configured publisher.
    const notice = !keys.has(key) && feed.name === 'The Verge' && now - published <= 24 * HOUR &&
      title.match(/^([a-z]{4,24}) says .{0,80}(?:accessed|exposed|shared) .{0,30}(?:private|personal|customer)/i);
    // The vendor bulletin can roll out of the 24h index before the coverage.
    // Require the same company, affected material and access incident, not
    // just the brand. This is a discovery key only; never fetch the slug.
    if (!keys.has(key) && !(notice && [...keys].some(k => {
      const brand = notice[1].toLowerCase();
      if (k === 'security.' + brand + '.ai/notice' || k === 'security.' + brand + '.com/notice') return true;
      const report = k.match(/^www\.engadget\.com\/\d+\/([a-z]+)-([a-z0-9-]{1,180})-were-accessed-in-(?:a-)?(?:cybersecurity-incident|breach)$/);
      return report && report[1] === brand && ['recordings','transcriptions','messages'].some(word =>
        report[2].split('-').includes(word) && title.toLowerCase().split(/\W+/).includes(word));
    }))) return [];
    const html = item.description.replace(/<p>\s*The (?:post|article) <a\b[\s\S]*$/i, '');
    const description = stripHtml(html.replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, '')
      .replace(/<(?:img|video)\b[^>]*>/gi, '')).replace(/(?:\[…\]|…)\s*Read the full story.*$/i, '').slice(0, 900);
    if (!title || description.length < 70 || description === title) return [];
    if (feed.name === 'TechRadar' && (description.length < 240 || /sponsored|best deals|promo code|rumou?r|leak/i.test(title))) return [];
    const image = html.match(/<img\b[^>]*\bsrc="(https:\/\/(?:storage\.googleapis\.com\/gweb-uniblog-publish-prod|developer-blogs\.nvidia\.com\/wp-content\/uploads)\/[\w./-]+)"/i)?.[1];
    if (notice && (!/\bAI\b/i.test(description) || !/data breach|unauthorized access/i.test(description))) return [];
    const feature = feed.name === 'The Verge' && html.match(/<img\b[^>]*?\bsrc="(https:\/\/platform\.theverge\.com\/wp-content\/uploads\/sites\/\d+\/\d{4}\/\d{2}\/[\w.-]+\.(?:png|jpe?g|webp))(?:\?[^"]*)?"/i)?.[1];
    const content = feature && !/logo|avatar|icon/i.test(feature)
      ? '<img src="' + feature + '">' + description
      : image && !feed.media ? '<img src="' + image + '">' + description : description;
    return [{ id: key, type: 'news', title, description, source: feed.name, url: item.link,
      published_date: new Date(published).toISOString(), details: { content_html: content,
        ...(notice ? {noticeMatch:true} : {}),
        ...(feed.name === 'TechRadar' && /^https:\/\/cdn\.mos\.cms\.futurecdn\.net\/[\w./-]+$/.test(item.cover)
          ? {feedImage:item.cover} : {}),
        sourceKind: feed.media ? 'radar-media' : 'radar-official' } }];
  });
}

// Rank an actual change to a user's workflow over brand mentions and opinion pieces.
// Scoring is based only on text recovered at the publisher, never on radar's translation.
function utility(item) {
  const text = item.title + ' ' + item.description;
  if (item.details.noticeMatch) return 5;
  if (item.source === 'Simon Willison' && /\b(?:Grok|Gemini|Claude|GPT|DeepSeek|Qwen)[ -]?\d/i.test(item.title) &&
      /benchmarks?|tested|tried|evaluat(?:ed|ion)|measured/i.test(item.description)) return 4;
  if (/\b(?:launches?|releases?|introduces?)\s+(?:Grok|GPT|Gemini|Claude|DeepSeek|Qwen)[ -]?\d/i.test(item.title) &&
      !/rumou?r|reportedly|could|might|expected|upcoming|leaked?/i.test(item.title)) return 4;
  // Disclosures name the affected data rather than a launch or a benchmark.
  if (/\b(?:Anthropic|Claude|OpenAI|ChatGPT|Gemini|DeepSeek)\b/i.test(text) &&
      /(?:sent|shared|exposed|disclosed|leaked)\b.{0,100}\b(?:chats?|location|personal data|conversations?)\b/i.test(text) &&
      /unintentionall?y?|without (?:permission|consent)|third party|privacy incident/i.test(text)) return 4;
  if (!/\b(?:AI|agents?|ChatGPT|Codex|Gemini|Claude|Copilot|LLMs?|models?|GPT|machine learning|generative|DeepSeek)\b/i.test(text)) return 0;
  // A change the reader can inspect: an edited result, or a documented hands-on test.
  if (item.source === 'TechRadar' &&
      (/\b(?:edited|removed|erased|fixed)\b/i.test(text) && /\b(?:AI error|AI hallucination|AI scene)\b/i.test(text) ||
       /\b(?:I['’]ve been using|I tested|I used)\b/i.test(item.description) &&
       /\b(?:tasks?|settings?|features?|ways|tips?)\b/i.test(text))) return 3;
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
      pending.set(feed, get(feed.url, 1500000).catch(() => {
        (stats.unavailable ??= []).push(feed.name);
        return null;
      }));
    }
    return keys;
  }
  const [brief, day] = await Promise.all([
    discover(BRIEF, 400000, 20, 'primary_url').catch(() => null),
    discover(DAY, 3000000, 1200, 'url').catch(() => null),
  ]);
  stats.brief = brief?.size || 0;
  stats.day = day?.size || 0;
  if (signal.aborted && !brief && !day) return { items: [], stats: { ...stats, status: 'timeout' } };
  const keys = new Set([...(brief || []), ...(day || [])]);
  const items = [];
  const known = [...existing, ...previous];
  const chinese = !signal.aborted && readAibase(keys, known, get, now, previous).catch(() => { stats.failedFeeds++; return null; });
  // An index may identify a post; the publisher must supply its body and identity.
  // Only two lookups, inside the existing radar deadline. Never fetch an index URL.
  const posts = new Map();
  const quoted = existing.map(row => storyKey(String(row?.description || '').match(/\bLink:\s*(https:\/\/(?:x|twitter)\.com\/\w+\/status\/\d+)\s*$/i)?.[1])).filter(Boolean);
  for (const key of new Set([...quoted, ...keys])) {
    if (signal.aborted) break;
    const match = /^x\.com\/(\w+)\/status\/(\d{18,20})$/.exec(key);
    if (!match || previous.some(row => storyKey(row.url) === key)) continue;
    const handle = [...PRODUCT_POSTS.keys()].find(h => h.toLowerCase() === match[1]);
    if (!handle) continue;
    const time = Number(BigInt(match[2]) >> 22n) + 1288834974657;
    if (time > now || now - time >= 48 * HOUR) continue;
    const post = { handle, id: match[2], time, featured: brief?.has(key), fromIndex: keys.has(key) };
    const first = posts.get(handle);
    if (!first || (post.featured && !first.featured) ||
        (post.featured === first.featured && time > first.time)) posts.set(handle, post);
  }
  // Spend the same two lookups on the fresh editorial shortlist before incidental quotes.
  const shortlist = [...posts.values()].sort((a, b) =>
    Number(b.featured) - Number(a.featured) || Number(b.time > now - 24 * HOUR) - Number(a.time > now - 24 * HOUR));
  const verified = Promise.all(shortlist.slice(0, 2).map(async post => {
    try {
      const link = 'https://twitter.com/' + post.handle + '/status/' + post.id;
      const raw = await get('https://publish.x.com/oembed?url=' + encodeURIComponent(link) + '&omit_script=true', 24000);
      const verifiedItem = verifiedPost(post, JSON.parse(raw), now);
      return verifiedItem && { ...verifiedItem, fromIndex: post.fromIndex };
    } catch { stats.failedFeeds++; return null; }
  }));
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
        // Competitors named after "with/against" are not the launch subject.
        // Do not let two incidental names match an unrelated privacy report.
        const headline = item.title.replace(/\s+(?:(?:narrowing|closing) the gap (?:with|against)|compared (?:to|with)|versus)\s+.*$/i, '');
        if (item.title === other.title || isSimilarReplayTitle(headline, other.title)) return true;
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
    !item.details.noticeMatch && (item.source !== 'The Decoder' ||
      /\b(?:launches?|releases?|introduces?)\s+(?:Grok|GPT|Gemini|Claude|DeepSeek|Qwen)[ -]?\d/i.test(item.title)) &&
    /^https:\/\/(?:techcrunch\.com\/\d{4}\/\d{2}\/\d{2}|developer\.nvidia\.com\/blog|www\.theverge\.com\/[\w-]+\/\d+|www\.wired\.com\/story|the-decoder\.com)\/[\w-]+\/?$/.test(item.url));
  stats.articlesRead = 0;
  await Promise.all(readers.map(async item => {
    if (signal.aborted) return;
    try {
      const html = await get(item.url, item.url.startsWith('https://www.wired.com/story/') ? 1500000 : 850000);
      const evidence = extractDailyArticleEvidence(html.replace(/<p\b[^>]*>Posts from this (?:topic|author) will be added[^<]*<\/p>/gi, ''), item.url);
      if (evidence?.kind !== 'article-excerpt' || !isSimilarReplayTitle(item.title, evidence.title)) return;
      if (item.source === 'The Decoder') {
        const figure = html.match(/<figure\b[^>]*>[\s\S]*?<\/figure>/i)?.[0] || '';
        const chart = figure.match(/<img\b[^>]*\bsrc="(https:\/\/the-decoder\.com\/wp-content\/uploads\/\d{4}\/\d{2}\/[\w.-]+\.(?:png|webp|jpe?g))"/i)?.[1];
        if (chart && !/logo|avatar|icon/i.test(chart) && /<figcaption\b/.test(figure))
          item.details.content_html = '<img src="' + chart + '">' + item.details.content_html;
      }
      const excerpt = [...new Set(evidence.excerpt.split('\n').filter(line => !/daily email digest|posts from this (topic|author)/i.test(line)))].join(' ');
      if (excerpt.length <= item.description.length) return;
      item.details.articleEvidence = { ...evidence, excerpt: excerpt.replace(/&#8217;/g, "'") };
      stats.articlesRead++;
    } catch { /* Keep the dated publisher excerpt. */ }
  }));
  const productPosts = (await verified).filter(Boolean);
  const article = await chinese;
  if (article && !items.some(item => isSameDailyPromptEventTitle(item.title, article.title))) {
    items.push(article);
    stats.matched++;
  }
  stats.verifiedPosts = productPosts.filter(item => item.fromIndex).length;
  stats.verifiedQuotes = productPosts.length - stats.verifiedPosts;
  return { items, productPosts, stats: { ...stats, added: items.length, status: brief || day ? 'ok' : 'invalid-or-stale' } };
}

// Count links in the finished editorial sections, not in the prompt, FAQ or footer.
export function radarCoverage(markdown, news = [], matches = item => item.details?.radarScore || item.details?.viaRadar) {
  const candidates = new Map(news.filter(matches)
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
