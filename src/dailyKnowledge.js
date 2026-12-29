const DAY = 24 * 60 * 60 * 1000;
// Editorial shortlist, not a claim about the reader's follows. See docs/daily-knowledge.md.
const publicAuthors = new Set(['lxfater', 'khazix0918', 'leaf_sanren', 'geekcatx', 're7_ai',
  'finiyang', 'pluvio9yte', 'dotey', 'vista8']);
const followedAuthors = new Set(); // Only verified, authorized follow records belong here.
export function knowledgeAuthor(handle) {
  const id = String(handle).toLowerCase();
  return followedAuthors.has(id) ? 'followed' : publicAuthors.has(id) ? 'public' : null;
}
const time = value => typeof value === 'string' && /(?:Z|[+-]\d\d:?\d\d(?: \d{4})?)$/.test(value)
  ? Date.parse(value) : NaN;
const textField = value => typeof value === 'string' && value.trim() &&
  value.length <= 160 && !/[\r\n\x00-\x1f<>\[\]_*#|!\x60]|https?:/i.test(value);

// A feed time, quoted article, or popularity of a different post cannot qualify the original.
export function knowledgeEligibility(row, cutoff) {
  const url = row?.url?.match?.(/^https:\/\/x\.com\/(\w{1,15})\/status\/(\d{18,20})$/);
  if (!url || row.author?.handle !== url[1] || row.author.category !== 'ai') return 'identity';
  const posted = time(row.publishedAt);
  if (!Number.isFinite(posted) || Math.abs(posted - (Number(BigInt(url[2]) >> 22n) + 1288834974657)) >= 1000) return 'time';
  if (!Number.isFinite(cutoff) || posted > cutoff || posted <= cutoff - DAY) return 'window';
  const observed = time(row.observedAt);
  if (!(posted <= observed && observed <= cutoff)) return 'observation';
  if (!Number.isSafeInteger(row.views) || !Number.isSafeInteger(row.bookmarks) ||
      row.views < 10000 || row.bookmarks < 100 || row.bookmarks > row.views) return 'reach';
  return '';
}

function checkOriginal(row, post, edit) {
  if (!post?.ok || post.source !== 'FxTwitter/v2' || post.author_check !== 'matched' ||
      post.url !== row.url || post.author !== row.author.handle || !row.url.endsWith('/' + post.id) ||
      time(post.posted_at) !== time(row.publishedAt) || edit?.url !== post.url) return 'original';
  const article = post.article;
  if (post.coverage !== 'article_blocks' || !article?.id || edit.articleId !== article.id ||
      article.title !== row.title || !Number.isInteger(article.block_count) || article.block_count < 3 ||
      typeof article.body !== 'string' || article.body.replace(/\[media:[^\]]*\]|https?:\/\/\S+|\s/g, '').length < 800 ||
      /(?:…|\.{3})\s*$/.test(article.body)) return 'full-text';
  if (!Array.isArray(edit.steps) || edit.steps.length !== 3 ||
      ![edit.title, edit.problem, ...edit.steps, edit.check, edit.limit].every(textField) ||
      !Array.isArray(edit.evidence) || new Set(edit.evidence).size !== 3 ||
      !edit.evidence.every(phrase => typeof phrase === 'string' && phrase.length >= 4 && article.body.includes(phrase))) return 'review';
  return '';
}

