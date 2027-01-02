import { extractDailyMarkdownLinks } from "./dailyMarkdownItems.js";
import { getDailyPublisherKey, isSameDailyPromptEventTitle } from "./dailyPromptSelection.js";
import { dailySocialContentFingerprint } from "./dailyEditorialSignals.js";

export const DAILY_FUN_WRITING_GUIDANCE = [
  "正文建议 80-120 个可见字符，按 Hook -> What -> Punchline 写：先让读者看见具体动作，交代反常结果，最后顺着同一个物件或动作轻轻一抖，不解释笑点。来源链接文字用 8-18 字的短语，不把整句实测结果塞进链接。",
  "像午饭时给同事讲件小事。标题留个悬念，别先把结局说完。开头写人想省哪一步、手上正忙什么；中间让事情拐个弯；末句用一句短话接回开头，最好最后几个字才露出反差。别用‘没想到的是’报幕，也别劝人去试。",
  "只留支撑反差的两三个真实细节；用已发生的动作和实测结果讲故事，不追加评级推算、理论性能或假想人物对决，再花半段解释限制。把技术名词换成读者能看懂的话，不把实验摘要搬进趣闻。",
  "示范只学叙述，不挪用事实或每天套同一句结尾：一台老电脑，内存才 64 MB。给它装上适配的新棋引擎，对面那台新电脑还用老引擎。下了 100 局，老电脑赢了 78 局。这下换电脑的申请，得重写了。",
  "笑点来自真实事情的错位，可以用明确的调侃或比喻，不编造人物对白、心理或实际胜负。没有使用的推算结论不必展开；用到估计、外推、传闻时保留相应边界。",
  "只写素材中实际发生的细节，不补风扇声、表情、房间摆设等未经记录的现场，不把猜测写成经历。",
  "正文用 `**...**` 标出 2-4 个产品名、真实动作、关键数字或反常结果；每处 2-12 个字符，不能整句加粗。",
].join("\n");

function normalizeCandidateText(item) {
  return String(item || "").trim();
}

function normalizeCandidateUrl(url) {
  if (!url) return "";

  try {
    const parsed = new URL(String(url).trim());
    parsed.hash = "";
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    if (parsed.hostname === "twitter.com") parsed.hostname = "x.com";
    if (parsed.hostname === "x.com" && /\/status\/\d+/.test(parsed.pathname)) parsed.search = "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return parsed.href.toLowerCase();
  } catch {
    return String(url).trim().toLowerCase().replace(/\/+$/, "");
  }
}

function getCandidateUrl(item) {
  return String(item || "").match(/^(?:Url|URL):\s*(https?:\/\/\S+)/im)?.[1]?.trim() || "";
}

function storyIdentity(text) {
  const url = getCandidateUrl(text);
  const title = text.match(/^(?:News Title|Title):[ \t]*(.+)$/im)?.[1];
  const plainText = text.match(/^Content(?: Summary)?:[ \t]*(.+)$/im)?.[1];
  return { title, fingerprint: dailySocialContentFingerprint({ url, plainText }) };
}

