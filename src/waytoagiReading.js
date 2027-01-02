import { boundedText } from './dailyRadar.js';

const index = 'https://news.learnprompt.pro/data/waytoagi-7d.json';
const wiki = /^https:\/\/waytoagi\.feishu\.cn\/wiki\/[A-Za-z0-9]{20,36}$/;
const day = 86400000;
const key = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const prose = value => typeof value === 'string' && !/[<>{}\[\]\x60\\*#|\p{Cc}\p{Cf}]|https?:|www\.|加群|加微|变现|主号风控|保证收益|领取福利/iu.test(value);

// An index date is not an author's publication date. Stay inside the existing
// three-day article replay window; never use an index refresh as a story date.
export function pickReading(data, date, previous = [], now = Date.now()) {
  const age = now - Date.parse(data?.generated_at);
  if (!(age >= 0 && age < day) || data.has_error || data.window_days !== 7 ||
      !Array.isArray(data.updates_7d) || data.updates_7d.length > 150) return;
  const seen = new Set(previous.flatMap(row => [row.url, row.urlKey, key(row.title), key(row.headline)]));
  const choices = [];
  for (const row of data.updates_7d) {
    if (!row || !prose(row.title) || !prose(row.summary) || !wiki.test(row.url) ||
        row.url.startsWith(data.root_url?.split('?')[0] || ' ') || row.url === data.history_url ||
        seen.has(row.url) || seen.has(row.url.slice(8)) || seen.has(key(row.title)) || !/^\d{4}-\d\d-\d\d$/.test(row.date)) continue;
    const days = (Date.parse(date) - Date.parse(row.date)) / day;
    if (!(days >= 0 && days < 3) || new Date(row.date).toISOString().slice(0,10) !== row.date) continue;
    const title = row.title.trim(), summary = row.summary.trim();
    if (title.length < 6 || title.length > 85 || summary.length < 65 || summary.length > 500 ||
        !/AI|LLM|Agent|GPT|Claude|智能体|大模型|多模态|提示词|机器学习|模型架构|生成视频/i.test(title + summary)) continue;
    const sentences = summary.match(/[^。！？]+[。！？]/g) || [];
    const intro = sentences.slice(0,2).join('').trim();
    const step = sentences.at(-1)?.trim();
    if (!intro || intro.length > 165 || !step || step.length > 110 || sentences.length < 3 ||
        !/试|先|用|拿|检查|打开|对照|改|列出|观察/.test(step)) continue;
    const audit = /验收/.test(title) && /引用|链接/.test(intro) && /查证|核对/.test(intro);
    const score = (audit ? 3 : 0) + Number(/验证|核对|对照|观察|检查|结果|对比/.test(step)) +
      Number(/比如|例如|举例|先用/.test(intro));
    if (score) choices.push({ title, intro, step, audit, date:row.date, url:row.url, score, days });
  }
  return choices.sort((a,b) => a.days - b.days || b.score - a.score)[0];
}

export async function loadReading(date, previous, fetchImpl = fetch, now = Date.now()) {
  try {
    const response = await fetchImpl(index, { redirect:'manual', signal:AbortSignal.timeout(2000) });
    return pickReading(JSON.parse(await boundedText(response, 128000)), date, previous, now);
  } catch { return undefined; }
}

// When the edition already has three source photos, allow one of two
// remaining requests for reading. Never borrow from publication capacity.
export function canLoadReading(budget, markdown) {
  return budget >= 3 || (budget === 2 && new Set(Array.from(
    markdown.matchAll(/^!\[[^\]\n]*\]\((https:\/\/[^\s)]+)/gm), m => m[1]
  )).size >= 3);
}

export function insertReading(markdown, story, validate) {
  if (!story || markdown.includes(story.url) || markdown.includes(story.title) ||
      /^## [^\n]*知识干货/m.test(markdown)) return markdown;
  const at = markdown.search(/^## [^\n]*(?:AI\s*趣闻|相关问题)/mi);
  if (at < 0) return markdown;
  const exercise = story.audit
    ? '**自己验一条：** 打开 AI 报告里的第一条引用，找出原句。数字对得上，统计时间和对象也一样吗？只要有一项不同，就别把这条结论发出去。\n\n' +
      '> **日报自制示例**：原文说「8 人完成试用」，报告写成「8 人付费」。数字没变，意思却变了。'
    : '**动手试试：** ' + story.step;
  const block = '## **🧭 知识干货**\n\n### ' + story.title + '\n\n' +
    '[WaytoAGI 原文](' + story.url + ') · ' + story.date + ' 更新日志 · AI 雷达导读摘录\n\n' +
    story.intro + '\n\n' + exercise + '\n\n';
  const result = markdown.slice(0, at) + block + markdown.slice(at);
  return validate(result).ok ? result : markdown;
}
