import { normalizeMarkdownMediaUrl, stripHtml } from "./helpers.js";
import { isUsableDailyMediaUrl } from "./dailySectionSanitizer.js";
import { isDailySourceUrl } from "./dailyMarkdownItems.js";
import { normalizeGithubProjectUrl } from "./githubTopProjectDedupe.js";
import { isProductReleaseUrl } from './dailyProductSignals.js';
import { isOfficialAccountOpportunityUrl } from "./accountOpportunityUtils.js";
import { extractTelegramDailyImageCandidate } from "./dailyTelegramImageArchive.js";
import {
  dailySignalTime, dailySocialContentFingerprint, focusDailyDigestItem, getDailyEditorialPriority,
  dailyItemBody, hasReaderDemo, isOfficialDailyPublisher,
  isMajorDailyAcquisition, isMajorDailyProductUpdate, isTitleOnlyDailyItem, isUnconfirmedDailyModelRumor,
} from './dailyEditorialSignals.js';
import {
  getDailyPromptItemEventKey,
  readerAngle,
  isFirstPartyDailyModelLaunch,
  isOfficialDailyModelLaunch,
} from "./dailyGenerationPromptInput.js";
import {
  LOW_EVIDENCE_AI_WORKFLOW_HINT,
} from "./sourcePolicies.js";

function extractMediaPlaceholdersFromHtml(html, limit = 3) {
  if (!html) return [];

  const placeholders = [];
  const seen = new Set();
  const str = String(html);

  const addPlaceholder = (placeholder) => {
    if (!placeholder || seen.has(placeholder)) return;
    seen.add(placeholder);
    placeholders.push(placeholder);
  };

  for (const match of str.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    const src = normalizeMarkdownMediaUrl(tag.match(/\bsrc=["']([^"']+)["']/i)?.[1]);
    const alt = tag.match(/\balt=["']([^"']*)["']/i)?.[1]?.trim();
    if (src && isUsableDailyMediaUrl(src)) {
      addPlaceholder(`![${alt || "image"}](${src})`);
    }
    if (placeholders.length >= limit) return placeholders;
  }

  for (const match of str.matchAll(/<video\b[^>]*src="([^"]+)"[^>]*>/gi)) {
    const src = normalizeMarkdownMediaUrl(match[1]);
    if (src && isUsableDailyMediaUrl(src)) {
      addPlaceholder(
        `<video controls preload="metadata" playsinline style="max-width:100%; height:auto;" src="${src}"></video>`
      );
    }
    if (placeholders.length >= limit) return placeholders;
  }

  return placeholders;
}

function removeUnusableMediaTagsFromHtml(html) {
  return String(html || "")
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const src = tag.match(/\bsrc=["']([^"']+)["']/i)?.[1]?.trim();
      return src && !isUsableDailyMediaUrl(src) ? "" : tag;
    })
    .replace(/<video\b[^>]*>[\s\S]*?<\/video>/gi, (tag) => {
      const src = tag.match(/\bsrc=["']([^"']+)["']/i)?.[1]?.trim();
      return src && !isUsableDailyMediaUrl(src) ? "" : tag;
    });
}

function truncatePromptText(text, maxChars = 500) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars)}…`;
}

function parsePositiveInt(value, fallback) {
  const parsed = parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isDirectSocialPostUrl(url) {
  if (!url) return false;

  try {
    const hostname = new URL(String(url).trim()).hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/^mobile\./, "");
    return hostname === "x.com" || hostname === "twitter.com" || hostname === "reddit.com"
      || hostname === 'okjike.com' || hostname === 'm.okjike.com';
  } catch {
    return false;
  }
}

export function inferDailyPromptSourceType(item) {
  const sourceType = item?.type || "";
  if (sourceType === "news" && item.details?.sourceKind !== 'daily-product' && isDirectSocialPostUrl(item?.url)) {
    return "socialMedia";
  }
  return sourceType;
}

export function normalizeReplayUrl(url) {
  if (!url) return "";

  try {
    const parsed = new URL(String(url).trim());
    let hostname = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    if (hostname === "twitter.com") hostname = "x.com";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    const id = parsed.searchParams.get('id');
    if (hostname === 'news.ycombinator.com' && pathname === '/item' && /^\d+$/.test(id)) return hostname + pathname + '?id=' + id;
    if (hostname === 'developers.openai.com' && pathname === '/codex/changelog' && /^#codex-[\w-]+$/.test(parsed.hash)) return hostname + pathname + parsed.hash;
    return `${hostname}${pathname}`.toLowerCase();
  } catch {
    return String(url).trim().toLowerCase().replace(/\/+$/, "");
  }
}

export function getDailyPublisherKey(item) {
  const identity = `${item?.authors || ''} ${item?.source || ''} ${item?.url || ''}`;
  if (/向阳乔木|(?:归藏|歸藏)|https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:vista8|op7418)\//i.test(identity)) {
    return 'creators:qiaomu-guizang';
  }
  try {
    const parsed = new URL(String(item?.url || '').trim());
    let host = parsed.hostname.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
    const parts = parsed.pathname.toLowerCase().split('/').filter(Boolean);
    if (host === 'telegram.me') host = 't.me';
    if (host === 'twitter.com') host = 'x.com';
    if (host === 'blog.github.com') host = 'github.blog';
    if (host === 't.me' && parts[0] === 's') parts.shift();
    if (host === 't.me' || host === 'x.com' || host === 'threads.net') {
      return parts[0] ? `${host}/${parts[0]}` : host;
    }
    if (host === 'm.okjike.com' || host === 'okjike.com' || host === 'mp.weixin.qq.com') {
      const byline = String(item?.authors || '').trim();
      const source = String(item?.source || '').trim();
      const publisher = byline && !/^unknown$/i.test(byline) ? byline : source;
      return publisher ? `${host}/${publisher.normalize('NFKC').toLowerCase()}` : host;
    }
    if (host === 'github.com') {
      return parts.length >= 2 ? `${host}/${parts[0]}/${parts[1]}` : host;
    }
    return host;
  } catch {
    return String(item?.source || '').trim().toLowerCase();
  }
}

function normalizeReplayTitle(title) {
  return String(title || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[`~!@#$%^&*()_+=[\]{};:'",.<>/?\\|，。！？、；：“”‘’（）【】《》·—…-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getReplayTitleTokens(title) {
  const normalized = String(title || "").normalize("NFKC").toLowerCase();
  const tokens = new Set();

  for (const match of normalized.match(/[a-z0-9][a-z0-9.+_-]{1,}/g) || []) {
    if (match.length >= 2) tokens.add(match);
  }

  const cjkOnly = normalized.replace(/[^\u4e00-\u9fff]/g, "");
  for (let index = 0; index <= cjkOnly.length - 3; index += 1) {
    tokens.add(cjkOnly.slice(index, index + 3));
  }

  return tokens;
}

export function isSimilarReplayTitle(currentTitle, previousTitle) {
  const normalizedCurrent = normalizeReplayTitle(currentTitle);
  const normalizedPrevious = normalizeReplayTitle(previousTitle);

  if (!normalizedCurrent || !normalizedPrevious) return false;
  if (normalizedCurrent === normalizedPrevious) return true;

  if (
    normalizedCurrent.length >= 12 &&
    normalizedPrevious.length >= 12 &&
    (normalizedCurrent.includes(normalizedPrevious) || normalizedPrevious.includes(normalizedCurrent))
  ) {
    return true;
  }

  const currentTokens = getReplayTitleTokens(currentTitle);
  const previousTokens = getReplayTitleTokens(previousTitle);
  if (currentTokens.size === 0 || previousTokens.size === 0) return false;

  const overlap = [...currentTokens].filter((token) => previousTokens.has(token));
  const strongOverlap = overlap.filter((token) => (/[a-z]/.test(token) ? token.length >= 4 : token.length >= 3));
  const minTokenCount = Math.min(currentTokens.size, previousTokens.size);

  return strongOverlap.length >= 2 || (overlap.length >= 3 && overlap.length / minTokenCount >= 0.6);
}

export function isSameDailyPromptEventTitle(currentTitle, previousTitle) {
  const normalizedCurrent = normalizeReplayTitle(currentTitle);
  const normalizedPrevious = normalizeReplayTitle(previousTitle);
  if (!normalizedCurrent || !normalizedPrevious) return false;
  if (normalizedCurrent === normalizedPrevious) return true;
  if (
    normalizedCurrent.length >= 12 &&
    normalizedPrevious.length >= 12 &&
    (normalizedCurrent.includes(normalizedPrevious) || normalizedPrevious.includes(normalizedCurrent))
  ) {
    return true;
  }

  const currentTokens = getReplayTitleTokens(currentTitle);
  const previousTokens = getReplayTitleTokens(previousTitle);
  if (currentTokens.size === 0 || previousTokens.size === 0) return false;

  const overlap = [...currentTokens].filter((token) => previousTokens.has(token));
  const strongOverlap = overlap.filter((token) => (/[a-z]/.test(token) ? token.length >= 4 : token.length >= 3));
  const minTokenCount = Math.min(currentTokens.size, previousTokens.size);
  const overlapRatio = overlap.length / minTokenCount;
  return strongOverlap.length >= 4 || (strongOverlap.length >= 2 && overlapRatio >= 0.6);
}