export function selectStandaloneDailyFunCandidates(
  publishedDailyMarkdown = "",
  dailyFunContentItems = [],
  limit = 5,
  primaryItems = [],
) {
  const links = extractDailyMarkdownLinks(publishedDailyMarkdown);
  const publishedSourceUrls = new Set(links.map(link => normalizeCandidateUrl(link.url)));
  // Jike permalinks carry only a post ID. Compare the actual feed bylines;
  // when either side has no reliable byline keep the old conservative rule.
  const byline = new Map();
  for (const item of [...(primaryItems || []), ...(dailyFunContentItems || [])]) {
    const url = normalizeCandidateUrl(getCandidateUrl(item));
    if (!url.startsWith("https://okjike.com/originalposts/")) continue;
    const authors = item?.match?.(/^socialMedia Post by ([^\r\n]+)$/im)?.[1]?.trim();
    if (authors && !/^(?:unknown|匿名|未知)$/i.test(authors)) byline.set(url, getDailyPublisherKey({url, authors}));
  }
  const publishedAuthors = new Set([...publishedSourceUrls].map(url => byline.get(url) || getDailyPublisherKey({url})));
  // Compare the original stories behind published links as well as rewritten headings.
  // A model release and a user's experiment can share a model name, not an event.
  const publishedStories = [...(primaryItems || []), ...(dailyFunContentItems || [])]
    .filter(item => publishedSourceUrls.has(normalizeCandidateUrl(getCandidateUrl(item))))
    .map(storyIdentity);
  const headings = [...publishedDailyMarkdown.matchAll(/^###\s+(?:\d+\.\s*)?(.+)$/gm)].map(m => m[1]);
  const seen = new Set();
  const candidates = [];

  for (const item of dailyFunContentItems || []) {
    const normalized = normalizeCandidateText(item);
    const candidateUrl = normalizeCandidateUrl(getCandidateUrl(normalized));
    if (
      !candidateUrl || seen.has(candidateUrl) ||
      publishedSourceUrls.has(candidateUrl) ||
      publishedAuthors.has(getDailyPublisherKey({ url: candidateUrl })) ||
      (byline.has(candidateUrl) ? publishedAuthors.has(byline.get(candidateUrl)) :
        candidateUrl.startsWith("https://okjike.com/") && [...publishedAuthors].some(k => k.startsWith("okjike.com/")))
    ) continue;

    const { title, fingerprint } = storyIdentity(normalized);
    if (headings.some(heading => isSameDailyPromptEventTitle(title, heading)) ||
        publishedStories.some(story => (fingerprint && fingerprint === story.fingerprint) ||
          isSameDailyPromptEventTitle(title, story.title))) continue;

    seen.add(candidateUrl);
    candidates.push(normalized);
    if (candidates.length >= limit) break;
  }

  return candidates;
}

// When an author already supplied both the setup and a punchline, quote the
// contrast instead of asking a second writer to invent a scene or dialogue.
export function quotedDailyFun(candidates) {
  for (const item of candidates) {
    const url = getCandidateUrl(item);
    // A first-person before/after can supply its own punchline. Require the
    // explicit contrast and result, not just a mention of gaming or tokens.
    const account = item.match(/^Content Summary: (.+)$/m)?.[1] || '';
    const episodes = account.match(/(?:完整的?|看完了?)(\d{1,3})集电视剧/)?.[1];
    const setup = account.match(/(?:以前|之前).{0,45}(?:恨不得|总是)?(电脑后台开着[A-Za-z ]{2,16}，前台开着电视剧，平板玩着[\p{L}]{1,8}，手机开着[\p{L}]{1,8})/u);
    if (/^https:\/\/linux\.do\/t\/topic\/\d+\/?$/.test(url) && episodes && setup &&
        /不再为了.{0,12}(?:消耗|用完).{0,6}(?:token|额度)/i.test(account)) {
      return '## **😄 AI趣闻**\n\n### 到底是谁在多线程？\n\n' +
        '一位网友说，以前恨不得“' + setup[1] + '”。' +
        '后来他[不再为了用完额度硬找活](' + url + ')。这回终于能从头到尾跑完一个**长任务**。' +
        '🍿 不是代码，是**一部 ' + episodes + ' 集的电视剧**。';
    }
    if (!/^https:\/\/m\.okjike\.com\/originalPosts\/[a-z0-9]+$/i.test(url)) continue;
    const author = item.match(/^socialMedia Post by ([\p{L}\d_]{2,26})$/mu)?.[1];
    const story = item.match(/^Content: (.+)$/m)?.[1] || "";
    const project = story.match(/制作「([\p{L}\d ._-]{2,28})」/u)?.[1];
    const contrast = story.match(/(?:^|。)\s*(AI [^，。\n]{2,15}到(?:了)?\s*\d{1,2}\s*分)，但([^。\n]{4,38}像[^。\n]{2,20})。/u);
    if (!author || !project || !contrast || !/[\u4e00-\u9fff]/.test(project) ||
        !/^[\p{L}\d ，、]+$/u.test(contrast[0].trim().replace(/^。|。$/g, ""))) continue;
    const flat = /建模|楼房|楼宇|大楼/.test(contrast[2]) && /面片|纸片/.test(contrast[2]);
    const headline = flat ? "AI 盖的楼，换个角度就露馅了" : "AI 交卷了，先别急着打分";
    return "## **😄 AI趣闻**\n\n### " + headline + "\n\n" +
      author + " 在[「" + project + "」的制作记录](" + url + ")里晒出了自己的评分。" +
      "“**" + contrast[1] + "**，但" + contrast[2] + "。”" +
      (flat ? " 🏙️ 从天上看是精装房，从侧面看只剩一张户型图。" : " 📝");
  }
  return "";
}

export function buildStandaloneDailyFunPromptInput(dateStr, candidateItems = []) {
  const candidates = (candidateItems || []).map(normalizeCandidateText).filter(Boolean);
  if (candidates.length === 0) return "";

  return [
    `你只负责为 ${dateStr} 的 AI日报生成一个栏目：\`## **😄 AI趣闻**\`。`,
    "这是一次独立生成，不要输出日报其它栏目，不要输出解释。",
    "只选一件人做了什么、结果哪里出乎意料的小事。优先当事人的自嘲、笨办法或意外收获，不选发布通稿和跑分。标题要二次创作并使用纯文本，不能照搬来源标题，也不能加入链接；原始来源链接必须放在正文的真实细节附近。",
    "链接文字必须是句子里自然成立的事实短语，说明这个原帖具体展示了什么；不要只写‘实测推文’‘原帖’‘来源’或‘详情’。",
    DAILY_FUN_WRITING_GUIDANCE,
    "语境要像 2026 年中文互联网，面向 90 后、00 后 AI 爱好者和程序员；可以借鉴马三立相声的铺垫、错位和冷面包袱结构，但不要模仿口音、台词或固定段子。",
    "不要编造来源没有的事实，不要写成行业分析，不要写“这说明了”“值得关注”“未来可期”。",
    "如果所有候选都写不出完整、有来源链接的趣闻，就输出空字符串，不要解释。",
    "",
    "输出格式必须是：",
    "## **😄 AI趣闻**",
    "",
    "### 二次创作短标题",
    "正文中用 [能说明来源内容的核心短句](原始URL) 自然承接真实细节...",
    "",
    "候选素材：",
    candidates
      .map((item, index) => [`候选 ${index + 1}:`, item].join("\n"))
      .join("\n\n------\n\n"),
    "",
    "交稿前默读一遍：正文约 90 字，三四句短话。数字只在好笑时留一个，加粗两处。把候选 Url 藏在前半段的动作里；末句只留包袱，不放链接。调侃可以用‘要是我’，不能把想象写成亲历、实测或真实用户的结果。标题和铺垫要是抢先说破，删掉那半句再交稿。",
  ].join("\n");
}

export function normalizeStandaloneDailyFunSection(markdown, candidates) {
  const content = String(markdown || "").trim();
  if (!content) return "";

  const sectionMatch = content.match(
    /^##\s*\*\*.*(?:😄|😆|AI\s*趣闻|趣闻).*\*\*[\s\S]*?(?=\n##\s+|(?![\s\S]))/im,
  );
  let section = sectionMatch?.[0]?.trim() || "";

  if (!section && /^###\s+[^\r\n]+/im.test(content)) {
    section = `## **😄 AI趣闻**\n\n${content}`;
  }

  if (!section) return "";

  if (candidates) {
    const links = extractDailyMarkdownLinks(section);
    if (links.length !== 1) return "";
    const source = candidates.find(item => normalizeCandidateUrl(getCandidateUrl(item)) === normalizeCandidateUrl(links[0].url));
    if (!source) return "";
    // A capability demo without a participant is a hypothetical, not a user testimonial.
    if (/(?:可以|支持|也能|能够)[^。\n]{0,30}(?:上传|输入|录制|生成)/.test(source) &&
        !/有人|实测|亲测|(?:用户|我|他|她)(?:把|用|试|上传|分享|反馈)/.test(source)) {
      section = section.replace(/^(\*{0,2})(?:有人|(?:有个|有位|一位|一个)(?:用户|程序员|开发者|网友))(?=[^\n]{0,100}(?:上传|输入|录制|生成))/m,
        '想象一下，$1你');
      if (/^想象一下，/m.test(section)) {
        section = section.replace(/，上传(?:进|到|给)\s*(?=\[[^\]\n]{1,24}(?:能把|可以|支持))/, '。');
      }
    }
  }

  const sourceLinks = [...section.matchAll(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g)]
    .filter((match) => match.index == null || section[match.index - 1] !== "!");
  if (sourceLinks.length === 0) return "";

  return section.replace(/\n{3,}/g, "\n\n").trim();
}

export function insertDailyFunSection(markdown, funSection) {
  const content = String(markdown || "").trimEnd();
  const section = normalizeStandaloneDailyFunSection(funSection);
  if (!content || !section) return content;

  if (/^##\s*\*\*.*(?:😄|😆|AI\s*趣闻|趣闻).*\*\*/im.test(content)) {
    return content;
  }

  const insertBeforePatterns = [
    /\n##\s*\*\*.*(?:🔮|AI\s*趋势预测|趋势预测).*\*\*/im,
    /\n##\s*\*\*.*(?:❓|相关问题).*\*\*/im,
    /\n##\s+.*(?:相关问题).*/im,
  ];

  for (const pattern of insertBeforePatterns) {
    const match = content.match(pattern);
    if (match && match.index != null) {
      return [
        content.slice(0, match.index).trimEnd(),
        "",
        section,
        "",
        content.slice(match.index).trimStart(),
      ].join("\n");
    }
  }

  return `${content}\n\n${section}`;
}
