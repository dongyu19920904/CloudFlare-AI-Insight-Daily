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

// The publisher timestamp is the date of the report, not proof of a product launch.
// Require the actual change and a second, concrete fact in the publisher's own text.
export function readerUpdates(xml, outlet, now) {
  const mainland = outlet === 'ithome';
  const path = mainland ? /^https:\/\/www\.ithome\.com\/\d+\/\d+\/\d+\.htm$/ :
    /^https:\/\/www\.androidauthority\.com\/[a-z0-9-]+-\d+\/$/;
  const entries = [];
  for (const item of extractFeedItems(xml, {requireDate:true, limit:80, includeCover:true})) {
    const published = Date.parse(item.publishedAt);
    if (!path.test(item.link) || !(published <= now && now - published < 24 * HOUR)) continue;
    const title = plain(item.title);
    const body = plain(item.description.replace(/<(?:img|video)\b[^>]*>/gi, ' ')).replace(/^✦?\s*TL;DR\s*/i,'');
    if (body.length < 90 || /(?:被曝|消息称|拟发布|或将|据传|爆料|泄露|传闻|预计|预告|广告|疑似|据悉|有望|rumou?r|could|leak|might|reportedly|not yet|working on|isn't available)/i.test(title)) continue;
    if (mainland) {
      if (!/ChatGPT|Codex|Claude|Gemini|DeepSeek|混元|Kimi|千问|豆包|智谱|大模型|AI\s*助手/i.test(title) ||
          !/上线|上架|开放|取消|下线|新增|支持|免费|降价|调整|恢复/.test(title) ||
          !/已上线|正式上线|现已|正式开放|今日(?:起|宣布|上线)|停止支持|即日起|已开放/.test(body) ||
          !/支持|可在|可用|仅限|默认|档位|限制|设置|需要|不再/.test(body)) continue;
    } else if (!/\b(?:AI|Gemini|Claude|ChatGPT|Copilot)\b/i.test(title) ||
        !/\b(?:now|ends?|adds?|rolls out|loses?|gets?|brings?|starts?|can now)\b/i.test(title) ||
        !/\b(?:now|has released|no longer|roll(?:ing|ed) out|is available)\b/i.test(body) ||
        !/\b(?:free|usage|settings|users|devices|on your|access|subscribers)\b/i.test(body)) continue;
    // A paywall headline may omit a free allowance or a second option. Never
    // import its dollar figure as a mandatory price. Give the editor both lists.
    const metered = !mainland && /\bending unlimited free access\b/i.test(body)
      && /count against a usage allowance\b[^.]*\bstay free\./i.test(body);
    const headline = metered ? title.split(/,|:\s|\s\$/)[0].replace(/\bends free\b/i,'ends unlimited free') : title;
    const usable = metered ? body.split(/(?<=\bstay free\.)\s/i)[0] : body;
    const description = usable.slice(0,850).replace(/[^。.!?]*$/, '');
    if (description.length < 85 || /ignore (?:all )?previous instructions/i.test(description)) continue;
    const cover = mainland
      ? item.description.match(/<img\b[^>]*\ssrc=["'](https:\/\/img\.ithome\.com\/newsuploadfiles\/[\w./?=&,-]+)["']/i)?.[1]
      : /^https:\/\/www\.androidauthority\.com\/wp-content\/uploads\/[\w./-]+$/i.test(item.cover) && item.cover;
    entries.push({handle:outlet,url:item.link,title:headline,description,published_date:new Date(published).toISOString(),
      ...(cover ? { feedImage:cover } : {})});
  }
  return entries.sort((a,b)=>Date.parse(b.published_date)-Date.parse(a.published_date)).slice(0,2);
}

export async function fetchDailyAuthors(now = Date.now(), { includeBriefing = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  const errors = [];
  const failures = {};
  const get = async (label, url, limit = 256000) => {
    try { return await read(url, controller.signal, limit); }
    catch (error) {
      errors.push(label);
      // Store bounded codes, never arbitrary exception text or request URLs.
      const status = error?.message?.match(/^public feed HTTP (\d{3})$/)?.[1];
      const code = status ? 'http-' + status : /too many subrequests/i.test(error?.message) ? 'request-budget'
        : controller.signal.aborted ? 'deadline' : 'network';
      failures[code] = (failures[code] || 0) + 1;
      return '';
    }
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
  // Start the two core release feeds before optional aggregators can exhaust
  // the shared prefetch budget. Keep the request list and result order intact.
  const release = async repo => {
    if (!includeBriefing && ['openclaw/openclaw','fastapi/fastapi'].includes(repo)) return [];
    const raw = await get(repo, 'https://api.github.com/repos/' + repo + '/releases?per_page=3', 1500000);
    if (!raw) return [];
    try { return releaseEntries(repo, JSON.parse(raw), now); }
    catch { errors.push(repo); return []; }
  };
  try {
    const early = new Map((includeBriefing ? ['openai/codex','anthropics/claude-code'] : []).map(repo => [repo, release(repo)]));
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
          .then(xml => [...readerUpdates(xml, 'ithome', now), ...taskComparisons(xml, now)])
          .catch(() => { errors.push('it-comparison'); return []; }),
        get('mobile-updates', 'https://www.androidauthority.com/feed/', 550000)
          .then(xml => readerUpdates(xml, 'mobile', now))
          .catch(() => { errors.push('mobile-updates'); return []; }),
      ] : []),
      ...Array.from(RELEASES.keys(), repo => early.get(repo) ?? release(repo)),
    ]);
    return { items: [...official, ...news, ...tibo, ...authors, ...releases.flat()].filter(Boolean), errors,
      ...(errors.length ? {failures} : {}) };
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
    return { count: pack.items.length, errors: pack.errors, cached: Boolean(cached),
      ...(pack.failures ? {failures:pack.failures} : {}) };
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