function scoreDailyPromptCandidate(candidate) {
  let score = candidate?.editorialPriority || 0;
  // Primary releases keep their existing lead. A well evidenced workflow can beat a generic repost.
  score += candidate.radarScore || 0;
  const sourceType = candidate?.sourceType || "";

  if (sourceType === "project") score += 30;
  if (sourceType === "news") score += 24;
  if (sourceType === "socialMedia") score += 16;
  if (sourceType === "paper") score += 12;

  if (candidate?.itemHasMedia) score += 4;
  if (candidate?.isOfficialMajorModelLaunch) score += 80;
  if (candidate?.isFirstPartyMajorModelLaunch) score += 55;
  if (candidate?.isWelfare) score += 10;
  if (candidate?.isLowEvidenceAiWorkflowPitch) score -= 45;

  const sourceText = `${candidate?.source || ""} ${candidate?.title || ""} ${candidate?.description || ""}`.toLowerCase();
  const headlineText = `${candidate?.title || ""} ${candidate?.description || ""}`;
  if (isMajorDailyAcquisition(candidate)) score += 25;
  if (/(?:发布|推出).{0,20}TPU|TPU.{0,20}(?:发布|推出|第八代)/i.test(headlineText)) {
    score += 25;
  }
  if (/微信备注|旧微信联系|教育优(?:惠|帮).{0,35}(?:电脑|MacBook|内存)|(?:囤|抢先买).{0,20}(?:内存|硬盘)|卡片消失/i.test(headlineText)) {
    score -= 35;
  }
  if (/github|open source|open-source|开源|project/i.test(sourceText)) score += 8;
  if (/release|launch|发布|更新|开源|上新|new/i.test(sourceText)) score += 4;

  const starsTodayMatch = String(candidate?.itemText || "").match(/Stars Today:\s*(\d+)/i);
  if (starsTodayMatch) {
    score += Math.min(parseInt(starsTodayMatch[1], 10) || 0, 20);
  }

  return score;
}

function scoreDailyPromptPresentation(candidate) {
  let score = Number(candidate?.score || 0);

  if (candidate?.itemHasMedia) score += 2;
  if (candidate?.isWelfare) score -= 30;
  if (candidate?.isLowEvidenceAiWorkflowPitch) score -= 60;

  return score;
}

function hasEditingDemo(text) {
  return /穿帮|入镜|抢镜|路人/.test(text) && /\b(?:AI|Agent)\b|智能体/i.test(text) &&
    /视频|镜头|剪辑/.test(text) && /去掉|抹掉|擦掉|消除|移除/.test(text) &&
    /追踪|逐帧|前后帧|遮罩|光影|时间轴/.test(text);
}

function hasVisualMishap(text) {
  if (hasEditingDemo(text)) return true;
  return /我|自己|朋友|同事|开发者/.test(text) && /生成|建模|画了|渲染|做出来/.test(text) &&
    /(?:居然|结果却|粗糙|翻车|只能|只有).{0,45}(?:像.{1,10}一样|变成了|看起来像)/.test(text);
}

function scoreDailyFunCandidate(candidate) {
  const sourceType = candidate?.sourceType || "";
  const text = [
    candidate?.title || "",
    candidate?.description || "",
    candidate?.source || "",
    candidate?.url || "",
    candidate?.plainText || "",
  ].join(" ");
  let score = 0;

  if (sourceType === "socialMedia") score += 60;
  if (sourceType === "news") score += 42;
  if (sourceType === "project") score += 10;
  if (sourceType === "paper") score -= 80;
  if (candidate?.itemHasMedia) score += 18;

  if (/用户|开发者|网友|作者|朋友|同事|打工人|产品经理|设计师|创始人|有人|自己|我|我们|体验|演示|截图|视频|下单|填表|自动|浏览器|微信|飞书|Kimi|Codex|Cursor|Claude|ChatGPT|Agent/i.test(text)) {
    score += 35;
  }
  if (/x\.com|twitter\.com|okjike\.com|jike|即刻|tweet|post|原帖|评论|转发/i.test(text)) {
    score += 25;
  }
  if (/论文|研究|benchmark|dataset|framework|zero-shot|arxiv\.org|abstract|causal|stereo|segmentation/i.test(text)) {
    score -= 40;
  }
  if (/降智|变笨|离谱|不行了|只能\s*Claude|Gemini\s*水平|关闭续费|取消续费|耗半小时|Pro\s*20x/i.test(text)) {
    score -= 60;
  }
  if (candidate?.isWelfare) score -= 20;
  if (candidate?.isLowEvidenceAiWorkflowPitch) score -= 45;
  // A hands-on mishap beats a generic product comparison for the separate fun slot.
  if (sourceType === 'socialMedia' && hasVisualMishap(text)) score += 60;
  if (/旧电脑|老电脑|古董|上世纪|奔腾|Pentium|怀旧|复古/i.test(text)
    && /现代|modern|AI|模型|人工智能/i.test(text)) score += 90;

  return score;
}

function orderSelectedDailyPromptCandidates(selectedCandidates) {
  return [...selectedCandidates].sort((left, right) => {
    const scoreDelta = scoreDailyPromptPresentation(right) - scoreDailyPromptPresentation(left);
    if (scoreDelta !== 0) return scoreDelta;

    if (left.itemHasMedia !== right.itemHasMedia) {
      return left.itemHasMedia ? -1 : 1;
    }

    return 0;
  });
}

function selectDailyFunCandidates(buckets, orderedSourceTypes, limit) {
  if (limit <= 0) return [];

  return orderedSourceTypes
    .flatMap((sourceType) => buckets.get(sourceType) || [])
    .map((candidate) => ({
      candidate,
      funScore: scoreDailyFunCandidate(candidate),
    }))
    .filter(({ candidate, funScore }) => !candidate.serious && !candidate.radarScore && !candidate.change &&
      candidate.sourceType !== "paper" && !candidate.isOfficialMajorModelLaunch &&
      !candidate.isFirstPartyMajorModelLaunch && funScore >= 55
    )
    .sort((left, right) => right.funScore - left.funScore)
    .reduce((selected, { candidate }) => {
      const publisherKey = candidate.publisherKey;
      if (selected.length < limit && !selected.some((item) => item.publisherKey === publisherKey)) {
        selected.push(candidate);
      }
      return selected;
    }, []);
}

// Only the standalone writer sees these stories. TOP may borrow the regular
// fun candidates, and its entity cap can hide a different, hands-on anecdote.
function collectStandaloneFunStories(buckets) {
  return ["socialMedia", "news"].flatMap(type => buckets.get(type) || [])
    .filter(item => {
      if (item.serious || item.radarScore || item.change || item.isWelfare || item.isLowEvidenceAiWorkflowPitch ||
          item.isOfficialMajorModelLaunch || item.isFirstPartyMajorModelLaunch) return false;
      const story = item.plainText;
      if (item.readerAnecdote) return true;
      if (item.sourceType === 'socialMedia' && (hasVisualMishap(story) || hasEditingDemo(item.title + ' ' + story))) return true;
      return story.length >= 35 &&
        /我|自己|同事|朋友|网友|用户|程序员|开发者|\b(?:I|my|we)\b/i.test(story) &&
        /笑死|没想到|没料到|结果却|结果它|居然|竟然|反倒|反而|哭笑不得|翻车|尴尬|乌龙|阴差阳错|本来.{1,40}结果|原以为|turns out|instead of|ended up/i.test(story);
    })
    .sort((a, b) => scoreDailyFunCandidate(b) - scoreDailyFunCandidate(a))
    .map(item => item.itemText);
}

function summarizeDailyFunCandidate(candidate, selectedCandidates, reservedDailyFunCandidate) {
  if (!candidate) return null;

  return {
    sourceType: candidate.sourceType || "",
    title: candidate.title || "",
    source: candidate.source || "",
    url: candidate.url || "",
    funScore: scoreDailyFunCandidate(candidate),
    inPrimaryPrompt: selectedCandidates.includes(candidate),
    reservedForFun: candidate === reservedDailyFunCandidate,
  };
}

// "Switch languages" in a desktop release note is not Nintendo Switch news.
const AI_PRODUCT = /\bGoogle\s+Antigravity\b|\bAntigravity\b.{0,20}(?:\b(?:desktop|app|IDE)\b|界面|语言|中文|客户端)|\b(?:GLM[- ]?|Seedance\s*)\d/i;

function hasAiRelevanceSignal(text) {
  return (
    AI_PRODUCT.test(text) ||
    /\b(ai|agi|llm|gpt|chatgpt|claude|gemini|openai|anthropic|deepmind|xai|grok|copilot|sora|llama|mistral|deepseek|qwen|kimi|cursor|codex|mcp|rag|agent|agentic|prompt|prompts|transformer|diffusion|embedding|inference|fine[-\s]?tuning|vibe\s*cod(?:e|ing))\b/i.test(text) ||
    /\b(machine learning|deep learning|computer vision|natural language|neural network|generative|autonomous agent)\b/i.test(text) ||
    /人工智能|大模型|生成式|智能体|多模态|机器学习|深度学习|神经网络|算力|推理|训练(?!营)|机器人.{0,60}(?:步态|越野|自主导航|避障|自主行走|抓取|运动控制)|提示词|开源模型|本地模型|语音(?:识别|合成)模型|AI原生|AI化|AI产品|AI工具|AI生图|AI芯片|寒武纪|Vibe Coding/i.test(text)
  );
}

function hasStrongAiRelevanceSignal(text) {
  return (
    AI_PRODUCT.test(text) ||
    /\b(ai|agi|llm|gpt|chatgpt|claude|gemini|openai|anthropic|deepmind|xai|grok|copilot|sora|llama|mistral|deepseek|qwen|kimi|cursor|codex|mcp|rag|agent|agentic|prompt|prompts|transformer|diffusion|embedding|inference|fine[-\s]?tuning|vibe\s*cod(?:e|ing))\b/i.test(text) ||
    /\b(machine learning|deep learning|computer vision|natural language|neural network|generative|autonomous agent)\b/i.test(text) ||
    /人工智能|大模型|生成式|智能体|多模态|机器学习|深度学习|神经网络|算力|提示词|开源模型|本地模型|AI原生|AI化|AI产品|AI工具|AI生图|AI芯片|寒武纪|Vibe Coding/i.test(text)
  );
}

