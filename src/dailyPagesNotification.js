import { marked } from './marked.esm.js';

const FRONTEND_REPO = 'dongyu19920904/Hextra-AI-Insight-Daily';
const DISPATCH_TYPE = 'ai-daily-report-ready';
const WORKER_VIDEO = /<video controls preload="metadata" playsinline style="max-width:100%; height:auto;" src="([^"<>\s\\]+)"><\/video>/g;
const LITERAL_TAG = /^<\/?[A-Za-z][\w:-]*(?:[ \t]*\/)?>$/;

export function normalizeDailyPagesVideos(markdown) {
  return markdown.replace(WORKER_VIDEO, (tag, source) => {
    try {
      const url = new URL(source);
      if (!url.hostname || url.username || url.password) return '';
      // Signed Jike CDN URLs can fail in third-party players. Keep the post link in the article.
      if (url.hostname === 'videocdnv2.ruguoapp.com' && url.searchParams.has('sign') &&
          (url.searchParams.has('t') || url.searchParams.has('amp;t'))) return '';
      if (url.protocol === 'https:') return tag;
      if (url.protocol === 'http:') return `[\u89c2\u770b\u539f\u89c6\u9891](<${url.href}>)`;
    } catch { /* An invalid URL is neither a video nor a link. */ }
    return '';
  });
}

export function normalizeDailyPagesMarkdown(markdown) {
  let result = normalizeDailyPagesVideos(markdown);
  // The existing Hugo hook proxies these PNGs at full size (up to 4K).
  // Request a reading-size copy from that same proxy, after source checks.
  // Only published standalone figures; never rewrite source links or code.
  result = result.replace(/^(?:\x60{3}|~{3})[^\n]*\n[\s\S]*?(?:^(?:\x60{3}|~{3})[ \t]*\r?$|(?![\s\S]))|^!\[[^\]\r\n]*\]\((https:\/\/(?:platform\.theverge\.com\/wp-content\/uploads|raw\.githubusercontent\.com)\/[\w./-]+\.png)(?=[ \t")])/gm,
    (match, url) => url ? match.slice(0, -url.length) + 'https://images.weserv.nl/?url=' +
      encodeURIComponent(url) + '&w=960&output=webp' : match);
  if (!/`[ \t]*<\/?[A-Za-z]/.test(result) || /\{\{[<%]/.test(result)) return result;

  const literals = new Map();
  const linkTokens = new WeakSet();
  marked.walkTokens(marked.lexer(result), (token) => {
    if (token.type === 'link' || token.type === 'image') {
      marked.walkTokens(token.tokens || [], (child) => { linkTokens.add(child); });
    }
    if (token.type !== 'codespan' || linkTokens.has(token) || /[\r\n]/.test(token.raw) || !LITERAL_TAG.test(token.text)) return;
    const match = literals.get(token.raw) || { text: token.text, count: 0 };
    match.count++;
    literals.set(token.raw, match);
  });
  for (const [raw, { text, count }] of [...literals].sort(([a], [b]) => b.length - a.length)) {
    // Do not rewrite matching text in a fence, link definition or escaped context.
    let hits = 0;
    let index = -1;
    while ((index = result.indexOf(raw, index + 1)) >= 0) hits++;
    if (hits === count) result = result.replaceAll(raw, text.replace('<', '&lt;').replace('>', '&gt;'));
  }
  return result;
}

export async function notifyDailyPages(env, date, fetchImpl = fetch) {
  const target = `${env.GITHUB_REPO_OWNER}/${env.GITHUB_REPO_NAME}`;
  if (target !== FRONTEND_REPO || env.GITHUB_BRANCH !== 'main' || !env.GITHUB_TOKEN ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { sent: false, reason: 'not-configured' };
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) {
    return { sent: false, reason: 'invalid-date' };
  }

  try {
    const response = await fetchImpl(`https://api.github.com/repos/${FRONTEND_REPO}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'AivoraDailyPublication/1.0',
      },
      body: JSON.stringify({ event_type: DISPATCH_TYPE, client_payload: { date } }),
      // Workers rejects 'error'; surface redirects as non-204 without following them.
      redirect: 'manual',
      signal: AbortSignal.timeout(2200),
    });
    return response.status === 204 ? { sent: true } : { sent: false, reason: 'http-error', status: response.status };
  } catch {
    // Do not repeat an ambiguous dispatch or retry the already-written edition.
    return { sent: false, reason: 'notification-unavailable' };
  }
}
