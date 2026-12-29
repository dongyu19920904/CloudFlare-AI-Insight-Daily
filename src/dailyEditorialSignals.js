import { stripHtml } from './helpers.js';

const MAJOR_PRODUCT = /\b(?:openai|chatgpt|gpt[\s-]?\d|codex|anthropic|claude|opus|sonnet|fable|google|gemini|antigravity|deepmind|deepseek|qwen|kimi|grok|nvidia|hyra|sensenova|longcat|openrouter)\b|\bseedance(?=\d|\b)|混元|讯飞|星火|商汤|智谱|豆包|通义|英伟达/i;
const UPDATE = /发布|推出|上线|开放(?!基础|研究|生态|模型|权重)|开源|更新|新增(?![^，。]{0,8}需求)|支持(?!者)|现在可以|已经可以|已可|停用|下线|关闭|禁用|降价|涨价|\b(?:introduc|announc|launch|release|roll(?:ing)? out|now (?:available|support|localized))/i;

function titleOf(item) {
  return String(item?.title || '').replace(/^发布了[:：]\s*/, '').replace(/\s+/g, ' ').trim();
}

export function focusDailyDigestItem(item) {
  if (!/^AI\s*日报[:：]/i.test(titleOf(item))) return item;
  const html = String(item?.details?.content_html || '');
  const first = /<p\b[^>]*>\s*<strong\b[^>]*>\s*1[、.．][\s\S]*?<\/strong>\s*<\/p>/i.exec(html);
  if (!first) return item;
  const following = html.slice(first.index + first[0].length);
  const next = /<p\b[^>]*>\s*<strong\b[^>]*>\s*2[、.．]/i.exec(following);
  if (!next) return item;
  const focusedHtml = first[0] + following.slice(0, next.index);
  // The digest's "today" belongs to the publisher, not necessarily our edition.
  const heading = first[0].replace(/今日(?=提请|宣布|发布|上线|开放)/g, '');
  const content = heading + focusedHtml.slice(first[0].length);
  return { ...item, title: stripHtml(heading).replace(/^1[、.．]\s*/, ''),
    description: stripHtml(content), details: { ...item.details, content_html: content } };
}

export function dailyItemBody(item) {
  return stripHtml(String(item?.details?.articleEvidence?.excerpt || item?.plainText || item?.details?.content_html || item?.description || '')
    .replace(/<img\b[^>]*>|<video\b[^>]*>[\s\S]*?<\/video>/gi, ''))
    .replace(/\[图片:[^\]]*\]/g, '')
    .replace(/Article URL:\s*https?:\/\/\S+|Comments URL:\s*https?:\/\/\S+|Points:\s*\d+|#\s*Comments:\s*\d+/gi, '')
    .replace(/AI探索\s*\|[\s\S]*$/i, '')
    .replace(/\s+/g, ' ').trim();
}