function hasNonAiHeadlineNoise(text) {
  return /grapheneos|android\s+vpn|vpn\s+leak|任天堂|nintendo|switch\s*\d?|游戏主机|console\s+price|锻炼|健身|健体|强肾|彭祖|周练计划|训练计划|身体还是要练|workout|fitness|exercise\s+plan|training\s+plan|咖啡|瑞幸|库迪|阳台光伏|光伏发电/i.test(
    String(text || "")
  );
}

function hasNonAiTopicNoise(text) {
  const normalized = String(text || "");
  return (
    /grapheneos|android\s+vpn|vpn\s+leak/i.test(normalized) ||
    /(任天堂|nintendo|switch\s*\d?|游戏主机).{0,30}(涨价|价格|price|日本|美国|跟进)/i.test(normalized) ||
    /(涨价|价格|price|日本|美国|跟进).{0,30}(任天堂|nintendo|switch\s*\d?|游戏主机)/i.test(normalized) ||
    /(咖啡|瑞幸|库迪|阳台光伏|光伏发电|强肾|健体|彭祖).{0,50}(AI|人工智能|大模型|从业者|工具|产品)/i.test(normalized) ||
    /(AI|人工智能|大模型|从业者|工具|产品).{0,50}(咖啡|瑞幸|库迪|阳台光伏|光伏发电|强肾|健体|彭祖)/i.test(normalized) ||
    /(锻炼|健身|周练计划|训练计划|workout|fitness|exercise\s+plan|training\s+plan).{0,40}(照做|新手|中级|高级|身体|肌肉|减脂|routine|weekly|beginner|intermediate|advanced)/i.test(normalized) ||
    /(照做|新手|中级|高级|身体|肌肉|减脂|routine|weekly|beginner|intermediate|advanced).{0,40}(锻炼|健身|周练计划|训练计划|workout|fitness|exercise\s+plan|training\s+plan)/i.test(normalized)
  );
}

function isAiRelevantDailyPromptCandidate(candidate) {
  if (candidate?.sourceType === "project") {
    if (!String(candidate.description || candidate.plainText || '').trim()) return false;
    return isDailyTrendingProjectCandidate(candidate) && hasAiRelevanceSignal([
      candidate?.title || "",
      candidate?.description || "",
      candidate?.plainText || "",
      candidate?.source || "",
      candidate?.url || "",
    ].join(" "));
  }

  if (candidate?.sourceType === "paper") {
    return true;
  }

  const titleAndDescription = [
    candidate?.title || "",
    candidate?.description || "",
  ].join(" ");
  const headline = candidate?.title || "";
  // Do not let engagement counters or a collection of links turn a reaction
  // into reporting. Keep short posts that actually show an action or result.
  if (candidate.sourceType === 'socialMedia' || /^https?:\/\/t\.me\//i.test(candidate.url)) {
    const story = dailyItemBody(candidate).split(/💬\s*\d+\s*🔄|⚡\s*Powered by/i)[0]
      .replace(/https?:\/\/\S+/g, '').trim();
    if (story.length < 52 && /笑死|传教|太牛|刷屏|有点意思|看图|真没想到/.test(story) &&
        !/实测|支持|上线|发布|输入|输出|消耗|导出|耗时|步骤/.test(story)) return false;
    if (story.length < 155 && /讲得.{0,6}透|值得细看|值得一读|推荐阅读/.test(story) &&
        !/具体做法|步骤|例如|首先|先.{1,16}再|从.{1,12}降到/.test(story)) return false;
  }
  if (/^https?:\/\/news\.ycombinator\.com\//.test(candidate.url) &&
      /^(?:Already flagged|Currently being processed):/i.test(String(candidate.description || '').trim())) return false;
  // An invitation is not coverage of the event. Never recycle a check-in guide as news.
  if (/峰会|大会|发布会|论坛|沙龙/.test(headline) &&
      (/倒计时|现场见|报名|参会指南/.test(headline) && /参会指南|扫码报名|报名入口|签到时间|立即报名/.test(candidate.plainText) ||
       /即将举行|即将开幕|将亮相|将亮出|等你来/.test(headline)) &&
      !/正式发布|发布了|已上线|实测结果/.test(headline)) return false;
  // A roundup's inaccessible source or a slogan is not an article body.
  if (/原站访问受限.{0,12}未能核对|无法核实原文|未能获取原文/.test(candidate.plainText)) return false;
  if (candidate.plainText?.length < 24 && /进入.{0,10}(?:新时代|时代)|未来可期|值得期待/.test(candidate.plainText)) return false;
  // A mirror or aggregator can hide a repository or CI change behind a news URL.
  if (/^GitHub\s*[-–—:：]\s*[\w.-]+\/[\w.-]+|提交的 Pull Request #\d+/i.test(headline)) return false;
  if (/^(?:求推荐|求助|请推荐)/.test(headline)) return false;
  if (/[?？]\s*$/.test(headline) && /求推荐|推荐哪个|求助|请问/.test(headline)) return false;

  if (/^(?:[🖼🎬🔁\s]*)?(?:现在[，,]?它|太强了|叹为观止)/.test(headline) &&
      /(?:震惊|太强了|叹为观止)/.test(headline) &&
      /Telegram/i.test(String(candidate?.source || ""))) {
    return false;
  }

  if (/不(?:玩|用|碰|聊)\s*AI|没有\s*AI|非\s*AI/i.test(headline) &&
      !hasAiRelevanceSignal(String(candidate?.description || "").replace(/不(?:玩|用|碰|聊)\s*AI|没有\s*AI|非\s*AI/gi, ""))) {
    return false;
  }

  const editingDemo = hasEditingDemo(headline + ' ' + (candidate.plainText || ''));
  if (/(?:纪录片|电影|首映|导演)/.test(headline) && !hasStrongAiRelevanceSignal(headline) && !editingDemo) {
    return false;
  }

  if (/(?:出席|参会|参加|国宴|嘉宾名单)/.test(headline)) {
    return false;
  }

  if (/\b(?:react\s+native|swift|kotlin)\b/i.test(titleAndDescription) && !hasStrongAiRelevanceSignal(headline)) {
    return false;
  }

  if (hasNonAiHeadlineNoise(titleAndDescription) && !hasStrongAiRelevanceSignal(headline) && !editingDemo) {
    return false;
  }

  const topicText = [
    candidate?.title || "",
    candidate?.description || "",
    candidate?.plainText || "",
  ].join(" ");

  if (hasNonAiTopicNoise(topicText) && !hasStrongAiRelevanceSignal(headline) && !editingDemo) {
    return false;
  }

  const text = [
    candidate?.title || "",
    candidate?.description || "",
    candidate?.plainText || "",
    candidate?.url || "",
  ].join(" ");

  return Boolean(candidate.change) || editingDemo || hasAiRelevanceSignal(text);
}

function isDailyTrendingProjectCandidate(candidate) {
  if (candidate?.sourceType !== "project") return false;
  if (candidate?.isDailyTrendingProject) return true;
  return /GitHub\s+Trending/i.test(String(candidate?.source || "")) &&
    !/GitHub\s+Search/i.test(String(candidate?.source || ""));
}

function isWelfareCandidateText(text) {
  return /每日薅羊毛|薅羊毛|羊毛|福利|优惠|教育优帮|限免|白嫖|折扣|兑换|代金券|返(?:还|多少|双倍)?积分|\b(?:coupon|promo|discount|freebie|free)\b|\bcredits?\s+(?:giveaway|bonus)\b/i.test(
    String(text || "")
  );
}

function isUnverifiedProviderQuotaChange(candidate) {
  const headline = `${candidate?.title || ""} ${candidate?.description || ""}`;
  if (!candidate.change && /\b(?:Codex|ChatGPT|Claude|Gemini)\b/i.test(headline) &&
      /(?:就|终于|即将|等着|据说|快|又)要重置|(?:传闻|听说|据说|可能).{0,15}(?:额度|限额).{0,6}重置|reset lands before/i.test(headline) &&
      !isOfficialAccountOpportunityUrl(candidate.url)) return true;
  if (/(?:有没有人|有人也|你们的|大家的|是不是|求证)/.test(candidate.title) &&
      /\b(?:codex|chatgpt|openai|claude|gemini|cursor)\b/i.test(headline) &&
      /重置|额度恢复|限额恢复/.test(headline) && !isOfficialAccountOpportunityUrl(candidate.url)) return true;
  if (!/\b(?:codex|chatgpt|openai|claude|anthropic|gemini|cursor)\b/i.test(headline) ||
      !/(?:额度|配额|限额|价格|套餐|订阅|会员|quota|pricing|subscription)/i.test(headline) ||
      !/(?:减半|缩水|削减|涨价|降价|上调|下调|调整|减(?:少|低)|cut|halve|increase|decrease)/i.test(headline)) {
    return false;
  }
  if (isOfficialAccountOpportunityUrl(candidate?.url)) return false;
  return !/^https?:\/\/(?:www\.)?x\.com\/(?:openai|anthropicai|geminiapp|cursor_ai)\//i.test(
    String(candidate?.url || "")
  );
}

