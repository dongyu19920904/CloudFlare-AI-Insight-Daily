import { stripHtml } from './helpers.js';
import { dailyMediaSourceKey } from './dailySourceMedia.js';
import { dailySignalTime } from './dailyEditorialSignals.js';

function plain(value) {
  return stripHtml(String(value || '').replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ''))
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
}

export function isDiscussionMetadataOnly(item) {
  const text = plain(item?.details?.content_html || item?.description);
  return /^Article URL:\s*https?:\/\/\S+\s+Comments URL:\s*https?:\/\/\S+\s+Points:\s*[\d,]+\s+# Comments:\s*[\d,]+\s*$/i.test(text);
}

function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map(m => [m[1].toLowerCase(), plain(m[2] ?? m[3])]));
}

export function extractDailyArticleEvidence(html, url) {
  const clean = String(html || '').replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const tags = [...clean.matchAll(/<(?:meta|link)\b[^>]*>/gi)].map(m => attrs(m[0]));
  const canonical = tags.find(t => /\bcanonical\b/i.test(t.rel || ''))?.href;
  if (canonical && dailyMediaSourceKey(new URL(canonical, url).href) !== dailyMediaSourceKey(url)) return null;
  const title = plain(clean.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    || tags.find(t => t.property === 'og:title')?.content || clean.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  const region = clean.match(/<article\b[^>]*>[\s\S]*?<\/article>/i)?.[0]
    || clean.match(/<main\b[^>]*>[\s\S]*?<\/main>/i)?.[0] || '';
  const paragraphs = [...region.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(m => plain(m[1])).filter(p => p.length >= 45 && !/^(?:cookie|all rights reserved|sign up|subscribe)/i.test(p));
  const description = tags.find(t => t.name?.toLowerCase() === 'description')?.content
    || tags.find(t => t.property === 'og:description')?.content || '';
  const excerpt = (paragraphs.length ? paragraphs.slice(0, 6).join('\n') : plain(description)).slice(0, 3000);
  if (!title || excerpt.length < 80) return null;
  return { url, title: title.slice(0, 240), excerpt, kind: paragraphs.length ? 'article-excerpt' : 'page-description' };
}

function publicHttps(value) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')
    || !host.includes('.') || /(?:^|\.)(?:localhost|local|internal|invalid|test)$/.test(host)
    || /^\d+(?:\.\d+){3}$|:/.test(host)) throw new Error('non-public-article-url');
  return url.href;
}

async function readArticle(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('empty-article-response');
  let size = 0;
  let text = '';
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > 512000) throw new Error('article-response-too-large');
      text += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

// A roundup's timestamp and the HN submission date are not the publisher's.
// Only explicit publication metadata is evidence. In particular, never use dateModified.
function originalDate(html, url) {
  const tags = [...html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').matchAll(/<(?:meta|link)\b[^>]*>/gi)]
    .map(m => attrs(m[0]));
  const canonical = tags.find(t => /\bcanonical\b/i.test(t.rel || ''))?.href;
  if (canonical && dailyMediaSourceKey(new URL(canonical, url).href) !== dailyMediaSourceKey(url)) return;
  const dates = tags.filter(t => t.property === 'article:published_time').map(t => t.content);
  for (const script of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const obj = JSON.parse(script[1]);
      for (const row of [].concat(obj?.['@graph'] || obj)) {
        if (!/^(?:NewsArticle|Article|BlogPosting)$/.test(row?.['@type']) || !row.datePublished) continue;
        if (typeof row.url === 'string' && dailyMediaSourceKey(new URL(row.url, url).href) !== dailyMediaSourceKey(url)) continue;
        dates.push(row.datePublished);
      }
    } catch { /* Not every JSON-LD script describes an article. */ }
  }
  const times = dates.filter(d => /^\d{4}-\d\d-\d\d(?:$|T.+(?:Z|[+-]\d\d:\d\d)$)/.test(d))
    .map(Date.parse).filter(Number.isFinite);
  return times.length ? Math.min(...times) : undefined;
}

