import { extractDailyMarkdownLinks, extractNumberedDailyItems } from './dailyMarkdownItems.js';
import { dailyMediaSourceKey as key } from './dailySourceMedia.js';

const sourceUrl = item => item.match(/^Url:[ \t]*(https:\/\/[^\s<>()[\]]+)[ \t]*$/im)?.[1];
const summary = item => item.match(/^Content Summary:[ \t]*(.+)$/im)?.[1] || '';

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

export function reviewDailyDraft(markdown, { topCandidateItems, dedupeReplacementItems, socialSectionItems = [], allocation }, news = []) {
  const pool = [...topCandidateItems, ...dedupeReplacementItems];
  const reserved = allocation.reserved.news;
  // A draft may cite a social candidate in TOP. Check that citation without promoting it into the TOP pool.
  const sources = new Map([...socialSectionItems, ...pool, ...reserved].map(item => [key(sourceUrl(item)), item]));
  const used = new Set(extractDailyMarkdownLinks(markdown).map(link => key(link.url)));
  const sections = markdown.split(/(?=^##[ \t])/m);
  const dedicated = sections.filter(s => /^##[^\n]*(?:产品与功能更新|行业变化与个人影响|行业展望与社会影响)/.test(s));
  const owned = new Set(dedicated.flatMap(s => extractDailyMarkdownLinks(s).map(link => key(link.url))));
  const focus = sections.find(s => /^##[^\n]*今日焦点/.test(s));
  const social = sections.find(s => /^##[^\n]*社媒精选/.test(s))?.split(/^### /m).slice(1) || [];
  let output = markdown;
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