function getDailyPromptEntityKey(candidate) {
  const fallbackText = [
    String(candidate?.plainText || candidate?.description || '').slice(0, 200),
  ].join(" ").toLowerCase();

  const majorEntities = [
    ["anthropic", /\b(anthropic|claude)\b/i],
    ["openai", /\b(openai|chatgpt|gpt[-\s]?\d|sora)\b/i],
    // The editor and Gemini model can ship independent changes on the same day.
    ["antigravity", /\bantigravity\b/i],
    ["google", /\b(google|gemini|deepmind)\b/i],
    ["deepseek", /\bdeepseek\b/i],
    ["microsoft", /\b(microsoft|copilot|azure ai)\b/i],
    ["meta", /\b(meta ai|llama)\b/i],
    ["xai", /\b(xai|grok)\b/i],
    ["apple", /\b(apple|siri|airpods)\b/i],
    ["xiaomi", /\bxiaomi\b|小米|玄戒/i],
  ];

  return majorEntities.find(([, pattern]) => pattern.test(candidate?.title || ""))?.[0]
    || majorEntities.find(([, pattern]) => pattern.test(fallbackText))?.[0]
    || "";
}

function getDailyPromptEntityCountKey(candidate) {
  if (candidate.reportedIncident) return 'incident:' + candidate.reportedIncident;
  if (candidate.privacySetting) return 'editorial:training-settings';
  if (candidate.launchSubject) return 'editorial:' + candidate.launchSubject;
  // An actionable service incident is not a feature announcement. Keep one alert,
  // and one cross-vendor benchmark, rather than attributing a table to its winner.
  if (candidate.change === 'incident') return 'service:incident';
  if (candidate.change === 'comparison') return 'media:comparison';
  const entityKey = getDailyPromptEntityKey(candidate);
  if (!entityKey) return "";

  const scope = candidate?.isWelfare
    ? "welfare"
    : candidate?.sourceType === "project"
      ? "project"
      : "editorial";
  return `${scope}:${entityKey}`;
}

function isProjectLikeDailyPromptCandidate(candidate) {
  // A GitHub product release is not a github.com/owner/repo project.
  if (candidate?.radarChangelog || candidate?.productRelease) return false;
  const text = [
    candidate?.sourceType || "",
    candidate?.title || "",
    candidate?.description || "",
    candidate?.source || "",
    candidate?.url || "",
    candidate?.plainText || "",
  ].join(" ");

  if (candidate?.sourceType === "project") return true;
  if (/github\.com\/(?!features\/|topics\/|marketplace\/|blog\/)[^/\s)#?]+\/[^/\s)#?]+/i.test(text)) {
    return true;
  }
  return /开源项目|GitHub\s*(项目|仓库)|仓库|\brepo(?:sitory)?\b|open[-\s]?source\s+project/i.test(text);
}

function extractMatchTokens(item) {
  const text = [
    item?.title || "",
    item?.description || "",
    item?.source || "",
    item?.plainText || "",
  ].join(" ");
  const tokens = new Set();

  for (const match of text.match(/[A-Za-z][A-Za-z0-9.+_-]{2,}/g) || []) {
    tokens.add(match.toLowerCase());
  }

  const curated = [
    "openai", "karpathy", "metanovas", "workbuddy", "agenthub",
    "autoclaw", "openclaw", "kimi", "skillhub", "songgeneration",
    "jeff", "dean", "yann", "lecun", "tencent", "zhipu", "netease",
  ];

  const lowerText = text.toLowerCase();
  for (const token of curated) {
    if (lowerText.includes(token)) {
      tokens.add(token);
    }
  }

  return [...tokens];
}

