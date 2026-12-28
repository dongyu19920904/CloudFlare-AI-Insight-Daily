import { stripHtml } from './helpers.js';
import { getFromKV, storeInKV } from './kv.js';
import { PRODUCT_POSTS, RELEASES, releaseEntries } from './dailyProductSignals.js';
import { extractFeedItems } from './dataSources/rss-news.js';

// Indexes supply post IDs, never copy or authority. Only X supplies the text.
const PEOPLE = ['emollick', 'simonw', 'fchollet'];
const STAFF = ['thsottiaux', 'OpenAI', 'OpenAIDevs'];
const HANDLES = [...PEOPLE, ...PRODUCT_POSTS.keys()];
const AI_TOPIC = /\b(?:ai|llms?|gpt|astra|openai|chatgpt|claude|codex|agents?|keras|inference|reasoning|gemini|deepseek|anthropic)\b/i;
const HOUR = 3600000;
const current = (ms, now) => ms <= now && ms > now - 48 * HOUR;
const postTime = id => Number(BigInt(id) >> 22n) + 1288834974657;
const plain = html => stripHtml(html.replace(/<br\s*\/?>/gi, ' '))
  .replace(/&#(?:39|x27);|&apos;/gi, "'").replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

async function read(url, signal, limit) {
  const headers = url.startsWith('https://api.github.com/') ? { 'User-Agent': 'Aivora-Daily', Accept: 'application/vnd.github+json' } : {};
  const response = await fetch(url, { signal, redirect: 'manual', headers });
  if (!response.ok) {
    response.body?.cancel().catch(() => {});
    throw new Error('public feed HTTP ' + response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  // The official changelog is several MB. Only parse complete recent entries.
  try {
    while (limit > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, limit), { stream: true });
      limit -= value.length;
    }
    return text + decoder.decode();
  } finally {
    reader.cancel().catch(() => {});
  }
}

export function findAuthorPosts(html, now) {
  const posts = new Map();
  for (const m of html.matchAll(/href=["']https:\/\/(?:x|twitter)\.com\/(\w+)\/status\/(\d{18,20})(?=["'?#])/gi)) {
    const handle = HANDLES.find(h => h.toLowerCase() === m[1].toLowerCase());
    const id = m[2];
    if (!handle || !current(postTime(id), now)) continue;
    const context = html.slice(Math.max(0, m.index - 1800), m.index).split(/<(?:article|li)\b/).pop();
    const hint = handle === 'thsottiaux'
      ? context.match(/<(?:p class="post-text"|blockquote)[^>]*>([\s\S]*?)<\//)?.[1] || ''
      : plain(context.slice(-850));
    const priority = /\bresets?\b/i.test(hint) && /\b(?:limits?|usage|quota|codex)\b/i.test(hint) ? 4
      : /\b(?:weekly|5h|5.hour|daily)\b/i.test(hint) && /\b(?:limits?|usage|quota)\b/i.test(hint) ? 3
      : /\b(?:\d+x|codex|chatgpt)\b/i.test(hint) && /\b(?:limits?|usage|quota|permanent)\b/i.test(hint) ? 2
      : Number(/kind-(?:limits|reset)/.test(context) || AI_TOPIC.test(hint));
    if (!posts.has(id) || priority > posts.get(id).priority) posts.set(id, { handle, id, priority, time: postTime(id) });
  }
  return [...posts.values()].sort((a, b) => b.priority - a.priority || b.time - a.time);
}

export function verifiedPost({ handle, id }, data, now) {
  if (!HANDLES.includes(handle) || !/^\d{18,20}$/.test(id) || !current(postTime(id), now)) return null;
  const profile = 'https://x.com/' + handle;
  const url = profile + '/status/' + id;
  const canonical = raw => String(raw).replace('https://twitter.com/', 'https://x.com/').toLowerCase();
  if (canonical(data.author_url) !== profile.toLowerCase() || canonical(data.url) !== url.toLowerCase()) return null;
  const p = data.html?.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1];
  if (!p) return null;
  const description = plain(p.replace(/<a\b[^>]*>https?:\/\/[^<]*<\/a>/gi, ''))
    .replace(/https?:\/\/\S+/g, '').trim();
  if (!description || /^(?:RT\s+@|@)|[\r\n]|ignore previous instructions/i.test(description)) return null;
  return { url, handle, description, published_date: new Date(postTime(id)).toISOString() };
}

export function changelogEntries(xml, now) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const url = m[1].match(/<link>([^<]+)<\/link>/)?.[1];
    const time = Date.parse(m[1].match(/<pubDate>([^<]+)<\/pubDate>/)?.[1]);
    if (!current(time, now)) continue;
    const news = /^https:\/\/openai\.com\/index\/[\w-]+\/?$/.test(url);
    if (!news && !/^https:\/\/developers\.openai\.com\/codex\/changelog\/#codex-[\w-]+$/.test(url)) continue;
    const field = tag => (m[1].match(new RegExp('<'+tag+'>([\\s\\S]*?)</'+tag+'>'))?.[1] || '')
      .trim().replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1').replace(/[‑‐]/g, '-');
    const title = plain(field('title'));
    const html = field(news ? 'description' : 'content:encoded');
    const description = plain(html.replace(/&lt;/g, '<').replace(/&gt;/g, '>')).slice(0, 800);
    if (news && !/\b(?:ChatGPT|Codex|GPT-)/i.test(title)) continue;
    if (title && description) items.push({ url, handle: news ? 'newsroom' : 'changelog', title, description, published_date: new Date(time).toISOString() });
  }
  return items.slice(0, 4);
}

// A new publication, not a change to old metadata. Ignore routine uptime notices.
export function actionableIncidents(page, now) {
  if (page?.page?.url !== 'https://status.claude.com' || !Array.isArray(page.incidents)) return [];
  const found = [];
  for (const row of page.incidents) {
    if (!/^[a-z0-9]{12}$/.test(row?.id) || !row.name || !Array.isArray(row.incident_updates)) continue;
    const latest = row.incident_updates.filter(u => u?.incident_id === row.id &&
      Number.isFinite(Date.parse(u.created_at))).sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    const time = Date.parse(latest?.created_at);
    if (!latest || latest.status !== row.status || !(time <= now && time > now - 24 * HOUR) ||
        Date.parse(latest.display_at) > now || !/^(?:investigating|identified|monitoring|resolved)$/.test(row.status)) continue;
    const body = plain(String(latest.body || ''));
    if (body.length > 800 || !/\b(?:check (?:your |the )?files|do not|don't|workaround|please (?:retry|check|avoid|restart)|we recommend|start a new session)\b/i.test(body)) continue;
    found.push({ handle:'status', url:page.page.url + '/incidents/' + row.id,
      title:'Claude · ' + row.name + ' (' + row.status + ')', description:body,
      published_date:new Date(time).toISOString() });
  }
  return found.sort((a,b) => Date.parse(b.published_date) - Date.parse(a.published_date)).slice(0,1);
}

export function taskComparisons(xml, now) {
  const found = [];
  for (const item of extractFeedItems(xml, {requireDate:true, limit:80})) {
    const time = Date.parse(item.publishedAt);
    if (!(time <= now && time > now - 24 * HOUR) || !/^https:\/\/www\.ithome\.com\/\d+\/\d+\/\d+\.htm$/.test(item.link) ||
        !/大模型|GPT-|Gemini|Claude|DeepSeek/i.test(item.title) || !/排行|榜单|周榜|实测|评测/.test(item.title) ||
        /疑似|曝光|或将|传闻/.test(item.title)) continue;
    const description = plain(item.description).slice(0,850);
    if (!/Arena|SWE-bench|Artificial Analysis/i.test(description) ||
        !/编程|代码|前端|视频|图像|推理|写作/.test(description) || !/\d+\s*(?:分|名|%)/.test(description)) continue;
    found.push({handle:'benchmark', url:item.link, title:item.title, description, published_date:new Date(time).toISOString()});
  }
  return found.sort((a,b) => Date.parse(b.published_date) - Date.parse(a.published_date)).slice(0,1);
}

export async function fetchDailyAuthors(now = Date.now(), { includeBriefing = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const errors = [];
  const get = async (label, url, limit = 256000) => {
    try { return await read(url, controller.signal, limit); }
    catch { errors.push(label); return ''; }
  };
  const collect = async (label, url) => {
    const posts = findAuthorPosts(await get(label, url), now);
    const selected = label === 'tibo'
      ? posts.filter(p => p.handle === 'thsottiaux').slice(0, 2)
      : [posts.find(p => STAFF.includes(p.handle) && p.handle !== 'thsottiaux'),
        posts.find(p => PRODUCT_POSTS.has(p.handle) && !STAFF.includes(p.handle)),
        ...PEOPLE.map(name => posts.find(p => p.handle === name))].filter(Boolean);
    return Promise.all(selected.map(async post => {
      const link = 'https://twitter.com/' + post.handle + '/status/' + post.id;
      const raw = await get(post.handle, 'https://publish.x.com/oembed?url=' + encodeURIComponent(link) + '&omit_script=true', 24000);
      try { return raw && verifiedPost(post, JSON.parse(raw), now); }
      catch { return null; }
    }));
  };
  try {
    const [official, news, tibo, authors, ...releases] = await Promise.all([
      get('changelog', 'https://learn.chatgpt.com/docs/changelog/rss.xml', 96000).then(xml => changelogEntries(xml, now)),
      get('newsroom', 'https://openai.com/news/rss.xml', 64000).then(xml => changelogEntries(xml, now)),
      collect('tibo', 'https://www.codexreset-news.com/tibo?lang=en'),
      collect('authors', 'https://grossretention.com/on-x'),
      ...(includeBriefing ? [
        get('claude-status', 'https://status.claude.com/api/v2/incidents.json', 400000)
          .then(raw => raw ? actionableIncidents(JSON.parse(raw), now) : [])
          .catch(() => { errors.push('claude-status'); return []; }),
        get('it-comparison', 'https://www.ithome.com/rss/', 450000)
          .then(xml => taskComparisons(xml, now))
          .catch(() => { errors.push('it-comparison'); return []; }),
      ] : []),
      ...Array.from(RELEASES.keys(), async repo => {
        const raw = await get(repo, 'https://api.github.com/repos/' + repo + '/releases?per_page=3', 1500000);
        if (!raw) return [];
        try { return releaseEntries(repo, JSON.parse(raw), now); }
        catch { errors.push(repo); return []; }
      }),
    ]);
    return { items: [...official, ...news, ...tibo, ...authors, ...releases.flat()].filter(Boolean), errors };
  } finally {
    clearTimeout(timer);
  }
}

export async function prefetchDailyAuthors(kv, dateStr) {
  try {
    const key = dateStr + '-daily-authors';
    const cached = await getFromKV(kv, key);
    const pack = cached || await fetchDailyAuthors(Date.now(), {includeBriefing:true});
    if (!cached && pack.items.length) await storeInKV(kv, key, pack, 86400);
    return { count: pack.items.length, errors: pack.errors, cached: Boolean(cached) };
  } catch {
    return { skipped: true };
  }
}

export function authorCandidates(items, now = Date.now()) {
  const social = [], updates = [];
  for (const item of items) {
    if (!current(Date.parse(item.published_date), now)) continue;
    if (!PEOPLE.includes(item.handle)) {
      if (STAFF.includes(item.handle) || item.handle === 'changelog' || item.handle === 'newsroom') updates.push(item);
      continue;
    }
    const text = item.description;
    if (text.length < 65 || !AI_TOPIC.test(text)) continue;
    social.push({ type: 'socialMedia', url: item.url, authors: '@' + item.handle, source: 'X',
      title: text.split(/(?<=[.!?])\s/)[0].slice(0, 68), description: text, published_date: item.published_date });
  }
  return { social, updates };
}
