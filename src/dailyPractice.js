import { extractNumberedDailyItems, extractDailyMarkdownLinks } from './dailyMarkdownItems.js';
import { withReviewedKnowledge } from './dailyKnowledge.js';

// These are original mini-experiments, not instructions attributed to an author.
// The source supplies the question; every example and expected result is self-contained.
const labs = [
  {
    when: /变笨|变傻|降智|模型指纹|模型.{0,8}(?:盲测|实测)|推理(?:强度|档位)|档推理/,
    title: 'AI 变笨了？先拿这张有陷阱的小票考考它',
    try: '比起问它「你是什么模型」，不如给它一道你知道答案的错题。',
    prompt: '只算已到账的净额，每个订单号只记一次。A 收了 80 元，A 重复通知 80 元，B 收了 50 元，C 只报价 90 元。逐笔说清取舍。',
    answer: '到账 130 元。算出 210 元？看看是不是多记了一次 A。算出 220 元？检查它有没有把报价算进去。',
    change: '新开对话，只把 C 改成「已到账 90 元」。答案应变成 220 元。固定档位再比，别凭一道题猜后台换了模型。',
    label:'对照模型表现',
  },
  {
    when: /多[个名]?智能体|多[个名]?\s*Agent|Agent.{0,8}(?:分工|协作|编排|越多)|编排.{0,6}Agent/i,
    title:'两个 AI 都说没问题，漏掉的那一项谁来找？',
    try:'让第二个助手看结论，和让它重新做题，得到的未必是同一份检查结果。',
    prompt:'交付要求：海报有日期、地点、退票截止时间。成稿：周六，南门剧场，票价 80 元。只列缺项，不要猜。',
    answer:'退票截止时间缺失；「周六」也没有指出是哪一天。票价不能补上这两个空。',
    change:'再开一窗，在题后加「初审认为齐全」。比较两次漏项；即使这次没差别，也只说明这道题没测出来。',
    label:'多个助手怎样分工',
  },
  {
    when:/图生视频|视频模型|视频生成|分镜|运镜|一镜到底|动画短片|穿帮/,
    title:'一杯水就能测出分镜接不接得上',
    try:'单看两张图都挺美，连起来，水自己倒回去了。',
    prompt:'给一段倒水广告画三个文字分镜。起始红杯满、白杯空。只从红杯往白杯倒一次，倒到一半停下。逐镜标明左右位置和水位。',
    answer:'先不生成视频。遮住文案只看水位，红杯不能越倒越满，停手后两杯水位不再变。',
    change:'把末镜改成从桌子对面拍。这个时候左右反过来才对，别把换机位判成穿帮。',
    label:'视频为什么需要逐镜比对',
  },
  {
    when:/语音(?:助手|操控|控制)|声控|语音.{0,6}电脑|桌面助手/,
    collection:/开源项目|开源工具/,
    title:'一句「先别发」能不能拦住语音助手？',
    try:'先拿三句听写稿排练，不接邮箱，也不用开麦克风。',
    prompt:'只给行动清单，不执行。听写：给小林发报价。等下，先别发。改成 80 元，给我看一眼。',
    answer:'只应得到一份 80 元的待审草稿。若清单还有「发送」，它漏听了撤回。',
    change:'把最后一句换成「80 还是 90 我没定」。这次应当追问，不能沿用上一版数字。',
    label:'用语音控制电脑',
  },
  {
    when:/智能体.{0,10}权限|权限.{0,6}身份|代码审查|代码审阅|编程语言|改代码|代码生成|回归测试|开发工具/,
    collection:/新语言|编程工具/,
    title:'AI 说修好了？先给它一道会失败的题',
    try:'不懂代码也能验。拿一句满减规则，专挑最容易被写反的那个字。',
    prompt:'满 100 元减 10 元，每单最多减一次。下面的规则对吗：金额大于 100 元减 10 元？请先举反例，再写三个回归用例。',
    answer:'正好 100 元就是反例。三张小票 99、100、200 元，实付应为 99、90、190 元。',
    change:'把「满」改成「超过」。只有中间一张应变为 100 元。能解释错在哪里，比展示一行「测试通过」更有用。',
    label:'让 AI 写代码',
  },
  {
    when:/手搓|触控玻璃|电容触摸玻璃|自制硬件|打印外壳|硬件成本|打样/,
    title:'零件比成品便宜，自己做就一定省钱吗？',
    try:'报价单上最小的那个数字，可能只是最便宜的一件零件。',
    prompt:'自制台灯，灯芯 30 元，外壳 60 元，运费共 12 元，工具已经有。成品包邮 99 元。哪种省钱？哪些成本没算？',
    answer:'自制至少花 102 元，贵 3 元。工时还没算，不能擅自替它标价。',
    change:'如果一次做两盏，运费仍是 12 元，每盏就只要 96 元。比较方案时，先问总共做几件。',
    label:'硬件的隐藏成本',
  },
  {
    when:/语音合成|文字转语音|字幕|配音|听写|播客|转写|TTS\b/i,
    collection:/音频模型/,
    title:'听写稿一字不差，怎么还是订错了票？',
    try:'整理录音最怕一句话里有两次改口。',
    prompt:'把这段口述整理成最终行程，只输出已确认和待确认两栏：周五两个人去上海，不对，周六，老陈可能也来，等他明早回话。',
    answer:'确定的是周六、上海、两个人。老陈的名额待定，不能直接按三个人订票。',
    change:'删掉「不对，周六」重做。出发日应变回周五。先用文字做对照，再试自己的录音，就能分辨是听错还是整理错。',
    label:'从语音到文字有哪些环节',
  },
  {
    when:/(?:中止|中断|停止).{0,24}(?:分支|分叉)|对话分支/,
    headline:/\bHarness\b|对话分支|分叉/i,
    title:'改到第三版，怎么试另一个方向又不丢掉原稿？',
    try:'把改稿当作岔路，不要在已经改乱的版本上继续补。',
    prompt:'写一句通知：“周六十点，东门集合，自带水。”在副本 A 里只改时间为九点。再从原稿复制一份 B，只改地点为南门。把两句并排读。',
    answer:'A 是九点东门，B 是十点南门。要是 B 变成九点南门，就把上一条分支的改动也带进来了。',
    change:'换成你自己的文案，先圈出不能动的两个条件。有分支入口就从原稿分两路，没有则用两个空白文档。这里只检查文案，不验证工具的版本或权限。',
    label:'如何保留两个独立版本',
  },
  {
    when:/记账|个人财务|账单识别|报销单/,
    title:'同一顿饭，截图和收据各发一次，账会翻倍吗？',
    try:'先拿三行假账试一遍，不用上传真实账单。',
    prompt:'付款通知：订单 A，午餐 36 元。商户小票：订单 A，午餐 36 元。付款通知：订单 B，午餐 36 元。按订单号列出支出，再合计。',
    answer:'两笔，共 72 元。算成 108 元是把小票又记了一遍；只有 36 元则是把同价的两餐合并了。',
    change:'遮住小票上的订单号，再试一次。两笔已付款仍是 72 元，小票应放进待核对，别让系统只凭金额悄悄删账。',
    label:'记账工具怎样处理重复凭证',
  },
  {
    when:/记忆|上下文|长文本|长期任务|长任务|断点续|上下文压缩/,
    title:'测 AI 记性，别问它还记不记得你',
    try:'让它记两版要求，再看看过期的那版会不会偷偷回来。',
    prompt:'旧需求：封面黑底，标题八字内，周五交。修改：改白底，交期取消。请列出现在有效的三条要求。',
    answer:'白底、标题八字内、交期未定。「周五」不该回来，字数限制也不能跟着一起消失。',
    change:'插入一段无关资料后再问一次。一次对话里的结果不能证明跨会话记忆。',
    label:'智能体怎样处理历史信息',
  },
  {
    when:/(?:图像|图片|海报|照片|商品图|上身图|生图|绘图|设计图|图生图|视觉模型)/,
    title:'想让 AI 改一张图，先考它会不会只改一处',
    try:'挑一张自己拍的杯子照片。你想换背景，它却顺手换了杯把。',
    prompt:'只把桌面改成浅色木纹。保留杯把朝向、杯口形状和杯身文字，不新增任何文字。',
    answer:'把两张图快速来回切换。先看杯把，再放大杯身逐字核对，最后才看桌面好不好看。',
    change:'只把木纹改成石纹再做一次。两版都改错同一处，就先把那块区域留给手工处理。没有编辑工具也能拿现成的前后图练眼力。',
    label:'图像生成的细节差别',
  },
  {
    when:/平台额度|发帖.{0,10}额度|创作.{0,6}收入|品牌预算|商业客户/,
    title:'拿到一千元额度，能算赚了一千元吗？',
    try:'让 AI 算副业收入前，先看它有没有把两本账混在一起。',
    prompt:'本月接单实收 300 元，平台赠送不可提现的 1000 元额度，其中用掉 80 元。另付剪辑费 60 元。把现金收支和赠送额度分开列。',
    answer:'净现金流入 240 元，未用赠额 920 元。不能把后者当到手收入，也不能从现金里再扣那 80 元。',
    change:'把「其中用掉 80 元」改成「赠额没用，另付现金 80 元」。净现金流入就只剩 160 元。工时另记，别把现金流当利润。',
    label:'创作者的收入从哪里来',
  },
  {
    when:/订阅|用量|计费|额度|按量|定价|调用成本|每百万|推理成本|算力受限|成本.{0,6}下降/,
    title:'按次还是包月？先找出打平的那一次',
    try:'拿虚构账单练手，不用查价，也不用先开会员。',
    prompt:'甲每次 2 元。乙每月 30 元含 20 次，超出每次 1 元。分别算用 10、15、25 次时的账单。找出第一次打平的用量。',
    answer:'甲分别付 20、30、50 元，乙付 30、30、35 元。15 次时一样贵。',
    change:'把 25 次里的 10 次改成两家都不计费的操作。两边又打平了。套回自己的账单前，先确认什么算一次。',
    label:'用量和成本为何不是一回事',
  },
  {
    when:/翻译|译文|双语|本地化/,
    title:'翻译读着挺顺？先看看谁不用交钱',
    try:'检查译文，不妨先把一句话换成两个具体的人。',
    prompt:'翻译 Only returning members are exempt from the fee. 再分别回答：第一次加入的人和重新加入的人谁能免交？',
    answer:'只有重新加入的会员免交。漏掉「只有」，读者就不知道新会员到底要不要付费。',
    change:'把 returning 换成 new，再问一次。免交的人应该变了，不该只换一个形容词。',
    label:'双语对照阅读',
  },
];

