import {
  DAILY_OPEN_SOURCE_MIN,
  DAILY_OPEN_SOURCE_TARGET,
  DAILY_SOCIAL_MIN,
  DAILY_SOCIAL_TARGET,
  DAILY_TOP_TARGET,
} from "./dailyContentRules.js";
import { hasReaderDemo, isMajorDailyProductUpdate, promptItemEditorialData } from './dailyEditorialSignals.js';
import { isDailySourceUrl } from './dailyMarkdownItems.js';
import { productEventKey } from './dailyProductSignals.js';

function isDailyWelfarePromptItem(item) {
  const text = String(item || "");
  return /Placement Hint:\s*This is a welfare\/freebie item/i.test(text);
}

function isDailyLowEvidenceWorkflowPromptItem(item) {
  const text = String(item || "");
  return /Placement Hint:\s*This is a low-evidence AI workflow pitch/i.test(text);
}

function isDailyWatchOnlyPromptItem(item) {
  return false;
}

function isDailyPromptHiddenItem(item) {
  return isDailyWelfarePromptItem(item) || isDailyLowEvidenceWorkflowPromptItem(item);
}

function classifyDailyPromptItem(item) {
  const text = String(item || "");
  if (/^Project Name:/m.test(text)) return "project";
  if (/^socialMedia Post/m.test(text)) return "socialMedia";
  if (/^Papers Title:/m.test(text)) return "paper";
  if (/^News Title:/m.test(text)) return "news";
  return "other";
}

function getDailyPromptHeadline(item) {
  const raw = String(item || "");
  return raw.match(/^(?:News Title|Title|Project Name|Papers Title):\s*(.+)$/im)?.[1]
    || raw.match(/^Content:\s*(.+)$/im)?.[1]?.slice(0, 160)
    || (raw.includes("\n") ? "" : raw);
}

function getDailyModelReleaseEventKey(item) {
  const headline = getDailyPromptHeadline(item).normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212]/g, "-").toLowerCase();
  if (/政策|条款|漏洞|故障|下线|停用|封禁|限额|配额|enterprise policy|security policy|outage/i.test(headline)) return "";

  const gpt = headline.match(/\bgpt[\s-]*(\d+(?:\.\d+)?)[\s-]*(sol|luna|astra)\b/i);
  const opus = headline.match(/\b(?:claude[\s-]*)?opus[\s-]*(\d+(?:\.\d+)?)\b/i);
  const gemini = headline.match(/\bgemini[\s-]*(\d+(?:\.\d+)?)[\s-]*(pro|flash|ultra|lite)\b/i);
  if ([gpt, opus, gemini].filter(Boolean).length !== 1) return "";

  if (gpt) {
    const variant = /\b(?:sol|luna)\s*(?:and|&|与|和|及|、|,|\+|\/)\s*(?:luna|sol)\b/i.test(headline)
      || /\bgpt[\s-]*\d+(?:\.\d+)?[\s-]*luna\b/i.test(headline) && /\bgpt[\s-]*\d+(?:\.\d+)?[\s-]*sol\b/i.test(headline)
      ? "sol-luna"
      : gpt[2].toLowerCase();
    return `model-release:openai:gpt-${gpt[1]}-${variant}`;
  }
  if (opus) return `model-release:anthropic:opus-${opus[1]}`;
  return `model-release:google:gemini-${gemini[1]}-${gemini[2].toLowerCase()}`;
}

export function isOfficialDailyModelLaunch(item) {
  const raw = String(item || "");
  const eventKey = getDailyModelReleaseEventKey(raw);
  const headline = getDailyPromptHeadline(raw);
  if (!eventKey || !/(?:发布|推出|上线|正式开放|可用|available|launch|release|introduc|announc)/i.test(headline)) return false;

  const url = raw.match(/^Url:\s*(https?:\/\/\S+)/im)?.[1];
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const account = parsed.pathname.split("/")[1]?.toLowerCase();
    if (eventKey.includes(":openai:")) {
      return host === "openai.com" || host === "developers.openai.com"
        || (host === "x.com" && account === "openai");
    }
    if (eventKey.includes(":anthropic:")) {
      return host === "anthropic.com" || host === "docs.anthropic.com"
        || (host === "x.com" && account === "anthropicai");
    }
    return ["blog.google", "deepmind.google", "ai.google.dev", "developers.googleblog.com"].includes(host)
      || (host === "x.com" && ["googleai", "googledeepmind"].includes(account));
  } catch {
    return false;
  }
}