// The optional section may not invalidate, replace, or reorder the main daily.
function assembleKnowledge(markdown, entries, validate) {
  const skipped = [];
  const unchanged = { markdown, skipped, selected: null };
  if (/^##[ \t]+[^\n]*知识(?:干货|分享)/m.test(markdown)) return unchanged;
  const slot = markdown.search(/^##[ \t]+[^\n]*(?:AI\s*趣闻|相关问题)/im);
  if (slot < 0) return unchanged;
  const ready = [];
  const urls = markdown.toLowerCase().match(/https?:\/\/(?:www\.)?(?:twitter|x)\.com\/\w+\/status\/\d+/g) || [];
  const compact = text => text.replace(/\s/g, '').toLowerCase();
  const body = compact(markdown);
  for (const {row, post, edit} of entries) {
    const author = row.author.handle.toLowerCase();
    if (urls.some(url => url.includes('/' + author + '/') || url.endsWith('/' + post.id)) ||
        markdown.includes(post.article.id) || !Array.isArray(edit.topics) || !edit.topics.length ||
        edit.topics.some(t => !textField(t) || body.includes(compact(t)))) {
      skipped.push('duplicate'); continue;
    }
    ready.push({row, post, edit});
  }
  ready.sort((a, b) => Number(knowledgeAuthor(b.post.author) === 'followed') - Number(knowledgeAuthor(a.post.author) === 'followed') ||
    b.row.bookmarks - a.row.bookmarks || b.row.views - a.row.views);
  for (const {row, post, edit} of ready) {
    if (!textField(edit.sourceLabel)) { skipped.push('label'); continue; }
    const demo = edit.demo;
    if (demo && (!textField(demo.note) || !/^https:\/\/[\w-]+\.github\.io\/[\w/-]+$/.test(demo.url) ||
        !demo.url.startsWith('https://' + post.author.toLowerCase() + '.github.io/') ||
        !post.article.body.split(/\s+/).includes(demo.url))) { skipped.push('demo'); continue; }
    const date = new Date(time(post.posted_at) + 8 * 3600000).toISOString().slice(0, 10);
    const section = [
      '## **知识干货**', '### ' + edit.title, '**' + edit.problem + '**',
      edit.steps.map((s, i) => (i + 1) + '. ' + s).join('\n'),
      '**怎么验收：**' + edit.check, '**别踩坑：**' + edit.limit,
      ...(demo ? ['[网页演示](' + demo.url + ')：' + demo.note] : []),
      '[' + edit.sourceLabel + '](' + row.url + ') · @' + post.author + ' · ' + date + '（北京时间）',
    ].join('\n\n');
    const candidate = markdown.slice(0, slot) + section + '\n\n' + markdown.slice(slot);
    if (validate(candidate)?.ok === true) return {markdown:candidate, skipped, selected:post.id};
    skipped.push('validation');
  }
  return unchanged;
}

export const knowledgeKey = day => day + '-daily-knowledge';

// Start the one bounded internal read before generation. Eligibility is rechecked at insertion.
export async function loadKnowledgePacket(kv, day, started) {
  const skip = reason => ({skipped:[reason]});
  if (!kv || !(Date.now() - started < 240000)) return skip('budget');
  let timer;
  try {
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(undefined), 600); });
    const raw = await Promise.race([kv.get(knowledgeKey(day)), timeout]);
    if (raw === undefined) return skip('timeout');
    if (!raw || raw.length > 96000) return skip(raw ? 'size' : 'missing');
    const packet = JSON.parse(raw);
    if (packet?.day !== day || !Array.isArray(packet.knowledge) || packet.knowledge.length !== 1) return skip('packet');
    return packet;
  } catch {
    return skip('unavailable');
  } finally {
    clearTimeout(timer);
  }
}

export async function readDailyKnowledge(markdown, kv, day, started, validate) {
  const packet = await loadKnowledgePacket(kv, day, started);
  return packet.skipped ? { markdown, selected:null, skipped:packet.skipped } :
    withReviewedKnowledge(markdown, packet.knowledge, day, Date.now(), validate);
}

// Publisher and Worker both verify the original and the reviewed article.
export async function withReviewedKnowledge(markdown, entries, day, cutoff, validate) {
  const skipped = [];
  const unchanged = {markdown, selected:null, skipped};
  try {
    if (!Array.isArray(entries) || !entries.length || new Date(cutoff + 8 * 3600000).toISOString().slice(0, 10) !== day) return unchanged;
    const verified = [];
    for (const entry of entries.slice(0, 3)) {
      const {row, post, edit} = entry || {};
      if (!knowledgeAuthor(row?.author?.handle) || row?.source !== 'https://xzhishu.com/rankings/articles/ai?range=24h' ||
          edit?.day !== day || !(time(post?.retrieved_utc) >= time(row?.publishedAt) && time(post.retrieved_utc) <= cutoff)) {
        skipped.push('unverified'); continue;
      }
      const problem = knowledgeEligibility(row, cutoff) || checkOriginal(row, post, edit);
      if (problem) { skipped.push(problem); continue; }
      if (post.article.body.length > 64000) { skipped.push('size'); continue; }
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(post.article.body));
      if (Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('') !== edit.reviewedBodyHash) {
        skipped.push('changed'); continue;
      }
      verified.push(entry);
    }
    const result = assembleKnowledge(markdown, verified, validate);
    return {...result, skipped:[...skipped, ...result.skipped]};
  } catch {
    skipped.push('optional-section-error');
    return unchanged;
  }
}