// Two short reposts may share only the linked article, not the author's caption.
function sharedArticleKey(html) {
  const keys = new Set();
  for (const [, href] of html.matchAll(/<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["']/gi)) {
    let url;
    try { url = new URL(href); } catch { continue; }
    // Ignore channel footers, navigation and query-only article IDs.
    if (/\/(?:[^/]+\.html?|\d{6,})\/?$/i.test(url.pathname)) keys.add(url.hostname + url.pathname);
  }
  return keys.size === 1 ? [...keys][0] : '';
}

function buildDailyPromptCandidate(item) {
  if (!item || typeof item !== "object") return null;

  const sourceType = inferDailyPromptSourceType(item);
  const stableContentHtml = removeUnusableMediaTagsFromHtml(item.details?.content_html)
    .replace(/<video\b[^>]*>\s*<source\b[^>]*\bsrc="(https:\/\/video\.twimg\.com\/[\w/.-]+\.mp4(?:\?tag=\d+)?)"[^>]*>/gi,
      '<video src="$1">');
  const mediaPlaceholders = extractMediaPlaceholdersFromHtml(stableContentHtml);
  const itemHasMedia = mediaPlaceholders.length > 0;
  const articleEvidence = item.details?.articleEvidence;
  const change = item.details?.sourceKind === 'daily-product' ? item.details.change : '';
  const productRelease = change === 'release' && isProductReleaseUrl(item.url);
  const radarSummary = item.details?.sourceKind === 'radar-official' && !articleEvidence?.excerpt;
  const radarMedia = item.details?.sourceKind === 'radar-media';
  const factualContentHtml = stableContentHtml.replace(/<img\b[^>]*>|<video\b[^>]*>[\s\S]*?<\/video>/gi, '');
  const sharedArticle = sourceType === 'socialMedia' || /^https?:\/\/t\.me\//i.test(item.url)
    ? sharedArticleKey(stableContentHtml) : '';
  // A link preview and a reaction alone are not independent reporting.
  if (sourceType === 'socialMedia' && sharedArticle && !articleEvidence?.excerpt &&
      (item.title || '').trim().length < 10 &&
      stripHtml(factualContentHtml.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '')).trim().length < 10) return null;
  const plainTextContent = truncatePromptText(articleEvidence?.excerpt || stripHtml(factualContentHtml) || item.description,
    articleEvidence?.excerpt ? 1600 : item.details?.radarScore || change ? 900 :
      sourceType === 'socialMedia' && /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(item.title || '') ? 1000 : 500);
  let itemText = "";

  switch (sourceType) {
    case "news": {
      // Keep the original headline for matching, but don't turn a case-study teaser into a rule.
      const caseStudy = radarSummary && item.url.startsWith('https://openai.com/business/customer-stories/');
      const headline = caseStudy ? 'OpenAI 客户案例' : item.title;
      // A truncated conditional is not a promise. Keep the complete, attributed part.
      const excerpt = change === 'response' && /(?:…|\.{3})$/.test(plainTextContent)
        ? plainTextContent.replace(/(?<=[.!?])\s+[^.!?]+(?:…|\.{3})$/, '')
        : change === 'readerUpdate' ? plainTextContent.split(/价格方面[，：]|相关阅读[：:]/)[0].trim() : plainTextContent;
      itemText = `News Title: ${headline}\nSource: ${item.source || 'Unknown'}\nPublished: ${item.published_date}\nUrl: ${item.url}\nContent Summary: ${excerpt}`;
      if (change) {
        itemText += '\nEvidence Scope: ' + (productRelease
          ? (item.details.preview ? '预发布版，不是稳定版。' : '只谈该版本。') + '只挑影响最大的一项。标题先写哪个麻烦解决了，版本号放正文。给一个不碰生产数据的小测试，不写安装命令、只需升级、其他组件无影响等未经证明的结论。'
          : change === 'incident' ? '服务状态原文。先说受影响的人现在要检查什么。区分故障时间与更新日期，保留时区、已恢复状态和不要做的事；可能受影响不等于已丢失。'
          : change === 'response' ? '当事人回应。用 Source 的 @账号署名，不猜职务。区分做了什么、明确否认了什么、现在是否结束。不可推及所有账号、保证安全、补写未来承诺或升级成公司公告。'
          : change === 'readerUpdate' && hasReaderDemo(excerpt) ? '媒体报道，须署名。用演示中的动作和结果开头。具体说谁能试、在哪验证、还有哪些限制。预览不等于安装或交付，不把报道日期当作上线日。'
          : change === 'readerUpdate' ? '媒体报道，须署名。' +
            (/推理强度|推理档位|档推理/.test(excerpt) ? '推理档位用同一道题对照，先用哪档、什么情况再调高？' :
              /count against a usage allowance/i.test(excerpt) ? '权益变化写一项开始计量和一项仍不计量的功能。用量限制不是全部收费。' : '写清之前与现在的区别。') +
            '只写资料明示的范围，不写价格、退款或购买承诺，不把报道日期当作上线日。'
          : change === 'comparison' ? '媒体榜单。写清统计期、一个具体任务与参照组。用户选工具该看哪一列？给一个同题比较的方法。不同赛道分数不可横比，入榜不等于发布。'
          : change === 'reset' ? '只写原帖明说的产品和套餐，给读者核对用量的办法。不得推断所有人到账或推送周期。'
          : '产品团队原文。区分演示、灰度与全量；只给原文支持的操作，不补价格、额度和资格。');
      } else if (radarMedia) {
        itemText += /离线教学|预设镜头|上手教程|操作演示/.test(plainTextContent)
          ? "\nEvidence Scope: 媒体报道。按原文示范一个无需准备或低成本的练习：从哪开始，在哪一步停一下，看什么变化。给出导出或兼容限制。报道重点是动手过程，不是开源仓库推荐。"
          : "\nEvidence Scope: 媒体报道，非官方声明。注明媒体，只写原文能证明的范围，不补套餐、地区、额度或效果。报道日期不等于实验或上线日期。对比实验写清谁评谁、比的是什么，不把偏好比例当准确率。";
      } else if (radarSummary) {
        itemText += "\nEvidence Scope: 仅有官方摘要，非全文。只写摘要明示的动作与限制，不推断审批条件、适用范围或效果。";
      }
      break;
    }
    case "project":
      itemText = `Project Name: ${item.title}\nSource: ${item.source || "Unknown"}\nPublished: ${item.published_date}\nUrl: ${item.url}\nOwner: ${item.details?.owner || "Unknown"}\nLanguage: ${item.details?.language || "Unknown"}\nStars Today: ${item.details?.starsToday || "Unknown"}\nTotal Stars: ${item.details?.totalStars || "Unknown"}\nDescription: ${truncatePromptText(item.description)}`;
      if (item.details?.sourceKind === "trending-daily" || /GitHub\s+Trending/i.test(String(item.source || ""))) {
        itemText += "\nPlacement Hint: This project is from today's GitHub daily trending list. Reserve it exclusively for the open-source projects section, never the daily focus TOP. It must be clearly AI-related and not used in the last 7 days.";
      } else {
        itemText += "\nPlacement Hint: This project is not from today's GitHub daily trending list. Do not put it in TOP.";
      }
      break;
    case "paper":
      itemText = `Papers Title: ${item.title}\nPublished: ${item.published_date}\nUrl: ${item.url}\nAbstract/Content Summary: ${plainTextContent}`;
      break;
    case "socialMedia":
      itemText = `socialMedia Post by ${item.authors}\nTitle: ${item.title || ""}\nSource: ${item.source || 'Unknown'}\nPublished: ${item.published_date}\nUrl: ${item.url}\nContent: ${plainTextContent}`;
      break;
    default:
      itemText = `Type: ${item.type}\nTitle: ${item.title || "N/A"}\nDescription: ${truncatePromptText(item.description || "N/A")}\nURL: ${item.url || "N/A"}`;
      if (item.published_date) itemText += `\nPublished: ${item.published_date}`;
      if (item.source) itemText += `\nSource: ${item.source}`;
      if (item.details?.content_html) itemText += `\nContent: ${plainTextContent}`;
      break;
  }

  if (!itemText) return null;

  const signal = dailySignalTime(item);
  if (/SuperTechFans|Hacker\s*News/i.test(item.source || '')) {
    itemText += '\nDate scope: 聚合或讨论不等于原发。没有原文日期时只写讨论的内容，不写今日发布。观点不是法律结论。';
  }
  if (signal < Date.parse(item.published_date)) {
    itemText += '\nEarlier post/discussion: ' + new Date(signal).toISOString() + ' (引用或讨论时间；Published 是收录或转发时间，都不是功能生效时间)';
  }

  if (articleEvidence?.excerpt) {
    itemText += `\nOriginal Article Title: ${articleEvidence.title}`;
    itemText += `\nEvidence Scope: ${articleEvidence.kind}; only the supplied title and excerpt support facts, not the entire linked page.`;
    if (!item.details?.radarScore) itemText += '\nDiscovery Metadata: Discovered via a discussion feed. Popularity and comment counts are not article facts; do not print or compare them.';
  }

  if (mediaPlaceholders.length > 0) {
    itemText += `\nMedia References: ${mediaPlaceholders.join(" ")}`;
    itemText += "\nPlacement Hint: This item has usable media. If it is relevant and similarly important, prefer it in TOP 1-5.";
  }

  const welfareText = [
    item.title,
    item.description,
    item.source,
    item.url,
    plainTextContent,
  ].join(" ");
  // A feature opening to free accounts isn't a coupon. Keep actual promotions out of TOP.
  const featureAccess = (item.details?.radarScore && /\b(?:now free|available for free|free users)\b/i.test(item.title)) ||
    (change === 'readerUpdate' && /\b(?:ends?|loses?) (?:unlimited )?free\b/i.test(item.title) &&
      /\b(?:ending unlimited free|usage allowance|no longer free)\b/i.test(item.description));
  // A plan list in an incident report (Free, Pro, Max…) isn't a giveaway.
  const offerText = welfareText.replace(/\bFree(?=\s*[,、，/]\s*(?:Plus|Pro|Max|Team)\b)/gi, '');
  const isWelfare = isWelfareCandidateText(featureAccess ? offerText.replace(/\bfree\b/gi, '') : offerText);
  if (isWelfare) {
    itemText += "\nPlacement Hint: This is a welfare/freebie item. Put at most one such item in 值得关注, not TOP.";
  }
  const isLowEvidenceWorkflowPitch = item.details?.lowEvidenceAiWorkflowPitch === true;
  if (isLowEvidenceWorkflowPitch) {
    itemText += `\n${LOW_EVIDENCE_AI_WORKFLOW_HINT}`;
  }
  const isOfficialMajorModelLaunch = isOfficialDailyModelLaunch(itemText);
  const isFirstPartyMajorModelLaunch = !isOfficialMajorModelLaunch && isFirstPartyDailyModelLaunch(itemText);
  if (isOfficialMajorModelLaunch) {
    itemText += "\nPlacement Hint: Verified major model launch. Keep in TOP competition; treat other posts as secondary observations, not official benchmark evidence.";
  } else if (isFirstPartyMajorModelLaunch) {
    itemText += "\nPlacement Hint: First-party reshare quoting the company announcement, not a direct official source. Keep in TOP competition; verify detailed claims against an official link before stating them as fact.";
  }

  return {
    sourceType,
    itemText,
    itemHasMedia,
    title: item.title,
    description: item.description,
    source: item.source,
    url: item.url,
    publisherKey: getDailyPublisherKey(item),
    sharedArticle,
    change,
    productRelease,
    radarScore: item.details?.radarScore || 0,
    radarChangelog: item.details?.sourceKind === 'radar-official' &&
      /^https:\/\/(?:blog\.github\.com|github\.blog)\/changelog\//i.test(item.url),
    plainText: plainTextContent,
    placeholders: mediaPlaceholders,
    isWelfare,
    isLowEvidenceAiWorkflowPitch: isLowEvidenceWorkflowPitch,
    isOfficialMajorModelLaunch,
    isFirstPartyMajorModelLaunch,
    isMajorProductUpdate: isMajorDailyProductUpdate({ ...item, plainText: plainTextContent }),
    published_date: item.published_date,
    isDailyTrendingProject:
      sourceType === "project" &&
      (item.details?.sourceKind === "trending-daily" || /GitHub\s+Trending/i.test(String(item.source || ""))) &&
      !/GitHub\s+Search/i.test(String(item.source || "")),
    searchText: [item.title, item.description, item.source, plainTextContent].filter(Boolean).join(" "),
    matchTokens: extractMatchTokens({
      title: item.title,
      description: item.description,
      source: item.source,
      plainText: plainTextContent,
    }),
  };
}

function isDuplicateDailyPromptCandidate(candidate, selectedCandidates) {
  const candidateUrlKey = normalizeReplayUrl(candidate?.url);
  const candidateTitle = candidate?.title || "";
  const getCandidateEventKey = (value) => getDailyPromptItemEventKey([
    `Title: ${value?.title || ""}`,
    value?.description || "",
    value?.plainText || "",
  ].join("\n"));
  const candidateEventKey = getCandidateEventKey(candidate);

  return selectedCandidates.some((existingCandidate) => {
    if (candidate.sharedArticle && candidate.sharedArticle === existingCandidate.sharedArticle) return true;
    const existingUrlKey = normalizeReplayUrl(existingCandidate?.url);
    if (candidateUrlKey && existingUrlKey && candidateUrlKey === existingUrlKey) {
      return true;
    }
    const fingerprint = dailySocialContentFingerprint(candidate);
    if (fingerprint && fingerprint === dailySocialContentFingerprint(existingCandidate)) return true;
    if (candidateEventKey && candidateEventKey === getCandidateEventKey(existingCandidate)) {
      return true;
    }

    const existingEventKey = getCandidateEventKey(existingCandidate);
    if (
      (candidateEventKey.startsWith("model-release:") || existingEventKey.startsWith("model-release:")) &&
      /政策|条款|漏洞|故障|下线|停用|封禁|限额|配额|enterprise policy|security policy|outage/i.test(
        `${candidateTitle} ${existingCandidate.title || ""}`
      )
    ) return false;

    if (!candidateTitle || !existingCandidate?.title) {
      return false;
    }

    return isSameDailyPromptEventTitle(candidateTitle, existingCandidate.title);
  });
}

// A digest and a social post may have different URLs and anchor text. Require
// a versioned name AND a distinctive measurement, not merely the same company.
function repeatedRelease(title, previous) {
  const keys = text => String(text).toLowerCase().match(/\b[a-z][\w]*-\d[\w.-]*[a-z0-9]\b|\b\d+\.\d+\s*[bt]\b/g) || [];
  const facts = keys(title);
  return facts.some(x => /[a-z]-\d/.test(x)) && facts.some(x => /^\d/.test(x)) &&
    previous.some(row => {
      const old = keys(row.headline);
      return facts.some(x => /[a-z]-\d/.test(x) && old.includes(x)) &&
        facts.some(x => /^\d/.test(x) && old.includes(x));
    });
}

function rankDailyStory(candidate, previous, ageHours) {
  const text = candidate.title + ' ' + candidate.plainText;
  // Long reports often start with reactions. Pull the actual incident and its
  // resolution from the same source before the short prompt cuts them off.
  if (candidate.sourceType === 'news' && ageHours >= 0 && ageHours < 24 &&
      /隐私|数据安全|泄露/.test(candidate.title) && !candidate.isWelfare) {
    const body = String(candidate.description || '').slice(0,6500).replace(/\[图片:[^\]]*\]/g,' ');
    const sentences = body.match(/[^。！？\n]+[。！？]/g) || [];
    const fact = sentences.find(s => s.length <= 160 && /确认|承认|披露/.test(s) &&
      /关闭|禁用|拒绝/.test(s) && /发送|发回|上传/.test(s) && /Codex|ChatGPT|Gemini|Claude/.test(s));
    const fix = sentences.find(s => s.length <= 125 && /OpenAI|Anthropic|Google|谷歌/.test(s) &&
      /已停用|已禁用|已暂停|已停止/.test(s));
    if (fact && fix && sentences.indexOf(fix) > sentences.indexOf(fact) &&
        !/传言|未经证实|尚未确认|网传|未获证实/.test(fact+fix)) {
      candidate.reportedIncident = /Codex/i.test(fact) ? 'codex' : fact.match(/ChatGPT|Gemini|Claude/i)[0].toLowerCase();
      candidate.serious = true;
      candidate.editorialPriority = Math.max(89, candidate.editorialPriority);
      const excerpts = [fact, fix].map(x=>x.trim()).join(' ');
      // A long roundup can start with unrelated promotional / reaction images.
      // Keep only a figure immediately following the verified resolution.
      const afterFix = candidate.description.split(fix.trim())[1]?.match(/^[^\[\n]{0,140}\[图片:\s*(https:[^\]\s]+)\]/)?.[1];
      const figure = afterFix && candidate.placeholders.find(p=>p.includes(']('+afterFix+')'));
      candidate.placeholders = figure ? [figure] : [];
      candidate.itemHasMedia = Boolean(figure);
      candidate.itemText = candidate.itemText.replace(/^Media References: .*$/m,()=>figure?'Media References: '+figure:'');
      candidate.title = candidate.plainText = candidate.description = excerpts;
      candidate.itemText = candidate.itemText.replace(/^News Title: .*$/m, ()=>'News Title: '+fact.trim())
        .replace(/^Content Summary: .*$/m, ()=>'Content Summary: '+excerpts) +
        '\n编辑要点：只写这处异常、已采取的措施和受影响的人。不要把历史故障说成仍在发生，不与其他公司的事故混写。不给出复现或上传敏感信息的操作。';
      return 12;
    }
  }
  if (candidate.radarScore && /private recordings|personal conversations/i.test(text) &&
      /data breach|unauthorized access/i.test(text)) {
    candidate.serious = true;
    candidate.itemText += '\n编辑要点：清楚写出可能涉及哪些记录，区分可能与确认，别暗示所有人都受影响。给录音笔使用者一个能立即做的检查，不编造产品菜单。';
    return 15;
  }
  const launch = candidate.title.match(/(?:^|\b(?:launches?|releases?|introduces?)\s+)(Grok|GPT|Gemini|Claude|DeepSeek|Qwen)[ -]?\d/i);
  if (launch && candidate.radarScore) {
    const subject = launch[1].toLowerCase();
    candidate.launchSubject = ({grok:'xai', gpt:'openai', gemini:'google', claude:'anthropic'})[subject] || subject;
    if (/\bbeta\b|preview/i.test(candidate.title)) candidate.itemText += '\n编辑要点：这是测试版，不等于正式全量。保留产品和发布主体；拿来对比的公司不是发布方。';
    if (/benchmarks?/i.test(text)) candidate.itemText += '\n编辑要点：只写标题第一个模型。厂内测试不是独立评测，必须区分。不要重述另一款旧模型。';
    candidate.editorialPriority = Math.max(75, candidate.editorialPriority);
  }
  const official = isOfficialDailyPublisher(candidate.url);
  const incident = /privacy incidents?|data (?:breach|leak)|隐私事故|数据泄露|安全事件/i.test(text);
  const response = /disclosed|apologi[sz]|auditing|confirmed|通知用户|致歉|披露|修复了/i.test(text);
  candidate.serious = incident || /隐私|privacy|数据用于训练|(?:额度|配额).{0,8}重置|reset for all .*quota/i.test(text);
  if (incident && response && official) {
    candidate.itemText += '\n编辑要点：正式披露。写清已确认的影响、正在查什么和仍不确定的部分，不当趣闻，不把整改计划写成已解决。';
    // Presentation scores alone are too late: a discussion would already have
    // taken the publisher slot before the social bucket is considered.
    candidate.editorialPriority = Math.max(candidate.editorialPriority, 108);
    return 0;
  }
  if (repeatedRelease(candidate.title, previous) && !/修复|撤回|下架|开放.{0,6}API|更正|回滚/.test(candidate.title)) return -Infinity;
  if (/招聘|招募/.test(candidate.title) && !/裁员|就业|薪资|岗位变化/.test(candidate.title)) return -Infinity;
  // Do not reward a stray AI mention several screens below an unrelated headline.
  if (!candidate.change && !hasAiRelevanceSignal(candidate.title + ' ' + candidate.plainText.slice(0,500)) &&
      !hasEditingDemo(text) && !official && candidate.description?.length > 900) return -Infinity;
  if (candidate.serious && /关闭.{0,8}为所有用户改进模型.{0,10}打开全局隐私控制/.test(text)) {
    candidate.privacySetting = true;
    candidate.editorialPriority = Math.max(33, candidate.editorialPriority);
    candidate.itemText += '\n编辑要点：这是设置说明，不是新功能或会员权益。若保留，应逐项按来源核对方向：关闭“为所有用户改进模型”，有该设置时开启全局隐私控制。标题、摘要和正文不能说两个都关。';
    return 26;
  }
  if (/我|自己/.test(text) && /注意力|专注力/.test(text) && /刷剧|电视剧|追剧/.test(text) && /token|额度/i.test(text)) {
    candidate.readerAnecdote = true;
    return -36;
  }
  if (/reset for all .*quota on|reset for all .*limits on/i.test(text) && /Link: https:\/\/x\.com\//.test(text)) {
    candidate.itemText += '\n编辑要点：消息是转述，限定具体产品，回顾年份不是额度所属年份，不代表读者个人已到账。';
    return 43;
  }
  if (/按住|拖入|选中|快捷键/.test(text) && /松开|松手|只留下|只保留|自动填入|前后对比/.test(text)) {
    candidate.itemText += '\nEvidence Scope: 操作演示，写明一次输入和实际留下的结果。不补未公布的平台支持。';
    return 40;
  }
  if (/遮住|遮挡|裁掉/.test(text) && /图片|照片/.test(text) && /模型/.test(text) && /颜色|数字|文字/.test(text)) {
    candidate.itemText += '\n编辑要点：先写原文的具体例子。读者不妨用没有个人信息的同一张图，遮住一处再问，看它会不会猜。不要用标题推断成绩或排名。';
    return 38;
  }
  if (candidate.description?.length < 60 && candidate.plainText.length < 60 && /一家|某家|某个/.test(candidate.title) &&
      !/[\d.]+[bB亿]|官方|公告/.test(candidate.title)) return -65;
  if (/开源|发布/.test(candidate.title) && /局部编辑|局部修改|多轮编辑/.test(text) && /不会影响|保留|不变/.test(text)) {
    candidate.serious = true;
    candidate.editorialPriority = Math.max(65, candidate.editorialPriority);
  }
  if (/^(?:Ask HN|提问|讨论)[：:]|同学多么[？?]?$|远离.{0,8}AI|(?:愚蠢|微商真谛|晒单炫富)/i.test(candidate.title) &&
      !/对照实验|复现步骤|实测对比/.test(text)) return -32;
  return 0;
}