export function isFirstPartyDailyModelLaunch(item) {
  const raw = String(item || "");
  if (!getDailyModelReleaseEventKey(raw).startsWith("model-release:openai:")) return false;
  const url = raw.match(/^Url:\s*(https?:\/\/\S+)/im)?.[1];
  if (!url || !/^https?:\/\/(?:www\.)?x\.com\/sama\/status\/\d+/i.test(url)) return false;
  return /\bOpenAI:\s*(?:Please welcome|Introducing|Announcing)\b/i.test(raw);
}

function isPriorityDailyModelLaunch(item) {
  return /^Evidence Scope: (?:产品团队原文|只写原帖明说|服务状态原文|当事人回应|媒体榜单)/m.test(item) || isOfficialDailyModelLaunch(item) || isFirstPartyDailyModelLaunch(item)
    || isMajorDailyProductUpdate(promptItemEditorialData(item));
}

function allocateDailyPromptItems(items = []) {
  let projectCount = 0;
  const primaryItems = (items || []).filter((item) => {
    if (!item) return false;
    if (classifyDailyPromptItem(item) !== "project") return true;
    return projectCount++ < DAILY_OPEN_SOURCE_TARGET;
  });
  const buckets = {
    project: primaryItems.filter((item) => classifyDailyPromptItem(item) === "project"),
    socialMedia: primaryItems.filter((item) => classifyDailyPromptItem(item) === "socialMedia"),
    paper: primaryItems.filter((item) => classifyDailyPromptItem(item) === "paper"),
    news: primaryItems.filter((item) => classifyDailyPromptItem(item) === "news"),
  };
  const reservableSocialItems = buckets.socialMedia.filter((item) => !isPriorityDailyModelLaunch(item));
  const reservableNewsItems = buckets.news.filter((item) => !isPriorityDailyModelLaunch(item));
  const forcedProjectReserveCount = buckets.project.length;
  let reserveBudget = Math.max(
    0,
    primaryItems.length - DAILY_TOP_TARGET - forcedProjectReserveCount
  );
  const reserveCounts = {
    project: forcedProjectReserveCount,
    socialMedia: 0,
    paper: 0,
    news: 0,
  };
  const reserveOne = (sourceType, limit) => {
    const reservableCount = sourceType === "socialMedia" ? reservableSocialItems.length
      : sourceType === "news" ? reservableNewsItems.length : buckets[sourceType].length;
    if (reserveBudget <= 0 || reserveCounts[sourceType] >= Math.min(reservableCount, limit)) {
      return;
    }
    reserveCounts[sourceType] += 1;
    reserveBudget -= 1;
  };

  // First create distinct sections, then use any remaining surplus to make them richer.
  reserveOne("project", DAILY_OPEN_SOURCE_MIN);
  reserveOne("socialMedia", DAILY_SOCIAL_MIN);
  if (buckets.paper.length > 0) {
    reserveOne("paper", 1);
  } else {
    reserveOne("news", 2);
  }
  reserveOne("project", DAILY_OPEN_SOURCE_MIN);
  // A runnable demo belongs ahead of a question-only news post. Keep a
  // second social slot whenever it doesn't demote that demo.
  if (!/^Evidence Scope: 操作演示/m.test(reservableSocialItems.at(-2) || '')) reserveOne("socialMedia", DAILY_SOCIAL_MIN);
  reserveOne("news", 2);

  const reserved = {
    project: reserveCounts.project >= buckets.project.length
      ? buckets.project
      : buckets.project.slice(1, reserveCounts.project + 1),
    // When both sections can be filled, don't reserve every top-ranked post
    // and then send only lower-ranked posts to the front page.
    socialMedia: reserveCounts.socialMedia > 0 ? reservableSocialItems.slice(-reserveCounts.socialMedia) : [],
    paper: buckets.paper.slice(0, reserveCounts.paper),
    news: reserveCounts.news > 0 ? reservableNewsItems.slice(-reserveCounts.news) : [],
  };
  const reservedItems = new Set(Object.values(reserved).flat());

  return {
    topItems: primaryItems.filter((item) => !reservedItems.has(item)),
    reserved,
    counts: {
      project: buckets.project.length,
      socialMedia: buckets.socialMedia.length,
      paper: buckets.paper.length,
      news: buckets.news.length,
    },
  };
}

function getDailyPromptItemUrl(item) {
  const url = String(item || "").match(/^Url:[ \t]*(.*)$/im)?.[1]?.trim() || "";
  return isDailySourceUrl(url) ? url.toLowerCase() : "";
}