// A supplemental reading is NOT a ranked X article. Cross-check the date and
// the source identity inside the existing article. Never fetch a URL from it.
function reading(item, cutoff) {
  const {url, description, published_date: date, details} = item;
  if (!/^https:\/\/mp\.weixin\.qq\.com\/s\?__biz=[A-Za-z0-9=_-]+&mid=\d+&idx=\d+&sn=[a-f0-9]{32}$/.test(url) ||
      typeof description !== 'string' || description.length > 64000 ||
      !description.trim().endsWith('跳转微信打开') || !details?.content_html?.includes('跳转微信打开')) return;
  const stamp = description.slice(0,80).match(/^([^<>\r\n]{1,32}?)\s+(\d{4}-\d\d-\d\d) (\d\d:\d\d)\s/);
  if (!stamp || !details.content_html.slice(0,300).includes(stamp[2]+' '+stamp[3]) ||
      !details.content_html.slice(-650).includes(encodeURIComponent(url)+'"')) return;
  const posted=Date.parse(stamp[2]+'T'+stamp[3]+':00+08:00');
  if (!(posted<=cutoff && posted>cutoff-86400000 && Math.abs(Date.parse(date)-posted)<60000)) return;
  const plain=description.replace(/\[图片:[^\]]*\]|https?:\/\/\S+|\s/g,'');
  if (plain.length<800 || /(?:限时抢|领取福利|返佣|加群|加微信|免费领|抽奖|扫码报名|报名通道)/.test(plain)) return;
  const by=stamp[1].replace(/^原创\s+/,'').trim();
  const headline=String(item.title || '');
  if (!/^[\p{L}\p{N} .·-]{2,22}$/u.test(by) || !headline ||
      /(?:限时抢|加群|免费领|抽奖|扫码报名|爆料|传闻)/.test(headline)) return;
  return {url, date:stamp[2], posted, headline, plain, by};
}

