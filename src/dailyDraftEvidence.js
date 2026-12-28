import { dailyInlineLinkRanges, extractDailyMarkdownLinks, extractNumberedDailyItems } from './dailyMarkdownItems.js';
import { dailyMediaSourceKey as key } from './dailySourceMedia.js';
import { analyzeDailyReadability } from './dailyWritingQuality.js';
import { DAILY_OPEN_SOURCE_TARGET } from './dailyContentRules.js';

const sourceUrl = item => item.match(/^Url:[ \t]*(https:\/\/[^\s<>()[\]]+)[ \t]*$/im)?.[1];
const summary = item => item.match(/^Content Summary:[ \t]*(.+)$/im)?.[1] || '';

// A single citation can support an absolute limit without supporting a comparison,
// or a vendor's first release without establishing a worldwide first.
function scopeNews(text, source) {
  const evidence = summary(source);
  if (!evidence) return text;
  // A bylined, partial reply is evidence of what the author said, not a
  // corporate commitment or a way for readers to inspect their own accounts.
  if (/^Evidence Scope: 当事人回应/m.test(source)) {
    const by = source.match(/^Source: (@\w{1,30})$/m)?.[1];
    if (by && /\b(?:turned off|ended|stopped|disabled) (?:the |this )?(?:test|experiment)\b/i.test(evidence)) {
      text = text.replace(/(?:Anthropic|OpenAI|Google|谷歌|官方)(?: 的)?\s*(?:工程师|发言人|负责人)(?:\s*@\w+)?(?=在|称|表示|回应|解释)/g, by + ' ')
        .replace(/(?:用户可确认|可以确定|可确认)自己的对话内容未被读取[🔒]?[，。](?:但)?/gu, '')
        .replace(/，(?:公司|官方|团队)表示若[^。[\]\n]*?(?:说明|通知|公告)(?=。)/g, '');
    }
  }
  // Platform users can describe their own result, not establish a provider's SLA.
  if (/^Url: https:\/\/(?:linux\.do\/t\/|(?:www\.)?v2ex\.com\/t\/|m\.okjike\.com\/originalPosts\/)/im.test(source)) {
    if (/帧数偏差\s*±\d+(?:\.\d+)?\s*秒/.test(evidence)) {
      text = text.replace(/^\*\*([^*\n]{1,24}?)\s*允许帧数偏差\s*(±\d+(?:\.\d+)?\s*秒)。\*\*/m,
        '**作者提醒：$1 的时长偏差可能达到 $2。**')
        .replace(/官方(?:\*\*)?允许帧数偏差(?:\*\*)?，/g, '')
        .replace(/官方允许(?:\*\*)?帧数偏差\s*(?:\*\*)?(±(?:\*\*)?\d+(?:\.\d+)?(?:\*\*)?\s*秒)(?:\*\*)?/g,
          (match, amount) => evidence.replace(/\s/g,'').includes(amount.replace(/[\s*]/g,''))
            ? '据作者说，时长可能相差 **' + amount.replace(/\*/g,'') + '**' : match)
        .replace('帧数偏差是踩坑高频点', '修改视频时，画面可能对不齐');
    }
    if (/无法显示此回复|拒答|只有新开对话/.test(source)) {
      text = text.replace(/^(### (?:\d+\.\s*)?)(?!用户|一位|有用户|发帖人)([^*\n]{1,40}拒绝[^*\n]{0,30}中断对话)$/m,'$1用户反馈：$2')
        .replace(/^\*\*(?!用户|一位|有用户|发帖人)([^*\n]{1,40}(?:新开对话|另开窗口)[^*\n]{0,30})\*\*/m,
        '**发帖人说，$1**').replace(/截图显示系统提示说明：[^。\n[\]]+。/g,'');
    }
  }
  if (/^Evidence Scope: 产品团队原文/m.test(source)) {
    if (!/export|switch|导出|切换/i.test(evidence)) {
      text = text.replace(/，(?:不需要|无需)(?:额外|手动)?(?:导出(?:或切换环境|步骤)?|切换到其他工具)。/g, '。');
    }
    if (!/configur|setup|配置/i.test(evidence)) {
      text = text.replace(/，(?:不必|不用|无需)(?:再|手动)?配置(?:云端)?环境。/g, '。');
    }
    if (/\bsome presents\b.*\bcoolest\b/i.test(evidence)) {
      text = text.replace(/将为假期内构建并分享应用的用户提供奖励/g, '会给部分假期里分享出色作品的用户送礼物');
    }
  }
  if (/^Evidence Scope: 预发布版/m.test(source)) text = text.replace(/预\*\*发布版\*\*/g, '**预发布版**');
  if (/\b(lost|won)\b.*percent of the time/i.test(evidence)) {
    text = text.replace(/(输给[^*。\n]{1,12}|获胜)的概率(?:高)?达\s*(\d+%)/g, '$1的场次占 $2');
  }
  if (/\bopen[- ]weight\b/i.test(evidence) && !/open[- ]source|开源/i.test(evidence)) {
    text = text.replace(/^(\*\*(?:国产)?)开源模型/gm, '$1开放权重模型');
  }
  const limit = evidence.match(/单次最长\s*(\d+(?:\.\d+)?)\s*(秒|分钟|小时)直出/);
  if (limit && !/翻倍|两倍|2\s*倍|从\s*\d/.test(evidence)) {
    const lead = /低价样片|样片低成本/.test(evidence) && /正片/.test(evidence) && text.includes(limit[1])
      ? '先看样片，再做正片' : '单次最长直出 ' + limit[1] + ' ' + limit[2];
    text = text.replace(/^\*\*[^*\n。]{0,12}直出上限翻倍。\*\*/m, '**' + lead + '。**');
  }
  const vendor = evidence.match(/\bthe first [\w -]{1,36} model from ([\w-]+)/i)?.[1];
  if (vendor && !/world['’]s first|first ever/i.test(evidence)) {
    text = text.replace(/([\w.-]+)(\s*发布)首个/g, (s, name, verb) => name === vendor ? name + verb + '自家首个' : s);
  }
  // Do not present a historical share on a single platform as a current global share.
  const sample = evidence.match(/of all requests on (\w+) from [\w -]+ to [\w -]+ \d{4}\b/i);
  if (sample) {
    text = text.replace(/。官方引用\s*(\w+)\s*数据，称[^。[\]\n]{1,40}已占全部请求的[^。[\]\n]{1,20}。/g,
      (s, name) => name === sample[1] ? '。' : s);
  }
  const title = source.match(/^News Title: ([\p{L}\d ，、.-]{8,50})$/mu)?.[1];
  if (title && /用于 AI 训练/.test(evidence) && !/规避|绕过/.test(evidence)) {
    text = text.replace(/([\w.-]+ 曾计划)[^。\n[\]]{1,20}以(?:规避|绕过)版权[^。\n[\]]{0,6}训练/g,
      (s, prefix) => title.startsWith(prefix) && /训练/.test(title) ? title : s);
  }
  return text;
}

// Repairs sometimes replace an independent opinion with a copy of a TOP story.
// Reuse only an earlier, attributed opinion from the original author pool.
export function recoverIndustryOpinion(repaired, first, authorPosts = []) {
  const section = /^## [^\n]*行业变化与个人影响[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m;
  if (!authorPosts.length || section.test(repaired)) return repaired;
  const opinion = first.match(section)?.[0];
  if (!opinion || (opinion.match(/^### /gm) || []).length !== 1 ||
      !/个人(?:判断|观点|预测)/.test(opinion) || /!\[|<|https?:\/\/(?:www\.)?aivora\.cn/.test(opinion)) return repaired;
  const links = extractDailyMarkdownLinks(opinion);
  if (links.length !== 1) return repaired;
  const url = links[0].url;
  const source = authorPosts.find(item => sourceUrl(item) === url);
  if (!source || !/^https:\/\/x\.com\/\w+\/status\/\d+$/.test(url)) return repaired;
  const author = url.split('/status/')[0].replace('https://x.com/', '');
  if (extractDailyMarkdownLinks(repaired).some(l => l.url.replace('twitter.com/', 'x.com/').split('/status/')[0].toLowerCase() === 'https://x.com/'+author.toLowerCase())) return repaired;
  let text = opinion.trim().replace(/\[这条帖子\]/g,'[个人预测]');
  if (/\bwide access\b/i.test(source)) text = text.replace('能接触全量公司数据','能广泛查阅公司数据');
  text = text.replace(/\s*在\[个人预测\](\([^)]+\))中提出：/, ' 提出了一个[个人预测]$1。');
  return repaired.replace(/^## [^\n]*开源\s*TOP/m, match => text + '\n\n' + match);
}

// Only split at a complete linked statement followed by an independent clause.
function separateClaim(text) {
  const links = dailyInlineLinkRanges(text);
  if (links.length !== 1 || links[0].image) return text;
  const { start, end, title } = links[0];
  const tail = text.slice(end);
  if (!/^，(?:用户可|此前|底层|到\s*\d{4}\s*年|还能|从给定选项)/.test(tail)) return text;
  const lead = text.slice(0, start).split(/[。！？\n]/).pop();
  if (/(?:如果|只有|只要|即使|虽然|因为|当|除非|根据|按照|通过|参考|详见|据)\s*$/.test(lead) ||
      /^(?:如果|只有|只要|即使|虽然|因为|当|除非|从|据)/.test(title)) return text;
  const sentence = lead + title + tail.split(/[。！？\n]/)[0];
  if (!analyzeDailyReadability(sentence).overlongSentenceCount) return text;
  let explanation = tail.slice(1);
  if (explanation.startsWith('从给定选项') && title.includes('模型')) explanation = '模型' + explanation;
  if ((text.match(/\*\*[^*\n]+\*\*/g) || []).length === 2) {
    explanation = explanation.replace(/(可(?:承担|处理|执行))(\p{Script=Han}{2,5}[和与]\p{Script=Han}{2,5})(?=等)/u, '$1**$2**');
  }
  return text.slice(0, end) + '。' + explanation;
}

// Last-pass copy edit only: source labels, separate steps and independent
// clauses. Never split link text, code, quotations or conditional statements.
function compactProse(section) {
  const top = /^##[^\n]*今日焦点/.test(section);
  if (!top && !/^##[^\n]*(?:开源\s*TOP|社媒精选)/.test(section)) return section;
  if (section.includes('~~~') || section.includes('\x60\x60\x60')) return section;
  return section.split(/(?=^### )/m).map(block => {
    if (!block.startsWith('### ')) return block;
    const mask = /!?\[[^\]\n]*\]\([^\n]+?\)|\*\*[^*\n]+\*\*|“[^”\n]*”|"[^"\n]*"|「[^」\n]*」/g;
    return block.replace(/^(?![#<!\s-])[^\r\n]+/gm, line => {
      if (/[\x60<>\u0000]|https?:\/\/[^\s]+\([^)]*\)/.test(line)) return line;
      const parts = [];
      const prose = line.replace(mask, s => '\u0000'+(parts.push(s)-1)+'\u0000');
      const restore = s => s.replace(/\u0000(\d+)\u0000/g, (_,i) => parts[i]);
      if (/[[\]“”「」"]/.test(prose)) return line;
      let result = prose.replace(/[^。！？]+/g, sentence => {
        if (!analyzeDailyReadability(restore(sentence)).overlongSentenceCount ||
            /如果|除非|只要|因为|虽然|即使|只有|假如|一旦|不但/.test(sentence)) return sentence;
        return sentence.replace(/：(?=他在|她在|在实现)/g,'。')
          .replace(/，(?=同时配套|最后用|再用|软件工程里|他还|她还|其中还|作者还|目前只|该项目|这一功能|该功能|该版本|用户还可|这意味着|这也是|后者|前者|两者|它还|他认为|他担心|她担心|它能|该工具|但目前|团队还|目前仍|目前处于|开发者可|普通用户|该测试|有用户)/g,'。')
          .replace(/(插件)，支持/g, '$1。插件支持')
          .replace(/(格式|文件|JSON)，专为/g, '$1。它专为')
          .replace(/(读取和搜索) ([\w]+、[\w、]+)等平台内容/, '$1多个平台的内容。覆盖 $2 等平台');
      });
      if (top && parts.filter(p=>p.startsWith('**')).length === 2 && (block.match(/\*\*/g)||[]).length === 4) {
        result = result.replace(/(?:\b[A-Z]{2,8}-\d+(?:\.\d+)*|\b[a-z]{2,12}\d+\.\d+|\dD\s*打印机|亚马逊|跨端同步|图像生成|自动审查|全文搜索|浏览器助手)/, '**$&**');
      }
      return restore(result);
    });
  }).join('');
}

// After the last model call, before either preview or publication. Keep media,
// link destinations, multi-source stories and unrelated sections intact.
export function scopeDailyClaims(markdown, items) {
  const sources = new Map(items.filter(item => typeof item === 'string').map(item => [sourceUrl(item), item]));
  const sections = markdown.split(/(?=^##[ \t])/m);
  const dates = new Set();
  const result = sections.map(section => {
    if (/^##[^\n]*开源\s*TOP/.test(section)) {
      return section.split(/(?=^### )/m).map(block => {
        const links = extractDailyMarkdownLinks(block);
        const description = links.length === 1 && sources.get(links[0].url)?.match(/^Description: (.+)$/m)?.[1];
        if (!description || !/零\s*API\s*费用/i.test(description) || /API\s*Key|密钥|免申请/i.test(description)) return block;
        // "No API fees" says nothing about authentication or platform count.
        return block.replace(/一个 CLI 接入[一二三四五六七八九十\d]+个平台，不用申请 API Key。/, '用一个 CLI 查多个平台。')
          .replace(/，(?:不用|无需|不需要)(?:申请|提供)?(?:各平台的)?\s*API\s*Key(?=。)/gi,'')
          .replace(/零\s*API\s*费用搜索[一二三四五六七八九十\d]+个平台/g, '用一条命令搜索多个平台')
          .replace(/、但不想逐个申请接口权限的开发者/, '的开发者');
      }).join('');
    }
    const fun = /^##[^\n]*AI\s*趣闻/i.test(section);
    const product = /^##[^\n]*产品与功能更新/.test(section);
    if (!fun && !product && !/^##[^\n]*今日焦点/.test(section)) return section;
    return section.split(/(?=^###[ \t])/m).map(block => {
      if (!block.startsWith('###')) return block;
      const links = extractDailyMarkdownLinks(block);
      if (links.length !== 1) return block;
      const source = sources.get(links[0].url);
      if (!source) return block;
      if (product) {
        if (!/^Evidence Scope: 产品团队原文/m.test(source)) return block;
        const evidence = summary(source);
        if (!evidence || /invite|invitation|interface|button|menu|click|export|邀请|界面|按钮|菜单|导出/i.test(evidence)) return block;
        return block.replace(/，不限邀请名额([。！])/g, '$1')
          .replace(/，无需额外导出步骤。/g, '。')
          .replace(/(?:部署|操作)入口在[^。[\]\n]{1,14}界面内。/g, '');
      }
      const date = source.match(/^Published: (\d{4}-\d\d-\d\d)/m)?.[1];
      if (date && !fun) dates.add(date);
      const text = block.split(/\r?\n(?=!\[|<video|<img|---)/, 1)[0];
      let fixed = text;
      if (!fun) fixed = scopeNews(text, source);
      else if (/歌词翻译[^。]*。官方列出的语言/.test(source) && /歌词翻译/.test(text)) {
        fixed = text.replace(/官方支持语言列了(?=[^。]{1,32}种。)/, '歌词翻译支持的语言有')
          .replace(/哼的那段旋律完好保留了，歌词翻译的语言列表里，/, '翻到最后，');
      }
      fixed = separateClaim(fixed);
      if (fixed === text || !fixed.includes('](' + links[0].url + ')')) return block;
      let media = block.slice(text.length);
      const headline = s => s.match(/^###\s+\d+\.\s+([^\r\n]+)/)?.[1];
      const before = headline(text), after = headline(fixed);
      // Generated image labels repeat the headline. Independent captions stay intact.
      if (before && after && before !== after) {
        media = media.replace(/^!\[([^\]\r\n]+)( · 原文(?:封面|配图))\]\((\S+) "([^"\r\n]+)"\)/gm,
          (s, label, kind, url, title) => label === before && title === before + kind
            ? '![' + after + kind + '](' + url + ' "' + after + kind + '")' : s);
      }
      return fixed + media;
    }).join('');
  });
  const observedShare = result.some(s => /^##[^\n]*今日焦点/.test(s) && /输给[^*。\n]{1,12}的场次占/.test(s));
  return result.map(section => {
    if (!/^##[^\n]*今日摘要/.test(section)) return compactProse(section);
    if (observedShare) section = section.replace(/(输给[^*。\n]{1,12})的概率为百分之/g, '$1的场次占百分之');
    return dates.size > 1 ? section.replace(/，同日[ \t]+(?=[A-Za-z])/, '，') : section;
  }).join('');
}

function reviewSocialClaim(block, sources) {
  const links = extractDailyMarkdownLinks(block);
  if (links.length !== 1) return block;
  const post = sources.get(key(links[0].url))?.match(/^Content:[ \t]*(.+)$/im)?.[1];
  if (!post) return block;
  // "Not enough evidence to say" is not a negative test result.
  if (/不能断言[^。！？]{0,12}平替/.test(post)) {
    block = block.replace(/^([^\n]+)，不?能(?:够)?(?:互相|完全)?平替(?=\r?\n)/, '$1');
  }
  // Match both the time window and the quoted name before restoring an exact count.
  const count = post.match(/发布(不到|不足)\s*(\d+\s*小时)[^，。！？\d]{0,12}?([一二三四五六七八九十百\d]+)个\s*[“「"]([\w.-]+)[”」"]/);
  if (!count) return block;
  const [, limit, hours, total, project] = count;
  return block.replace(/^(\*\*发布)\s*(\d+\s*小时)，[一二三四五六七八九十百\d]+[几多余]个([“「"])([\w.-]+)([”」"])/m,
    (text, intro, time, quote, name, end) => name === project && hours === time
      ? intro + limit + ' ' + hours + '，' + total + '个' + quote + name + end : text);
}

// Only reuse a named, first-person release already selected for TOP. Never infer
// features from the name or promote a dedicated social post, paper or repository.
function releaseExcerpt(item, news) {
  const url = sourceUrl(item);
  if (!key(url) || url.includes('@') || /^https:\/\/(?:www\.)?(?:github|gitlab)\.com\//i.test(url)) return;
  const title = item.match(/^News Title: (.+)$/m)?.[1];
  const body = summary(item);
  const intro = body.match(/(?:^|[。！？]\s*)([\p{L}\d.+-]{2,28})\s*是(?:一个|一款|一套)([\p{L}\d +.-]{4,32})[，。]/u);
  if (!intro || !title?.includes(intro[1]) || !/我们|我开发/.test(body)) return;
  const [, name, kind] = intro;
  const capability = title.match(/(?:[，：,]|^)(?:底层|现已|新增|直接)*支持([\p{L}\d 、+./-]{3,45})等\s*(\d+\s*[种款个项套类])\s*([\p{L}]+)[。！]?$/u);
  if (!capability || !/\b(?:AI|Agents?|LLM|GPT|API)\b/i.test(title + ' ' + body)) return;
  // The prompt summary can end before the list. Require confirmation in the same source.
  const original = news.find(row => key(row.url) === key(url))?.description || body;
  const [, list, quantity, unit] = capability;
  const names = list.split('、').map(s => s.trim()).filter(Boolean);
  const count = (quantity + unit).replace(/\s/g, '');
  if (names.length < 2 || !String(original).split(/[。！？\n]/).some(sentence =>
    !/暂不|不支持|未支持|计划|将支持|预计/.test(sentence) &&
    sentence.replace(/\s/g, '').includes('支持' + count) && names.every(s => sentence.includes(s)))) return;
  const reason = body.match(/我们发现([\p{L}\d +.-]{10,45})[，。]/u)?.[1];
  const quote = reason ? ' 团队写道：“我们发现' + reason + '”。' : '';
  return { url, name, text: name + '：' + kind + '\n\n**' + name + '** 的开发者[列出了已支持的工具](' +
    url + ')。项目支持 **' + names[0] + '**、' + names.slice(1).join('、') + ' 等 **' + quantity + '** ' + unit + '。' + quote };
}

function citationClues(text) {
  const terms = text.match(/\b[A-Za-z][\w.-]*(?: [A-Z][\w-]+)*\b/gu) || [];
  for (const match of text.matchAll(/(?=(\p{Script=Han}{5}))/gu)) terms.push(match[1]);
  return [...new Set(terms)].filter(term => term.length >= 3 &&
    !/^(?:Claude(?: Code)?|ChatGPT(?: Plus)?|OpenAI|Google|Gemini|Anthropic|Agent|API|LLM|GPT|GitHub|Windows|Python)$/i.test(term));
}

// Only use the actual TOP pool. A replacement may have changed the order, and
// media URLs, alt text and prompt instructions are not citation evidence.
function restoreTopCitations(section, pool, used) {
  const missing = extractNumberedDailyItems(section).filter(story => !story.url);
  if (!missing.length) return section;
  const candidates = pool.map(item => ({
    url: sourceUrl(item),
    text: [...item.matchAll(/^(?:News Title|Title|Content Summary|Content):[ \t]*(.+)$/gim)]
      .map(match => match[1]).join('\n').replace(/https?:\/\/\S+/g, ''),
  }));
  for (const story of missing) {
    const lines = story.body.split('\n');
    const prose = lines.filter(s => !/^\s*(?:!\[|<video|<img)/i.test(s)).join('\n');
    if (/https?:|[\[\]<>]/i.test(story.title + prose)) continue;
    const titles = citationClues(story.title).filter(term => term.length >= 5);
    const clues = citationClues(prose);
    const terms = clues.filter(term => !story.title.includes(term));
    const matches = candidates.filter(({ text }) =>
      titles.some(term => text.includes(term)) && terms.some(term => text.includes(term)));
    if (matches.length !== 1) continue;
    const { url, text } = matches[0];
    if (!url || !key(url) || used.has(key(url))) continue;
    // Link a whole phrase, never a substring of an image caption or a URL.
    const phrases = prose.match(/[A-Za-z][\w.-]*(?: [A-Z][\w-]+)*|[\p{Script=Han}]+/gu) || [];
    const anchor = phrases.filter(p => p.length <= 16 && clues.some(term => p.includes(term) && text.includes(term)))
      .sort((a, b) => b.length - a.length)[0];
    if (!anchor) continue;
    const index = lines.findIndex(line => line.includes(anchor) && !/^\s*(?:!\[|<video|<img)/i.test(line));
    lines[index] = lines[index].replace(anchor, () => '[' + anchor + '](' + url + ')');
    section = section.replace(story.block, () => story.block.slice(0, -story.body.length) + lines.join('\n'));
    used.add(key(url));
  }
  return section;
}

function collapseRepeatedRepoLinks(section, projects = []) {
  if (!projects.length || extractDailyMarkdownLinks(section).length <= DAILY_OPEN_SOURCE_TARGET) return section;
  const reserved = new Set(projects.map(item => key(sourceUrl(item))).filter(Boolean));
  return section.split(/(?=^### )/m).map(block => {
    if (!block.startsWith('### ')) return block;
    const seen = new Set();
    for (const link of dailyInlineLinkRanges(block).reverse()) {
      const id = key(link.url);
      if (link.image || !reserved.has(id)) continue;
      if (seen.has(id)) block = block.slice(0, link.start) + link.title + block.slice(link.end);
      seen.add(id);
    }
    return block;
  }).join('');
}

export function reviewDailyDraft(markdown, { topCandidateItems, dedupeReplacementItems, socialSectionItems = [], allocation }, news = []) {
  const pool = [...topCandidateItems, ...dedupeReplacementItems];
  const reserved = allocation.reserved.news;
  // A draft may cite a social candidate in TOP. Check that citation without promoting it into the TOP pool.
  const sources = new Map([...socialSectionItems, ...pool, ...reserved].map(item => [key(sourceUrl(item)), item]));
  const used = new Set(extractDailyMarkdownLinks(markdown).map(link => key(link.url)));
  const sections = markdown.split(/(?=^##[ \t])/m).map(section => {
    if (/^##[^\n]*今日焦点/.test(section)) return restoreTopCitations(section, pool, used);
    if (/^##[^\n]*开源\s*TOP\s*项目/.test(section)) return collapseRepeatedRepoLinks(section, allocation.reserved.project);
    return section;
  });
  const dedicated = sections.filter(s => /^##[^\n]*(?:产品与功能更新|行业变化与个人影响|行业展望与社会影响)/.test(s));
  const owned = new Set(dedicated.flatMap(s => extractDailyMarkdownLinks(s).map(link => key(link.url))));
  const focus = sections.find(s => /^##[^\n]*今日焦点/.test(s));
  const social = sections.find(s => /^##[^\n]*社媒精选/.test(s))?.split(/^### /m).slice(1) || [];
  let output = sections.join('');
  for (const block of social) {
    const fixed = reviewSocialClaim(block, sources);
    if (fixed !== block) output = output.replace('### ' + block, () => '### ' + fixed);
  }
  for (const section of dedicated) {
    for (const block of section.split(/^### /m).slice(1)) {
      const links = extractDailyMarkdownLinks(block);
      if (links.length !== 1) continue;
      const evidence = summary(sources.get(key(links[0].url)) || '');
      if (/\bchecks for proven bugs\b/i.test(evidence) && !/漏洞|vulnerabilit|security/i.test(evidence)) {
        const fixed = block.replace(/自动检测代码中的已知漏洞模式/g, '检查代码中已证实的缺陷');
        if (fixed !== block) output = output.replace('### ' + block, () => '### ' + fixed);
      }
    }
  }
  for (const story of extractNumberedDailyItems(focus)) {
    const id = key(story.url);
    const source = sources.get(id);
    if (!id || !source || story.bodyLinks.length !== 1) continue;
    if (owned.has(id) && reserved.includes(source)) {
      const next = pool.map(item => releaseExcerpt(item, news)).find(entry => entry && !used.has(key(entry.url)) && !output.includes(entry.name));
      if (next) {
        used.add(key(next.url));
        const tail = story.block.match(/(?:\s*---)?\s*$/)[0];
        output = output.replace(story.block, () => '### ' + story.number + '. ' + next.text + tail);
        continue;
      }
    }
    const evidence = summary(source);
    let fixed = story.block;
    // Use the cited rollout sentence, not the article's language or a site-wide default.
    if (/\b(?:now|currently|it['’]s|is) available in English on personal Google accounts\b/i.test(evidence)) {
      let body = story.body.replace(/(Windows 版)今日起支持/g, '$1支持');
      if (/\bfor users over 18\b/i.test(evidence)) {
        body = body.replace(/18\s*岁以上的?(?=个人)/, '年龄超过 18 岁的');
      }
      const scoped = /英文|英语|English/i.test(body) ? body :
        body.replace(/个人[ \t]*(?:Google[ \t]*)?账[户号][^。\n]*?。(\*\*)?/, (match, stars, index) => {
          const startsNext = stars && (body.slice(0, index + match.length - 2).match(/\*\*/g) || []).length % 2 === 0;
          const note = '报道明确提到的是英语环境。';
          return startsNext ? match.slice(0, -2) + note + stars : match + note;
        });
      fixed = fixed.replace(story.body, () => scoped);
    }
    const ratio = evidence.match(/模型累计输出约为人类[^。！？]{1,30}数字文本的\s*(\d+(?:\.\d+)?)\s*倍/)?.[1];
    if (Number(ratio) > 1 && story.body.includes(ratio)) {
      fixed = fixed.replace(/^(\*\*[^。\n*]{1,16})年产文本已超(?=人类[^。\n*]{0,12}(?:文本|写作)总量)/m, '$1累计文本量估计已超');
    }
    const price = evidence.match(/正片\s*(?:最低|低至|起价)\s*(\d+(?:\.\d+)?)\s*元\s*\/\s*(?:s|秒)/i)?.[1];
    if (price && /样片/.test(evidence) && !/样片[^，。；\n]{0,16}\d+\s*元/.test(evidence)) {
      fixed = fixed.replace(/((?:\d+p\s*)?样片)(?:定价|价格为?)\s*\*{0,2}(\d+(?:\.\d+)?)\s*元\/秒\*{0,2}起，(?=可以)/g,
        (match, label, amount) => amount === price ? '正片最低 **' + price + ' 元/秒**。' + label : match);
    }
    // Only omit an unlinked aside when the author's linked post covers the same event.
    fixed = fixed.replace(/([。！？])([\w\p{Script=Han}-]{2,24})\s*在(?:即刻|推文中|帖子中)补充(?:说|道)，([^。！？\n[\]]{8,160})。/gu,
      (match, pause, author, aside) => {
        const when = aside.match(/发布不到\s*\d+\s*小时/)?.[0];
        const topic = aside.match(/\b[A-Za-z][A-Za-z0-9-]{4,}\b/g) || [];
        return when && social.some(post => post.includes(author) && post.includes(when) &&
          topic.some(term => post.includes(term)) && extractDailyMarkdownLinks(post).length) ? pause : match;
      });
    if (/报道|整理|媒体/.test(story.body) && /仍需观察|有待验证|尚待观察|需进一步验证/.test(evidence) &&
        !/官方|厂商|公司(?:提示|提醒|表示)/.test(evidence)) {
      fixed = fixed.replace(/([。！？]\s*)官方(?:同时|也)?(?:提示|提醒)(?=[，：]([^，。！？\n]{4,36}?)(?:仍需观察|仍在观察|有待验证|尚待观察|需进一步验证))/g,
        (match, pause, subject) => evidence.includes(subject) ? pause + '报道同时提到' : match);
    }
    if (fixed !== story.block) output = output.replace(story.block, () => fixed);
  }
  return output;
}