function dedupeDailyPromptItemsByUrl(items = []) {
  const seenUrls = new Set();
  const seenEventKeys = new Set();
  const officialEvents = new Set(
    (items || []).filter(isOfficialDailyModelLaunch).map(getDailyPromptItemEventKey).filter(Boolean)
  );
  const firstPartyEvents = new Set(
    (items || []).filter(isFirstPartyDailyModelLaunch).map(getDailyPromptItemEventKey).filter(Boolean)
  );

  return (items || []).filter((item) => {
    const normalizedItem = String(item || "").trim();
    if (!normalizedItem) return false;

    const eventKey = getDailyPromptItemEventKey(normalizedItem);
    if (eventKey && officialEvents.has(eventKey) && !isOfficialDailyModelLaunch(normalizedItem)) return false;
    if (eventKey && firstPartyEvents.has(eventKey) &&
      !isOfficialDailyModelLaunch(normalizedItem) && !isFirstPartyDailyModelLaunch(normalizedItem)) return false;
    if (eventKey && seenEventKeys.has(eventKey)) return false;

    const url = getDailyPromptItemUrl(normalizedItem);
    if (!url || seenUrls.has(url)) return false;
    seenUrls.add(url);
    if (eventKey) seenEventKeys.add(eventKey);
    return true;
  });
}

function getDailySocialFingerprint(item) {
  const content = String(item || "").match(/^Content:\s*(.+)$/im)?.[1] || "";
  return content
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "")
    .slice(0, 120);
}

function getDailyPromptItemFingerprint(item) {
  const text = String(item || "");
  const title = text.match(/^(?:Project Name|News Title|Papers Title|Title):\s*(.+)$/im)?.[1]
    || text.match(/^Content:\s*(.+)$/im)?.[1]
    || "";
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "")
    .slice(0, 120);
}