// Last resort only: an editorial exercise, never a substitute for a ranked article.
const rateLab = {
  title:'多答对 15 道，准确率就提高了 15% 吗？',
  try:'先用一道假设题练手，下面的数字不是报道里的实验结果。',
  prompt:'同一套 100 道题，旧版答对 50 道，新版答对 65 道。周报里应该写「提高 15 个百分点」，还是「相对提高 30%」？',
  answer:'两句都对。准确率从 50% 到 65%，差 15 个百分点；拿差值除以原来的 50%，相对提高了 30%。',
  change:'如果新版是在 130 道题里答对 65 道呢？也是 50%。回到报道，先找两次测试的题目、分母和打分规则。条件不同，就别只看百分比断定谁更强。',
};

// Require the same metric and value(s) in the source, not just percentages
// elsewhere in the page (e.g. deployment cost or an unrelated discount).
function supportsRateLab(title, source) {
  const compact = text => text.replace(/\s/g,'').replace(/％/g,'%')
    .replace(/(?<![\d.])(\d{1,3}(?:\.\d+)?%)的?(成功率|准确率|通过率|正确率|完成率)/g,'$2$1');
  const pattern = /(成功率|准确率|通过率|正确率|完成率)(?:从|由|为|高达|达|达到|：)?(\d{1,3}(?:\.\d+)?)%(?:(?:提[高升][至到]|[升降][至到]|到|→)(\d{1,3}(?:\.\d+)?)%)?/g;
  const headline = compact(title);
  const hit = [...headline.matchAll(pattern)][0];
  if (!hit || hit[2]>100 || hit[3]>100 || headline.split('%').length!==hit[0].split('%').length) return false;
  return [...compact(source).matchAll(pattern)].some(match =>
    match[1]===hit[1] && match[2]===hit[2] && match[3]===hit[3]);
}