export function dailySocialContentFingerprint(item) {
  if (!/^https?:\/\/(?:www\.|m\.)?(?:x\.com|twitter\.com|t\.me|okjike\.com)\//i.test(item?.url || '')) return '';
  const body = dailyItemBody(item).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return body.length >= 80 ? body.slice(0, 80) : '';
}

export function isTitleOnlyDailyItem(item) {
  const compact = (value) => String(value).replace(/&#(?:x[\da-f]+|\d+);/gi, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const title = compact(titleOf(item));
  const body = compact(dailyItemBody(item));
  return Boolean(title && (!body || (body.startsWith(title) && body.slice(title.length).length < 3)));
}

export function isUnconfirmedDailyModelRumor(item) {
  const title = titleOf(item);
  // A forecast can contain a whole sequence of release dates and model names.
  // Judge the framing before awarding a product launch bonus.
  if (!isOfficialDailyPublisher(item?.url) && (MAJOR_PRODUCT.test(title) || /模型/.test(title)) &&
      /(?:预测|脑洞|猜想|畅想|猜一猜|假想).{0,55}(?:更新路线|发布计划|发布时间|下一版|路线图)|(?:更新路线图|发布日程).{0,8}(?:预测|猜测)/i.test(title)) return true;
  return /(?:模型|fable\s*\d|gpt[\s-]?\d|opus\s*\d|sonnet\s*\d|gemini\s*\d)/i.test(title)
    && /泄露|传闻|猜测|据传|疑似|leak|rumou?r|尚未.{0,8}发布|还没有正式|未正式发布/i.test(`${title} ${dailyItemBody(item).slice(0, 300)}`)
    && !isOfficialDailyPublisher(item?.url);
}

// Evidence of a concrete change: an input, a visible result and a boundary
// in the same report. Do not reward "watch the demo" or a product name alone.
export function hasReaderDemo(text) {
  return /(?:官方演示|演示视频|实测中|操作演示)[^。！？]{0,85}(?:输入|选中|上传|点击|拖入|按下)/.test(text) &&
    /(?:按钮|窗口|界面|显示|生成了|预览|导出)/.test(text) &&
    /(?:仍然?需要|仍需|仅支持|只支持|部分功能|暂不支持|不能直接|尚不支持)/.test(text);
}

export function isOfficialDailyPublisher(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (['openai.com', 'developers.openai.com', 'anthropic.com', 'docs.anthropic.com',
      'claude.com', 'blog.google', 'deepmind.google', 'ai.google.dev', 'developers.googleblog.com',
      'deepseek.com', 'api-docs.deepseek.com', 'nvidia.com', 'research.nvidia.com'].includes(host)) return true;
    return ['x.com', 'twitter.com'].includes(host)
      && /^\/(?:openai|anthropicai|claudeai|geminiapp|googleai|googledeepmind|deepseek_ai|nvidia)\//i.test(url.pathname);
  } catch { return false; }
}

function describesProductChange(text) {
  const brand = MAJOR_PRODUCT.exec(text);
  if (!brand || /(?:对比|相比|借助|使用|用|通过|替代|\bvs\.?|\busing)\s*$/i.test(text.slice(0, brand.index))) return false;
  // Bind the verb to the product, not to a later sentence about a different subject.
  const clause = text.slice(brand.index + brand[0].length).split(/[，。；！？!?;]/, 1)[0];
  const action = UPDATE.exec(clause);
  return !!action && action.index <= 32 && !/如何|研究人员|借助|通过|用来/.test(clause.slice(0, action.index));
}

export function isMajorDailyProductUpdate(item) {
  const title = titleOf(item);
  if (isUnconfirmedDailyModelRumor(item) ||
      /发布(?:之)?前|旧照|合影|回顾|盘点|未(?:正式)?发布|即将|预计|疑似|传闻|提示有更新|被曝|pull request|rumou?r|before .{0,30}launch/i.test(title)) return false;
  if (describesProductChange(title)) return true;
  if (!MAJOR_PRODUCT.test(title) && !/模型|model|官方|团队版|企业版/i.test(title)) return false;
  const [first, second = ''] = dailyItemBody(item).slice(0, 220).replace(/https?:\/\/\S+/gi, '').split(/[。！？!?\n]/, 2);
  if (isOfficialDailyPublisher(item?.url)) return UPDATE.test(title + ' ' + first);
  // A post can start with the problem, then name the product and what changed.
  const update = second.match(MAJOR_PRODUCT)?.[0];
  return describesProductChange(first) || Boolean(update && title.toLowerCase().includes(update.toLowerCase())
    && /现已支持|现在可以|已可|now available/i.test(second) && describesProductChange(second));
}

export function isMajorDailyAcquisition(item) {
  // Parenthetical company history is not the event being reported.
  const headline = titleOf(item).replace(/[（(][^()（）]*[)）]/g, '');
  return /(?:收购|并购|吞下|买下).{0,35}(?:亿|world\s+labs|AI|模型)|(?:亿|world\s+labs|AI|模型).{0,35}(?:收购|并购|吞下|买下)/i.test(headline);
}

// A quoted post or discussion can predate the feed. This is a conservative
// ranking bound, never proof of an event or an entitlement.
export function dailySignalTime(item) {
  const feed = Date.parse(item.published_date || '');
  if (/^https:\/\/(?:x|twitter)\.com\/\w+\/status\//i.test(item.url || '')) {
    // Only the feed's explicit trailing quote marker, not arbitrary links in a post.
    const quote = String(item.description || '').match(/\bLink:\s*https:\/\/(?:x|twitter)\.com\/\w+\/status\/(\d{18,20})\s*$/i);
    if (quote) return Math.min(feed, Number(BigInt(quote[1]) >> 22n) + 1288834974657);
  }
  if (!/SuperTechFans/i.test(item.source || '')) return feed;
  const mark = String(item.description || '').match(/\|\s*发布时间：(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d\d:\d\d)\s*#\s*https:\/\/news\.ycombinator\.com\/item\?id=/);
  if (!mark) return feed;
  const posted = Date.parse(mark[1] + 'T' + mark[2] + mark[3]);
  return Number.isFinite(posted) ? Math.min(feed, posted) : feed;
}

// Editorial influence comes before illustration availability; missing popularity is not zero popularity.
export function getDailyEditorialPriority(item, referenceTime = NaN) {
  if (isTitleOnlyDailyItem(item)) return -80;
  if (isUnconfirmedDailyModelRumor(item)) return -60;
  let priority = 0;
  const update = isMajorDailyProductUpdate(item);
  const official = isOfficialDailyPublisher(item?.url);
  if (update) priority += official ? 90 : 45;
  const text = `${titleOf(item)} ${dailyItemBody(item).slice(0, 240)}`;
  if (isMajorDailyAcquisition(item)) priority += 65;
  if (/微信交流群|加我小号|扫码进群|私信领取|年入百万|全网最大信誉台|U投首选/.test(text)) priority -= 40;
  const kind = item?.sourceType || item?.type;
  if (kind !== 'project' && kind !== 'paper' && !item.radarScore && !item.details?.radarScore) {
    // The digest timestamp dates the roundup, not the original article.
    const roundup = /SuperTechFans|Hacker\s*News|BestBlogs|AI\s*日报/i.test(item.source || '') || /^AI\s*日报[:：]/i.test(titleOf(item));
    const hours = (referenceTime - dailySignalTime(item)) / 3600000;
    // Reposted annual retrospectives are context, not a new product event.
    if (roundup && !official && !update && /年度(?:词|字|盘点|回顾)|word of the year|year in review/i.test(titleOf(item))) priority -= 12;
    if (Number.isFinite(hours) && hours >= 0) {
      // A day-old, second-hand launch is still usable, not today's breaking story.
      if (hours > 24) {
        if (update && !official) priority -= 15;
        priority -= hours > 36 ? 24 : 12;
      } else if (!roundup) priority += hours <= 12 ? 10 : 4;
    }
    // Prefer a concrete workflow with a visible result over a generic tools list.
    if (!official && /下个版本|开发差不多|还在打磨|马上开源|正在申请|即将开放|计划推出|尚未上线|coming soon/i.test(text)) priority -= 18;
    if (!official && /吓哭|真没法活|震惊|史诗级|炸裂|炸锅|遥遥领先|太强了/.test(titleOf(item))) priority -= 24;
    if (/排查|实测|对照|复现/.test(text) && /解决了|验证|前后|对比|耗时|成本|反馈/.test(text)) priority += 8;
    if (!official && /能把|可以|支持|一键|直接|导出|一站式/.test(text) &&
        /部署|发布上线|订阅|导入|导出|快捷键|设置[里中]|解决了|恢复|对照测试/.test(text) &&
        /在.{1,20}(?:对话|菜单|设置|页面)|打开|点击|输入|网址|按下|选择|复制|右键|上传/.test(text)) priority += 16;
    if (/操作步骤|制作流程|复现步骤|实测对比|前后对比|实测过程|优缺点速查|终于不用|跑通/.test(text) &&
        /对照|对比图|截图|效果|耗时|生成|导出|部署|复制粘贴|细节/.test(text)) priority += 8;
    if (/什么原因[？?]|你们也是这样吗|求助|提示有更新/.test(text) && !official) priority -= 18;
  }
  return priority;
}

export function promptItemEditorialData(item) {
  const raw = String(item || '');
  return {
    title: raw.match(/^(?:News Title|Title|Project Name|Papers Title):\s*(.+)$/im)?.[1] || '',
    url: raw.match(/^Url:\s*(https?:\/\/\S+)/im)?.[1] || '',
    plainText: raw.match(/^(?:Content Summary|Content|Abstract\/Content Summary):\s*(.+)$/im)?.[1] || '',
  };
}