export function buildDailyPromptSelection(allUnifiedData, env = {}, options = {}) {
  const excludedSourceUrls = new Set(
    (options.excludedSourceUrls || []).map(normalizeReplayUrl).filter(Boolean)
  );
  const maxItems = parsePositiveInt(env.DAILY_PROMPT_MAX_ITEMS, 24);
  const entityHardCap = parsePositiveInt(env.DAILY_PROMPT_ENTITY_HARD_CAP, 1);
  const quotas = {
    news: parsePositiveInt(env.DAILY_PROMPT_NEWS_ITEMS, 14),
    project: parsePositiveInt(env.DAILY_PROMPT_PROJECT_ITEMS, 4),
    socialMedia: parsePositiveInt(env.DAILY_PROMPT_SOCIAL_ITEMS, 3),
    paper: parsePositiveInt(env.DAILY_PROMPT_PAPER_ITEMS, 3),
  };
  const hardCaps = {
    project: parsePositiveInt(env.DAILY_PROMPT_PROJECT_HARD_CAP, 4),
  };
  const projectLikeHardCap = parsePositiveInt(
    env.DAILY_PROMPT_PROJECT_LIKE_HARD_CAP,
    hardCaps.project || 2
  );
  const preferredSourceOrder = ["project", "news", "socialMedia", "paper"];
  const buckets = new Map();
  const mergingRadar = allUnifiedData?.news?.some(item => item?.details?.radarScore);
  const mediaCandidates = [];
  const telegramImageCandidates = [];
  let itemsWithMedia = 0;
  let itemsWithoutMedia = 0;
  let rejectedNonAiCount = 0;
  let rejectedUnverifiedQuotaCount = 0;
  let rejectedTitleOnlyCount = 0;
  let rejectedModelRumorCount = 0;
  const referenceTime = Math.max(...Object.values(allUnifiedData || {}).flat()
    .filter((item) => item?.type !== 'project' && !item?.details?.radarScore)
    .map((item) => Date.parse(item?.published_date)).filter(Number.isFinite));
  // A stale cache or one future-dated feed item must not set the clock for every story.
  const editorialTime = options.now ?? Date.now();
  const knownCreatorFingerprints = new Set(Object.values(allUnifiedData || {}).flat()
    .filter((item) => getDailyPublisherKey(item) === 'creators:qiaomu-guizang')
    .map(dailySocialContentFingerprint).filter(Boolean));

  for (const items of Object.values(allUnifiedData || {})) {
    for (const originalItem of items || []) {
      const item = focusDailyDigestItem(originalItem);
      if (getDailyPublisherKey(item) !== 'creators:qiaomu-guizang'
        && knownCreatorFingerprints.has(dailySocialContentFingerprint(item))) continue;
      const candidate = buildDailyPromptCandidate(item);
      if (!candidate || !isDailySourceUrl(candidate.url)) continue;
      if (excludedSourceUrls.has(normalizeReplayUrl(candidate.url))) continue;
      // A fresh aggregator timestamp can mask a months-old article. Don't treat it as breaking news.
      if (mergingRadar && candidate.sourceType === 'news' && Number.isFinite(referenceTime)) {
        const date = new URL(candidate.url).pathname.match(/^\/(20\d\d)\/(\d\d)\/(\d\d)\//);
        if (date && referenceTime - Date.parse(date.slice(1).join('-')) > 72 * 3600000) continue;
      }
      if (candidate.sourceType === "project" && !candidate.isDailyTrendingProject) continue;
      // This pool also seeds the account FAQ. A mention of Codex in an
      // anti-detect browser's description is not a subscription use case.
      if (candidate.sourceType === 'project' &&
          /防检测(?:指纹)?浏览器|anti[- ]?detect(?:ion)?\s+(?:fingerprint\s+)?browser/i.test(
            [item.title, item.description, stripHtml(item.details?.content_html || '')].join(' '))) continue;
      if (candidate.sourceType !== "project" && normalizeGithubProjectUrl(candidate.url) && !candidate.productRelease) continue;
      if (!isAiRelevantDailyPromptCandidate(candidate)) {
        rejectedNonAiCount += 1;
        continue;
      }
      if (candidate.sourceType !== 'project' && isTitleOnlyDailyItem(candidate)) {
        rejectedTitleOnlyCount += 1;
        continue;
      }
      if (isUnconfirmedDailyModelRumor(candidate)) {
        rejectedModelRumorCount += 1;
        continue;
      }
      if (/代扣.{0,15}秒充|(?:全网最大|U投首选).{0,15}(?:信誉台|综合平台)|欢迎.{0,8}交流群|加我小号/.test(candidate.title || '')) {
        rejectedNonAiCount += 1;
        continue;
      }
      if (isUnverifiedProviderQuotaChange(candidate)) {
        rejectedUnverifiedQuotaCount += 1;
        continue;
      }
      const telegramImage = extractTelegramDailyImageCandidate(item);
      if (telegramImage) telegramImageCandidates.push(telegramImage);
      candidate.editorialPriority = getDailyEditorialPriority(candidate, editorialTime);
      // A previous-day media recap can still fill an ordinary slot. Don't
      // stack the product-launch bonus on top of the radar discovery score.
      const hours = (editorialTime - Date.parse(candidate.published_date)) / 3600000;
      candidate.olderRadarReport = item.details?.sourceKind === 'radar-media' && hours >= 24;
      if (candidate.olderRadarReport) candidate.editorialPriority = Math.min(candidate.editorialPriority, 0);
      if (candidate.change && !candidate.isWelfare) {
        // A first-party, actionable change can compete, but doesn't buy a fixed slot.
        const age = editorialTime - Date.parse(candidate.published_date);
        if (age < 0 || !(age < 48 * 3600000) || (candidate.change === 'readerUpdate' && age >= 24 * 3600000)) continue;
        // A new control with an actual choice can beat yesterday's commentary.
        // Don't give an ordinary repost a second bonus for mentioning a model.
        const choice = candidate.change === 'readerUpdate' && age < 12 * 3600000 &&
          /推理强度|推理档位|推理模式|上下文长度|免费额度/.test(candidate.title) &&
          /默认|建议|推荐|仅限/.test(candidate.description);
        const demo = candidate.change === 'readerUpdate' && age < 12 * 3600000 && hasReaderDemo(candidate.plainText);
        const priority = { incident:96, reset:85, response:80, comparison:55, readerUpdate:demo ? 112 : choice ? 104 : 62 }[candidate.change] ??
          (candidate.productRelease ? (item.details.preview ? 24 : age < 24 * 3600000 ? 60 : 42) : 68);
        candidate.editorialPriority = Math.max(candidate.editorialPriority, priority - (age > 24 * 3600000 ? 28 : 0));
      }
      const readerScore = options.replayItems && ['news', 'socialMedia'].includes(candidate.sourceType)
        ? rankDailyStory(candidate, options.replayItems, hours) : 0;
      if (!Number.isFinite(readerScore)) continue;
      candidate.score = scoreDailyPromptCandidate(candidate) + readerScore;
      // Offer an edge to fresh, inspectable examples in ordinary sources, not to
      // hype, an old repost or a change already boosted by the product/radar lane.
      if (['news','socialMedia'].includes(candidate.sourceType) && !candidate.change &&
          !candidate.radarScore && !candidate.isLowEvidenceAiWorkflowPitch && !candidate.isWelfare) {
        const age = editorialTime - dailySignalTime(item);
        // Let an inspectable before/after clip compete for its author's one
        // place. The existing fun reservation still enforces a single use.
        if (age >= 0 && age < 86400000 && candidate.sourceType === 'socialMedia' &&
            hasEditingDemo(candidate.title + ' ' + candidate.plainText)) candidate.score += 14;
        if (age >= 0 && age < 86400000 && candidate.sourceType === 'socialMedia' &&
            /(?:^|\s)1[、.][\s\S]{10,260}(?:^|\s)2[、.]/.test(candidate.plainText) &&
            /点击|选中|拖入|上传|打开/.test(candidate.plainText) &&
            /自动显示|保持.{1,8}不变|对照|对比|导出/.test(candidate.plainText)) candidate.score += 16;
        if (age >= 0 && age < 86400000 && !/吓哭|震惊|炸锅|没法活|遥遥领先|求助/.test(candidate.title) &&
            readerAngle(candidate.itemText)) candidate.score += 12;
      }
      // A syndicated experiment shouldn't inherit two freshness bonuses from
      // both its discovery rank and its editorial score well into the next day.
      if (candidate.radarScore && item.details?.sourceKind === 'radar-media' && hours > 12)
        candidate.score -= candidate.olderRadarReport ? candidate.radarScore : Math.min(candidate.radarScore, 22);

      if (!buckets.has(candidate.sourceType)) {
        buckets.set(candidate.sourceType, []);
      }
      buckets.get(candidate.sourceType).push(candidate);

      if (candidate.itemHasMedia) {
        itemsWithMedia += 1;
        mediaCandidates.push({
          title: candidate.title,
          description: candidate.description,
          source: candidate.source,
          url: candidate.url,
          plainText: candidate.plainText,
          placeholders: candidate.placeholders,
          searchText: candidate.searchText,
          matchTokens: candidate.matchTokens,
        });
      } else {
        itemsWithoutMedia += 1;
      }
    }
  }

  const orderedSourceTypes = [
    ...preferredSourceOrder,
    ...[...buckets.keys()].filter((sourceType) => !preferredSourceOrder.includes(sourceType)),
  ];
  const selectedCandidates = [];
  const selectedEntityCounts = new Map();
  const selectedPublisherCounts = new Map();
  const selectedPublisherKeys = new Set();
  let selectedProjectLikeCount = 0;

  const updateSelectedEntityCount = (candidate, delta) => {
    const entityKey = getDailyPromptEntityCountKey(candidate);
    if (!entityKey) return;
    selectedEntityCounts.set(entityKey, Math.max(0, (selectedEntityCounts.get(entityKey) || 0) + delta));
  };

  const removeSelectedCandidateAt = (index) => {
    const [removedCandidate] = selectedCandidates.splice(index, 1);
    updateSelectedEntityCount(removedCandidate, -1);
    const publisherCount = (selectedPublisherCounts.get(removedCandidate.publisherKey) || 0) - 1;
    if (publisherCount > 0) {
      selectedPublisherCounts.set(removedCandidate.publisherKey, publisherCount);
    } else {
      selectedPublisherCounts.delete(removedCandidate.publisherKey);
      selectedPublisherKeys.delete(removedCandidate.publisherKey);
    }
    if (isProjectLikeDailyPromptCandidate(removedCandidate)) {
      selectedProjectLikeCount = Math.max(0, selectedProjectLikeCount - 1);
    }
  };

  const tryAddCandidate = (candidate) => {
    if (!candidate || selectedCandidates.length >= maxItems) return false;
    if ((selectedPublisherCounts.get(candidate.publisherKey) || 0) >= 1) return false;
    const hardCap = hardCaps[candidate.sourceType];
    if (
      hardCap > 0 &&
      selectedCandidates.filter((selected) => selected.sourceType === candidate.sourceType).length >= hardCap
    ) {
      return false;
    }
    const entityKey = getDailyPromptEntityCountKey(candidate);
    if (entityHardCap > 0 && entityKey && (selectedEntityCounts.get(entityKey) || 0) >= entityHardCap) {
      return false;
    }
    const isProjectLike = isProjectLikeDailyPromptCandidate(candidate);
    if (projectLikeHardCap > 0 && isProjectLike && selectedProjectLikeCount >= projectLikeHardCap) {
      return false;
    }
    if (isDuplicateDailyPromptCandidate(candidate, selectedCandidates)) return false;
    selectedCandidates.push(candidate);
    selectedPublisherKeys.add(candidate.publisherKey);
    selectedPublisherCounts.set(candidate.publisherKey, (selectedPublisherCounts.get(candidate.publisherKey) || 0) + 1);
    updateSelectedEntityCount(candidate, 1);
    if (isProjectLike) selectedProjectLikeCount += 1;
    return true;
  };

  const priorityLaunches = [...buckets.values()]
    .flat()
    .filter((candidate) => candidate.sourceType !== 'project' &&
      (candidate.isOfficialMajorModelLaunch || candidate.isFirstPartyMajorModelLaunch || candidate.editorialPriority >= 45 ||
        (candidate.radarScore >= 60 && !candidate.olderRadarReport && !candidate.isWelfare)))
    .sort((left, right) => right.score - left.score);
  let selectedPriorityLaunches = 0;
  for (const candidate of priorityLaunches) {
    // The project quota fills before social posts. Admit demonstrated releases
    // and first-party alerts now, still charging every publisher/entity cap.
    if (selectedPriorityLaunches >= 3 && !(candidate.serious && candidate.editorialPriority >= 60)) continue;
    if (tryAddCandidate(candidate)) selectedPriorityLaunches += 1;
  }

  for (const sourceType of orderedSourceTypes) {
    const bucket = buckets.get(sourceType) || [];
    const sortedBucket = [...bucket].sort(
      (left, right) => scoreDailyPromptPresentation(right) - scoreDailyPromptPresentation(left)
    );
    const priority = sortedBucket.filter((candidate) =>
      candidate.isOfficialMajorModelLaunch || candidate.isFirstPartyMajorModelLaunch
    );
    const ordinary = sortedBucket.filter((candidate) =>
      !candidate.isOfficialMajorModelLaunch && !candidate.isFirstPartyMajorModelLaunch
    );
    const quota = quotas[sourceType] || 0;

    if (quota <= 0) continue;

    let added = selectedCandidates.filter((candidate) => candidate.sourceType === sourceType).length;
    for (const candidate of [...priority, ...ordinary]) {
      if (added >= quota || selectedCandidates.length >= maxItems) break;
      if (tryAddCandidate(candidate)) added += 1;
    }
  }

  const welfareCandidate = orderedSourceTypes
    .flatMap((sourceType) => buckets.get(sourceType) || [])
    .filter((candidate) => candidate.isWelfare)
    .sort((left, right) => right.score - left.score)[0];

  if (welfareCandidate && !selectedPublisherKeys.has(welfareCandidate.publisherKey)
    && !isDuplicateDailyPromptCandidate(welfareCandidate, selectedCandidates)) {
    if (selectedCandidates.length >= maxItems) {
      const replacementIndex = selectedCandidates.findIndex(
        (candidate) => !candidate.isWelfare && candidate.sourceType !== "project"
      );
      if (replacementIndex >= 0) {
        removeSelectedCandidateAt(replacementIndex);
      }
    }
    tryAddCandidate(welfareCandidate);
  }

  if (selectedCandidates.length < maxItems) {
    const remainingCandidates = orderedSourceTypes.flatMap((sourceType) => {
      const bucket = [...(buckets.get(sourceType) || [])].sort(
        (left, right) => scoreDailyPromptPresentation(right) - scoreDailyPromptPresentation(left)
      );
      return bucket;
    });

    for (const candidate of remainingCandidates) {
      if (selectedCandidates.length >= maxItems) break;
      tryAddCandidate(candidate);
    }
  }

  const dailyFunCandidateLimit = parsePositiveInt(env.DAILY_FUN_FALLBACK_CANDIDATES, 12);
  const rankedDailyFunCandidates = selectDailyFunCandidates(buckets, orderedSourceTypes, dailyFunCandidateLimit);
  let reservedDailyFunCandidate = null;
  const hasFunCandidateOutsidePrimary = rankedDailyFunCandidates.some(
    (candidate) => !selectedPublisherKeys.has(candidate.publisherKey) && !isDuplicateDailyPromptCandidate(candidate, selectedCandidates)
  );
  const bestFun = rankedDailyFunCandidates[0];
  const bestOutsideFun = rankedDailyFunCandidates.find((candidate) =>
    !selectedPublisherKeys.has(candidate.publisherKey) && !isDuplicateDailyPromptCandidate(candidate, selectedCandidates));
  const shouldReserveStrongerFun = bestFun && selectedCandidates.includes(bestFun)
    && scoreDailyFunCandidate(bestFun) >= 150
    && scoreDailyFunCandidate(bestFun) > scoreDailyFunCandidate(bestOutsideFun) + 40;

  if ((!hasFunCandidateOutsidePrimary || shouldReserveStrongerFun) && rankedDailyFunCandidates.length > 0 && selectedCandidates.length > 10) {
    const reserveCandidate =
      rankedDailyFunCandidates.find(
        (candidate) => selectedCandidates.includes(candidate) && candidate.sourceType !== "project" && !candidate.isWelfare
      ) ||
      rankedDailyFunCandidates.find((candidate) => selectedCandidates.includes(candidate));
    const reserveIndex = selectedCandidates.indexOf(reserveCandidate);

    if (reserveIndex >= 0) {
      removeSelectedCandidateAt(reserveIndex);
      reservedDailyFunCandidate = reserveCandidate;
    }
  }
  let dailyFunCandidates = rankedDailyFunCandidates.filter(
    (candidate) => !selectedPublisherKeys.has(candidate.publisherKey) && !isDuplicateDailyPromptCandidate(candidate, selectedCandidates)
  );

  const candidateCounts = orderedSourceTypes.reduce((acc, sourceType) => {
    acc[sourceType] = (buckets.get(sourceType) || []).length;
    return acc;
  }, {});
  const selectedCounts = orderedSourceTypes.reduce((acc, sourceType) => {
    acc[sourceType] = selectedCandidates.filter((candidate) => candidate.sourceType === sourceType).length;
    return acc;
  }, {});
  const totalCandidateCount = Object.values(candidateCounts).reduce((count, sourceCount) => count + sourceCount, 0);
  const orderedSelectedCandidates = orderSelectedDailyPromptCandidates(selectedCandidates);
  const usedPublisherKeys = new Set([
    ...selectedPublisherKeys,
    ...(reservedDailyFunCandidate ? [reservedDailyFunCandidate.publisherKey] : []),
  ]);
  for (const candidate of orderedSelectedCandidates.filter((item) =>
    item.isOfficialMajorModelLaunch || item.isFirstPartyMajorModelLaunch
  )) {
    const eventKey = getDailyPromptItemEventKey(candidate.itemText);
    const relatedObservation = [...buckets.values()].flat()
      .filter((item) => item !== candidate && item.url && item.url !== candidate.url
        && !usedPublisherKeys.has(item.publisherKey)
        && getDailyPromptItemEventKey(item.itemText) === eventKey)
      .sort((left, right) => Number(right.itemHasMedia) - Number(left.itemHasMedia))[0];
    if (!relatedObservation) continue;
    usedPublisherKeys.add(relatedObservation.publisherKey);
    candidate.itemText += `\nSecondary observation (not official evidence): ${relatedObservation.url}`;
    if (relatedObservation.plainText) {
      candidate.itemText += `\nSecondary observation summary: ${truncatePromptText(relatedObservation.plainText, 240)}`;
    }
    if (relatedObservation.placeholders.length > 0) {
      candidate.itemText += `\nSecondary media: ${relatedObservation.placeholders[0]}`;
      candidate.itemHasMedia = true;
      candidate.placeholders.push(relatedObservation.placeholders[0]);
    }
  }
  dailyFunCandidates = dailyFunCandidates.filter(
    (candidate) => !usedPublisherKeys.has(candidate.publisherKey) || candidate === reservedDailyFunCandidate
  );
  const selectedMediaCount = orderedSelectedCandidates.filter((candidate) => candidate.itemHasMedia).length;
  const allowedTopGithubProjectUrls = orderedSelectedCandidates
    .filter((candidate) => isDailyTrendingProjectCandidate(candidate) || candidate.productRelease)
    .map((candidate) => candidate.url)
    .filter(Boolean);
  const dailyFunCandidateSamples = dailyFunCandidates
    .slice(0, 5)
    .map((candidate) => summarizeDailyFunCandidate(candidate, orderedSelectedCandidates, reservedDailyFunCandidate))
    .filter(Boolean);

  return {
    selectedContentItems: orderedSelectedCandidates.map((candidate) => candidate.itemText),
    allowedTopGithubProjectUrls,
    dailyFunContentItems: dailyFunCandidates.map((candidate) => candidate.itemText),
    standaloneFunStories: collectStandaloneFunStories(buckets),
    mediaCandidates,
    telegramImageCandidates,
    itemsWithMedia,
    itemsWithoutMedia,
    totalCandidateCount,
    selectedCounts,
    selectionDiagnostics: {
      maxItems,
      quotas,
      hardCaps: {
        ...hardCaps,
        entity: entityHardCap,
        projectLike: projectLikeHardCap,
      },
      candidateCounts,
      selectedCounts,
      itemsWithMedia,
      itemsWithoutMedia,
      selectedMediaCount,
      selectedMediaInFirstFive: orderedSelectedCandidates.slice(0, 5).filter((candidate) => candidate.itemHasMedia).length,
      dailyFunCandidateCount: dailyFunCandidates.length,
      dailyFunReservedFromPrimary: Boolean(reservedDailyFunCandidate),
      dailyFunCandidateSamples,
      rejectedNonAiCount,
      rejectedUnverifiedQuotaCount,
      rejectedTitleOnlyCount,
      rejectedModelRumorCount,
      publisherCandidatesDropped: totalCandidateCount - new Set(
        [...buckets.values()].flat().map((candidate) => candidate.publisherKey)
      ).size,
      selectedProjectLikeCount,
      officialMajorModelLaunchesSelected: orderedSelectedCandidates.filter(
        (candidate) => candidate.isOfficialMajorModelLaunch
      ).length,
      firstPartyMajorModelLaunchesSelected: orderedSelectedCandidates.filter(
        (candidate) => candidate.isFirstPartyMajorModelLaunch
      ).length,
    },
  };
}