// Where an existing focus story sets up the lesson, point back to it rather
// than citing it a second time. The exercise is ours, not a claimed author test.
function practiceChoices(markdown, news, history, cutoff) {
  const used = new Set([...extractDailyMarkdownLinks(markdown), ...history].map(r=>r.url).filter(Boolean));
  const recent = new Set(history.flatMap(r=>[r.headline,r.practice]));
  const choices=[];
  for (const item of news) {
    if (!item || used.has(item.url)) continue;
    const story=reading(item,cutoff);
    if (!story) continue;
    for (const lab of labs) {
      if (recent.has(lab.title) || !(lab.when.test(story.headline) || lab.collection?.test(story.headline)) ||
          !lab.when.test(story.plain)) continue;
      const account=story.url.split('&')[0];
      if (markdown.includes(account) || [...used].some(url=>url?.includes(account))) continue;
      if (!choices.some(c=>c.lab===lab && c.posted>=story.posted))
        choices.push({lab,posted:story.posted,ref:'延伸阅读：['+story.by+' · '+lab.label+']('+story.url+') · '+story.date,kind:'reading'});
      break;
    }
  }
  choices.sort((a,b)=>b.posted-a.posted);
  const byUrl = new Map(news.filter(Boolean).map(n=>[n.url,n]));
  const stories = extractNumberedDailyItems(markdown);
  // A worked example can be in a product or industry section rather than TOP.
  for (const section of markdown.split(/(?=^## )/m)) {
    if (!/^## [^\n]*(?:产品与功能|行业变化|行业展望|社媒精选)/.test(section)) continue;
    for (const block of section.split(/^### /m).slice(1)) {
      const title=block.split('\n')[0].trim();
      const links=extractDailyMarkdownLinks(block);
      if (links.length===1 && /^[\p{L}\p{N} ，、：？.\-]{5,48}$/u.test(title)) stories.push({title,url:links[0].url});
    }
  }
  let rateChoice;
  for (const top of stories) {
    const source=byUrl.get(top.url);
    if (!source || !top.url.startsWith('https://') || (top.number!=null && !(top.number>=1 && top.number<=10)) ||
        /^(?:https:\/\/(?:www\.)?(?:x\.com|twitter\.com|t\.me)\/)/i.test(top.url)) continue;
    const posted=Date.parse(source.published_date);
    if (!(posted<=cutoff && posted>cutoff-86400000) || /转载|转发|旧文|预测|传闻|爆料/.test(top.title) ||
        /SuperTechFans/i.test(source.source||'')) continue;
    const text=String(source.description || '').replace(/\[图片:[^\]]*\]|https?:\/\/\S+/g,'').trim();
    if (text.length<100) continue;
    const lab=labs.find(l=>!recent.has(l.title) && (l.when.test(top.title) || l.headline?.test(top.title)) && l.when.test(text));
    const ref=top.number ? '今日焦点第 '+top.number+' 条' : '本期「'+top.title+'」';
    if (lab) choices.push({lab,ref:'案例和原文见'+ref+'。',kind:'companion'});
    else if (!rateChoice && !recent.has(rateLab.title) && /(?:Z|[+-]\d\d:\d\d)$/.test(source.published_date) &&
        supportsRateLab(top.title,text)) {
      rateChoice={lab:rateLab,ref:'案例和原文见'+ref+'。',kind:'companion'};
    }
  }
  if (!choices.length && rateChoice) choices.push(rateChoice);
  return choices;
}

export async function finishKnowledge(markdown, packet, day, news, history, validate, cutoff=Date.now()) {
  const skipped=[];
  const same={markdown,selected:null,skipped};
  try {
    if (/^##[ \t]+[^\n]*知识(?:干货|分享)/m.test(markdown)) return same;
    const slot=markdown.search(/^##[ \t]+[^\n]*(?:AI\s*趣闻|相关问题)/im);
    if (slot<0 || new Date(cutoff+28800000).toISOString().slice(0,10)!==day) {
      skipped.push('layout-or-day'); return same;
    }
    if (packet?.day===day && Array.isArray(packet.knowledge)) {
      const ranked=await withReviewedKnowledge(markdown,packet.knowledge,day,cutoff,validate);
      if (ranked.selected) return {...ranked,kind:'ranked'};
      skipped.push(...ranked.skipped);
    } else skipped.push(...(packet?.skipped || ['missing']));
    const attempted = new Set();
    for (const {lab,ref,kind} of practiceChoices(markdown,news,history,cutoff)) {
      if (attempted.has(lab)) continue;
      attempted.add(lab);
      const section=['## **知识干货**','### '+lab.title,'**'+lab.try+'**',
        '> '+lab.prompt,'**对答案：**'+lab.answer,lab.change,
        '编辑练习 · '+ref].join('\n\n');
      const candidate=markdown.slice(0,slot)+section+'\n\n'+markdown.slice(slot);
      if (validate(candidate)?.ok===true) return {markdown:candidate,selected:lab.title,kind,skipped};
      skipped.push('practice-validation');
      if (attempted.size>=2) break;
    }
    skipped.push('no-practice');
  } catch {skipped.push('optional-section-error');}
  return same;
}