export async function groundDailyNewsSources(data, preferredPromptItems = [], dependencies = {}) {
  const fetchImpl = dependencies.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), dependencies.deadlineMs ?? 12000);
  const preferred = new Set(preferredPromptItems.map(p => /^Url:\s*(\S+)/im.exec(p)?.[1]));
  const now = dependencies.now ?? Date.now();
  const current = t => t <= now && now - t < 48 * 3600000;
  const roundup = item => /SuperTechFans/i.test(item.source || '');
  const keep = new Map(), thin = [];
  const isTeaser = row => /^https:\/\/www\.qbitai\.com\/20\d\d\/\d{2}\/\d+\.html$/.test(row.url) &&
    plain(row.description).length < 45;
  for (const item of data.news || []) {
    if (roundup(item)) {
      if (!current(dailySignalTime(item))) continue;
      const post = /^https:\/\/(?:x|twitter)\.com\/\w+\/status\/(\d{18,20})\b/i.exec(item.url);
      if (post) {
        const time = Number(BigInt(post[1]) >> 22n) + 1288834974657;
        if (current(time)) keep.set(item, { ...item, published_date: new Date(time).toISOString() });
        continue;
      }
      thin.push(item);
      continue;
    }
    if (isDiscussionMetadataOnly(item) || isTeaser(item)) thin.push(item);
    else keep.set(item, item);
  }
  const targets = [...thin].sort((a, b) => Number(preferred.has(b.url)) - Number(preferred.has(a.url))).slice(0, 6);
  // Never spend a batch of reads on one publisher, nor publish its teaser alone.
  const teaser = targets.find(x => isTeaser(x) && /研究|测试|实验|模型|演示/.test(x.title));
  const oneTeaser = teaser || targets.find(isTeaser);
  const verified = new Map();
  const rows = [];
  let requests = 0;
  let cursor = 0;
  async function process(item) {
    if (isTeaser(item) && item !== oneTeaser) return;
    const row = { url: item.url, status: 'unavailable' };
    rows.push(row);
    try {
      let url = publicHttps(item.url);
      for (let hop = 0; hop <= 2; hop++) {
        if (requests >= 10 || controller.signal.aborted) throw new Error('article-budget');
        requests++;
        const response = await fetchImpl(url, { redirect: 'manual',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
          headers: { Accept: 'text/html', 'User-Agent': 'AivoraDaily/1.0 (+https://news.aivora.cn/)' } });
        if (response.status >= 300 && response.status < 400) {
          const next = new URL(response.headers.get('location'), url).href;
          await response.body?.cancel();
          // Tracking removal and www changes are fine; another article is not evidence.
          if (dailyMediaSourceKey(next) !== dailyMediaSourceKey(item.url)) throw new Error('article-redirect-mismatch');
          url = publicHttps(next);
          continue;
        }
        if (!response.ok || !/text\/html/i.test(response.headers.get('content-type') || '')) {
          await response.body?.cancel();
          throw new Error(`article-http-${response.status}`);
        }
        const html = await readArticle(response);
        let original = item;
        if (roundup(item)) {
          const time = originalDate(html, item.url);
          if (!Number.isFinite(time)) throw new Error('missing-original-date');
          row.published = new Date(time).toISOString();
          if (!current(time)) throw new Error('outside-original-window');
          original = { ...item, published_date: row.published };
          if (!isDiscussionMetadataOnly(item)) {
            verified.set(item, original);
            row.status = 'dated';
            return;
          }
        }
        if (isTeaser(item)) {
          const article = html.split('<div class="article">')[1]?.split(/<div class="(?:tags|share|related)/)[0] || '';
          const day = article.match(/<span class="date">(\d{4}-\d{2}-\d{2})<\/span>/)?.[1];
          const clock = article.match(/<span class="time">(\d\d:\d\d:\d\d)<\/span>/)?.[1];
          const time = Date.parse(day + 'T' + clock + '+08:00');
          const title = plain(article.match(/<h1>([^<]+)<\/h1>/)?.[1]);
          if (!title || title !== plain(item.title) || !current(time)) throw new Error('source-mismatch');
          const body = article.split('</blockquote>').at(-1).split(/<h2\b/)[0].slice(0,10000);
          // Hotlinking the inline figures is unreliable. Leave them to the
          // normal source media path, which checks the actual image response.
          const excerpt = [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m=>plain(m[1].replace(/<img\b[^>]*>/gi,''))).filter(Boolean).join(' ').slice(0,1000);
          if (excerpt.length < 160) throw new Error('insufficient-excerpt');
          verified.set(item, {...item, published_date:new Date(time).toISOString(), description:excerpt,
            details:{...item.details, content_html:excerpt,
              articleEvidence:{title, url:item.url, excerpt, kind:'article-excerpt'}}});
          row.status='grounded'; row.title=title; row.kind='article-excerpt';
          return;
        }
        const evidence = extractDailyArticleEvidence(html, item.url);
        if (!evidence) throw new Error('no-article-evidence');
        verified.set(item, { ...original, details: { ...item.details, articleEvidence: evidence } });
        row.status = 'grounded'; row.title = evidence.title; row.kind = evidence.kind;
        return;
      }
      throw new Error('article-redirect-limit');
    } catch (error) { row.reason = error.message; }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, async () => {
      while (cursor < targets.length && !controller.signal.aborted) await process(targets[cursor++]);
    }));
    const news = (data.news || []).map(item => keep.get(item) || verified.get(item)).filter(Boolean);
    return { data: { ...data, news }, rows, requests, grounded: verified.size, replaced: (data.news || []).length - news.length };
  } finally { clearTimeout(timer); }
}
