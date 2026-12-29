import { usageNote } from './dailyOpenAiNote.js';

export const RELEASES = new Map([
  ['openai/codex', 'Codex CLI'], ['anthropics/claude-code', 'Claude Code'],
  ['deepseek-ai/deepseek-harness', 'DeepSeek Harness'],
  ['openclaw/openclaw','OpenClaw'], ['fastapi/fastapi','FastAPI'],
]);
export const PRODUCT_POSTS = new Map([
  ['_mohansolo', 'Antigravity'], ['antigravity', 'Antigravity'],
  ['bcherny', 'Claude Code'], ['claudeai', 'Claude'], ['GeminiApp', 'Gemini'],
  ['addyosmani', 'Claude Desktop|Claude Code'], ['AnthropicAI', 'Claude'],
  ['xai', 'Grok'], ['GoogleDeepMind', 'Gemini'], ['deepseek_ai', 'DeepSeek'],
  ['OpenAI', 'ChatGPT|Codex|GPT-'], ['OpenAIDevs', 'Codex|ChatGPT|GPT-'], ['thsottiaux', 'Codex|ChatGPT'],
]);
const HOUR = 3600000;
const current = (date, now) => Date.parse(date) <= now && Date.parse(date) > now - 48 * HOUR;
const uncertain = /\b(?:rumou?r|leaked?|might|could|maybe|soon|coming|planning|not yet|unconfirmed|hope to|if we|would love|wish|yesterday)\b/i;
const reversal = /\b(?:cancell?ed|withdrawn|retracted|rolled back|postponed|reverted|paused|temporarily disabled|correction|no longer|rollback)\b/i;
const action = /\b(?:introducing|launched|launching|released|rolling out|rolled out|can now|now (?:available|supports?|lets?|localized|open|live)|we(?:'ve| have)? (?:just )?(?:shipped|added)|now you can)\b/i;
const compact = value => String(value || '').replace(/\s+/g, ' ').trim();

export function isProductReleaseUrl(url) {
  const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/tag\/[a-z0-9][\w.+-]{0,89}$/i.exec(url)?.[1];
  return Boolean(repo && RELEASES.has(repo));
}

// Atom "updated" can describe an edit. Only use the release publication time.
export function releaseEntries(repo, rows, now) {
  if (!RELEASES.has(repo) || !Array.isArray(rows)) return [];
  const items = [];
  for (const row of rows) {
    if (!row || row.draft !== false || typeof row.prerelease !== 'boolean' ||
        !current(row.published_at, now) || !isProductReleaseUrl(row.html_url) ||
        row.html_url !== 'https://github.com/' + repo + '/releases/tag/' + row.tag_name) continue;
    // Boilerplate quoted above FastAPI release notes isn't a change in this version.
    const extra = repo === 'openclaw/openclaw' || repo === 'fastapi/fastapi';
    const changes = String(row.body || '').split(/\r?\n/).filter(line => !extra || !/^\s*>/.test(line)).map(line => line
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, '')
      .replace(/\s*(?:\(#\d+\)|PR #\d+ by @|Thanks @).*$/, suffix => extra ? '' : suffix)
      .replace(/^[\s*#-]+/, '').replace(/[*\x60]/g, '').trim())
      .filter(line => repo !== 'fastapi/fastapi' || /\b(?:MCP|agents?|LLMs?)\b/i.test(line))
      .filter(line => line.length >= 32 && !/^(?:chore|ci|docs|build|test|bump|deps|refactor)\b/i.test(line)
        && (/\b(?:add(?:ed|s)?|fix(?:es|ed)?|support(?:ed|s)?|enable[ds]?|introduc(?:e[ds]?|ing)|can now|allow(?:ed|s)?|now|improve[ds]?|restore[ds]?|prevent(?:ed|s)?)\b|新增|支持|修复/i.test(line) ||
          (repo === 'openclaw/openclaw' && /\b(?:chats? (?:keep|can)|no longer interrupts)\b/i.test(line))));
    if (!changes.length) continue;
    const preview = row.prerelease || /(?:^|[.-])(?:rc|beta|alpha|preview|nightly)/i.test(row.tag_name);
    items.push({ handle: 'release', url: row.html_url, published_date: row.published_at,
      title: RELEASES.get(repo) + ' ' + row.tag_name + (preview ? '（预发布版）' : ' 版本说明'),
      description: changes.slice(0, 3).join(' ').slice(0, 600), preview });
  }
  return items.sort((a,b) => Number(a.preview) - Number(b.preview) || Date.parse(b.published_date) - Date.parse(a.published_date)).slice(0,1);
}

function identify(item) {
  const { handle, url, title = '', description } = item;
  if (handle === 'status' && title && /^https:\/\/status\.claude\.com\/incidents\/[a-z0-9]{12}$/.test(url))
    return { kind: 'incident', title, source: 'Claude Status' };
  if (handle === 'ithome' && title && /^https:\/\/www\.ithome\.com\/\d+\/\d+\/\d+\.htm$/.test(url))
    return { kind: 'readerUpdate', title, source: 'IT之家' };
  if (handle === 'mobile' && title && /^https:\/\/www\.androidauthority\.com\/[a-z0-9-]+-\d+\/$/.test(url))
    return { kind: 'readerUpdate', title, source: 'Android Authority' };
  if (handle === 'benchmark' && title && /^https:\/\/www\.ithome\.com\/\d+\/\d+\/\d+\.htm$/.test(url))
    return { kind: 'comparison', title, source: 'IT之家' };
  if (handle === 'release') return isProductReleaseUrl(url) && title && { title, kind: 'release', source: 'GitHub Releases' };
  const log = handle === 'changelog' && /^https:\/\/developers\.openai\.com\/codex\/changelog\/#codex-[\w-]+$/.test(url);
  const newsroom = handle === 'newsroom' && /^https:\/\/openai\.com\/index\/[\w-]+\/?$/.test(url);
  const product = PRODUCT_POSTS.get(handle);
  if (!log && !newsroom && (!product || !url.startsWith('https://x.com/' + handle + '/status/') ||
      !/\/status\/\d{18,20}$/.test(url) || !new RegExp('\\b(?:' + product + ')', 'i').test(description))) return;
  const text = compact(title + ' ' + description);
  const source = log ? 'OpenAI Codex Changelog' : newsroom ? 'OpenAI News' : '@' + handle;
  // A scoped response is not a launch. Never promote the index's interpretation.
  const ended = product && /\bwe(?:['’]ve| have)? (?:turned off|ended|stopped|disabled) (?:the |this )?(?:test|experiment)\b(?=[.!]|$)/i.exec(text);
  const facts = ended && text.slice(0, ended.index + ended[0].length);
  if (facts && !uncertain.test(facts) && !reversal.test(text) &&
      !/\b(?:restarted|resumed|still active|enabled again)\b/i.test(text) &&
      /\b(?:some|subset of|limited number of)\b.{0,55}\b(?:accounts|users)\b/i.test(facts)) {
    return { kind: 'response', title: source + ' · ' + compact(description).split(/(?<=[.!])\s/)[0].slice(0,120), source };
  }
  if (handle === 'addyosmani') return; // individual commentary is not a release notice
  if (reversal.test(text)) return { kind: 'withdrawn', text };
  if (uncertain.test(text)) return;
  const note = usageNote({ ...item, title });
  if (note?.reset) return { kind: 'reset', title: note.reset, source, topic: note.topic };
  if (/\b(?:quota|rate limits?|usage limits?|pricing|subscription|reset)\b/i.test(text)) return;
  if (description.length < 38 || !action.test(text) && !(log && /\b(?:added|fixed|support for|new features)\b/i.test(text))) return;
  const headline = title || compact(description).split(/(?<=[.!])\s/)[0].slice(0,120);
  if (/\?|\b(?:hasn't|not|don't|isn't|didn't|never|won't)\b/i.test(headline)) return;
  return { kind: 'product', title: title || source + ' · ' + headline, source };
}

export function productEventKey(text) {
  if (/\bClaude Desktop\b/i.test(text) && /account farms|resell access|账号农场|账户农场|账号转售|反滥用测试/i.test(text))
    return 'claude-desktop:abuse-test';
  if (/\bAntigravity\b/i.test(text)) {
    if (/deploy|部署/i.test(text) && /远程|云端|remote agents?|Google Cloud/i.test(text)) return 'antigravity:deploy';
    if (/localiz|界面语言|语言切换|languages|种语言/i.test(text)) return 'antigravity:language';
  }
  const reset = /\b(Codex|ChatGPT)\b.{0,23}(?:额度重置|限额重置|(?:usage |rate )?limits? (?:have been |were )?reset)|(?:重置|reset).{0,12}\b(Codex|ChatGPT)\b/i.exec(text);
  if (reset) return (reset[1] || reset[2]).toLowerCase() + ':reset:' +
    (text.match(/\b(?:plus|pro|team|business|enterprise)\b/i)?.[0].toLowerCase() || 'general');
  return '';
}

export function productNews(items, previous = [], now = Date.now()) {
  const found = [], seen = new Set(), withdrawn = [];
  const fresh = items.filter(i => typeof i?.description === 'string' && i.description.trim() &&
    typeof i.url === 'string' && current(i.published_date, now)).sort((a,b) => Date.parse(b.published_date) - Date.parse(a.published_date));
  for (const item of fresh) {
    const signal = identify(item);
    if (!signal) continue;
    if (['incident', 'comparison', 'response', 'readerUpdate'].includes(signal.kind) &&
        Date.parse(item.published_date) <= now - 24 * HOUR) continue;
    const event = productEventKey((signal.title || '') + ' ' + item.description);
    if (signal.kind === 'withdrawn') {
      withdrawn.push(signal.text);
      continue;
    }
    const status = item.url.match(/\/status\/\d+$/)?.[0];
    if (seen.has(item.url) || (event && seen.has(event)) ||
        withdrawn.some(text => (signal.topic && signal.topic.test(text)) || (event && productEventKey(text) === event))) continue;
    const old = previous.some(p => {
      if (p.url === item.url || (status && p.url?.endsWith(status))) return true;
      const heading = (p.headline || '') + ' ' + (p.title || '');
      if (!event || productEventKey(heading) !== event) return false;
      // Only a different original explicitly dated "today" can reopen a previous reset.
      return !(signal.kind === 'reset' && /\btoday\b/i.test(item.description) &&
        p.editionDate && new Date(Date.parse(item.published_date) + 8 * HOUR).toISOString().slice(0,10) > p.editionDate);
    });
    if (old) continue;
    seen.add(item.url);
    if (event) seen.add(event);
    found.push({ type: 'news', source: signal.source, url: item.url, title: signal.title,
      description: compact(item.description), published_date: item.published_date,
      details: { sourceKind: 'daily-product', change: signal.kind, preview: Boolean(item.preview),
        ...(signal.kind === 'readerUpdate' && item.feedImage ? {feedImage:item.feedImage} : {}) } });
  }
  return found;
}

// Keep the shared Folo, RSS and project inputs immutable. A first-party
// confirmation replaces a weaker copy, not an unrelated item by that author.
export function mergeProductNews(news, pack, posts, previous, now = Date.now()) {
  const rows = [...(Array.isArray(pack?.items) ? pack.items : []), ...posts]
    .filter(item => typeof item?.description === 'string' && typeof item.url === 'string');
  const products = productNews(rows, previous, now);
  const accepted = new Set(products.map(item => item.url));
  for (const item of products) {
    if (posts.some(post => post.fromIndex && post.url === item.url)) item.details.viaRadar = true;
  }
  const eligible = rows.filter(item => accepted.has(item.url) || !/\breset\b/i.test(item.description));
  const merged = products.length ? [...products, ...news.filter(item => {
    const original = String(item.description || '').match(/\bLink:\s*(https:\/\/(?:twitter|x)\.com\/\w+\/status\/\d+)\s*$/i)?.[1];
    return !accepted.has(item.url) && !accepted.has(original?.replace('https://twitter.com/', 'https://x.com/'));
  })] : news;
  return { news: merged, eligible, stats: { received: rows.length, eligible: products.length } };
}
