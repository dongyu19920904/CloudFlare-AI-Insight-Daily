// Offline editorial hints. No network, model, publication gate or automatic text replacement.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { dailyInlineLinkRanges } from '../src/dailyMarkdownItems.js';

function visible(raw) {
  let text = raw;
  for (const link of dailyInlineLinkRanges(raw).reverse()) {
    text = text.slice(0, link.start) + (link.image ? '' : link.title) + text.slice(link.end);
  }
  return text.replace(/<[^>]+>|https?:\/\/[^\s\u3000，。]+|[*~]/gu, '').trim();
}

function prose(markdown) {
  const rows = [];
  let fence = '', summary = false;
  const body = markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/, s => s.replace(/[^\n]/g, ''));
  for (const [index, raw] of body.split(/\r?\n/).entries()) {
    const line = raw.trim();
    const marker = line.match(/^(\x60{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (line.startsWith(fence)) fence = '';
      continue;
    }
    if (fence && !summary) continue;
    if (/^#+\s/.test(line)) {
      summary = line.includes('今日摘要');
      continue;
    }
    if (!line || /^(?:---|>|<video\b|!\[)/.test(line)) continue;
    const text = visible(line).replace(/\x60[^\x60]*\x60|“[^”]*”|「[^」]*」|"[^"]*"/g, '…');
    if (text) rows.push({ line: index + 1, text });
  }
  return rows;
}

// Repeated construction, not an isolated factual comparison.
function repeatedPivot(rows) {
  const hits = [];
  let offset = 0;
  for (const row of rows) {
    for (const match of row.text.matchAll(/(?:不是[^。！？]{1,40}?(?:而是|，是)|看似[^。！？]{1,40}?实则)/g)) {
      const pos = offset + match.index;
      hits.push({ pos, row });
      if (hits.length >= 3 && pos + match[0].length - hits.at(-3).pos <= 800) return [hits.at(-3).row];
    }
    offset += row.text.length;
  }
  return [];
}

function streak(rows, pattern, count) {
  let run = 0;
  for (const [i, row] of rows.entries()) {
    run = pattern.test(row.text) ? run + 1 : 0;
    if (run >= count) return [rows[i - count + 1]];
  }
  return [];
}

function evenRhythm(rows) {
  const sentences = rows.flatMap(r => r.text.split(/[。！？]/).map(s => s.trim().length).filter(Boolean));
  return sentences.length >= 8 && Math.max(...sentences) - Math.min(...sentences) <= 3 ? rows.slice(0, 1) : [];
}

// Caps in tenths. Context-heavy signals are prompts for human review, not fact checks.
const checks = [
  ['F01', 20, '反复翻案', repeatedPivot, '保留真实对照，删掉无人提出的反方'],
  ['F02', 18, '抽象关系代替事实', /(?:真正起作用的|真正的关键|底层逻辑|核心抓手)是|指向同一方向[：:]/, '点明谁做了什么，逐项核对共同点'],
  ['F03', 15, '先预告再说事', /^(?:先说结论|先说一个|一句话[：:]|说白了|就两点|核心是[：:])/, '从结果起笔'],
  ['F04', 18, '陪伴或打分', /这账我认|我先接住|我替你扛|你已经很棒|你问得非常好|我不拦也不催/, '平等回答实际问题'],
  ['F05', 18, '刻意装口语', /(?:我认|懂了|确实|行)[。！](?:这)?不是|不装了[。，]|听劝[。！]就/, '去掉表态套路，恢复原意'],
  ['F06', 12, '冗长修饰', /对于[^。，]{1,30}来说|在[^。，]{15,}的(?:背景|情况)下|对[^。，]{15,}感兴趣的/, '让主语和动词靠近'],
  ['F07', 12, '动词用力过度', /死死锁住.{0,8}注意力|掰开揉碎|一刀切开表象|戳.{0,3}肺管子/, '改用素材里的具体动作'],
  ['F08', 12, '替当事人升华', /累[，,]但值得|难过[，,]但更多的是|害怕[，,]但更怕/, '保留原话的情绪，不代写感悟'],
  ['F09', 12, '反复解释同一句', /换句话说|也就是说|说到底还是|([^。！？]{6,})。\1[。！？]/, '核实第二句是否提供新信息'],
  ['F10', 12, '万能收尾', /各有利弊|取决于你的具体需求|(?:可|建议|可以)(?:持续)?(?:关注|留意)后续|不妨对照自己的|可自行(?:前往|查看)|值得持续关注/, '用当事人的问题、具体差异或未知项收住'],
  ['F11', 12, '相邻条目同一骨架', rows => streak(rows, /已公开.{0,8}，当日新增|^(?:首先|其次|再次|最后)[，,]/, 3), '数字照留，首句换成各自的用途'],
  ['F12', 12, '无依据拔高', /归根结底|本质上|重新定义了整个|划时代的里程碑/, '改写为可核对的变化'],
  ['F13', 10, '亲历待核', /我(?:刚刚|昨天|亲自|实测|亲眼)|讲个真实的故事/, '逐句对照原始记录，缺证据不补故事'],
  ['F14', 10, '段间强作关联', rows => streak(rows, /^(?:因此|由此|进而|基于此|顺着|也正因如此)/, 6), '核对跨段因果，不人为制造跳跃'],
  ['F15', 8, '比较没有参照', /比(?:刚才|之前那版)(?:稳|沉|轻)|(?:^|。)很[稳沉直平]。|又推了一档/, '给出基线或指出具体差异'],
  ['F16', 6, '并列过密', /(?:[^。，！？、]{1,32}、){2}[^。，！？、]+/, '检查罗列是否必要，保留必要名单'],
  ['F17', 6, '营销起手式', /还在.{0,24}(?:烦恼|头疼|焦虑).{0,24}(?:教你|只要|一招)/, '直接回答问题，去掉承诺'],
  ['F18', 6, '连接词占满句首', /(?:(?:^|[。！？])(?:而且|此外|同时|然而|因此|另外)[，,]?[^。！？]+){3}/, '保留必要转折，去掉路标'],
  ['F19', 6, '信息塞得太满', /(?:[^。！？；]{10,100}；){3}/, '围绕一项变化选证据'],
  ['F20', 6, '反复收在金句', rows => streak(rows, /(?:这就是|才是未来|真正的意义)[^。]{0,25}。$/, 3), '让证据自然结束段落'],
  ['F21', 6, '用感觉证明事实', /(?:起鸡皮疙瘩|后背发凉|手心冒汗).{0,12}(?:证明|说明|可见)/, '区分个人反应与因果证据'],
  ['F22', 5, '强加祝愿', /(?:愿你|你值得拥有)[^。]{0,30}[。！]$/, '检查是否需要这句祝福'],
  ['F23', 5, '句长过于一致', evenRhythm, '只观察，不为分数拆句或拉长'],
];

export function inspect(markdown) {
  const rows = prose(markdown);
  const findings = [];
  for (const [id, cap, reason, match, edit] of checks) {
    const hits = typeof match === 'function' ? match(rows) : rows.filter(row => match.test(row.text));
    if (!hits.length) continue;
    const grade = id <= 'F05' ? 'S' : id <= 'F14' ? 'A' : id <= 'F22' ? 'B' : 'O';
    const points = grade === 'O' || id === 'F13' ? 0 : Math.min(cap, Math.ceil(cap / 2) * hits.length);
    const excerpts = hits.slice(0, 3).map(({ line, text }) => {
      const at = match instanceof RegExp ? text.search(match) : 0;
      return 'L' + line + ' ' + text.slice(Math.max(0, at - 12), at + 38);
    });
    findings.push({ id, grade, points, reason, edit, excerpts });
  }
  findings.sort((a, b) => b.points - a.points);
  const score = Math.min(100, findings.reduce((sum, f) => sum + f.points, 0)) / 10;
  return { score, findings };
}

export function report(markdown, brief = false) {
  const { score, findings } = inspect(markdown);
  const level = score <= 2 ? '自然' : score <= 4.5 ? '轻度' : score <= 7 ? '中度' : '重度';
  const rows = ['## 日报审稿初筛 ' + score.toFixed(1) + '/10 · ' + level,
    '句式线索，不是 AI 生成概率或事实核查。直接引语、数字、来源和上下文另核。', ''];
  for (const f of findings) {
    rows.push('- ' + f.id + ' ' + f.grade + ' +' + (f.points / 10).toFixed(1) + ' ' + f.reason +
      '：' + f.excerpts.join('；') + (brief ? '' : ' 建议：' + f.edit));
  }
  if (!findings.length) rows.push('未命中自动线索，仍需通读正文。');
  if (brief) rows.push('', '要直接改稿，还是只看报告？');
  else {
    const priorities = findings.filter(f => f.points).slice(0, 3);
    if (priorities.length) rows.push('', '优先复核：' + priorities.map(f => f.id + ' ' + f.edit).join('；'));
    rows.push('', '人工复核：捏造的反方、亲历和因果；相邻条目的收尾；改后重查 F04/F05。F23 仅观察。');
  }
  return rows.join('\n') + '\n';
}

// Compare per story so that a URL moved to a different story does not silently pass.
function inventory(markdown) {
  return markdown.split(/(?=^#{1,3} )/m).map(block => {
    const heading = block.match(/^#{1,3} .*/)?.[0] || '';
    const links = dailyInlineLinkRanges(block).map(l => l.image ? block.slice(l.start, l.end) : l.url);
    const media = block.match(/<(?:video|source|img)\b[^>]*>/gi) || [];
    const numbers = (visible(block).match(/\d+(?:[.,]\d+)*%?/g) || []).sort();
    return { heading, links, media, numbers };
  });
}

export function compare(before, after) {
  const original = inventory(before), revised = inventory(after);
  const changes = [];
  for (let i = 0; i < Math.max(original.length, revised.length); i++) {
    for (const key of ['heading', 'links', 'media', 'numbers']) {
      if (JSON.stringify(original[i]?.[key]) !== JSON.stringify(revised[i]?.[key])) {
        changes.push((original[i]?.heading || revised[i]?.heading || '前言') + '：' + key);
      }
    }
  }
  return changes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const mode = args[0]?.startsWith('--') ? args.shift() : 'brief';
  if (!['brief', '--report', '--compare'].includes(mode) || args.length !== (mode === '--compare' ? 2 : 1)) {
    throw new Error('node scripts/daily-copydesk.mjs [--report] draft.md | --compare before.md after.md');
  }
  const before = await readFile(args[0], 'utf8');
  if (mode === '--compare') {
    const after = await readFile(args[1], 'utf8');
    const changes = compare(before, after);
    console.log('# 原稿\n\n' + report(before) + '\n# 改稿\n\n' + report(after));
    console.log(changes.length ? '需复核：\n' + changes.join('\n') : '逐条核对：标题、正文链接目标、媒体、数字未变。另核语义、单位和来源。');
    if (changes.length) process.exitCode = 1;
  } else console.log(report(before, mode === 'brief'));
}
