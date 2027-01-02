import { dailyInlineLinkRanges, extractDailyMarkdownLinks, extractNumberedDailyItems } from './dailyMarkdownItems.js';
import { dailyMediaSourceKey as key } from './dailySourceMedia.js';
import { analyzeDailyReadability } from './dailyWritingQuality.js';
import { DAILY_OPEN_SOURCE_TARGET } from './dailyContentRules.js';
import { hasReaderDemo } from './dailyEditorialSignals.js';

const sourceUrl = item => item.match(/^Url:[ \t]*(https:\/\/[^\s<>()[\]]+)[ \t]*$/im)?.[1];
const summary = item => item.match(/^Content Summary:[ \t]*(.+)$/im)?.[1] || '';

// Small copy desk for source types where paraphrasing can change the answer.
// Only use a complete, cited fact pattern. Never invent steps to fill news slots.
function readerLead(item, url) {
  const evidence = summary(item);
  const label = item.match(/^Source: (@?[\p{L}\d_]{1,30})$/mu)?.[1];
  if (!url || !evidence || sourceUrl(item) !== url) return null;
  // A reader choosing a reasoning level needs the stated default, not a benchmark.
  // Match both the list and the recommendation, not a particular model or date.
  const levels = evidence.match(/(?:^|[，。\s])([A-Za-z][\w.-]{1,19}(?: [\w.-]{1,14}){0,3}) 模型 API 正式上线[^。]{1,30}支持\s*(\d)\s*档推理强度\s*[（(]([a-z、, 和]+)[）)]/);
  const advice = evidence.match(/([a-z]+) 档位[^。]{0,35}可能会过度思考，推荐默认使用 ([a-z]+) 或 ([a-z]+)/);
  if (label && levels && advice && /官方(?:表示|建议)/.test(evidence) && /^Evidence Scope: 媒体报道/m.test(item)) {
    const [, model, count, options] = levels;
    const [, costly, normal, other] = advice;
    const menu = new Set(options.split(/[、, 和]+/));
    if (menu.size === Number(count) && new Set([costly,normal,other]).size === 3 &&
        [costly,normal,other].every(v => menu.has(v))) {
      return [model + ' 有 ' + count + ' 档推理，为什么不直接拉满？',
        '**先别默认选 ' + costly + '。** 据 ' + label + ' 报道，新上线的 API [可以调推理强度](' + url +
        ')。官方建议日常用 **' + normal + ' 或 ' + other + '**。开到 ' + costly + '，反而可能**过度思考** 🧠。拿一道知道答案的题，分别跑 ' + normal + ' 和 ' + costly + '。哪档答对了？各花了几秒？',
        model + ' 的 API 有 ' + count + ' 档推理。日常先用 ' + normal + ' 或 ' + other + '，别急着开到 ' + costly + '。'];
    }
  }
  // A team's announcement can establish who may deploy and where the agent
  // runs. It doesn't establish the name of a button or default permissions.
  const remote = evidence.match(/^All ([\w.-]{2,32}) users can now deploy their apps straight from their remote agents hosted on ([\w -]{2,32})[.!]/);
  if (remote && /^Evidence Scope: 产品团队原文/m.test(item) && label?.startsWith('@') &&
      url.toLowerCase().startsWith('https://x.com/' + label.slice(1).toLowerCase() + '/status/')) {
    return [remote[1] + ' 能从远程代理直接部署，第一版拿什么试？',
      '**先试一页纸的小应用。** ' + label + ' 说，**所有 ' + remote[1] + ' 用户**都能[从远程代理直接部署应用](' +
      url + ')。代理运行在 **' + remote[2] + '** 上 ☁️。先给页面写上版本号。改一个数字再部署，换台设备打开，看到的是哪一版？',
      remote[1] + ' 支持从 ' + remote[2] + ' 远程代理直接部署。先用一个带版本号的测试页试试。'];
  }
  // In a forum comparison, attach a duration error to the operation it was
  // measured on. Segment length and an edit missing its cut are different facts.
  const timing = evidence.match(/\b([A-Za-z][\w.-]{1,22} \d+\.\d+)（[^（）]{1,28}最长 (\d+)s）\s*PS：视频修改[^。]{1,35}?帧数偏差\s*±([\d.]+)秒（[^）]{0,45}对不齐/);
  if (timing && url.startsWith('https://linux.do/t/topic/') && evidence.includes('内部使用效果标注') &&
      evidence.includes('单段上限 ' + timing[2] + ' 秒') && /^\d+\.\d{1,3}$/.test(timing[3])) {
    return [timing[1] + ' 只改画面，怎么连时长也变了？',
      '**改完画面，别忘了看时长。** LINUX DO 一位用户[整理了视频修改时的偏差](' + url +
      ')。按这份内部记录，' + timing[1] + ' 单段上限 **' + timing[2] + ' 秒**。作者说，镜头改完，时长可能相差 **±' +
      timing[3] + ' 秒** 🎬。不妨把两版放上同一条时间线，看看动作在哪一帧开始错位。这是个人经验，不是官方规格。'];
  }
  // One-line library release notes document a new API, not a safe upgrade path.
  const hook = evidence.match(/^(?:✨\s*)?Add ([\w.-]{2,20}) support with ([A-Za-z_]\w{1,30}\.\w{2,30}\(\)) and ([\w.-]{2,30})\.$/);
  const lib = item.match(/^News Title: ([\w.-]+) (v?\d+(?:\.\d+){1,3}) 版本说明$/m);
  if (lib && /^Source: GitHub Releases$/m.test(item) && /^Evidence Scope: 只谈该版本/m.test(item) &&
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\//.test(url) && url.endsWith('/'+lib[2]) &&
      /^Long chats keep their first message when summarized, and forks preserve the rewritten history\./i.test(evidence)) {
    return [lib[1] + ' 聊到一半做了摘要，第一句话还在吗？',
      '**把第一句当作书签。** [' + lib[1] + ' ' + lib[2] + ' 的更新记录](' + url +
      ')说，长对话生成摘要时会**保留首条消息** 💬。不妨用一段测试对话，第一句只写一串好认的数字。等生成摘要后再找一次。要看的是**原消息还在不在**，不是模型能不能猜出来。'];
  }
  if (lib && hook && /^Source: GitHub Releases$/m.test(item) && /^Evidence Scope: 只谈该版本/m.test(item) &&
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\//.test(url) && url.endsWith('/'+lib[2])) {
    return [lib[1] + ' 接入 ' + hook[1] + '，从哪个方法开始？',
      '**先找入口，别急着升级线上服务。** ' + lib[1] + ' **' + lib[2] + '** [新增了 ' + hook[1] + ' 支持](' + url +
      ') 🔌。版本说明列出 \x60' + hook[2] + '\x60 和 **' + hook[3] + '**。不妨先在测试项目里查这个方法。找得到入口，不等于已有接口都能直接用。',
      lib[1] + ' ' + lib[2] + ' 新增了 ' + hook[1] + ' 支持，先在测试项目里找 ' + hook[2] + '。'];
  }
  // Keep both sides of a metering change. The fee and entitlement cannot
  // be reconstructed from a headline. Use only features named on each side.
  if (/^Source: Android Authority$/m.test(item) && /^Evidence Scope: 媒体报道/m.test(item) &&
      url.startsWith('https://www.androidauthority.com/') && /\bending unlimited free access\b/i.test(evidence)) {
    const device = item.match(/^News Title: ([A-Za-z0-9][\w -]{1,30}) ends unlimited free\b/m)?.[1];
    const lists = evidence.match(/(?:^|\. )([\w, ]+) now count against a usage allowance, though ([\w, ]+) stay free\./i);
    const tasks = { 'basic questions':'基础问答', translation:'翻译', 'audio summaries':'音频摘要',
      alarms:'闹钟', timers:'计时器', music:'音乐播放', reminders:'提醒' };
    const names = chunk => chunk.toLowerCase().split(/,\s*(?:and )?| and /).map(s=>tasks[s.trim()]).filter(Boolean);
    if (device && lists) {
      const charged = names(lists[1]), free = names(lists[2]);
      if (charged.length >= 2 && free.length >= 2 && !charged.some(x=>free.includes(x))) {
        return [device + ' 哪些操作开始计量，哪些还免费？',
          '**变的是不限量。** 据 Android Authority 报道，' + device + ' 的[' + charged.slice(0,2).join('和') +
          '开始计入用量](' + url + ')。**' + free.slice(0,2).join('和') + '**仍然免费 ⏱️。不妨回想昨天用得最多的三个动作。如果主要靠它做前一组的事，就先查**用量上限**。',
          device + ' 的' + charged.slice(0,2).join('和') + '开始计量，' + free.slice(0,2).join('和') + '仍免费。'];
      }
    }
  }
  const edit = evidence.match(/^([A-Z][\w.-]{1,24}) has quietly edited ([\w.-]+)'s ([\w -]{1,40}) movie /);
  if (edit && /^Source: TechRadar$/m.test(item) && url.startsWith('https://www.techradar.com/') &&
      /^Evidence Scope: 媒体报道/m.test(item) && /An AI error has been scrubbed from a montage sequence/.test(evidence) &&
      /black-and-white flashback montage/.test(evidence) &&
      /two men in hats facing one way on the wagon, and the horse supposedly pulling it facing the other/.test(evidence)) {
    return ['找找这辆马车的穿帮点：看乘客，再看马',
      '**先别数手指，看方向。** TechRadar 报道，' + edit[2] + ' 的新片里有一段黑白闪回。' +
      '车上的两个人朝一边，**拉车的马却朝另一边** 🐴。报道说，' + edit[1] + ' 已经[修改了这段画面](' +
      url + ')。下次检查 AI 视频，除了看单个物体，还可以多看一眼：**它们的动作对得上吗？**',
      edit[1] + ' 修改了一段穿帮镜头。车上人和马各朝一边，检查 AI 视频也得看动作能否对上。'];
  }
  const verdict = evidence.match(/^In a ([\w.-]{2,24}) study, ([\w.-]+(?: [\w.-]+){0,2}) lost to human finalists in The New Yorker's cartoon caption contest (\d{1,2}) percent of the time\./);
  if (verdict && /^Evidence Scope: 媒体报道/m.test(item) &&
      /fell short on brevity and clarity/.test(evidence) && /when .{3,70} did the judging, though, they often preferred AI-written captions/i.test(evidence) &&
      /^Source: The Decoder$/m.test(item) && url.startsWith('https://the-decoder.com/')) {
    return ['漫画配文换一批评委，赢家就反过来了？',
      '**人爱看的，AI 未必选。** ' + verdict[1] + ' 拿《纽约客》漫画做了[配文对照实验](' + url + ')。' +
      verdict[2] + ' 对上人类决赛选手，**' + verdict[3] + '% 的场次**输了。它的配文不够简洁、清晰。换成 **AI 评委**，它们却常选 AI 写的那句 😄。',
      verdict[2] + ' 比漫画配文，输给人类决赛选手的场次占 ' + verdict[3] + '%。换 AI 评委却常选 AI。'];
  }
  if (!label) return null;
  const reply = evidence.match(/\btest on some ([A-Za-z][\w .-]{1,26}) accounts to help us catch account farms and people who resell access\b/i);
  if (reply && /^Evidence Scope: 当事人回应/m.test(item) &&
      label.startsWith('@') && url.toLowerCase().startsWith('https://x.com/' + label.slice(1).toLowerCase() + '/status/') &&
      /didn['’]t read your chats and we['’]ve turned off the test[.!]/i.test(evidence)) {
    return [reply[1] + ' 测试读了聊天吗？当事人怎么说',
      '**先分清查账号和读对话。** ' + label + ' 说，这次测试只涉及**部分账号**。目的是识别批量运营和转售访问权的行为。按他的说法，[测试没有读取聊天内容](' + url + ')，目前已**关停** 🔒。这句话说的是这次测试，不能拿它替其他功能下结论。',
      label + ' 说，部分 ' + reply[1] + ' 账号参与的测试已停止，这次测试没读聊天。'];
  }
  if (/^Evidence Scope: 媒体榜单/m.test(item) && /匿名盲测/.test(evidence) && /前端开发榜/.test(evidence)) {
    const week = evidence.match(/Arena[^。]{0,45}第\s*(\d{1,2})\s*周/i);
    const winner = evidence.match(/([\w.-]+(?: [\w.-]+){0,2}(?: \(\w+\))?) 以 (\d{3,4}) 分首秀即登顶综合榜\s*，并在前端开发榜以 (\d{3,4}) 分[^，。]{0,8}第一/);
    if (week && winner && /分榜相互独立/.test(evidence)) {
      return [winner[1] + ' 拿下双榜，做网页该看哪一列？',
        '**先看你要交的活。** ' + label + ' 整理了[Arena 第 ' + week[1] + ' 周的盲测结果](' + url + ')。同一个模型，综合榜 **' + winner[2] + ' 分**，前端开发榜 **' + winner[3] + ' 分**。两边都是第一，但分数不能跨榜相减 📊。不妨把同一张页面草图交给两个模型，看看谁在手机上还得返工。'];
    }
  }
  const tutorial = evidence.match(/开源了 ([A-Za-z][\w.-]{2,28})，一款围绕单张插画/);
  const format = evidence.match(/导出的是 (\w{2,16}) 格式模型，尚不支持 ([\w ]{1,26}) 或 ([\w ]{1,26}) 导出/);
  if (tutorial && format && /^Evidence Scope: 媒体报道/m.test(item) &&
      /暂停并钉入修改批注/.test(evidence) && /对比不同版本/.test(evidence) &&
      /离线教学可先体验预设镜头，无需账号/.test(evidence) && /眨眼/.test(evidence)) {
    return [tutorial[1] + ' 让插画眨眼，画歪了怎么改？',
      '**改动作，不用描述半天。** ' + label + ' 报道的办法是[暂停画面，钉一条批注](' + url + ')。先用**离线教学**的预设镜头，不必注册 🎨。比如眨眼时眼皮没合上，就标出那一帧，改完对比前后两版。测试版导出 **' + format[1] + '**，还不能导出到 ' + format[2] + ' 或 ' + format[3] + '。',
      tutorial[1] + ' 能给插画做动画。眨眼慢半拍？暂停，把修改意见钉在那一帧。'];
  }
  return null;
}

function alignLeadOrder(section, primary) {
  // Move complete blocks, never detach captions from their links. Only reorder
  // a complete, unambiguous TOP whose leading sources all survived generation.
  const parts = section.split(/(?=^### \d+\. )/m);
  if (parts.length !== 11 || primary.length < 3 ||
      !primary.slice(0,3).some(s => readerLead(s,sourceUrl(s)))) return section;
  const [heading, ...blocks] = parts;
  const urls = blocks.map(block => extractDailyMarkdownLinks(block).map(l => l.url));
  const wanted = primary.slice(0,3).map(sourceUrl);
  if (new Set(wanted).size !== 3 || wanted.some(u => !u || urls.filter(x => x.includes(u)).length !== 1)) return section;
  const indices = wanted.map(u => urls.findIndex(x => x.includes(u)));
  if (new Set(indices).size !== 3 || indices.every((i,n) => i===n)) return section;
  const sections = blocks.map(s => s.match(/^([\s\S]+?)(\s*(?:---\s*)?)$/));
  if (sections.some(s => !s)) return section;
  const order = [...indices,...blocks.map((_,n)=>n).filter(i=>!indices.includes(i))];
  return heading + order.map((i,n) => sections[i][1].replace(/^### \d+\./, '### ' + (n+1) + '.') + sections[n][2]).join('');
}

// Do not infer "the company never commented" from a quiet edit.
function mentionsResponse(item) {
  return /statement|without comment|公告|声明|官方回应/i.test(summary(item));
}
function trimSilence(line) {
  if (/["“”「」]/.test(line)) return line;
  return line.replace(/(^|[，。])(?:报道来自媒体，)?(?:[\w.-]+ |该公司|平台|厂商)?(?:尚未|并未|未|没有)(?:\*\*)?(?:发(?:布)?(?:官方)?(?:说明|声明|公告)|公开回应)(?:\*\*)?([。，]|$)/g,
    (match, before, after) => before === '。' || (before && after === '。') ? '。' : before ? after : '')
    .replace(/在未公开声明的情况下(?=修改|删除|撤下)/g,'');
}

// A single citation can support an absolute limit without supporting a comparison,
// or a vendor's first release without establishing a worldwide first.
function scopeNews(text, source) {
  const evidence = summary(source);
  const url = sourceUrl(source);
  const original = source.match(/^Content: (.+)$/m)?.[1];
  // An English post may introduce the framework only after a long example.
  // Copy the actual name, never infer it from the first letters at the cutoff.
  const tool = original?.match(/[Tt]hat[’']s where ([A-Z][A-Za-z -]{2,38}), an open-source framework/)?.[1];
  if (url && tool && /image classifier/.test(original) && /hot dog.*sandwich/.test(original) &&
      /subjective concepts/.test(original) && /主观|三明治/.test(text) && !text.includes(tool)) {
    const number = text.match(/^### (\d+\. )/)?.[1];
    if (number && /^Source: .*Google AI\b/m.test(source)) {
      return '### ' + number + '热狗算三明治吗？Google AI 用它解释图片分类的难点\n\n' +
        '**难的不是认出热狗，而是知道你想怎么分。** Google AI 用这个例子介绍[' + tool + '](' + url + ')。' +
        '它让人和模型来回确认**分类标准**，不用一开始就把每个例外写进提示词。🌭 不妨和同事各写一个**三明治**的定义，再拿同一张热狗照片试试。\n\n';
    }
  }
  if (original && !/关掉|后台|离线|退出|关闭/.test(original)) {
    text = text.replace(/\*{0,2}Persistent 模式\*{0,2}让任务在关掉[^。[\]\n]{1,26}继续运行([🌐]?)。/giu,'$1');
  }
  if (original && /^Source: .*即刻/m.test(source)) {
    text = text.replace(/在\[([^\]\n]{20,})\]\((https:\/\/m\.okjike\.com\/[^)\s]+)\)中描述/g, '在[原帖的示例]($2)中说')
      .replace(/^\*\*(一晚上|一天内)(完成了[^*\n]{15,36})\*\*/m,'**$1**$2')
      .replace(/(加了 )([a-z]+ 模式)后，做出了展示"([^"\n]{4,22})"全过程的网页 3D 演示。/g,'$1**$2**。他用 **3D 演示**还原了「$3」的全过程。');
  }
  if (!evidence) return text;
  // Never combine a measured average with a separate zero-shot comparison.
  const average = evidence.match(/平均成功率\s*(\d+(?:\.\d+)?%)\s*升至\s*(\d+(?:\.\d+)?%)/);
  if (url && average && evidence.includes('混合训练成功率升至' + average[2]) && /消融.*相机标定.*深度图/.test(evidence) &&
      /零样本跨本体成功率翻倍/.test(evidence) && text.includes(average[2]) && /训练后成功率/.test(text)) {
    text = text.replace(/训练后成功率从 [\d.]+% 升至/, '平均成功率从 ' + average[1] + ' 升至')
      .replace(/\[[^\]\n]*成功率[^\]\n]*\]\([^\n)]+\)，训练前基线为 [\d.]+%。/,
        () => '[混合训练的平均成绩](' + url + ')从 ' + average[1] + ' 升到 **' + average[2] + '**。')
      .replace('这是训练后结论，不是零样本基线；复现前先核查消融部分的标定配置。','想复现实验，先对照相机设置。');
  }
  if (/^\s*Source: Google AI Blog/m.test(source) && /month-by-month timeline/i.test(evidence)) {
    text = text.replace(/摘要未逐项说明[^。\n]+。具体功能以[^。\n]+。/g,'这是年度回顾，不是今天一次上线的新功能。')
      .replace('，明确点名 ', '。其中包括 ')
      .replace(/^\*\*([^*。\n]{12,36})是今年重头产品。\*\*/m,'**$1** 都在这份清单里。');
  }
  if (/^Source: .*即刻/m.test(source) && !/^Evidence Scope: 产品团队/m.test(source)) {
    text = text.replace(/官方正提供([^。\n]{1,44})，这是发帖人自述，非官方公告。/g,'作者还提到$1，申请前先核对活动条件。')
      .replace(/(中描述)，用([^。，\n]{8,60})，测了/g,'$1了测试过程。用$2，测了');
  }
  if (/^Source: The Decoder/m.test(source) && /percent of tests/.test(evidence)) {
    text = text.replace(/The Decoder \[[^\]\n]+\]\((https:\/\/the-decoder\.com\/[^)\s]+)\)(?=微软研究者)/,
      '据 The Decoder [报道的测试结果]($1)，').replace(/(的方案)，让 Agent /g,'$1。它让 Agent ');
  }
  if (/^Source: GitHub Releases/m.test(source)) text = text.replace('预发布说明](' + url + ')写明，','预发布说明](' + url + ')里有个细节。');
  if (/^Source: .+ - [\w-]+$/m.test(source) && /:codex-annotation/.test(evidence)) {
    text = text.replace(/(发帖附图\]\([^\s)]+\))，描述在 /,'$1。他说，在 ').replace('。这是用户个例，未见官方说明；不确定是否所有账号都会触发。','。这是个人遇到的情况。');
  }
  if (/^Source: .*BestBlogs/im.test(source)) text = text.replace('加了日志，发现这','加了日志。这');
  if (/^Evidence Scope: 媒体报道/m.test(source) && !mentionsResponse(source)) text = text.split('\n').map(trimSilence).join('\n');
  if (/^Evidence Scope: 媒体报道/m.test(source) && /quietly edited/i.test(evidence) &&
      !/\b\d+ days? (?:later|after)\b|天后/i.test(evidence)) {
    text = text.replace(/^\*\*上线[一二三四五六七八九十\d]+天后，([^*。\n]{1,26})。\*\*/m,'**$1。**')
      .replace(/报道未(?:提及|说明)[^。\n[\]]{0,14}(?:发布官方声明|版本的具体内容)(?:\*\*)?。/g,'');
  }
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
        .replace(/((?:作者|发帖人|网友)(?:称|说|提到|表示)[，：]?)据作者说，(?=时长可能相差 \*\*±)/g, '$1')
        .replace(/(?:并)?(?:自述|表示|称)["“]据作者说，(时长可能相差 [^"”\n]{1,18})["”]/g,'作者估计$1')
        .replace(/^\*\*帧数偏差\s*±[\d.]+\s*秒，修改场景对不齐。\*\*/m, '**改完一个镜头，画面可能对不齐。**')
        .replace(/；但据作者说，/g,'。据作者说，')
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
    if (!/console|dashboard|menu|control panel|入口|控制台/i.test(evidence)) {
      text = text.replace(/，无需额外手动操作。/g, '。')
        .replace(/(?:想试的用户|用户|开发者)可(?:以)?(?:在|进入)[^。\n[\]]{1,35}控制台[^。\n[\]]{1,24}(?:入口|选项是否已出现)(?:\*\*)?。/g,'');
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
  if (!top && !/^##[^\n]*(?:开源\s*TOP|社媒精选|行业展望与社会影响|行业变化与个人影响)/.test(section)) return section;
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
        return sentence
          .replace(/，(?=账号注册地为|该用户|团队随后|参与者随后|受试者随后|总 Stars? (?:已达|为)|代码加权重|内测.{1,6}后|但底层|主题是|视频自动)/g,'。')
          .replace(/，并内置(?=名为)/g,'。它还内置')
          .replace(/(Python 框架)，面向/g,'$1。它面向')
          .replace(/(演示了.{1,6}场景)：(?=点击)/g, '$1。')
          .replace(/(即可[^、\n]{2,18})、(?=视频自动)/g, '$1。')
          .replace(/(《[^》\n]{4,65}》)在 ([^，\n]{1,24}) 上线后，(?=片中)/g,'$1已在 $2 上线。')
          .replace(/(搜索和读取|读取和搜索|读取并搜索) ([\w.-]+(?:、[\w.\p{Script=Han}-]+){3,10})等平台(?:的(公开))?内容/u,'$1多个平台的$3内容。包括 $2 等')
          .replace(/(动作序列、地图)，以及可在/g,'$1。还能生成可在')
          .replace(/(输出 [\w +.或-]+ 格式)，可直接/g,'$1。可直接')
          .replace(/(来源是 @\w+)：(?=在(?:提示词|指令)末尾)/g,'$1。')
          .replace(/：(?=他在|她在|在实现)/g,'。')
          .replace(/，(?=比如|[A-Z][a-z]{2,15} 随后|原因是画面|这类代理|描述写明|结尾连同|作者整理了|从中可以|人类评委|据作者说|作者估计|闹钟|这次更新|这项变化|其中一|适合|对比时|也可以用|同时配套|最后用|再用|软件工程里|他还|她还|其中还|作者还|目前只|该项目|这一功能|该功能|该版本|用户还可|这意味着|这也是|后者|前者|两者|它还|他认为|他担心|她担心|它能|该工具|但目前|团队还|目前仍|目前处于|开发者可|普通用户|该测试|有用户)/g,'。')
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

function reportedConcern(block, source) {
  if (!/^Date scope: .*观点不是法律结论/m.test(source) ||
      !/担心模型开发和调试工作受到类似限制/.test(summary(source)) || !/查看商品选项遭拒/.test(summary(source))) return block;
  // Neither the vendor's identity nor a second refusal follows from this anecdote.
  block = block.replace(/^### [^()[\]\n]{0,35}拒绝(?:帮[^\n]{0,10}竞品|部分请求)[^\n]*$/m,
    '### 浏览器助手拒绝查商品，开发者担心下一个是写代码')
    .replace(/^\*\*助手拒绝帮查竞品，动机存疑。\*\*/m,'**作者遇到的是一次查询被拒。**')
    .replace(/(个例[^\p{L}\p{N}\s，。]{0,3})，并担心/gu,'$1。作者担心');
  return mentionsResponse(source) ? block : block
    .replace(/，拒绝范围和触发条件均无官方说明/g,'')
    .replace(/，(?:HN 上该帖获得讨论，)?[^，。\n[\]()]{2,20}尚无官方说明(?=。)/g,'');
}

// Ground examples in the linked, dated project record, not in the model's
// assumptions about how many sites, whether keys are required or output quality.
function projectExample(item, url) {
  const repo = url.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/);
  if (!repo || !/^Source: GitHub Trending Daily$/m.test(item) ||
      !item.split('\n').includes('Project Name: ' + repo[2]) || !item.split('\n').includes('Owner: ' + repo[1])) return;
  const today = item.match(/^Stars Today: (\d+)$/m)?.[1];
  const total = item.match(/^Total Stars: (\d+)$/m)?.[1];
  const desc = item.match(/^Description: (.+)$/m)?.[1];
  if (!today || !total || Number(total) < Number(today) || !desc ||
      /暂不|不支持|仅限|尚未|不能|计划|即将|预计/.test(desc)) return;
  const name = repo[1] + '/' + repo[2];
  const stars = ' 今日新增 **' + today + ' 星**，累计 ' + total + ' 星。';
  const sites = desc.match(/读取并搜索 ([\w.、\p{Script=Han} -]+)——一个 CLI，零 API 费用/u);
  if (sites && sites[1].split('、').length >= 2 && !/密钥|凭据|Key/i.test(desc)) {
    const [one,two] = sites[1].split('、');
    return [name + '：同一个词，换个平台搜会怎样？',
      '**先找一条你知道答案的消息。** 项目介绍说，这个 CLI 能[跨平台读取和搜索](' + url +
      ')。试着把同一关键词分别放到 **' + one + '** 和 **' + two + '**。能找到原帖，还是只找到转述？🔎 零 API 费用不等于不需要登录。' + stars];
  }
  if (/将 PDF、Office 文档等复杂文件转换为适合 LLM 使用的 Markdown\/JSON 格式/.test(desc)) {
    return [name + '：PDF 转完，数字还在原来的列吗？',
      '**挑一页最难读的表格。** 这个项目能[把 PDF 和 Office 文档转成 Markdown 或 JSON](' + url +
      ')。先别把整批文件喂给 AI。记下原表中一笔金额和它的列名，转换后再查一次。**数字没错，列名错了也算失败。** 📄' + stars];
  }
  if (/2D 游戏美术/.test(desc) && /角色、动作、地图/.test(desc) && /浏览器中直接游玩的完整游戏/.test(desc)) {
    return [name + '：先做一个只有一扇门的小游戏',
      '**一张地图，一个角色，一把钥匙。** 这个技能可以[生成角色、动作和地图](' + url +
      ')，也能做出在浏览器里玩的 2D 游戏 🎮。试试只提一个要求：**没拿钥匙就打不开门**。走到门口试两次，看看它是画了把锁，还是真的上了锁。' + stars];
  }
}

// After the last model call, before either preview or publication. Keep media,
// link destinations, multi-source stories and unrelated sections intact.
// Same rule whether an update was reserved for social or led the news.
function accountScope(block, source, url) {
  if (/Varun Mohan:.{0,125}reset for all Gemini quota on Antigravity/i.test(source) &&
      /Link: https:\/\/x\.com\/_mohansolo\/status\//i.test(source) && /Antigravity/i.test(block) &&
      !/<(?:video|img)\b/.test(block)) {
    const prefix = block.match(/^### (?:\d+\.\s*)?/)[0];
    return prefix + 'Antigravity 重置了 Gemini 额度，别看错用量页\n\n' +
      '**这次说的是 Antigravity 里的 Gemini。** 帖中转引 Varun Mohan 的消息，称[这部分额度已重置](' +
      url + ')。🔄 手里有个没跑完的任务？先在 **Antigravity** 里看可用量。' +
      '这条消息没有说 Gemini 网页版或 API 的额度也变了。\n\n' +
      (block.match(/^!\[.*$/gm) || []).map(line => line + '\n\n').join('') +
      (/^---$/m.test(block) ? '---\n\n' : '');
  }
  if (/关闭.{0,8}为所有用户改进模型.{0,10}打开全局隐私控制/.test(source) &&
      !/<(?:video|img)\b/.test(block) &&
      /两个开关|全局隐私控制/.test(block)) {
    const prefix = block.match(/^### (?:\d+\.\s*)?/)[0];
    return prefix + 'ChatGPT 的两个隐私开关，方向正好相反\n\n' +
      '**不想让新对话参与训练？** 在设置的数据控制里，**关闭**“为所有用户改进模型”。' +
      '如果浏览时还想向网站发送退出信号，则要**打开**[全局隐私控制](' + url + ')。' +
      '它不是第二个训练开关，部分地区或客户端可能看不到。🔒\n\n' +
      (block.match(/^!\[.*$/gm) || []).map(line => line + '\n\n').join('') +
      (/^---$/m.test(block) ? '---\n\n' : '');
  }
}

export function scopeDailyClaims(markdown, items) {
  const sources = new Map(items.filter(item => typeof item === 'string').map(item => [sourceUrl(item), item]));
  const sections = markdown.split(/(?=^##[ \t])/m);
  const dates = new Set();
  const result = sections.map(section => {
    if (/^##[^\n]*(?:相关问题|FAQ)/i.test(section)) {
      const facts = extractDailyMarkdownLinks(section).map(link => summary(sources.get(link.url) || '')).filter(Boolean);
      if (facts.length === 1 && /桌面版/.test(facts[0]) && /关闭/.test(facts[0]) &&
          /停用/.test(facts[0]) && !/网页|移动端|手机/.test(facts[0])) {
        return section.replace(/如果你用的是网页版或移动端，此次事件不涉及你。/g,
          '先看你在哪个客户端用过这项功能。').replace(/问题只出在/g, '报道涉及的是');
      }
    }
    if (/^##[^\n]*开源\s*TOP/.test(section)) {
      return section.split(/(?=^### )/m).map(block => {
        const links = extractDailyMarkdownLinks(block);
        const description = links.length === 1 && sources.get(links[0].url)?.match(/^Description: (.+)$/m)?.[1];
        // If the model expands a repository anchor into its whole description,
        // keep the repository as the link and move the sentence back into prose.
        if (description && links[0].url.startsWith('https://github.com/')) {
          if (!/全部代码|完整代码|full source/i.test(description)) block = block.replace(/已公开全部代码(?=\]\(https:\/\/github\.com\/)/g,'的项目仓库');
          const example = projectExample(sources.get(links[0].url), links[0].url);
          if (example && block.startsWith('### ') && !/^\x60{3}/m.test(block)) {
            const prose = block.split(/\r?\n(?=!\[|<video|<img|---)/,1)[0].trimEnd();
            return '### ' + example.join('\n\n') + block.slice(prose.length);
          }
          const repo = links[0].url.split('/').at(-1);
          block = block.replace(/(^|[。\n ])\[([\w.-]+)( [^\n[\]]{12,})\]\((https:\/\/github\.com\/[\w.-]+\/[\w.-]+)\)/g,
            (m,before,name,action,href) => repo === name && links[0].url === href
              ? before + '[' + name + '](' + href + ')' + action : m);
          // Stars Today is a count, not a rank. A conversion format isn't a guarantee.
          block = block.replace(/，是(?:本日|今日|当日)(?:日榜)?(?:增量|涨幅|增幅)最高的 AI 项目(?=。)/g,'');
          block = block.replace(/(Stars?\**)，是(?:(?:榜单中|今日日榜|当日榜单中)(?:总星数|新增|增星)(?:最高|最多)的项目|今日日榜.{1,6}候选中热度最高的)(?=。)/gi,'$1');
          if (!/表格|公式|多栏/.test(description)) {
            block = block.replace(/，针对表格、公式和多栏排版保留结构，/g,'。');
          }
        }
        if (!description || !/零\s*API\s*费用/i.test(description) || /API\s*Key|密钥|免申请/i.test(description)) return block;
        // "No API fees" says nothing about authentication or platform count.
        return block.replace(/一个 CLI 接入[一二三四五六七八九十\d]+个平台，不用申请 API Key。/, '用一个 CLI 查多个平台。')
          .replace(/，(?:不用|无需|不需要)(?:申请|提供)?(?:各平台的)?\s*API\s*Key(?=。)/gi,'')
          .replace(/零\s*API\s*费用搜索[一二三四五六七八九十\d]+个平台/g, '用一条命令搜索多个平台')
          .replace(/^(### [^\n]+?CLI )(读取?|接入|搜索)(?:[一二三四五六七八九十\d]+[个大]?|全)平台(?=内容|，|$)/m,'$1$2多个平台')
          .replace(/、但不想逐个申请接口权限的开发者/, '的开发者');
      }).join('');
    }
    // A copied feed excerpt cut mid-word is not an image caption.
    if (/^##[^\n]*(?:社媒精选|行业变化与个人影响|行业展望与社会影响)/.test(section)) {
      return section.split(/(?=^### )/m).map(block => {
        const title = block.match(/^### ([^*\[\]<>"\n]{5,42})$/m)?.[1];
        const links = extractDailyMarkdownLinks(block);
        const source = links.length === 1 && sources.get(links[0].url);
        if (!title || !source) return block;
        const scoped = accountScope(block, source, links[0].url);
        if (scoped) return scoped;
        const months = summary(source).match(/Last time I posted this, (\d{1,2}) months ago: https:\/\/news\.ycombinator\.com\/item\?id=\d+/i)?.[1];
        if (months && /^News Title: Ask HN: What career will you switch to when AI replaces developers\?/mi.test(source)
            && /^Url: https:\/\/news\.ycombinator\.com\/item\?id=\d+$/m.test(source) && !/^!\[|<video/m.test(block)) {
          return '### 如果 AI 能写代码，你会换行吗？\n\n**隔了 ' + months + ' 个月，提问者又问了一遍。** ' +
            '[这次提问里附着上次的讨论](' + links[0].url + ')。💬 不妨先写下自己的答案，再打开两帖。' +
            '各找一条和你做相同工作的回复：对方是真的换了工作，还是只说打算换？\n\n---\n\n';
        }
        // A discussion link may substantiate the headline but not the name of
        // a module guessed from the URL slug, nor details of an investigation.
        if (/^Source: Hacker News/m.test(source) && /Comments URL:/.test(summary(source)) &&
            /^News Title: .* removes .* feature that silently scanned your devices/im.test(source) &&
            /扫描.*设备/.test(title) && !/^!\[|<video|<img/im.test(block)) {
          return '### ' + title.replace('悄悄扫描','扫描') + '\n\n**先分清授权和实际访问。** [报道提到设备扫描功能已被移除](' +
            links[0].url + ')。🔍 想知道应用能读什么，先看系统的隐私与权限设置。那里能查到授权，不能据此推断过去读过哪些文件。\n\n';
        }
        block = reportedConcern(block, source);
        const feed = source.match(/^(?:Content|News Title): (.+)$/m)?.[1];
        const by = source.match(/^socialMedia Post by ([\p{L}\d_@ ]{2,24})$/mu)?.[1];
        // Attribute a personal forecast in the headline, not just at the end.
        if (by && feed && /(?:at some point|eventually|迟早|将来)/i.test(feed) &&
            /个人(?:判断|看法|观点)|他认为|她认为/.test(block) &&
            /将被迫|将不得不|必将/.test(title) && !/认为|判断|预计|预测|看法|[？?]/.test(title)) {
          const prediction = title.replace(/将被迫|将不得不|必将/, '可能要');
          block = block.replace('### ' + title, () => '### ' + by + ' 预测：' + prediction);
        }
        if (by && feed && /读者留言/.test(feed) && /去掉了头像和昵称/.test(feed) &&
            /长辈去和自己的儿子说上话/.test(feed) && /我妈也能看懂/.test(feed)) {
          const body = block.split(/\r?\n(?=!\[|<video|<img|---)/,1)[0].trimEnd();
          block = '### 想写给妈妈看的 AI 文章，帮了另一个家庭\n\n**有些人学 AI，是为了多聊几句。** ' +
            by + ' 说，自己想把技术原理写到**妈妈也能看懂**。后来看到[一条读者留言](' + links[0].url +
            ')：另一位长辈也在学，想和儿子有话聊。分享截图前，作者特地隐去了头像和昵称。怕儿子也在看，一眼就把家里人认出来了 ❤️。' + block.slice(body.length);
        }
        if (/^Url: https:\/\/(?:www\.)?v2ex\.com\/t\//m.test(source) && /只有新开对话/.test(summary(source))) {
          block = block.replace(/^(\*\*)(?!用户|一位|据|发帖人)([^*\n。]{2,45}会话无法恢复。)\*\*/m, '$1发帖人说，$2**');
        }
        return block.replace(/^!\[([^\]\n]{45,65})\]\((https:\/\/\S+) "\1"\)$/gm,
          (m, label, url) => feed?.startsWith(label) && feed.length > label.length && !/[。！？]$/.test(label)
            ? '![' + title + '](' + url + ' "' + title + '")' : m);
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
      const scoped = !fun && accountScope(block, source, links[0].url);
      if (scoped) return scoped;
      if (!fun && /next few days and weeks/i.test(source) && /privacy incidents/i.test(source)) {
        block = block.replace(/(?:接下来|未来)几天内/g,'接下来几天到几周内')
          .replace('，确认用户是先从其他渠道获知消息，而非由 Anthropic 直接通知','。他说，用户可能先从其他渠道获知消息');
      }
      if (!fun && /launches? .+ in beta/i.test(source) && !/coding benchmark|编程评测/i.test(source)) {
        block = block.replace(/测试版上线，编程能力仍落后头部/g,'进入测试，适合拿什么任务比较？')
          .replace('**测试版已开放。**','**这还是测试版。**');
      }
      const papers = source.match(/一共(\d{1,3})篇论文.{0,85}朗兰兹纲领相关的一组手稿.{0,10}(\d{3,6})页/);
      if (!fun && papers && /^https:\/\/www\.36kr\.com\/p\/\d+/.test(links[0].url) &&
          /OpenAI.{0,18}数学仓库/.test(source) && /证明尚待学界/.test(source) &&
          /数学物理|朗兰兹/.test(block) && /^### \d+\. /.test(block) && !/<(?:video|img)\b/.test(block)) {
        const title = 'OpenAI 更新数学仓库，新增 ' + papers[1] + ' 篇手稿';
        const prefix = block.match(/^### \d+\. /)[0];
        const media = block.match(/\n\n(?=!\[|---)[\s\S]*$/)?.[0] || '\n\n';
        return prefix + title + '\n\n**手稿公开，不等于证明已经成立。** 据 36 氪刊载的报道，' +
          '[这批手稿涉及多个领域](' + links[0].url + ')。仅**朗兰兹纲领**相关的一组就有 **' + papers[2] +
          ' 页**，不是整批的总页数。📐 读到“难题已解”时，先找独立验证。报道说，这批证明还要等学界检验。' +
          media.replace(/^!\[[^\]\n]*\]\((\S+)(?: ".*")?\)$/gm, '![' + title + ' · 报道配图]($1)');
      }
      if (product) {
        block = reportedConcern(block, source);
        // A brief headline cannot establish that a desktop is no longer
        // required at every stage from prototype to release.
        if (/^News Title: .*iPhone.*开发.*App.*Mac/m.test(source) && summary(source).length < 32 &&
            /不再需要开电脑/.test(block) && !/^!\[|<video|<img/im.test(block)) {
          return '### 拿 iPhone 开发 App，哪些环节还得用 Mac？\n\n' +
            '**先别急着收起电脑。** [报道提到能在 iPhone 上开发 App](' + links[0].url +
            ')📱。这不等于测试和上架也能全在手机上完成。试用时先拿空项目走一遍，记下哪一步还要换设备。\n\n---\n\n';
        }
        if (!/^Evidence Scope: 产品团队原文/m.test(source)) return block;
        const evidence = summary(source);
        if (!evidence || /invite|invitation|interface|button|menu|click|export|邀请|界面|按钮|菜单|导出/i.test(evidence)) return block;
        return block.replace(/，不限邀请名额([。！])/g, '$1')
          .replace(/，无需额外导出步骤。/g, '。')
          .replace(/(?:部署|操作)入口在[^。[\]\n]{1,14}界面内。/g, '');
      }
      if (!fun && /^socialMedia Post by /m.test(source)) {
        const original = source.match(/^Content: (.+)$/m)?.[1];
        if (original) {
          // A paraphrase is not a direct quotation, even in a quoted reply.
          block = block.replace(/：\*\*["“]([^"\n”]{14,85})["”]\*\*/g,
            (m,phrase) => original.includes(phrase) ? m : '，大意是：**' + phrase + '**');
          const headline = block.match(/^### \d+\. ([^\n<>"*\[\]]{6,44})$/m)?.[1];
          if (headline) block = block.replace(/^!\[([^\]\n]{45,65})\]\((https:\/\/\S+) "\1"\)$/gm,
            (m,excerpt,url) => original.startsWith(excerpt) && original.length > excerpt.length ?
              '![' + headline + '](' + url + ' "' + headline + '")' : m);
        }
      }
      const date = source.match(/^Published: (\d{4}-\d\d-\d\d)/m)?.[1];
      if (date && !fun) dates.add(date);
      const text = block.split(/\r?\n(?=!\[|<video|<img|---)/, 1)[0];
      let fixed = text;
      if (!fun) {
        fixed = scopeNews(text, source);
        // Remove an editorial label only if the text immediately names the
        // speaker AND the headline already scopes the claim to one person.
        if (/^### \d+\. (?:一位|一名|有位|一则)/.test(fixed)) {
          fixed = fixed.replace(/^\*\*这是(?:单个用户的反馈|创始人自述|个人经历|用户个例)，不是(?:官方限制说明|产品发布|官方公告)。\*\*[ \t]*((?:\p{Extended_Pictographic}\uFE0F?[ \t]*)?)((?:(?:LINUX DO|[\w.]+)[ \t]+)?用户[ \t]+[\w.@\p{L} -]{1,30}?)([ \t]*\[)/mu, '$1**$2**$3');
        }
      }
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
        media = media.replace(/^!\[([^\]\r\n]+?)( · 原文(?:封面|配图))?\]\((\S+) "([^"\r\n]+)"\)/gm,
          (s, label, kind = '', url, title) => label === before && title === before + kind
            ? '![' + after + kind + '](' + url + ' "' + after + kind + '")' : s);
      }
      return fixed + media;
    }).join('');
  });
  const observedShare = result.some(s => /^##[^\n]*今日焦点/.test(s) && /输给[^*。\n]{1,12}的场次占/.test(s));
  return result.map(section => {
    if (!/^##[^\n]*今日摘要/.test(section)) return compactProse(section);
    // Summaries come from a separate model call. Change only a single matching
    // subject from the actual TOP, not a quote or another outlet's account.
    const top = result.find(s => /^##[^\n]*今日焦点/.test(s)) || '';
    if (/Anthropic.{0,240}几天到几周内.{0,12}隐私/.test(top)) {
      section = section.replace(/^Anthropic.*几天内.*$/gm,'Anthropic 承认隐私事件通知太慢，承诺接下来几天到几周内公布隐私原则。');
    }
    if (top.includes('手稿公开，不等于证明已经成立。')) {
      section = section.replace(/^OpenAI.*论文共\d+页.*$/gm,'OpenAI 更新了数学仓库。这批证明还有待检验，别把手稿当成定论。');
      if (/^### 1\. Grok \d+ 进入测试/m.test(top)) {
        section = section.replace(/^隐私事故和.*Dan Roberts.*$/gm,'想试 Grok 新版本？先找一道你做过的编程题，看测试能不能一次跑通。');
      }
    }
    if (top.includes('两个隐私开关，方向正好相反')) {
      section = section.replace(/^.*(?:ChatGPT|隐私|数据训练).*(?:都关|分别关|全关|一起关|同时关).*$/gm,
        '不想让 ChatGPT 新对话参与训练，关闭“为所有用户改进模型”；全局隐私控制是另一回事。');
    }
    // Summarization ran before de-duplication. Do not lead the edition with
    // a named entity that didn't survive the final edit.
    const body = result.filter(s => !/^##[^\n]*今日摘要/.test(s)).join('\n')
      .replace(/https?:\/\/[^\s)]+/g,'');
    const orphan = section.match(/\b[A-Z][a-z]{2,}(?: [A-Z][a-z]{2,})+\b/g)?.some(name => !body.includes(name));
    if (orphan && !section.includes('](')) {
      const headlines = extractNumberedDailyItems(top).filter(row => row.bodyLinks.length === 1 &&
        sources.has(row.bodyLinks[0].url) && /^[^<>\x60\[\]*\n]{9,52}$/.test(row.title))
        .map(row => row.title.replace(/([^。？！])$/, '$1。'));
      if (new Set(headlines.slice(0,3)).size === 3) return section.replace(
        /^(\x60{3}[ \t]*\r?\n)[^\x60]+?(\r?\n\x60{3})/m, (_,a,b) => a + headlines.slice(0,3).join('\n') + b);
    }

    // The summary is generated separately. When we have three independently
    // grounded takeaways, keep it in sync with the final TOP, not an earlier draft.
    const briefs = new Set();
    let demo;
    for (const block of top.split(/^### \d+\. /m).slice(1)) {
      const links = extractDailyMarkdownLinks(block);
      const url = links.length === 1 && links[0].url;
      const item = url && sources.get(url);
      const lead = item && readerLead(item,url);
      // Include a fresh demo that doesn't have a bespoke rewrite. Use a complete
      // clause found verbatim in the evidence, not an invented model takeaway.
      if (!demo && !lead && item && /^Evidence Scope: 媒体报道/m.test(item) && hasReaderDemo(summary(item))) {
        const [title] = block.split('\n');
        const fact = item.match(/^News Title: ([^，。！？：:\n]{8,48})/m)?.[1];
        const product = fact?.match(/(?:^|为\s*)([A-Za-z][\w.-]{2,}(?: [A-Za-z][\w.-]+)?)\s*(?=新增|已开放|正式上线|现已支持)/)?.[1];
        if (product && title.includes(product) && summary(item).includes(product) &&
            !/[\x60*<>\[\]]|消息称|可能|将于|或将|即将|疑似|据传|未能|取消/.test(fact)) demo = fact + '。';
      }
      if (lead?.[2] && block.startsWith(lead[0] + '\n') && lead[2].length <= 78) briefs.add(lead[2]);
      if (briefs.size === 3) break;
    }
    const lines = briefs.size === 2 && demo ? [demo, ...briefs] : [...briefs];
    if (new Set(lines).size === 3 && !section.includes('](')) {
      const compiled = section.replace(/^(\x60{3}[ \t]*\r?\n)[^\x60]+?(\r?\n\x60{3})/m,
        (_,open,close) => open + lines.join('\n') + close);
      return compiled;
    }
    const reports = [...sources].filter(([url,item]) => /^Evidence Scope: 媒体报道/m.test(item) && top.includes('](' + url + ')'));
    section = section.split('\n').map(line => {
      const match = reports.filter(([,item]) => {
        const who = item.match(/^News Title: ([A-Z][\w.-]{2,29}) /m)?.[1];
        return who && line.startsWith(who + ' ') && summary(item).includes(who);
      });
      return match.length === 1 && !mentionsResponse(match[0][1]) && !line.includes('](') ? trimSilence(line) : line;
    }).join('\n');
    if (observedShare) section = section.replace(/(输给[^*。\n]{1,12})的概率为百分之/g, '$1的场次占百分之');
    const correction = result.find(s => /^##[^\n]*今日焦点/.test(s) && s.includes('先分清查账号和读对话。'));
    if (correction) {
      const name = correction.match(/先分清查账号和读对话。\*\* (@\w+)/)?.[1];
      if (name) section = section.split('\n').map(line =>
        line.includes(name.slice(1)) && /重新登[录入]|重登/.test(line)
          ? name + ' 说，小范围测试已经停止，测试没有读取聊天内容。' : line).join('\n');
    }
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
// A model sometimes turns a version in an article slug (e.g. 6-2) into 6.2.
// Match only one known path on the same host. Never guess a URL or change a media link.
function restoreVersionSlugs(markdown, items) {
  const urls = new Set(items.map(sourceUrl).filter(Boolean));
  const pathKey = url => url.replace(/(?<=\d)\.(?=\d)/g,'-');
  const paths = [...urls].filter(url => /^https:\/\/[\w.-]+\/[\w./-]+$/.test(url));
  for (const link of dailyInlineLinkRanges(markdown).reverse()) {
    if (link.image || urls.has(link.url) || !/^https:\/\/[\w.-]+\/[\w./-]*\d\.\d[\w./-]*$/.test(link.url)) continue;
    const candidates = paths.filter(url => url.split('/')[2] === link.url.split('/')[2] && pathKey(url) === pathKey(link.url));
    if (candidates.length !== 1) continue;
    const token = markdown.slice(link.start,link.end);
    const index = token.lastIndexOf(link.url);
    if (index > 0) markdown = markdown.slice(0,link.start+index) + candidates[0] + markdown.slice(link.start+index+link.url.length);
  }
  return markdown;
}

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
  const evidenceItems = [...socialSectionItems, ...pool, ...reserved];
  markdown = restoreVersionSlugs(markdown, evidenceItems);
  const sources = new Map(evidenceItems.map(item => [key(sourceUrl(item)), item]));
  const used = new Set(extractDailyMarkdownLinks(markdown).map(link => key(link.url)));
  const sections = markdown.split(/(?=^##[ \t])/m).map(section => {
    if (/^##[^\n]*今日焦点/.test(section)) return alignLeadOrder(restoreTopCitations(section, pool, used), topCandidateItems);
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
    const copy = readerLead(source, story.bodyLinks[0].url);
    if (copy && /^### /.test(fixed)) {
      const prose = fixed.split(/\r?\n(?=!\[|<video|<img|---)/,1)[0].trimEnd();
      fixed = '### ' + story.number + '. ' + copy.slice(0,2).join('\n\n') + fixed.slice(prose.length);
    }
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