export function getDailyPromptItemEventKey(item) {
  const raw = String(item || "");
  const text = raw.toLowerCase();
  const modelEventKey = getDailyModelReleaseEventKey(raw);
  if (modelEventKey) return modelEventKey;
  const product = productEventKey(raw.split('\nEvidence Scope:')[0]);
  if (product) return product;
  // The same named launch is often posted by several accounts with different headlines.
  const launch = getDailyPromptHeadline(raw).normalize('NFKC').match(
    /\b(OpenAI|Anthropic|Google|Microsoft|DeepSeek)\s*(?:刚刚|正式)?(?:推出|发布|上线|开放|introduces?\s+|launches?\s+)[\u4e00-\u9fff\s「“"：:]{0,14}([a-z][a-z0-9-]{3,})(?:\s+(\d+(?:\.\d+)*))?/i
  );
  if (launch && !/^(?:chatgpt|claude|gemini|codex|copilot|model|models|agent|agents|gpt|google|openai|deepseek|api|new|update)$/i.test(launch[2])) {
    return ['product-launch', launch[1], launch[2], launch[3] || ''].join(':').toLowerCase();
  }
  if (/\bjev\b/i.test(text)) return "jev-model-launch";
  if (/claude\s+code/i.test(text) && /projects?\b/i.test(text)) return "claude-code-projects";
  if (
    /chatgpt/i.test(text) &&
    /github/i.test(text) &&
    /(?:\bpr\b|pull\s+request|提交|代码|仓库)/i.test(text)
  ) {
    return "chatgpt-github-pr";
  }
  if (
    /(小米|xiaomi|玄戒)/i.test(text) &&
    /(q2|二季度|季度|财报|营收|净利润|出货量|aiot|汽车业务)/i.test(text)
  ) {
    return "xiaomi-quarterly-results";
  }
  return "";
}

function selectSupplementalDailySocialItems(
  selectedContentItems,
  candidates,
  reservedSocialItems
) {
  const needed = Math.max(0, DAILY_SOCIAL_TARGET - reservedSocialItems.length);
  if (needed === 0) return [];

  const selectedKeys = new Set(
    (selectedContentItems || []).map((item) => String(item).trim()).filter(Boolean)
  );
  const seenUrls = new Set(reservedSocialItems.map(getDailyPromptItemUrl).filter(Boolean));
  const seenFingerprints = new Set(
    reservedSocialItems.map(getDailySocialFingerprint).filter(Boolean)
  );
  const seenEventKeys = new Set(
    [...(selectedContentItems || []), ...reservedSocialItems]
      .map(getDailyPromptItemEventKey)
      .filter(Boolean)
  );
  const supplementalItems = [];

  for (const item of candidates) {
    const normalizedItem = String(item || "").trim();
    if (!normalizedItem || selectedKeys.has(normalizedItem) || isDailyPromptHiddenItem(normalizedItem)) continue;
    if (classifyDailyPromptItem(normalizedItem) !== "socialMedia") continue;

    const url = getDailyPromptItemUrl(normalizedItem);
    const fingerprint = getDailySocialFingerprint(normalizedItem);
    const eventKey = getDailyPromptItemEventKey(normalizedItem);
    if (
      !url || seenUrls.has(url) ||
      (fingerprint && seenFingerprints.has(fingerprint)) ||
      (eventKey && seenEventKeys.has(eventKey))
    ) continue;

    supplementalItems.push(normalizedItem);
    seenUrls.add(url);
    if (fingerprint) seenFingerprints.add(fingerprint);
    if (eventKey) seenEventKeys.add(eventKey);
    if (supplementalItems.length >= needed) break;
  }

  return supplementalItems;
}

function selectSupplementalDailyTopBackupItems(
  selectedContentItems,
  dailyFunContentItems,
  supplementalSocialItems,
  topItemCount,
  limit = 5
) {
  if (topItemCount <= 0 || limit <= 0) return [];

  const excludedItems = new Set(
    [...(selectedContentItems || []), ...(supplementalSocialItems || [])]
      .map((item) => String(item || "").trim())
      .filter(Boolean)
  );
  // A supplemental social story already owns its event, even if another
  // account posted a different URL that could otherwise be a TOP backup.
  const seenUrls = new Set([...excludedItems].map(getDailyPromptItemUrl).filter(Boolean));
  const seenFingerprints = new Set(
    [...excludedItems].map(getDailyPromptItemFingerprint).filter(Boolean)
  );
  const seenEventKeys = new Set(
    [...excludedItems].map(getDailyPromptItemEventKey).filter(Boolean)
  );
  const backupItems = [];

  const funBackupItems = topItemCount >= DAILY_TOP_TARGET
    ? (dailyFunContentItems || []).slice(1)
    : [...(dailyFunContentItems || []).slice(1), (dailyFunContentItems || [])[0]];
  for (const item of funBackupItems) {
    const normalizedItem = String(item || "").trim();
    if (!normalizedItem || excludedItems.has(normalizedItem) || isDailyPromptHiddenItem(normalizedItem)) continue;
    if (classifyDailyPromptItem(normalizedItem) === "project") continue;

    const url = getDailyPromptItemUrl(normalizedItem);
    const fingerprint = getDailyPromptItemFingerprint(normalizedItem);
    const eventKey = getDailyPromptItemEventKey(normalizedItem);
    if (
      !url || seenUrls.has(url) ||
      (fingerprint && seenFingerprints.has(fingerprint)) ||
      (eventKey && seenEventKeys.has(eventKey))
    ) continue;

    backupItems.push(normalizedItem);
    seenUrls.add(url);
    if (fingerprint) seenFingerprints.add(fingerprint);
    if (eventKey) seenEventKeys.add(eventKey);
    if (backupItems.length >= limit + 1) break;
  }

  const neededForTop = Math.max(0, DAILY_TOP_TARGET - topItemCount);
  // With a full TOP the first fun candidate was already set aside by slice(1).
  const selectableCount = backupItems.length === neededForTop || (neededForTop === 0 && backupItems.length === 1)
    ? backupItems.length
    : Math.max(0, backupItems.length - 1);
  return backupItems.slice(0, Math.min(limit, selectableCount));
}

export function getDailyPromptAllocationStats(selectedContentItems = [], dailyFunContentItems = []) {
  const { allocation, socialSectionItems, topCandidateItems } = getDailyPromptPlan(selectedContentItems, dailyFunContentItems);
  return {
    topItems: topCandidateItems.length,
    reservedProjectItems: allocation.reserved.project.length,
    reservedSocialItems: socialSectionItems.length,
    reservedPaperItems: allocation.reserved.paper.length,
    reservedNewsItems: allocation.reserved.news.length,
  };
}

export function countDailyTopEligiblePromptItems(selectedContentItems = [], dailyFunContentItems = []) {
  return getDailyPromptAllocationStats(selectedContentItems, dailyFunContentItems).topItems;
}

export function getDailyPromptPlan(selectedContentItems = [], dailyFunContentItems = []) {
  const allSelectedItems = dedupeDailyPromptItemsByUrl(selectedContentItems);
  const allPrimaryItems = allSelectedItems.filter((item) => !isDailyPromptHiddenItem(item));
  const watchOnlyItems = allPrimaryItems.filter((item) => isDailyWatchOnlyPromptItem(item));
  const primaryItems = allPrimaryItems.filter((item) => !isDailyWatchOnlyPromptItem(item));
  const allocation = allocateDailyPromptItems(primaryItems);
  const supplementalSocialItems = selectSupplementalDailySocialItems(
    allSelectedItems,
    (dailyFunContentItems || []).slice(1),
    allocation.reserved.socialMedia
  );
  const supplementalTopBackupItems = selectSupplementalDailyTopBackupItems(
    allSelectedItems,
    dailyFunContentItems,
    supplementalSocialItems,
    allocation.topItems.length
  );
  const socialSectionItems = [...allocation.reserved.socialMedia, ...supplementalSocialItems];
  const requiredTopBackupItems = Math.max(0, DAILY_TOP_TARGET - allocation.topItems.length);
  const promotedTopBackupItems = supplementalTopBackupItems.slice(0, requiredTopBackupItems);
  const replacementTopBackupItems = supplementalTopBackupItems.slice(promotedTopBackupItems.length);
  const topCandidateItems = [...allocation.topItems, ...promotedTopBackupItems]
    .slice(0, DAILY_TOP_TARGET);
  const overflowTopBackupItems = allocation.topItems.slice(DAILY_TOP_TARGET);
  const dedupeReplacementItems = [
    ...overflowTopBackupItems,
    ...replacementTopBackupItems,
  ];
  return { allocation, socialSectionItems, topCandidateItems, dedupeReplacementItems, promotedTopBackupItems, watchOnlyItems };
}

export function buildDailyGenerationPromptInput(selectedContentItems = [], dailyFunContentItems = [], authorPosts = []) {
  const { allocation, socialSectionItems, topCandidateItems, dedupeReplacementItems, promotedTopBackupItems, watchOnlyItems } =
    getDailyPromptPlan(selectedContentItems, dailyFunContentItems);
  // Fill spare social slots only after TOP, its backups and the fun pool have been allocated.
  const extra = authorPosts.length ? selectSupplementalDailySocialItems(
    [...selectedContentItems, ...dailyFunContentItems], authorPosts, socialSectionItems
  ) : [];
  socialSectionItems.push(...extra);
  const { project: projectCount, socialMedia: socialCount, paper: paperCount, news: newsCount } = allocation.counts;
  const openSourceReserve = allocation.reserved.project.length;
  const socialReserve = socialSectionItems.length;
  const socialTopLimit = Math.min(DAILY_TOP_TARGET, [...topCandidateItems, ...dedupeReplacementItems]
    .filter(item => classifyDailyPromptItem(item) === "socialMedia").length);
  const sectionBudget = [
    "【栏目候选预算】",
    `本次主素材共有：新闻 ${newsCount} 条、GitHub 当日日榜项目 ${projectCount} 个、社媒原帖 ${socialCount} 条、论文 ${paperCount} 篇。`,
    `已经为开源 TOP 项目单独预留 ${openSourceReserve} 个 GitHub 候选；它们只准写入后面的开源专用区。`,
    `已经为社媒精选单独预留 ${socialReserve} 条社媒候选；今日焦点最多使用 ${socialTopLimit} 条社媒。`,
    `已从补位池提取 ${promotedTopBackupItems.length} 条，与原主候选组成 ${topCandidateItems.length} 条明确 TOP 候选；优先使用，每条只生成一次。`,
    `另有 ${dedupeReplacementItems.length} 条替换素材，用于替换重复、仅有标题或不足以写成新闻的候选。`,
    `另为产品/行业栏目预留 ${allocation.reserved.news.length} 条新闻，为前沿研究预留 ${allocation.reserved.paper.length} 篇论文；专用区素材不得提前写进今日焦点。`,
    `在完成以上预留后，再从剩余候选中写满今日焦点 TOP ${DAILY_TOP_TARGET}；不得重复使用同一事件。`,
    `TOP 候选已经过程序化 AI 相关性筛选；如果其中仍有明显泛生活内容，只能用去重替换素材替换。明确 TOP 候选达到 ${DAILY_TOP_TARGET} 条时必须逐条写满 ${DAILY_TOP_TARGET} 条，不得凭主观判断自行减为 6-9 条；只有明确候选确实不足时才按实际数量输出，且不得挪用专用区素材凑数。`,
    "候选编号、筛选数量、淘汰原因和补位过程只用于内部选择，绝不能写进最终正文。TOP 按下面给出的候选顺序写，不要把尾部的个人体验或小工具提升为第一条；替换素材放在被替换的位置。",
    "十条都要给读者一处具体收获，不要前三条讲怎么用、后七条念通稿。用原文的场景当开头，别让‘这是一条…’‘不是官方…’抢走首句。头三条各讲一个可核细节。个例和未确认的范围就近交代一次。建议不能写成原作者实测；材料不够就换去重备用，不虚构步骤、资格、界面或趋势。",
    "论坛个人遭遇只能写成个例，标题和加粗句也要标明是用户反馈。用户转述‘官方允许’不等于官方规格，时长不是帧数。拒答或风控不是购机、购号理由，不放进相关问题。",
    "每条焦点正文必须把该候选的 Url 字段原样写进 [关键事实](原始地址)。先写这句链接，再补说明；末尾几条和社媒候选也一样。逐条核对，不复用其他条目的地址。摘要内提及的仓库、引用帖、图片不能代替该字段；换素材时正文和链接一起换。",
    ...(topCandidateItems.some(item => item.includes("Evidence Scope:")) ? [
      "开场挑最会改变读者今天做法的事实。用具体反差带出原因，再给能照做的一步：服务恢复了还有什么要检查？榜首换个任务还领先吗？只有材料能回答才写，不照抄问句，不发明体验。",
      "来自不同语种的候选按同一标准写。不要因英文材料而改用其他栏目里的中文转述。先说谁能做什么，再给一个原文支持的具体操作。保留语言、地区、计费和分批推送限制；rolling out 不能写成全量，原文的 today 不是日报当天。链接圈动作，不复述标题。不要写‘仅有摘要’等编审说明。",
      "一个产品更新只占一次。演示和评论不能再单独复述同一功能。不要照译外媒标题，也不要把媒体报道说成官方宣布。",
    ] : []),
    "首句就写变化或反差。个人自述写成个例，不猜首发平台，别反复写‘这是…不是…’或‘原文未提供…’。不要从报道没提到推断官方未回应。标题也要限定范围，估算注明估算；净值为负不代表过半。项目简介没写适配平台就别猜。只报星数，不推断总榜或增量排名。百分比照抄原精度，指标、实验条件、数字不能错配。旧闻回顾不能写成刚发布。",
    "有演示，讲清输入了什么、屏幕哪一处变了、还差哪一步。给读者一个可以自己做的小对照，不能把建议写成实测。链接圈住能证明这件事的短语，别再给标题加一遍链接。转帖里的猜测、例子、玩笑不算发布。不要把原文的今天照抄成出刊日。",
    "按素材换讲法，别每条都用问句、教程或劝告收尾。额度看变化前后还有哪些动作不受影响；演示先让读者找画面里一处反常，再揭晓；实测点出只改哪一个条件、结果差在哪；复盘写原本想做什么，哪次碰壁改变了做法。缺证不补剧情。链接圈住证据，不重复标题。不另写知识干货。",
    "先说谁今天要改变做法，再给最能说明差别的例子。只有参数就讲它能和不能说明什么，不写‘值得关注’。经验贴交代具体动作和结果；只有提问或表态，优先用替补里的实测。隐私事故不得写成笑话；设置开关必须分清分别开还是关，摘要同样核对。",
    "本轮不从已有栏目改写趣闻，趣闻另有专稿。图片地址不是新闻来源。不要把收录、转载或讨论日期当原文发布日期。",
    "正文链接绝不粘贴标题。例子：原句‘改口后只保留最后的时间’，只链接‘只保留最后的时间’，不另加来源套话。不要写点赞、评论数、HN 分值。正文提到两起事故不代表用户全部受影响，转述不能添加人物职务。",
  ].join("\n");
  const numberedTopCandidates = topCandidateItems
    .map((item, index) => [`TOP 候选 ${index + 1}:`, item].join("\n"))
    .join("\n\n------\n\n");
  const primaryPrompt = `\n\n${sectionBudget}\n\n【今日焦点候选素材】\n按事件影响而非配图数量排序。真实的大厂模型/产品更新、重要研究和广泛影响优先；普通小工具与个人自荐不能仅因有图排第一。候选不足以成新闻时从替换素材选择另一条补足，不得把“缺乏可核实内容”或自行判断“标题党/没有发布”的审稿说明写成新闻。聚合稿只能取其中最重要的一件事，不能拆成多个编号；只采用对应事件的配图。\n\n${numberedTopCandidates}\n\n------\n\n`;
  const promptParts = [primaryPrompt];

  if (dedupeReplacementItems.length > 0) {
    promptParts.push([
      "【今日焦点去重替换素材】",
      `下面 ${dedupeReplacementItems.length} 条素材用于替换今日焦点中的重复或不适合成稿的候选，不是额外加条目。`,
      `同一个 Source URL 在今日焦点最多出现一次；聚合文章也只能生成一条。发生重复时保留最重要的一条，再从这里补足 TOP ${DAILY_TOP_TARGET}。`,
      "没有重复或弱候选时不要使用；未被用于替换的素材不得出现在其他正文栏目，也不得超过目标条数。",
      "",
      dedupeReplacementItems
        .map((item, index) => [`去重备用 ${index + 1}:`, item].join("\n"))
        .join("\n\n------\n\n"),
      "\n------\n\n",
    ].join("\n"));
  }

  if (allocation.reserved.project.length > 0) {
    promptParts.push([
      "【开源 TOP 项目专用候选素材】",
      `下面 ${allocation.reserved.project.length} 个项目已从今日焦点候选中移出，只能写进 \`## **⌘ 开源 TOP 项目**\`。`,
      "每个候选各写一条，标题保留 owner/repo，正文说明用途、当日热度和适用人群；不得省略，也不得挪回今日焦点。",
      "项目标题用纯文本。每条正文只放一次该仓库的 Url，不再另链文档、演示或其他仓库。",
      "",
      allocation.reserved.project
        .map((item, index) => [`开源候选 ${index + 1}:`, item].join("\n"))
        .join("\n\n------\n\n"),
      "\n------\n\n",
    ].join("\n"));
  }

  if (socialSectionItems.length > 0) {
    promptParts.push([
      "【社媒精选专用候选素材】",
      `下面 ${socialSectionItems.length} 条原帖已从今日焦点或趣闻候选中移出，只能写进 \`## **◉ 社媒精选**\`。`,
      extra.length
        ? "已有候选照常写。末尾 " + extra.length + " 条作者原帖是社媒精选的可选补充，只转述原帖明确写出的实测或观点；重复、缺乏上下文就略过，不当作官方公告，不得挪回今日焦点。"
        : "每条候选各写一条，提炼实测、观点或现场信号；不得省略，也不得挪回今日焦点。",
      "",
      socialSectionItems
        .map((item, index) => [`社媒候选 ${index + 1}:`, item].join("\n"))
        .join("\n\n------\n\n"),
      "\n------\n\n",
    ].join("\n"));
  }

  if (allocation.reserved.news.length > 0) {
    promptParts.push([
      "【产品与行业栏目专用候选素材】",
      "下面新闻已从今日焦点候选中移出。按内容分别写进产品与功能更新或行业变化与个人影响，每条素材只能使用一次。",
      "",
      allocation.reserved.news
        .map((item, index) => [`栏目新闻候选 ${index + 1}:`, item].join("\n"))
        .join("\n\n------\n\n"),
      "\n------\n\n",
    ].join("\n"));
  }

  if (allocation.reserved.paper.length > 0) {
    promptParts.push([
      "【前沿研究专用候选素材】",
      "下面论文已从今日焦点候选中移出，只能写进 `## **🧪 前沿研究**`，说明结论、证据边界和实际影响。",
      "",
      allocation.reserved.paper
        .map((item, index) => [`研究候选 ${index + 1}:`, item].join("\n"))
        .join("\n\n------\n\n"),
      "\n------\n\n",
    ].join("\n"));
  }

  if (watchOnlyItems.length > 0) {
    promptParts.push([
      "【值得关注专用候选素材】",
      "下面这些素材带有福利/羊毛/免费额度/优惠属性，只能作为 `## **📌 值得关注**` 里的提醒，最多选 1 条。",
      "Some candidates may be AI workflow pitches without official, tutorial, course, repo, or reproducible evidence rather than freebies; they are also watch-only and must not enter TOP.",
      `严禁把这些素材写进 \`## **🔥 今日焦点 TOP ${DAILY_TOP_TARGET}**\`，即使它们有图片、热度或 AI 关键词也不例外。`,
      "如果你无法把它写成一条简短提醒，就直接不用它，不要为了凑数放进 TOP。",
      "",
      watchOnlyItems
        .map((item, index) => [`值得关注候选 ${index + 1}:`, item].join("\n"))
        .join("\n\n------\n\n"),
      "\n------\n\n",
    ].join("\n"));
  }

  // Ordinary feed days need a reader assignment too, even without a release or a radar match.
  if (topCandidateItems.length === DAILY_TOP_TARGET) {
    const list = topCandidateItems.map((item,i) => {
      const title = item.match(/^(?:News Title|Title): (.+)$/m)?.[1] || item.match(/^Source: (.+)$/m)?.[1] || '';
      const angle = readerAngle(item);
      return (i + 1) + ' ' + title.trim().slice(0,34) + (angle ? '｜' + angle : '');
    });
    promptParts.push('【交稿顺序核对，不输出此表】今日焦点按下面的编号一一对应。只可用去重备用替换弱项。后面“栏目新闻”不得替代任何一条，尤其是第十条。链接逐字复制同号 Url，不能把网址里的连字符改成小数点。\n' +
      list.join('\n') + '\n竖线后是写作角度，不是事实，不能把它写进稿子。只从同号原文提取细节。替换选题就丢掉原角度。每条讲一件事，4 到 6 句，每句尽量 15 到 30 字。把最有意思的细节提前。读者练习写成建议，不冒充实测。少用问号，不列更新日志，链接不复述标题。证据不够就停在事实或局限，不用“建议关注”凑结尾。');
  }
  return promptParts.join("\n");
}

// Choose a question for the writer, never a canned headline or a product claim.
// Only the actual source text counts; strip links, captions and boilerplate first.
export function readerAngle(item) {
  const {title,plainText}=promptItemEditorialData(item);
  const body = plainText
    .replace(/\[(?:图片|视频)[^\]]*\]|https?:\/\/\S+/g,' ').slice(0,720);
  if (body.trim().length < 16) return '';
  if (/成功率|准确率|通过率/.test(body) && /零样本|训练后|消融/.test(body))
    return '只选一个实验条件，连同指标原名、原数值写清；不要把训练结果当成零样本成绩';
  if (/中止|中断/.test(body) && /对话分支|创建.{0,6}分支/.test(body))
    return '先说原来卡在哪、现在能做什么，再给一个不影响原稿的试法；区分候选版与主分支未发能力';
  if (hasReaderDemo(body)) return '先还原演示的一个动作，指出变化在哪看；把仍需的条件和能直接做的事分开';
  if (/穿帮|continuity error|AI error|AI glitch/i.test(body) && /画面|镜头|scene|sequence|montage/i.test(body))
    return '先让人猜这一帧哪里不对，揭晓两处可见细节，再说后续；原因不明就不猜';
  if (/内测|试运营|上线后/.test(body) && /暂停|收窄|转向|退了一步|砍掉/.test(title+' '+body))
    return '先对比原来做的大东西和后来留下的小功能。是什么反馈让作者收手？别替作者推断';
  if (/对照阅读|对比阅读|双语/.test(body) && /翻译|译文/.test(body))
    return '只演示一种具体用法，指出原文和译文在哪里对照；分清免费范围，别替促销背书';
  if (/章节直达|访谈实录|精编文稿|访谈整理/.test(body) && /主持|原视频|播客/.test(body))
    return '挑一个有回答的分歧，写清谁拿什么例子解释；章节目录不能当结论，区分原访谈和整理日期';
  if (/草案|公开征求意见/.test(body))
    return '写提议涉及的具体行为和进度，不把审议当生效，不编执行日期';
  if (/播客|录音|访谈/.test(body) && /剪成|重剪|二创/.test(body))
    return '同一段原素材变成了什么？挑一个有出处的剪辑选择，区分成片和制作步骤';
  if (/额度|限额|配额/.test(body) && /结账|无法购买|支付失败/.test(body))
    return '区分这位用户在哪一步卡住、之前哪些操作正常，不替平台下政策结论';
  if (/字节|bytes/i.test(body) && /模型|model/i.test(body) && /图片|图像|image|数字/i.test(body))
    return '先让读者猜输入和模型哪个更大，再用同一单位揭晓；说清是在什么样本上测的';
  if (/解决了|排查|修复|故障|报错|卡顿|troubleshoot/i.test(body) &&
      /原因|尝试|原来|发现|重现|步骤|修改|恢复|终于|确认/.test(body))
    return '问题卡在哪一步，怎样才算恢复？个例不推广';
  const lines = body.split(/[。！？\n]/);
  if (lines.some(s => /收费|计费|费用|额度|限额|用量|定价|只算了|价格|成本|allowance|pricing/i.test(s) &&
      /每(?:次|分钟|小时|天|月|周|年)|不含|只算|不包括|上限|没把|per |free|\d+\s*(?:元|块钱)/i.test(s)))
    return '同一笔账，计的是什么，哪些没算？缺价格别补';
  if (/支持|新增|开放|默认|可用|available|localized/i.test(body) &&
      /界面|设置|菜单|按钮|开关|选项|切换|右键|快捷键|档位|settings|toggle/i.test(body))
    return '用户眼前哪一步变了？未给入口就不写路径';
  if (lines.some(s => /实测|测试了|评测|对比|对照|实验|benchmark|compared/i.test(s) &&
      /差异|样本|速度|耗时|同一|相同|准确率|失败|反而|胜率|baseline|faster/i.test(s)))
    return '放一起比的是什么？哪一个条件改变了结果';
  if (/步骤|工作流|操作过程|制作流程|跑通|workflow/i.test(body) && !/下篇|下期|教程.{0,6}待/.test(body) &&
      /上传|粘贴|导入|放入|输入|替换|转成|转换|生成|导出|export|upload/i.test(body))
    return '跟着一份材料走：输入、关键动作、肉眼能检查的结果';
  return '';
}
