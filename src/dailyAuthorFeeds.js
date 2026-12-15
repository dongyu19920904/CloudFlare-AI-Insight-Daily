import { stripHtml } from './helpers.js';
import { getFromKV, storeInKV } from './kv.js';

// Indexes supply post IDs, never copy or authority. Only X supplies the text.
const PEOPLE = ['poteto', 'emollick', 'simonw', 'fchollet'];
const STAFF = ['thsottiaux', 'OpenAI', 'OpenAIDevs'];
const HANDLES = [...PEOPLE, ...STAFF];
const AI_TOPIC = /\b(?:ai|llms?|gpt|astra|openai|chatgpt|claude|codex|agents?|keras|inference|reasoning|gemini|deepseek|anthropic)\b/i;
const onTopic = (handle, text) => AI_TOPIC.test(text) ||
  (handle === 'poteto' && /\b(?:grok|pstack|prompts?|prompting|model evals?)\b/i.test(text));
const HOUR = 3600000;
const current = (ms, now) => ms <= now && ms > now - 48 * HOUR;
const postTime = id => Number(BigInt(id) >> 22n) + 1288834974657;
const plain = html => stripHtml(html.replace(/<br\s*\/?>/gi, ' '))
  .replace(/&#(?:39|x27);|&apos;/gi, "'").replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

async function read(url, signal, limit) {
  const response = await fetch(url, { signal, redirect: 'error' });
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
      : Number(/kind-(?:limits|reset)/.test(context) || onTopic(handle, hint));
    if (!posts.has(id) || priority > posts.get(id).priority) posts.set(id, { handle, id, priority, time: postTime(id) });
  }
  return [...posts.values()].sort((a, b) => b.priority - a.priority || b.time - a.time);
}

// The general index does not consistently cover this account. Use the public
// profile only for discovery: dates come from IDs and text from X oEmbed.
function potetoPost(html, now) {
  const posts = [];
  for (const item of html.split(/<div\b[^>]*class=["']timeline-item\b/i)) {
    const id = item.match(/href=["'](?:https:\/\/www\.nitter\.gq)?\/poteto\/status\/(\d{18,20})(?=["'?#])/i)?.[1];
    if (!id || !current(postTime(id), now)) continue;
    const hint = plain(item.match(/class=["']tweet-content\b[^>]*>([\s\S]*?)<\/div>/i)?.[1] || '');
    posts.push({ handle: 'poteto', id, time: postTime(id), priority: Number(onTopic('poteto', hint)) });
  }
  return posts.sort((a, b) => b.priority - a.priority || b.time - a.time)[0];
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

export async function fetchDailyAuthors(now = Date.now()) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const errors = [];
  const get = async (label, url, limit = 256000, signal = controller.signal) => {
    try { return await read(url, signal, limit); }
    catch { errors.push(label); return ''; }
  };
  const poteto = get('poteto', 'https://www.nitter.gq/poteto', 192000, AbortSignal.timeout(3000));
  const collect = async (label, url) => {
    const posts = findAuthorPosts(await get(label, url), now);
    const selected = label === 'tibo'
      ? posts.filter(p => p.handle === 'thsottiaux').slice(0, 2)
      : [posts.find(p => STAFF.includes(p.handle) && p.handle !== 'thsottiaux'),
        ...PEOPLE.map(name => posts.find(p => p.handle === name))].filter(Boolean);
    const verify = async post => {
      if (!post) return null;
      const link = 'https://twitter.com/' + post.handle + '/status/' + post.id;
      const raw = await get(post.handle, 'https://publish.x.com/oembed?url=' + encodeURIComponent(link) + '&omit_script=true', 24000);
      try { return raw && verifiedPost(post, JSON.parse(raw), now); }
      catch { return null; }
    };
    const lookups = selected.map(verify);
    if (label === 'authors' && !selected.some(p => p.handle === 'poteto')) {
      lookups.unshift(poteto.then(html => verify(potetoPost(html, now))));
    }
    return Promise.all(lookups);
  };
  try {
    const [official, news, tibo, authors] = await Promise.all([
      get('changelog', 'https://learn.chatgpt.com/docs/changelog/rss.xml', 96000).then(xml => changelogEntries(xml, now)),
      get('newsroom', 'https://openai.com/news/rss.xml', 64000).then(xml => changelogEntries(xml, now)),
      collect('tibo', 'https://www.codexreset-news.com/tibo?lang=en'),
      collect('authors', 'https://grossretention.com/on-x'),
    ]);
    return { items: [...official, ...news, ...tibo, ...authors].filter(Boolean), errors };
  } finally {
    clearTimeout(timer);
  }
}

export async function prefetchDailyAuthors(kv, dateStr) {
  try {
    const key = dateStr + '-daily-authors';
    const cached = await getFromKV(kv, key);
    const pack = cached || await fetchDailyAuthors();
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
    if (text.length < 65 || !onTopic(item.handle, text)) continue;
    social.push({ type: 'socialMedia', url: item.url, authors: '@' + item.handle, source: 'X',
      title: text.split(/(?<=[.!?])\s/)[0].slice(0, 68), description: text, published_date: item.published_date });
  }
  return { social, updates };
}
