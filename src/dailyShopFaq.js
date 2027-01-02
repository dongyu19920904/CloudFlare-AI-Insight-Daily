import { DAILY_AIVORA_FAQ_CTA } from './dailySectionSanitizer.js';
import { parseAivoraSitemapUrls } from './opportunityAivoraLinkPolicy.js';
import { stripHtml } from './helpers.js';
import { DAILY_FAQ_SECTION, getDailyFaqTheme, matchesDailyFaqTopic, isDailyFaqPrimarySource, isRepeatedDailyFaq, insertStandaloneDailyFaq, normalizeStandaloneDailyFaqSection } from './dailyStandaloneFaq.js';
import { dailyInlineLinkRanges, extractDailyMarkdownLinks, extractNumberedDailyItems } from './dailyMarkdownItems.js';
import { dailyMediaSourceKey } from './dailySourceMedia.js';

const SITEMAP_URL = 'https://www.aivora.cn/sitemap.xml';
const CATALOG_URL = 'https://www.aivora.cn/products';
const PUBLIC_PRODUCTS_URL = 'https://www.aivora.cn/api/v1/public/products?page=1&page_size=50';
const DICTATION_HELP = 'https://help.openai.com/en/articles/12168547-voice-dictation-faq';
const FLOW_CREDITS_HELP = 'https://support.google.com/googleone/answer/16287445?hl=zh-Hans';
const GOOGLE_ACCOUNT_HELP = 'https://support.google.com/accounts/answer/40695?hl=zh-Hans';
const GROK_BUILD_HOME = 'https://grok.com/build';
const GROK_BUILD_PRICING = 'https://grok.com/pricing';
const GROK_BUILD_QUESTION = 'Cursor 改名 Grok Build，旧订阅要重买吗？';
const GROK_BUILD_RENEWAL = /^Grok\s+Plus\s*[|｜]?\s*充值续费\s*【月卡[·・]\s*含(?:Cursor|Grok Build)】$/i;
const CURSOR_RENAME = /\bCursor\b\s*(?:(?:已|经|正式|宣布|现在|突然|即将|这次)\s*){0,4}(?:改名|更名|renamed?|rebranded?|is now|becomes)/i;
const GEMINI_IOS_PLAN_PATH = /^https:\/\/www\.aivora\.cn\/products\/gemini-pro-(?:[a-z0-9]+-)*ios-monthly$/i;
const GEMINI_IOS_PLAN_NAME = /^Gemini\s+Pro\s*(?:[|｜]\s*)?iOS\s+充值\s*(?:【月卡】)?$/i;
const GEMINI_ACCOUNT_QUESTION = 'Gemini 突然打不开，是账号停用还是会员到期？';
const ACCOUNT_WORD = /账号|帐号|账户|\baccounts?\b/i;
const SUSPENSION_WORD = /停用|暂停|被封|封禁|封号|冻结|\b(?:banned|disabled|suspended)\b/i;
const MAX_OFFER_CHECKS = 3;
const SKYDIVE_RELEASE = 'https://openai.com/index/meet-skydive/';
const SKYDIVE_PRO = /^ChatGPT\s+Pro\s+(100|200|500)刀档\s*[|｜]\s*充值续费[（(]月卡[）)]$/i;
const isSkydiveStory = title => /\b(?:OpenAI|ChatGPT)\b/i.test(title) && /\bSkydive\b/i.test(title) &&
  !/复刻|仿品|传闻|泄露|第三方/.test(title);
const ANTIGRAVITY = /antigravity|反重力/i;
const MINIMAX_MODEL_FORM = 'M\\d+(?:\\.\\d+)?(?:[ -]+(?:Flash|Pro|Turbo|Highspeed|Lite|Ultra|Plus|Max)){0,3}';
const MINIMAX_HEAD_MODEL = new RegExp('\\bMiniMax[ -]+(' + MINIMAX_MODEL_FORM +
  ')(?=\\s*(?:在|登顶|登上|拿下|夺得|发布|推出|开源|获得|评测|登榜|以|$))', 'i');
const MINIMAX_PRIOR_MODEL = new RegExp('(?:相比|相较于?|较|与|对比)\\s*(?:上一(?:代|版)|前一(?:代|版))\\s*(?:MiniMax[ -]+)?(' +
  MINIMAX_MODEL_FORM + ')(?=\\s*(?:[，,（(:：]|的|$))', 'i');
const MINIMAX_FEED_PRIOR = new RegExp('相较于?\\s*MiniMax[ -]+(' + MINIMAX_MODEL_FORM +
  ')\\s*[（(][^）)]{1,36}[）)]的上一(?:版本|代)', 'i');
const DICTATION_RENEWAL_PATH = /^https:\/\/www\.aivora\.cn\/products\/chatgpt-plus-[a-z0-9-]*renewal[a-z0-9-]*$/i;
const TOPICS = [
  { name: 'ChatGPT', pattern: /chatgpt/i, slug: /chatgpt/i },
  { name: 'Claude', pattern: /claude|anthropic/i, slug: /claude/i },
  { name: 'Cursor', pattern: /cursor/i, slug: /cursor/i },
  { name: 'Gemini', pattern: /gemini|antigravity|反重力/i, slug: /gemini/i },
  { name: 'Codex', pattern: /codex/i, slug: /codex/i },
  { name: 'MiniMax', pattern: /minimax/i, slug: /minimax/i },
  { name: 'Grok', pattern: /grok/i, slug: /grok/i },
  { name: 'Perplexity', pattern: /perplexity/i, slug: /perplexity/i },
];

const FAQ_OFFICIAL_PAGES = {
  Claude: 'https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-or-max-plan',
  ChatGPT: 'https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus',
  Codex: 'https://learn.chatgpt.com/docs/pricing',
  Cursor: 'https://cursor.com/docs/account/pricing',
  Gemini: 'https://one.google.com/about/google-ai-plans/',
  Grok: 'https://x.ai/grok',
  Perplexity: 'https://www.perplexity.ai/pro',
};

function readableText(html) {
  return stripHtml(String(html || '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ''));
}

function sourceUrlKeys(text) {
  return [...String(text || '').matchAll(/https?:\/\/[^\s)]+/g)]
    .map(match => dailyMediaSourceKey(match[0])).filter(Boolean);
}

function faqSourceKey(value) {
  const key = dailyMediaSourceKey(value);
  const status = key.match(/^https:\/\/x\.com\/[\w]{1,15}\/status\/(\d+)(?:\?|$)/i)?.[1];
  return status ? 'x-status:' + status : key;
}

function faqHistorySourceKey(key) {
  // Earlier editions may only retain the known repost of the Grok Build announcement.
  return key === 'x-status:2127487396484690007' ? 'x-status:2127470300136964424' : key;
}

function miniMaxModelName(value) {
  return (value || '').toUpperCase().replace(/[- ]+/g, ' ').replace(/ [A-Z]+/g, match =>
    match.slice(0, 2) + match.slice(2).toLowerCase());
}

function miniMaxModelsIn(text) {
  return [...text.matchAll(new RegExp('\\b(' + MINIMAX_MODEL_FORM + ')(?![\\w.-])', 'gi'))]
    .map(match => miniMaxModelName(match[1]));
}

function miniMaxModelList(text) {
  const exact = new RegExp('^' + MINIMAX_MODEL_FORM + '$', 'i');
  const models = text.split('/').map(model => model.trim());
  return models.every(model => exact.test(model)) ? models.map(miniMaxModelName) : [];
}

function miniMaxCodingModels(name) {
  return miniMaxModelList(name.match(/^MiniMax\s+([^|｜]+)[|｜]\s*Coding\s+Plan\s+中转$/i)?.[1] || '');
}

function confirmsMiniMaxCodingModels(description, name) {
  const [first, ...rest] = readableText(description).split(/[。！？；;，,]/u);
  const listed = miniMaxCodingModels(name);
  const supported = miniMaxModelList(first.match(/^支持\s*(.+)$/)?.[1] || '');
  // Beyond the explicit model list, only neutral storefront boilerplate is evidence-safe.
  return listed.length > 0 && listed.length === supported.length && listed.every(model => supported.includes(model)) &&
    rest.every(clause => /^(?:选择规格后自动发货|额度和有效期请?以商品详情为准)?$/.test(clause.trim()));
}

function miniMaxComparedModel(markdown) {
  const positive = new Set();
  const denied = new Set();
  for (const sentence of positiveUseText(markdown).replace(/[*_`]/g, '').split(/[。！？!?；;\r\n]/u)) {
    if (/未|没有|无法|不(?:在|再|曾|作|计入|参加|参与|对比|是)|尚无|暂无|否认|排除|而非|并非|假设|\b(?:not|never|without|excluded)\b/i.test(sentence)) {
      miniMaxModelsIn(sentence).forEach(model => denied.add(model));
      continue;
    }
    const prior = (sentence.match(MINIMAX_PRIOR_MODEL) || sentence.match(MINIMAX_FEED_PRIOR))?.[1];
    if (prior && /(?:提升|提高|高出|多出)(?:了|约|达)?\s*[+＋]?\s*\d+(?:\.\d+)?\s*分/.test(sentence)) {
      positive.add(miniMaxModelName(prior));
    }
  }
  const [only] = positive;
  return positive.size === 1 && !denied.has(only) ? only : '';
}

function isFocusedMiniMaxFaq(faq, question, sourceCount) {
  if (sourceCount !== 1 || !/体验|试用|试跑|接进|怎么用|如何用|怎么接|如何接|自行部署/.test(question) ||
      TOPICS.some(topic => topic.name !== 'MiniMax' && matchesDailyFaqTopic(question, topic.name))) return false;
  return faq.split(/\r?\n/).slice(1).filter(line =>
    /^\s*###\s+\S/.test(line) || /^\s*[^#].*[?？](?:\*\*)?\s*$/.test(line)).length === 1;
}

function faqEditorialEvidence(article) {
  const originalLinks = new Set();
  const renameLinks = new Set();
  const miniMaxStories = new Map();
  for (const [, heading, body] of article.matchAll(/^##[ \t]+([^\r\n]+)\r?\n([\s\S]*?)(?=^##[ \t]+|(?![\s\S]))/gm)) {
    if (!/今日焦点|产品与功能|前沿研究|行业展望|开源\s*TOP|社媒精选|值得关注|AI\s*趣闻/i.test(heading)) continue;
    for (const [, title, text] of body.matchAll(/^###[ \t]+([^\r\n]+)\r?\n([\s\S]*?)(?=^###[ \t]+|(?![\s\S]))/gm)) {
      const links = new Set(extractDailyMarkdownLinks(title + '\n' + text).map(({url}) => faqSourceKey(url)).filter(Boolean));
      // Only a published benchmark about this model can establish an older-model comparison.
      const featured = miniMaxModelName(title.match(MINIMAX_HEAD_MODEL)?.[1]);
      const previous = featured && /Arena|benchmark|评测|榜/i.test(title) ? miniMaxComparedModel(text) : '';
      for (const key of links) {
        originalLinks.add(key);
        if (isGrokBuildRename(title)) renameLinks.add(key);
        if (links.size === 1 && featured) {
          miniMaxStories.set(key, { featured, previous: previous !== featured ? previous : '' });
        }
      }
    }
  }
  return { originalLinks, renameLinks, miniMaxStories };
}

function publishedFaqSources(publishedUrls, items, originalLinks) {
  return (items || []).flatMap(item => {
    const text = String(item);
    const header = text.split(/^Content(?: Summary)?:[ \t]*/m, 1)[0];
    const capture = header.match(/^Url:[ \t]*(https?:\/\/\S+)/im)?.[1];
    const captureKey = faqSourceKey(capture);
    if (!captureKey) return [];
    // The feed's explicit Link field can name the original of a captured X repost.
    const links = [...text.slice(header.length).matchAll(/(?:^|\s)Link:[ \t]+(https:\/\/[^\s<>()]+)/g)];
    const originalKey = captureKey.startsWith('x-status:') && links.length === 1
      ? faqSourceKey(links[0][1]) : '';
    const alias = originalKey.startsWith('x-status:') && originalKey !== captureKey ? originalKey : '';
    const original = alias && originalLinks.has(alias) && publishedUrls.get(alias);
    const sourceUrl = original || publishedUrls.get(captureKey);
    if (!sourceUrl) return [];
    const title = header.match(/^(?:News Title|Project Name):[ \t]*(.+)$/im)?.[1] ||
      (/^socialMedia Post by /i.test(header) ? header.match(/^Title:[ \t]*(.+)$/im)?.[1] : '') || '';
    return [{ sourceUrl, title, text, keys: alias ? [captureKey, alias] : [captureKey], usedOriginal: Boolean(original) }];
  });
}

function isGrokBuildRename(text = '') {
  const change = CURSOR_RENAME.exec(text);
  return Boolean(change && /^.{0,18}\bGrok Build\b/i.test(text.slice(change.index + change[0].length)));
}

function isGrokBuildTransitionQuestion(question) {
  return CURSOR_RENAME.test(question) ||
    (/\bGrok Build\b/i.test(question) &&
      /更名|改名|迁移|转过来|重新(?:买|订|开)|(?:旧|原|老).{0,8}(?:套餐|订阅|会员)/.test(question));
}

function faqQuestionOf(text = '') {
  const first = text.split(/\r?\n/).slice(1).find(line => line.trim())?.trim();
  const plain = first && !first.startsWith('#') && !first.startsWith('**') && /[?？]$/u.test(first) ? first : '';
  return text.match(/^###\s+([^\r\n]+)/m)?.[1] ||
    text.match(/^\*\*([^*\r\n]+[?？])\*\*\r?$/m)?.[1] || plain;
}

function grokBuildPlanFeatures(html, tier, feature) {
  const docs = String(html || '').replace(/<!--[^]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const cards = [...docs.matchAll(/<article(?=[\s>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/article>/gi)]
    .filter(([, attributes]) => [...attributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g)]
      .some(([, name, quoted, single, bare]) => name.toLowerCase() === 'id' && (quoted ?? single ?? bare) === 'plan-' + tier));
  if (cards.length !== 1) return false;
  const entries = [...cards[0][2].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(match => readableText(match[1]));
  return entries.includes(feature) && !entries.some(entry => /\b(?:not|unavailable|excludes|without|no)\b.*\bGrok Build\b|\bGrok Build\b.*\b(?:not|unavailable|excluded)\b/i.test(entry));
}

function renderGrokBuildFaq(sourceUrl, plan, product) {
  const guide = plan ? '[Grok 官方套餐表](' + GROK_BUILD_PRICING + ')显示免费档也有有限的 Build 请求，用量真不够再比较套餐。' : '';
  const offer = product ? ' 已确定要用 Plus，再核对[爱窝啦·AI账号店的 Grok Plus 续费](' + product.url + ')的交付说明。续费不是旧订阅迁移。' : '';
  return '## **❓ 相关问题**\n\n### ' + GROK_BUILD_QUESTION + '\n\n' +
    '**不用因为更名就重买。** [官方更名公告](' + sourceUrl +
    ')确认 Cursor 变成 Grok Build，但没有说明旧订阅自动迁移。先用原账号查看订阅状态和用量；' +
    (guide || '旧套餐权益以账号实际显示为准。') + offer;
}

function catalogProducts(html, urls) {
  const allowed = new Set(urls);
  return [...String(html).matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map((match) => {
      try { return { url: new URL(match[1], CATALOG_URL).href, name: readableText(match[2]) }; }
      catch { return { url: '', name: '' }; }
    })
    .filter(({ url, name }) => name && url.startsWith(`${CATALOG_URL}/`) && allowed.has(url));
}

function extractCanonical(html) {
  const match = String(html || '').match(
    /<link\b[^>]*rel=["'][^"']*canonical[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>|<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["'][^"']*canonical[^"']*["'][^>]*>/i
  );
  return match?.[1] || match?.[2] || '';
}

async function fetchText(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) throw Object.assign(new Error(`${url} returned ${response.status}`), { status: response.status });
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function loadFaqReference(url, fetchImpl, timeoutMs) {
  if (!url) return null;
  try {
    const html = await fetchText(fetchImpl, url, timeoutMs);
    const body = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
      html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] || html;
    const text = readableText(body.replace(/<(nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ''));
    if (url.startsWith('https://openai.com/index/')) {
      const steps = text.match(/(?:^|[.!?]\s+)(To (?:use|start|try|enable|access|open) [^.!?]{5,240}\bChatGPT\b[^.!?]{0,240}\.)/i)?.[1];
      return { url, text: text.slice(0, 2500), steps: steps?.length <= 320 ? steps : '' };
    }
    const start = Math.max(0, text.search(/Troubleshooting login issues|General Troubleshooting Steps|With Pro and Max plans|What is ChatGPT Plus\?|What is Claude Code\?|Choose your plan|Codex Pricing|ChatGPT Work and Codex are included|ChatGPT Plus includes Codex/i));
    return { url, text: text.slice(start, start + 2500) };
  } catch {
    return null;
  }
}

function matchesProductTopic(topic, name) {
  return topic.pattern.test(name) ||
    matchesDailyFaqTopic(name, topic.name, { name });
}

function positiveUseText(text) {
  return String(text || '').replace(/^(?:Url|Source|Published|Owner|Language|Stars Today|Total Stars|Placement Hint):.*$/gmi, '')
    .replace(/https?:\/\/[^\s)]+/gi, '').replace(
    /(?:并不是|不是|并非|而非|无需|不需要|不使用|不涉及|不用|不走|不含|不带|不支持|不提供|非)\s*(?:(?:购买|开通|通过|使用|编程|走|用|Google)\s*)?(?:Team|Business|Enterprise|企业版|团队版|API(?:\s*(?:Key|密钥|接口))?(?:\s*中转)?|密钥|接口|中转|Antigravity|反重力)(?:\s*(?:账号|会员|服务|界面|接口))?/gi, ''
  ).replace(/\b(?:not(?:\s+an?)?|without)\s+(?:API(?:\s*Key)?(?:\s+relay)?|Antigravity)\b/gi, '')
    .replace(/\bAntigravity\s+(?:is\s+)?(?:not\s+(?:used|required|supported|available|included)|excluded|unavailable)\b/gi, '');
}

// A launch can cover the consumer app and the developer API in one sentence.
// Narrow only an explicit parallel release, never a story about API access alone.
function faqDeliveryText(visible, topic, question) {
  if (!/^(ChatGPT|Gemini|Claude)$/.test(topic) || /\bAPI\b|接口|中转|密钥|开发者|SDK/i.test(question)) return visible;
  const api = '(?:the\\s+)?(?:(?:OpenAI|Anthropic|Google|ChatGPT|Claude|Gemini)\\s*)?API\\b';
  const both = '[ \\t]*(?:\\band\\b|和|与|及|、)[ \\t]*';
  return visible
    .replace(new RegExp('(' + topic + ')' + both + api, 'gi'), '$1')
    .replace(new RegExp(api + both + '(' + topic + ')', 'gi'), '$1');
}

function eligibleProduct(topic, name, sourceText) {
  sourceText = positiveUseText(sourceText);
  if (!matchesProductTopic(topic, name) || /激活|无限助手|换号|Free|接码|邀请|镜像|\bKYC\b|身份认证|补差价/i.test(name)) return false;
  const edition = sourceText.match(/\b(?:Enterprise|Business|Team)\b|企业(?:版|套餐)|团队(?:版|套餐)/i)?.[0];
  if (edition && !new RegExp(edition, 'i').test(name)) return false;
  const apiUse = !/antigravity|反重力/i.test(sourceText) && /\bAPI\b|中转|接口|密钥|Coding\s*Plan/i.test(sourceText);
  if (/中转|\bAPI\b/i.test(name)) return apiUse;
  return !apiUse && !/额度/.test(name) &&
    (!/教育|学生/.test(name) || /学生认证|教育(?:版|资格)|校园(?:认证|资格)/.test(sourceText));
}

function needsCodexPlanEvidence(topic, product) {
  return topic.name === 'Codex' && product && !topic.pattern.test(product.name);
}

function hasSubscriptionEvidence(topic, product, official) {
  if (!needsCodexPlanEvidence(topic, product)) return true;
  if (official?.url !== FAQ_OFFICIAL_PAGES.Codex) return false;
  const plan = product.name.match(/\b(Plus|Pro)\b/i)?.[1]?.toLowerCase();
  const text = String(official?.text || '').replace(/\s+/g, ' ').trim();
  const unavailable = tier => new RegExp(
    `\\b${tier}(?: plan)? (?:does not include|doesn't include|excludes) Codex\\b|` +
    `\\bnot (?:all|every) (?:ChatGPT )?${tier}(?: plans?)? includes? Codex\\b|` +
    `\\bCodex (?:is )?(?:not (?:available|included)|unavailable) (?:in|on|for|with|to) (?:the |your )?(?:ChatGPT )?${tier}\\b`, 'i'
  ).test(text);
  if (!plan || unavailable(plan)) return false;
  const explicit = new RegExp(
    `(?:^|[.!?] )(?:ChatGPT ${plan}(?: plan)? includes Codex|` +
    `(?:ChatGPT Work and )?Codex (?:is|are) included in (?:your |the )?ChatGPT ${plan}(?: plan)?)(?=[.!?](?: |$)|$)`, 'i'
  ).test(text);
  // The official Pro card inherits the Codex access listed on the Plus card.
  const plusCard = /\bGet Plus Codex on the web, in the CLI, in the IDE extension, and on iOS(?:[.!?](?=\s|$)| Cloud-based integrations\b)/i.test(text) &&
    !unavailable('plus');
  return explicit || (plusCard && (plan === 'plus' || /\bGet Pro Everything in Plus and:/i.test(text)));
}

function withoutFaqDraftOffer(block) {
  let mixed = false;
  const markdown = block.replace(/(?:\[[^\]\r\n]+\]\(https?:\/\/[^\s)]+\)|[^。！？\r\n])+[。！？]?(?:\*\*)?/gu, sentence => {
    const unlinked = sentence.replace(/\[([^\]]+)\]\(https?:\/\/(?:www\.)?aivora\.cn(?:[/?#][^\s)]*)?\)/gi, '$1');
    if (unlinked === sentence) return sentence;
    const sources = extractDailyMarkdownLinks(unlinked);
    if (!sources.length) return '';
    // Preserve citations, not unverified claims that are mixed into the draft offer.
    mixed = true;
    const direct = sentence.match(/^[ \t]*(\*\*[^*\r\n]+\*\*)/)?.[1];
    const answer = direct && !/\]\(|购买|买号|续费|充值|开通|订阅/.test(direct) ? `${direct}。` : '';
    return `${answer} 可查${sources.map(({ title, url }) => `[${title}](${url})`).join('、')}。`;
  });
  return { markdown, mixed };
}

function isChatGptDictation(title) {
  return String(title || '').split(/[；;]/u).some(part =>
    /\bChatGPT\b/i.test(part) && /听写|语音输入|\bvoice dictation\b/i.test(part) &&
    !/\bAPI\b|录音文件|语音(?:对话|通话)|voice mode/i.test(part));
}

function isNativeRenewal(name) {
  return /\bChatGPT\s+(?:Plus|Go)\b.*(?:续费|充值)/i.test(name) && !/中转|镜像|接码|额度|团队|\bAPI\b/i.test(name);
}

function isAccountSuspension(text) {
  return text.split(/[。！？!?；;\r\n，,：:]/u).some(clause => ACCOUNT_WORD.test(clause) && SUSPENSION_WORD.test(clause));
}

function isGeminiAccountRecovery(text) {
  if (!/\bGemini\b/i.test(text)) return false;
  return /(?:\bGoogle\b|谷歌)\s*(?:账号|帐号|账户|accounts?\b)\s*(?:(?:已|被|遭|曾|一度|突然|was\b|were\b|is\b|are\b|temporarily\b)\s*){0,3}(?:停用|暂停|被封|封禁|封号|冻结|banned\b|disabled\b|suspended\b)/i.test(text) ||
    /(?:\bGoogle\b|谷歌)\s*(?:停用|暂停|封禁|冻结|disabled\b|suspended\b|banned\b)了?\s*(?:(?:这位用户的|一位用户的|用户的?|这个|该|其|the\b|this\b|an?\b|its\b)\s*)?(?:账号|帐号|账户|accounts?\b)/i.test(text);
}

function publishedGeminiRecoverySource(markdown, faq, sourceItems = []) {
  const candidates = new Set(sourceItems.flatMap(item => {
    const text = String(item);
    const title = text.match(/^News Title:\s*(.+)$/im)?.[1] || '';
    const url = text.match(/^Url:\s*(https:\/\/\S+)/im)?.[1];
    return url && isGeminiAccountRecovery(title) ? [dailyMediaSourceKey(url)] : [];
  }));
  if (!candidates.size) return '';
  const published = new Set(extractDailyMarkdownLinks(markdown.replace(DAILY_FAQ_SECTION, '')).map(({ url }) => dailyMediaSourceKey(url)));
  return extractDailyMarkdownLinks(faq).find(({ url }) => {
    const key = dailyMediaSourceKey(url);
    return key && published.has(key) && candidates.has(key);
  })?.url;
}

function renderGeminiAccountRecoveryFaq(sourceUrl, product) {
  const source = `[当天的停用讨论](${sourceUrl})`;
  const help = `[Google 官方说明](${GOOGLE_ACCOUNT_HELP})`;
  const offer = product ? `账号能正常登录、只是 Pro 快到期，再看[爱窝啦·AI账号店的 ${product.name.replace(/[|｜]/g, ' ')}](${product.url})，给自己的账号续订。` : '';
  return `## **❓ 相关问题**\n\n### ${GEMINI_ACCOUNT_QUESTION}\n\n` +
    `**看到「账号已停用」，先申诉，别急着续费。** ${source}不能证明是 Gemini 导致的。按${help}申诉，充值不能解封。${offer}`;
}

function confirmsOwnGoogleAccountRenewal(description) {
  const clauses = readableText(description).split(/(?<=[。！？!?；;])/u).map(part => part.trim());
  const own = /^(?:iOS\s*(?:渠道)?\s*)?(?:(?:充值|续费|续订)\s*自己的\s*Google\s*(?:账号|帐号|账户)|(?:给|为)\s*自己的\s*Google\s*(?:账号|帐号|账户)\s*(?:充值|续费|续订))\s*(?:[，,]\s*非成品号)?[。！!；;]?$/i;
  // Every delivery statement must agree; an affirmative fragment cannot override another clause.
  const delivery = clauses.filter(part => ACCOUNT_WORD.test(part) || /充值|续费|续订|交付|发货|成品号|独享号|原号|新号|换号/.test(part));
  return delivery.length > 0 && delivery.every(part => own.test(part));
}

function hasAvailableShopOffer(html, url) {
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(match[1]);
      if ([data].flat().concat(data?.['@graph'] || []).some(item =>
        item?.['@type'] === 'Product' && item.url === url && [item.offers].flat().some(offer =>
          offer?.url === url && offer.availability === 'https://schema.org/InStock'))) return true;
    } catch { /* Only a positive current inventory signal can support this recommendation. */ }
  }
  return false;
}

async function verifyAvailableShopProduct(product, topic, sourceText, fetchImpl, timeoutMs, selection, { accountRecovery, miniMaxComparison } = {}) {
  let slug;
  const skip = reason => {
    const issues = selection.offerIssues ??= {};
    issues[reason] = (issues[reason] || 0) + 1;
    if (slug) (selection.rejectedOffers ??= []).push({ slug, reason });
    return null;
  };
  // One extra GET across the entire FAQ, never retry a negative stock or identity check.
  let stage = 'page';
  const read = async url => {
    try { return await fetchText(fetchImpl, url, timeoutMs); }
    catch (error) {
      const timeout = ['AbortError', 'TimeoutError'].includes(error.name);
      if (selection.offerRetry || !(timeout || error instanceof TypeError || [502,503,504].includes(error.status))) throw error;
      selection.offerRetry = stage + (timeout ? '-timeout' : error.status ? '-http-' + error.status : '-network');
      return fetchText(fetchImpl, url, timeoutMs);
    }
  };
  try {
    slug = new URL(product.url).pathname.split('/').pop();
    const html = await read(product.url);
    const name = readableText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '');
    const canonical = extractCanonical(html);
    if (!canonical) return skip(name ? 'page-no-canonical' : 'page-no-identity');
    if (!name) return skip('page-no-title');
    if (canonical !== product.url) return skip('page-canonical-mismatch');
    if (!eligibleProduct(topic, name, sourceText)) return skip('page-ineligible');
    // The public landing page and SKU API can disagree. Readers land on the
    // page, so a positive API flag alone cannot reverse a visible stop-sale.
    if (/当前\s*(?:已)?(?:售罄|售完|缺货|无货|下架)/.test(readableText(html)) ||
        (/["']availability["']\s*:\s*["']https?:\/\/schema\.org\/(?:OutOfStock|SoldOut|Discontinued)["']/i.test(html) &&
         !hasAvailableShopOffer(html, product.url))) return skip('page-unavailable');
    if (/半价/.test(name) && !/半价资格/.test(readableText(html))) return skip('page-discount-terms');
    stage = 'sku';
    const detail = JSON.parse(await read(new URL('/api/v1/public/products/' + encodeURIComponent(slug), CATALOG_URL).href)).data;
    if (detail?.slug !== slug || readableText(detail.title?.['zh-CN']) !== name) return skip('sku-mismatch');
    if (detail.is_sold_out !== false ||
        !detail.skus?.some(sku => sku.is_active === true && sku.is_sold_out === false &&
          (sku.stock_status === 'in_stock' || (sku.stock_status === 'low_stock' && hasAvailableShopOffer(html, product.url))))) return skip('sku-unavailable');
    if (accountRecovery && !confirmsOwnGoogleAccountRenewal(detail.description?.['zh-CN'])) return skip('account-terms');
    if (miniMaxComparison && !confirmsMiniMaxCodingModels(detail.description?.['zh-CN'], name)) return skip('model-terms');
    if (topic.name === 'Gemini' && /原号充值，非成品号。Google 账号须为 Free，且未开通过 0 元购会员。/.test(readableText(detail.description?.['zh-CN']))) {
      return { url: product.url, name, freeNoTrial: true };
    }
    return { url: product.url, name };
  } catch (error) {
    return skip(stage + (error.status ? '-http-' + error.status : '-' + error.name));
  }
}

async function addPublicCatalogProducts(context, fetchImpl, timeoutMs) {
  const candidates = new Map((context.products || []).map(product => [product.url, product]));
  try {
    const allowed = new Set(context.productUrls);
    const rows = JSON.parse(await fetchText(fetchImpl, PUBLIC_PRODUCTS_URL, timeoutMs)).data;
    for (const item of (Array.isArray(rows) ? rows.slice(0, 50) : [])) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug || '')) continue;
      const url = `${CATALOG_URL}/${item.slug}`;
      if (item.is_sold_out === true) candidates.delete(url);
      if (item.is_sold_out !== false) continue;
      const name = readableText(item.title?.['zh-CN']);
      if (name && allowed.has(url)) candidates.set(url, { url, name });
    }
  } catch { /* The already-verified listing remains available as a discovery input. */ }
  return [...candidates.values()];
}

function rankProducts(topic, sourceText, products = [], recentFaqs = []) {
  sourceText = positiveUseText(sourceText);
  const used = new Set(recentFaqs.flatMap(item => item.productUrls || []));
  return products.filter(({ name, url }) => eligibleProduct(topic, name, sourceText) && !used.has(url))
    .sort((a, b) => {
      const rank = ({ name }) => (/^(?:ChatGPT|Codex)$/.test(topic.name) && /\bPlus\b/i.test(name) ? 20 : 0) +
        (topic.name === 'Gemini' && /antigravity|反重力/i.test(sourceText) && /antigravity|反重力/i.test(name) ? 30 : 0) +
        (/续费|到期|充值/.test(sourceText)
          ? Number(/续费|充值/.test(name)) * 5
          : Number(/成品|独享/.test(name)) * 5);
      return rank(b) - rank(a);
    });
}

function selectProduct(topic, sourceText, products, recentFaqs) {
  return rankProducts(topic, sourceText, products, recentFaqs)[0];
}

// A writing comparison can suggest a reader exercise, not a model entitlement.
function writingComparison(text) {
  return /\bGPT[- ]?\d/i.test(text) && /caption|headline|配文|配字|标题/i.test(text) &&
    /human|人类/i.test(text) && /judg|prefer|评委|偏好/i.test(text);
}

export async function loadDailyShopContext(selectedItems, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  const sourceText = (selectedItems || []).join('\n');
  const visibleSourceText = sourceText.replace(/^Url:.*$/gmi, '');
  const candidateTopics = TOPICS.filter((topic) => topic.pattern.test(visibleSourceText) ||
    (topic.name === 'ChatGPT' && (visibleSourceText.split('\n').some(isSkydiveStory) ||
      (selectedItems || []).some(writingComparison))));
  const empty = {
    catalogUrl: '', topics: [], sourceText, sourceItems: selectedItems || [],
    candidateTopics: candidateTopics.map((topic) => topic.name),
  };
  if (candidateTopics.length === 0) return empty;

  try {
    const [sitemapXml, catalogHtml] = await Promise.all([
      fetchText(fetchImpl, SITEMAP_URL, timeoutMs),
      fetchText(fetchImpl, CATALOG_URL, timeoutMs).catch(() => ''),
    ]);
    const urls = parseAivoraSitemapUrls(sitemapXml);
    if (!urls.includes(CATALOG_URL)) return empty;

    const listingAvailable = extractCanonical(catalogHtml) === CATALOG_URL;
    const productPaths = urls
      .filter((url) => url.startsWith(`${CATALOG_URL}/`))
      .map((url) => new URL(url).pathname);
    const products = listingAvailable ? catalogProducts(catalogHtml, urls) : [];
    const topics = candidateTopics
      .filter((topic) => productPaths.some((path) => topic.slug.test(path)) ||
        products.some(({ name }) => matchesProductTopic(topic, name)))
      .map((topic) => topic.name);
    return {
      ...(listingAvailable && topics.length > 0 ? { ...empty, catalogUrl: CATALOG_URL, topics } : empty),
      catalogVerified: true,
      products,
      productUrls: urls.filter(url => url.startsWith(`${CATALOG_URL}/`)),
    };
  } catch (error) {
    return { ...empty, error: error?.message || String(error) };
  }
}

export function formatDailyShopPromptContext(context) {
  if (!context?.catalogUrl || !context.topics?.length) return '';
  return [
    '【已核实的主站商品目录，仅供相关问题选题】',
    `今天的资讯与当前 sitemap 中的这些公开商品类别有交集：${context.topics.join('、')}。`,
    `已核实的商品目录：${context.catalogUrl}。只允许引用这个目录 URL，不得猜测具体商品 URL。`,
    `目录中的相关交付名称：${(context.products || []).filter(({name}) =>
      TOPICS.some(topic => context.topics.includes(topic.name) &&
        (context.sourceItems || [context.sourceText || '']).some(source =>
          topic.pattern.test(String(source).replace(/^Url:.*$/gmi, '')) && eligibleProduct(topic, name, source))))
      .slice(0, 8).map(({name}) => name).join('；') || context.topics.join('、')}。`,
    '目录只证明店内公开展示这些商品类别，不证明库存或新闻中的新功能属于任一套餐，也不证明官方价格、额度、地区或政策。',
    '官网/App 账号、已有账号续费与 API 中转是不同交付。Antigravity 用途优先看含反重力的账号；明确 API/接口接入才推荐中转，不把中转写成官网会员，不承诺新闻中的新型号已在商品中开放。',
    '正文有同一工具的新闻且原始来源能回答问题时，写 1 条相关问题：先用短句解决当天的具体困扰，再按使用需求推荐一个上面列出的相关交付。每条相关问题自然带一次爱窝啦·AI账号店的相关商品入口，使用已核实的目录 URL。不要只写功能说明而漏掉推荐，不要求问句包含购买或会员。',
    '相关问题必须引用正文已使用、能证明同一条功能或政策的来源 URL，不用同品牌其他新闻代替。没有官方说明，就不说升级会员能更早收到新功能。',
    'ChatGPT 场景优先；普通个人使用优先考虑 Plus，不把最贵套餐当默认选择。免费也有的功能必须照实说，不暗示购买才能解锁，不把新功能推送等同于地区限制取消。没有相关交付或可靠来源时不硬塞商品；不要添加固定广告尾巴。',
  ].join('\n');
}

function formatDictationFaq(block, source, official = false, offer = '') {
  const eol = block.includes('\r\n') ? '\r\n' : '\n';
  const trailing = block.match(/\s*$/)?.[0] || '';
  const article = source ? ` 具体变化看[当天的听写报道](${source.url})。` : '';
  const details = official ? ` 按[OpenAI 的听写说明](${DICTATION_HELP})，转出的文字可以改完再发。`
    : ' 能不能用，以账号实际显示和官方说明为准。';
  return `### ChatGPT 实时听写，要买 Plus 才能用吗？${eol}${eol}**先看输入框里的麦克风。**${article}${details} 开会员不等于能提前收到推送。${offer}${trailing}`;
}

function dictationEvidence(official) {
  const text = official?.text || '';
  return /microphone icon/i.test(text) && /transcri\w+/i.test(text) && /edit before sending/i.test(text);
}

async function completeDictationFaq(source, block, context, result, fetchImpl, timeoutMs) {
  const used = new Set((context.recentFaqs || []).flatMap(item => item.productUrls || []));
  for (const { url } of result.links) used.add(url);
  const listed = selectProduct(TOPICS.find(topic => topic.name === 'ChatGPT'), '续费',
    (context.products || []).filter(({ name }) => isNativeRenewal(name)), context.recentFaqs);
  const url = (listed && !used.has(listed.url) ? listed.url : null) ||
    context.productUrls?.find(value => !used.has(value) && DICTATION_RENEWAL_PATH.test(value));
  result.requests += url ? 2 : 1;
  const [official, html] = await Promise.all([
    loadFaqReference(DICTATION_HELP, fetchImpl, timeoutMs),
    url ? fetchText(fetchImpl, url, timeoutMs).catch(() => '') : '',
  ]);
  if (!dictationEvidence(official)) {
    result.skipped.push({ topic: 'ChatGPT', reason: 'missing-dictation-evidence' });
    return formatDictationFaq(block, source);
  }
  const name = readableText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '');
  let offer = '';
  if (url && extractCanonical(html) === url && isNativeRenewal(name) && hasAvailableShopOffer(html, url)) {
    const halfPrice = /半价/.test(name);
    if (!halfPrice || /半价资格/.test(readableText(html))) {
      const label = halfPrice ? 'ChatGPT Plus 半价月卡' : name.replace(/[\[\]【】|｜]/g, ' ').replace(/\s+/g, ' ').trim();
      const requirement = halfPrice ? '先查半价资格，符合再看' : '可以先看';
      offer = ` 本来就准备给自己的账号续费，${requirement}[爱窝啦·AI账号店的 ${label}](${url})。`;
      result.links.push({ topic: 'ChatGPT', url, name });
    }
  }
  if (!offer) result.skipped.push({ topic: 'ChatGPT', reason: url ? 'product-check-failed' : 'no-matching-product' });
  return formatDictationFaq(block, source, true, offer);
}

export function finalizeDailyShopFaq(markdown, context = {}) {
  const content = String(markdown || '');
  const faq = content.match(DAILY_FAQ_SECTION);
  if (!faq) return content;
  const article = content.slice(0, faq.index) + content.slice(faq.index + faq[0].length);
  const sourceLinks = extractDailyMarkdownLinks(faq[0]).map(link => dailyMediaSourceKey(link.url));
  const inputUrls = new Set(sourceUrlKeys(context.sourceText));
  const articleUrls = new Set(extractDailyMarkdownLinks(article).map(link => dailyMediaSourceKey(link.url)));
  const hasInputSource = sourceLinks.some((url) => inputUrls.has(url) && articleUrls.has(url));
  const visibleFaq = faq[0].replace(/\]\(https?:\/\/[^)]+\)/g, ']');
  const visibleArticle = article.replace(/\]\(https?:\/\/[^)]+\)/g, ']');
  const hasSameTopic = (context.topics || []).some((name) => {
    const topic = TOPICS.find((item) => item.name === name);
    return topic && matchesDailyFaqTopic(visibleFaq, name, context.scene?.product) && topic.pattern.test(visibleArticle);
  });
  const allowShop = context.catalogUrl && hasInputSource && hasSameTopic;
  const allowedUrls = new Set(allowShop ? [context.catalogUrl, context.scene?.product?.url].filter(Boolean) : []);
  let kept = 0;
  const cleanedFaq = faq[0].replace(DAILY_AIVORA_FAQ_CTA, '')
    .replace(/准备比较当前公开的账号、订阅或额度服务时[^\n]*/g, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/(?:www\.)?aivora\.cn[^\s)]*)\)/gi, (_full, label, url) => {
      if (!allowedUrls.has(url) || kept >= 1) return label.replace(/爱窝啦\s*Aivora/g, '爱窝啦·AI账号店');
      kept += 1;
      const normalizedLabel = label.replace(/\*\*/g, '').replace(/爱窝啦\s*Aivora/g, '爱窝啦·AI账号店');
      return `[${normalizedLabel.includes('爱窝啦·AI账号店') ? normalizedLabel : '爱窝啦·AI账号店'}](${url})`;
    })
    .replace(/(?<!\]\()https?:\/\/(?:www\.)?aivora\.cn[^\s)<]*/gi, '')
    .replace(/\n{3,}/g, '\n\n');
  return content.slice(0, faq.index) + cleanedFaq + content.slice(faq.index + faq[0].length);
}

function faqRepositoryKey(url) {
  const source = new URL(url);
  if (!['github.com', 'www.github.com', 'raw.githubusercontent.com'].includes(source.hostname)) return '';
  return source.pathname.match(/^\/([\w.-]+\/[\w.-]+)(?:\/|$)/u)?.[1].toLowerCase() || '';
}

function editorialFaqSourceKey(url) {
  const key = dailyMediaSourceKey(url);
  if (!key) return '';
  const repository = faqRepositoryKey(url);
  return repository ? `github:${repository}` : faqHistorySourceKey(faqSourceKey(url));
}

function restoreSourceOnlyFaq(result, history = [], publishedSources = [], originalMarkdown) {
  if (DAILY_FAQ_SECTION.test(result.markdown)) return result;
  const sections = [...result.markdown.matchAll(/^##[ \t]+([^\r\n]+)\r?\n([\s\S]*?)(?=^##[ \t]+|(?![\s\S]))/gm)];
  const projectBody = sections.find(([, heading]) => /开源\s*TOP\s*项目/i.test(heading))?.[2] || '';
  const topBody = sections.find(([, heading]) => /今日焦点.*\bTOP\b/i.test(heading))?.[2] || '';
  const projects = [...projectBody.matchAll(/^###[ \t]+([^\r\n]+)\r?\n([\s\S]*?)(?=^###[ \t]+|(?![\s\S]))/gm)]
    .map(([, title, body]) => ({ title, body, project: true }));
  const usedSources = new Set(history.flatMap(item => item.sourceUrls || []).map(editorialFaqSourceKey));
  for (const { keys } of publishedSources) {
    if (keys.some(key => usedSources.has(faqHistorySourceKey(key)))) {
      keys.forEach(key => usedSources.add(faqHistorySourceKey(key)));
    }
  }
  const plain = text => text.replace(/[`*_]/g, '').replace(/\p{Extended_Pictographic}\uFE0F?/gu, '')
    .replace(/[\t ]+/g, ' ').trim();

  for (const item of [...projects, ...extractNumberedDailyItems(topBody)]) {
    const repository = item.project ? item.title.trim().replace(/^\*\*|\*\*$/g, '')
      .match(/^([\w.-]+\/[\w.-]+)(?:[ \t：:]|$)/u)?.[1] : '';
    if (item.project && !repository) continue;
    const paragraph = item.body.trimStart().split(/\r?\n[ \t]*\r?\n/, 1)[0];
    const ranges = dailyInlineLinkRanges(paragraph);
    const references = [...ranges.filter(link => !link.image).map(link => link.url), item.headingLink?.url].filter(Boolean);
    const url = references.find(value => {
      if (!/^https:\/\/[^\s()<>\\"']+$/i.test(value)) return false;
      try {
        const source = new URL(value);
        if (source.username || source.password || /(?:^|\.)aivora\.cn$/i.test(source.hostname)) return false;
        return !item.project || (source.hostname === 'github.com' && /^\/[^/]+\/[^/]+\/?$/.test(source.pathname) &&
          faqRepositoryKey(value) === repository.toLowerCase());
      } catch { return false; }
    });
    const sourceKey = editorialFaqSourceKey(url);
    // Multiple independent citations make it unsafe to attribute a detached sentence to one source.
    if (!sourceKey || usedSources.has(sourceKey) || references.some(ref => editorialFaqSourceKey(ref) !== sourceKey)) continue;

    const headline = plain(item.title);
    if (!headline || headline.length > 72 || isGrokBuildRename(headline) || /[<>{}\[\]?#！？]|融资|股价|估值|财报|对冲|押注|预测市场/.test(headline)) continue;

    // A TOP answer must come from the sentence with the citation (or the linked headline's prose).
    const cited = '\u0000';
    const prose = ranges.reduceRight((text, { start, end, image, url: inlineUrl }) => {
      const mark = !image && inlineUrl === url ? cited : ' ';
      return text.slice(0, start) + mark + text.slice(end);
    }, paragraph);
    const sentences = plain(prose).split(/(?<=[。！？])/u)
      .filter(text => item.project || url === item.headingLink?.url || text.includes(cited))
      .map(text => text.replaceAll(cited, '').trim().replace(/^(?:据\s*[，,]|[，,：:、])+\s*/u, ''));
    const fact = sentences.find(text => text.length >= 12 && text.length <= 126 &&
      /支持|实现|用于|用来|能够|允许|拆成|新增|修复|提供[^。！？]{0,24}(?:\bAPI\b|接口|插件|工具|模型|工作流|脚本|组件)/i.test(text) &&
      !/[<>{}\[\]\\]|https?:\/\/|星标|Stars|今日新增|供.{0,6}(?:查阅|参考|阅读)|(?:详情|细节).{0,12}(?:看|见|以).{0,3}原文/i.test(text));
    if (!fact) continue;
    const themeText = `${headline}\n${fact}`;
    const topics = TOPICS.filter(({ pattern }) => pattern.test(themeText));
    const theme = getDailyFaqTheme(themeText);
    const topical = theme && topics.length > 0;
    // Published history is rebuilt from question text; keep the same subject and theme visible there.
    if (topical && (getDailyFaqTheme(headline) !== theme || topics.some(({ pattern }) => !pattern.test(headline)))) continue;
    const question = item.project && !topical ? `${repository.split('/')[1]} 适合拿来做什么？` : `「${headline}」主要讲了什么？`;
    if (isRepeatedDailyFaq(question, '', history) || (topical && history.some(entry => entry.theme === theme &&
      topics.some(({ pattern }) => pattern.test(`${entry.topic || ''}\n${entry.question || ''}`))))) continue;
    const line = /[。！？]$/u.test(fact) ? fact : `${fact}。`;
    const label = item.project ? '项目仓库' : '本期引用的原文';
    const answer = `本期提到：${line} 具体范围可查[${label}](${url})，再判断是否适合手头的任务。`;
    const draft = `## **❓ 相关问题**\n\n### ${question}\n\n${answer}`;
    const faq = normalizeStandaloneDailyFaqSection(draft, url, `${item.title}\n${paragraph}`);
    if (faq) return { ...result, markdown: insertStandaloneDailyFaq(originalMarkdown ?? result.markdown, faq), usedSourceFallback: true };
  }
  return result;
}

// Product delivery is a final FAQ field, not a second model's optional writing task.
export async function ensureDailyFaqProductLinks(markdown, context = {}, { fetchImpl = fetch, timeoutMs = 1500 } = {}) {
  const content = String(markdown || '');
  const result = { markdown: content, links: [], requests: 0, skipped: [] };
  const section = content.match(DAILY_FAQ_SECTION);
  if (context.delivery) {
    const { fallback, reason, sourceOnly, draftRepeated, publishedSources } = context.delivery;
    if (!fallback) {
      if (sourceOnly) return {
        ...result, markdown: insertStandaloneDailyFaq(content, sourceOnly), usedSourceFallback: true, skipped: [{ reason }],
      };
      const replaceDraft = (why) => restoreSourceOnlyFaq({ ...result,
        markdown: section ? content.slice(0, section.index) + content.slice(section.index + section[0].length) : content,
        skipped: [{ reason: why, offerReason: reason }],
      }, context.recentFaqs, publishedSources, section ? content : undefined);
      if (section && isGrokBuildTransitionQuestion(faqQuestionOf(section[0]))) {
        return replaceDraft('grok-build-evidence-unavailable');
      }
      if (section && draftRepeated) return replaceDraft('repeated-faq');
      if (section && context.recentFaqs?.length) {
        const question = faqQuestionOf(section[0]);
        const topic = TOPICS.find(item => matchesDailyFaqTopic(question, item.name))?.name;
        const used = new Set(context.recentFaqs.flatMap(item => item.sourceUrls || []).map(url => faqHistorySourceKey(faqSourceKey(url))));
        if (isRepeatedDailyFaq(question, topic, context.recentFaqs) ||
            extractDailyMarkdownLinks(section[0]).some(({ url }) => used.has(faqHistorySourceKey(faqSourceKey(url))))) {
          return replaceDraft('repeated-faq');
        }
      }
      const recoverySource = section && publishedGeminiRecoverySource(content, section[0], context.sourceItems);
      if (recoverySource || (section && isGeminiAccountRecovery(section[0]))) {
        if (recoverySource && !isRepeatedDailyFaq(GEMINI_ACCOUNT_QUESTION, 'Gemini', context.recentFaqs)) {
          return { ...result, markdown: insertStandaloneDailyFaq(content, renderGeminiAccountRecoveryFaq(recoverySource)), skipped: [{ reason }] };
        }
        return replaceDraft(reason);
      }
      const safe = await ensureDailyFaqProductLinks(content, { ...context, delivery: null, faqHistoryUnavailable: true }, { fetchImpl, timeoutMs });
      return restoreSourceOnlyFaq({ ...safe, markdown: finalizeDailyShopFaq(safe.markdown), skipped: [{ reason }] }, context.recentFaqs, publishedSources);
    }
    const { product, topic, sourceUrl } = context.scene;
    const links = extractDailyMarkdownLinks(section?.[0] || '');
    const shopLinks = links.filter(({ url }) => /^https?:\/\/(?:www\.)?aivora\.cn(?:\/|$)/i.test(url));
    const hasApprovedDraft = !context.scene.useVerifiedCopy && context.acceptedSceneDraft && shopLinks.length === 1 &&
      shopLinks[0].url === product.url && links.some(({ url }) => url === sourceUrl);
    return {
      ...result,
      markdown: hasApprovedDraft ? content : insertStandaloneDailyFaq(content, fallback),
      links: [{ topic, ...product }],
      usedFallback: !hasApprovedDraft,
    };
  }
  if (!section) return result;
  const canRecommend = !context.faqHistoryUnavailable && context.catalogUrl === CATALOG_URL &&
    Boolean(context.products?.length || context.productUrls?.length);
  if (context.faqHistoryUnavailable) {
    result.skipped.push({ reason: 'published-faq-history-unavailable' });
  }
  const article = content.slice(0, section.index) + content.slice(section.index + section[0].length);
  const inputUrls = new Set(sourceUrlKeys(context.sourceText));
  const articleUrls = new Set(extractDailyMarkdownLinks(article).map(link => dailyMediaSourceKey(link.url)));
  const publishedSources = new Map();
  for (const item of context.sourceItems || []) {
    const text = String(item);
    const url = text.match(/^Url:\s*(https?:\/\/\S+)/im)?.[1];
    const key = dailyMediaSourceKey(url);
    if (key && inputUrls.has(key) && articleUrls.has(key)) publishedSources.set(key, {
      url, key, title: text.match(/^(?:News Title|Project Name):\s*(.+)$/im)?.[1] || '', text,
    });
  }
  const questions = [...section[0].matchAll(/^(?:###\s+([^\r\n]+)|\*\*([^*\r\n]+[?？])\*\*)\r?$/gm)];
  const plainQuestion = section[0].match(/^(##[^\r\n]*\r?\n[ \t\r\n]*)([^#*\[\]\r\n]+[?？])\r?$/m);
  if (plainQuestion) questions.unshift({ index: plainQuestion[1].length, 3: plainQuestion[2] });
  const verified = new Map();
  let codexPlanEvidence = context.scene?.official?.url === FAQ_OFFICIAL_PAGES.Codex ? context.scene.official : undefined;
  let output = section[0].slice(0, questions[0]?.index ?? section[0].length);
  if (context.faqHistoryUnavailable) output = withoutFaqDraftOffer(output).markdown;
  let dictationChecked = false;
  for (let index = 0; index < questions.length; index++) {
    const question = questions[index];
    const block = section[0].slice(question.index, questions[index + 1]?.index ?? section[0].length);
    const title = (question[1] || question[2] || question[3]).trim();
    const sources = [...block.matchAll(/\]\((https?:\/\/[^\s)]+)\)/g)].map(m => m[1]);
    let grounded = sources.map(dailyMediaSourceKey).filter(url => inputUrls.has(url) && articleUrls.has(url));
    if (isChatGptDictation(title)) {
      const knownLinksOnly = sources.every(url => url === DICTATION_HELP || /^https:\/\/(?:www\.)?aivora\.cn(?:\/|$)/i.test(url));
      const matches = [...publishedSources.values()].filter(source => isChatGptDictation(source.title) &&
        (grounded.length ? grounded.includes(source.key) : knownLinksOnly));
      const source = matches.length === 1 ? matches[0] : null;
      if (source && canRecommend && !dictationChecked && result.links.length < 2) {
        output += await completeDictationFaq(source, block, context, result, fetchImpl, timeoutMs);
        dictationChecked = true;
      } else if (source || /优先|抢先|更早|提前|第一时间/u.test(block)) {
        output += formatDictationFaq(block, source);
      } else {
        output += withoutFaqDraftOffer(block).markdown;
      }
      continue;
    }
    if (!canRecommend) {
      output += context.faqHistoryUnavailable ? withoutFaqDraftOffer(block).markdown : block;
      continue;
    }
    let recoveredSource;
    if (!grounded.length && sources.every(url => /^https:\/\/(?:www\.)?aivora\.cn(?:\/|$)/i.test(url))) {
      const subjectKey = text => text.match(/\b(?:Gemini|ChatGPT|Claude|Codex|Cursor|MiniMax|Grok|Perplexity)(?:[ \t-]+[a-z]+)?[ \t-]*\d+(?:\.\d+)*(?:[ \t-]+[a-z][a-z0-9.-]*)*\b/i)?.[0].replace(/[\s-]/g, '').toLowerCase();
      const subject = subjectKey(title);
      const matching = [...publishedSources.values()].filter(source => subject && subjectKey(source.title) === subject &&
        isDailyFaqPrimarySource(source.text, source.url) && TOPICS.some(topic =>
        context.topics?.includes(topic.name) && matchesDailyFaqTopic(title, topic.name, context.scene?.product) &&
        topic.pattern.test(source.title)));
      // Only a unique official post for the same versioned subject can restore a missing citation.
      if (matching.length === 1) {
        recoveredSource = matching[0];
        grounded = [recoveredSource.key];
      }
    }
    const topic = [TOPICS.find(item => item.name === context.scene?.topic), ...TOPICS].filter(Boolean)
      .find(item => context.topics?.includes(item.name) && matchesDailyFaqTopic(title, item.name, context.scene?.product) &&
      (context.sourceItems || [context.sourceText || '']).some(source =>
        sourceUrlKeys(source).some(url => grounded.includes(url)) && item.pattern.test(String(source).replace(/^Url:.*$/gmi, ''))));
    if (!topic || result.links.length >= 2) {
      output += block;
      continue;
    }
    const evidenceUse = grounded.map(key => publishedSources.get(key)?.text).filter(Boolean).join('\n');
    const productUse = positiveUseText(evidenceUse || `${title}\n${block.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')}`);
    const sceneProduct = context.scene?.topic === topic.name && context.scene.product;
    const candidate = (sceneProduct && eligibleProduct(topic, sceneProduct.name, productUse) &&
      !(context.recentFaqs || []).some(item => item.productUrls?.includes(sceneProduct.url)) &&
      context.products.find(({ url }) => url === sceneProduct.url)) ||
      selectProduct(topic, productUse, context.products, context.recentFaqs);
    let product = candidate && verified.get(candidate.url);
    if (candidate && !product) {
      if (context.scene?.topic === topic.name && context.scene.product?.url === candidate.url) {
        product = context.scene.product;
      } else {
        try {
          result.requests++;
          const html = await fetchText(fetchImpl, candidate.url, timeoutMs);
          const name = readableText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '');
          if (extractCanonical(html) === candidate.url && eligibleProduct(topic, name, productUse)) product = { url: candidate.url, name };
        } catch { /* Catalog/product failures leave the already-written news publishable. */ }
      }
      if (product) verified.set(product.url, product);
    }
    if (!product) {
      result.skipped.push({ topic: topic.name, reason: candidate ? 'product-check-failed' : 'no-matching-product' });
      if (!candidate || needsCodexPlanEvidence(topic, candidate)) {
        output += topic.name === 'Codex' ? withoutFaqDraftOffer(block).markdown : block;
        continue;
      }
      product = { name: candidate.name, url: CATALOG_URL };
    }
    const needsPlan = needsCodexPlanEvidence(topic, product);
    if (needsPlan && codexPlanEvidence === undefined) {
      result.requests++;
      codexPlanEvidence = await loadFaqReference(FAQ_OFFICIAL_PAGES.Codex, fetchImpl, timeoutMs);
    }
    if (needsPlan && !hasSubscriptionEvidence(topic, product, codexPlanEvidence)) {
      result.skipped.push({ topic: topic.name, reason: 'missing-subscription-evidence' });
      output += withoutFaqDraftOffer(block).markdown;
      continue;
    }
    const renewal = /续费|充值/.test(product.name);
    const codexDraft = needsPlan && renewal ? withoutFaqDraftOffer(block) : null;
    if (codexDraft?.mixed) {
      result.skipped.push({ topic: topic.name, reason: 'offer-mixed-with-source' });
      output += codexDraft.markdown;
      continue;
    }
    const antigravity = topic.name === 'Gemini' && /antigravity|反重力/i.test(productUse) && /antigravity|反重力/i.test(product.name);
    const shortName = antigravity && /成品|独享/.test(product.name) ? product.name.replace(/【[^】]*】/g, ' ') : product.name;
    const label = `爱窝啦·AI账号店的 ${shortName.replace(/[\[\]\\\r\n|｜]/g, ' ').replace(/[【】]/g, '').replace(/\s+/g, ' ').trim()}`;
    const link = `[${label}](${product.url})`;
    let replaced = false;
    const trailing = block.match(/\s*$/)?.[0] || '';
    let updated = (codexDraft?.markdown ?? block).replace(/^[^\r\n]+/, `### ${title}`)
      .replace(/^[ \t]*(?:相关商品|商品推荐)[：:][^\r\n]*\]\(https?:\/\/(?:www\.)?aivora\.cn[^)\r\n]*\)[^\r\n]*(?:\r?\n|$)/gm, '')
      .replace(/([，,。！？.!?])\s*暂不推荐(?:额外)?购买入口[。.!！]?(?=\s*$)/u, (_match, mark) => /[，,]/.test(mark) ? '。' : mark)
      .replace(/\[([^\]]+)\]\(https?:\/\/(?:www\.)?aivora\.cn(?:[/?#][^\s)]*)?\)/gi, (_match, oldLabel) => {
        if (replaced) return oldLabel;
        replaced = true;
        return link;
      });
    if (recoveredSource) {
      const attribution = /(?:Google\s*AI\s*)?官方(?:推文|公告|说明)|原文(?:介绍|说明)?/;
      const headingEnd = updated.indexOf('\n') + 1;
      const answer = updated.slice(headingEnd);
      updated = updated.slice(0, headingEnd) + (attribution.test(answer)
        ? answer.replace(attribution, label => `[${label}](${recoveredSource.url})`)
        : `${answer.trimEnd()} 可核对[本次更新的原始说明](${recoveredSource.url})。${trailing}`);
    }
    if (!replaced) {
      const login = /登录|登入|Apple\s*ID|验证|打不开/i.test(title);
      const relay = /中转|\bAPI\b/i.test(product.name);
      const need = renewal ? '已有账号可以正常使用、只是会员快到期' : `原本就想另开一个 ${topic.name} 账号`;
      const suggestion = relay
        ? `要接到自己的工具里，可看 ${link} 的当前模型列表；这是 API 中转，不是官网会员。`
        : antigravity
        ? `想用反重力写代码，可看 ${link}，具体模型以账号内显示为准。`
        : login
        ? `如果你${need}，可以再看 ${link} 的交付说明；购买不能代替登录排查。`
        : needsPlan && renewal
        ? `平时常用 Codex、已有账号快到期，可以看${link}的续费说明。`
        : `如果你${need}，可以对照 ${link} 的交付说明，看看是否适合自己的用法。`;
      updated = `${updated.trimEnd()} ${suggestion}${trailing}`;
    }
    result.links.push({ topic: topic.name, url: product.url, name: product.name });
    output += updated;
  }
  result.markdown = content.slice(0, section.index) + output + content.slice(section.index + section[0].length);
  return result;
}

// Cite the dated launch terms, not a claim about future rollout or a store guarantee.
function skydiveFaq(sourceUrl, product) {
  const tier = product?.name.match(SKYDIVE_PRO)?.[1];
  const offer = tier ? '\n\n' + (tier === '500' ? 'Pro 500 多了 Fastest 模式，跑得快，额度也用得快。' : '') +
    '已经在用 Pro ' + tier + '，快到期了？可以在[爱窝啦·AI账号店查看原号续费](' + product.url + ')。' : '';
  return '## **❓ 相关问题**\n\n### 想在 ChatGPT 里用 Skydive 操控电脑，需要什么账号？\n\n' +
    '**个人用户用 Mac，Pro 100 就能起步。** 想试[演示里的屏幕操作](' + sourceUrl + ')，不用直上最高档。' +
    '按[OpenAI 首发说明](' + SKYDIVE_RELEASE + ')，入口在 Mac 版 ChatGPT，个人 Pro 支持 100、200、500 三档，' +
    '欧洲经济区、英国和瑞士暂不在首发范围内。' + offer;
}

function useFrontendTest(scene, product) {
  return Boolean(scene.frontendBlindTest && /充值|续费/.test(product.name) && !/半价|中转|API|独享|成品/.test(product.name));
}

function sceneFallback(scene, originalFaq) {
  const { topic, sourceUrl, product, official } = scene;
  if (scene.accountRecovery) return renderGeminiAccountRecoveryFaq(sourceUrl, product);
  const sourceText = scene.useText || scene.sourceText;
  const label = product.name.replace(/【[^】]*】/g, ' ').replace(/[\[\]\\\r\n|｜]/g, ' ').replace(/\s+/g, ' ').trim();
  const link = '[爱窝啦·AI账号店的 ' + label + '](' + product.url + ')';
  const source = '[当天的使用案例](' + sourceUrl + ')';
  const header = '## **❓ 相关问题**\n\n';
  if (scene.googleRoundup) {
    const terms = scene.freeNoTrial ? '这款只给没开通过 0 元购会员的 Free 原号充值。' : '下单前先对照页面的账号要求。';
    return header + '### 看完 Google 的年度盘点，想用的 Gemini 功能要升级吗？\n\n' +
      '**别按发布数量选套餐。** 在[Google 的年度时间线](' + sourceUrl +
      ')里挑一个你真会用的功能，用现有账号试一次。能做完就先不换。只有确认卡在套餐、目标档包含它，再看' + link + '。' + terms;
  }
  if (useFrontendTest(scene, product)) {
    return header + '### 用 ' + topic + ' 做网页，怎么知道值不值得续费？\n\n' +
      '**拿最难改的那一屏试。** [这期榜单把前端开发单列](' + sourceUrl +
      ')，但投票的人没看过你的页面。把长标题和两行价格塞进同一张商品卡，让 ' + topic +
      ' 改到手机上也不挡购买按钮。能省掉你常做的返工，原账号快到期时再看' + link + '。';
  }
  if (scene.writingTest) {
    const renewal = /半价/.test(product.name) ? '原账号快到期，先查半价资格，符合再看' :
      '如果你每天都用 ' + (/ChatGPT\s+Go\b/i.test(product.name) ? 'Go' : 'Plus') + ' 改稿，快到期时再看';
    return header + '### ChatGPT 选的标题，读者就更想点吗？\n\n' +
      '**让它写，别只让它当评委。** [人和 AI 的评选对照](' + sourceUrl +
      ')里，两边的口味不一样。你和 ChatGPT 各写一个标题，隐去作者，打乱顺序发给三位读者。只问两句：想点哪个？为什么？' +
      renewal + link + '。';
  }
  if (scene.miniMaxComparison) {
    const previous = scene.miniMaxComparison;
    return header + '### 想试 MiniMax 的编程工作流，一定要等 ' + scene.miniMaxModel + ' 吗？\n\n' +
      '**先拿一条真的报错试，比背榜单有用。** [当天的评测对比](' + sourceUrl + ')提到了上一代 ' + previous +
      '；榜单成本不是你的账单。拿同一段代码跑跑，看补丁能不能过测试，再看实际花费。\n\n' +
      '只想先跑通流程，可以看' + link + '。它是 ' + previous + ' 中转，不是 ' + scene.miniMaxModel +
      ' 入口；只想测新模型，别买错。';
  }
  if (scene.dictation) {
    const check = /半价/.test(product.name) ? '先查半价资格，符合再看' : '可以看';
    return header + formatDictationFaq('', { url: sourceUrl }, true,
      ' 已有可用账号、会员快到期，' + check + link + '。');
  }
  if (scene.flow) {
    const credits = official?.url === FLOW_CREDITS_HELP && /\bFlow\b/i.test(official.text) && /点数|credits/i.test(official.text)
      ? '按[Google 的点数说明](' + FLOW_CREDITS_HELP + ')核对用量。' : '生成前以 Flow 内显示的用量为准。';
    return header + '### 用 Gemini 的 Antigravity 拍视频，Flow 点数算在哪？\n\n' +
      '**先看 Flow 余额，不用换账号试。** ' + source + '用反重力操作 Flow，' + credits +
      '缺的是编辑器入口，可以看' + link + '，别把它当 Flow 点数包买。';
  }
  const relay = /中转|\bAPI\b/i.test(product.name);
  const use = relay ? '接进自己的工具' : /代码|编程|coding|code\b|IDE\b/i.test(sourceText) ? '写代码'
    : /图片|绘图|图表|image|diagram/i.test(sourceText) ? '做图' : /语音|听写|voice/i.test(sourceText) ? '处理语音' : '试这项更新';
  const requirement = relay ? '要用 API 接入，可对照' + link + '的模型列表；中转不是官网会员。'
    : /半价/.test(product.name) ? '原账号快到期，先查半价资格，符合再看' + link + '。'
    : /续费|充值/.test(product.name) ? '想继续用原账号，等会员到期再看' + link + '。'
    : '本来就需要单独一个账号，再看' + link + '的交付说明。';
  if (topic === 'ChatGPT' && !relay && /全局隐私控制|Global Privacy Control/i.test(scene.sourceText) &&
      /改进模型|数据用于训练/.test(scene.sourceText)) {
    return header + '### ChatGPT 不想让新对话参与训练，两个开关都要关吗？\n\n' +
      '**不用。** [这两个选项](' + sourceUrl + ')管的不是一件事。到「设置 → 数据控制」关闭“为所有用户改进模型”。' +
      '如果界面有全局隐私控制，打开它才会向访问的网站发送退出信号。买会员不能替你改设置。' + requirement;
  }
  if (scene.tier && !relay) {
    return header + '### ' + topic + ' 的新功能，先看套餐还是直接续费？\n\n' +
      '**先对档位，再看入口。** ' + source + '提到了 ' + scene.tier +
      '。先在自己的订阅页核对套餐，再看客户端有没有入口。' + requirement + '续费不保证提前开放。';
  }
  const existingQuestion = originalFaq?.match(/^###\s+([^\r\n]+)/m)?.[1] ||
    originalFaq?.match(/^\*\*([^*\r\n]+[?？])\*\*\r?$/m)?.[1] || '';
  if (!scene.useVerifiedCopy && originalFaq && matchesDailyFaqTopic(existingQuestion, topic, product) &&
      extractDailyMarkdownLinks(originalFaq).some(({ url }) => dailyMediaSourceKey(url) === dailyMediaSourceKey(sourceUrl)) &&
      !/买了就|保证可用|包解锁|稳定账号|提前收到|付费即可解锁/.test(originalFaq)) {
    const ending = /免费|开放|地区|推送/.test(originalFaq) ? ' 购买不改变地区限制或开放进度。' : '';
    return withoutFaqDraftOffer(originalFaq).markdown.trimEnd() + '\n\n' + requirement + ending;
  }
  const usage = use === '试这项更新' ? '这项更新' : `用来${use}`;
  return header + '### ' + topic + ' ' + usage + '，手上的账号能先试吗？\n\n' +
    '**先用原账号试一个小任务。** 想知道从哪开始，参考' + source + '；能否用，要看自己的账号界面。' + requirement;
}

// The cited source, not the generated question, establishes the product and plan.
function faqEvidence(title, text) {
  const summary = text.split(/^(?:Content(?: Summary)?|Description):[ \t]*/im).slice(1).join(' ')
    .split(/^(?:Secondary observation|Media References|Placement Hint|Discovery Metadata|Evidence Scope):?/im, 1)[0]
    .replace(/^(?:Url|Link|Source|Author|Owner|Published):.*$/gmi, '').replace(/https?:\/\/\S+/g, '');
  const focus = value => value.split(/[；;。！!?\n]\s*(?:另一家|另一个|另据|此外|同期|与此同时|其他公司)/, 1)[0];
  const named = topic => topic.name === 'Claude' ? /claude/i : topic.pattern;
  const headline = TOPICS.filter(topic => named(topic).test(focus(title)));
  const parts = focus(summary).split(/(?<=[。！？；;!?]|\.\s)/u);
  // A roundup can change product mid-paragraph. Stop before borrowing another plan.
  const firstNamed = parts.find(part => TOPICS.some(topic => named(topic).test(part))) || '';
  // A tool used to run another model's benchmark is not the subject of the release.
  const testHarness = !headline.length && /评测|基准|得(?:到|分)?\s*\d+(?:\.\d+)?\s*分|\bbenchmark\b/i.test(summary) &&
    /(?:使用|采用|基于|通过)[^。，；\n]{1,45}(?:框架|测试环境|评测工具)|(?:tested|evaluated|benchmarked) (?:with|using|via)\b/i.test(firstNamed);
  const primary = headline.length ? headline : TOPICS.filter(topic => named(topic).test(firstNamed));
  const other = parts.findIndex(part => TOPICS.some(topic => !primary.includes(topic) && named(topic).test(part)));
  const scoped = other < 0 ? parts : parts.slice(0, other);
  const visible = positiveUseText(focus(title) + '\n' + scoped.join(' '));
  const ambiguous = testHarness || (!headline.length && primary.length !== 1) ||
    /(?:不需要|无需|不必|not require[sd]?|doesn['’]t require|without)\s*(?:购买|开通|订阅|an?\s+)?\s*(?:ChatGPT\s+)?(?:Pro|Plus|Ultra|Max)\b/i.test(visible);
  const only = visible.match(/(?:仅(?:限|面向|对|向|支持|供|开放给)?|只(?:限|向|对|供|支持|面向)|(?<!不)需要|必须(?:是|订阅)?|requires?|exclusive to|only (?:for|available to))\s*(?:(?:ChatGPT|Claude|Gemini|Google AI|Grok)\s*)?\b(Plus|Pro|Ultra|Max|Go|Team|Business|Enterprise)\b|\b(Plus|Pro|Ultra|Max|Go|Team|Business|Enterprise)(?:\s+(?:subscribers?|users?|members?|plans?))?[ -]only\b/i);
  return { visible, primary: ambiguous ? [] : primary, tier: only?.[1] || only?.[2] || '' };
}

function matchesDelivery(scene, name) {
  if (scene.rolloutPlan && !new RegExp('\\b' + scene.rolloutPlan + '\\b', 'i').test(name)) return false;
  if (scene.tier && !new RegExp('\\b' + scene.tier + '\\b', 'i').test(name)) return false;
  if (scene.miniMaxComparison) {
    const models = miniMaxCodingModels(name);
    return models.includes(scene.miniMaxComparison) && !models.includes(scene.miniMaxModel);
  }
  if (scene.dictation) return isNativeRenewal(name);
  if (scene.accountRecovery) return GEMINI_IOS_PLAN_NAME.test(name);
  if (scene.topic === 'Gemini' && ANTIGRAVITY.test(positiveUseText(scene.useText || scene.sourceText))) {
    // Require the storefront's complete affirmative delivery label, not a mention of the feature.
    return /^Gemini\s+(?:Pro|Ultra(?:\s+\d+x)?)\s*(?:[|｜]\s*)?(?:成品号|独享号)(?:【\d+(?:-\d+)?个?月(?:\s+随机发)?】)?\s*含反重力$/i.test(name.trim());
  }
  return true;
}

// Enrich only the optional FAQ, after the news body has passed publication checks.
export async function loadDailyFaqSceneContext(markdown, selectedItems, context = {}, {
  fetchImpl = fetch, timeoutMs = 5000, verifyDelivery = false,
} = {}) {
  if (verifyDelivery && !context.faqHistoryUnavailable && context.productUrls?.length &&
      (context.catalogVerified === true || context.catalogUrl === CATALOG_URL)) {
    context = { ...context, products: await addPublicCatalogProducts(context, fetchImpl, timeoutMs) };
  }
  const namedTopics = TOPICS.filter((topic) =>
    context.candidateTopics?.includes(topic.name) &&
    (context.products || []).some(({ name }) => matchesProductTopic(topic, name)))
    .map((topic) => topic.name);
  if (namedTopics.length) context = {
    ...context, catalogUrl: context.catalogUrl || CATALOG_URL,
    topics: [...new Set([...(context.topics || []), ...namedTopics])],
  };
  const draft = String(markdown || '');
  const originalFaq = draft.match(DAILY_FAQ_SECTION)?.[0];
  const faqQuestion = faqQuestionOf(originalFaq);
  const faqSources = new Set(extractDailyMarkdownLinks(originalFaq || '').map(({ url }) => faqSourceKey(url)));
  const article = draft.replace(DAILY_FAQ_SECTION, '');
  const publishedUrls = new Map(extractDailyMarkdownLinks(article).map(link => [faqSourceKey(link.url), link.url]).filter(([key]) => key));
  const { originalLinks, renameLinks, miniMaxStories } = faqEditorialEvidence(article);
  const publishedSources = publishedFaqSources(publishedUrls, selectedItems, originalLinks);
  const recent = context.recentFaqs || [];
  const usedSources = new Set(recent.flatMap(item => item.sourceUrls || []).map(url => faqHistorySourceKey(faqSourceKey(url))).filter(Boolean));
  const isUsed = evidence => evidence.keys.some(key => usedSources.has(faqHistorySourceKey(key)));
  const cited = evidence => evidence.keys.some(key => faqSources.has(key));
  const renameDraft = isGrokBuildTransitionQuestion(faqQuestion);
  const selection = {
    listedProducts: context.products?.length || 0, sitemapProducts: context.productUrls?.length || 0,
    directSources: publishedSources.filter(evidence => !evidence.usedOriginal).length,
    originalSources: publishedSources.filter(evidence => evidence.usedOriginal).length,
    duplicateSources: publishedSources.filter(isUsed).length,
    matchedSources: 0, shortlistedOffers: 0,
  };
  const withoutOffer = (reason, extra = {}) => verifyDelivery ? { ...context, delivery: {
    reason, selection, publishedSources,
    draftRepeated: [...faqSources].some(key => usedSources.has(faqHistorySourceKey(key))) || publishedSources.some(evidence => cited(evidence) && isUsed(evidence)),
    ...extra,
  } } : context;

  // A feature launch may name OpenAI, not ChatGPT. Bind the exact cited story
  // before the general Plus-first ranking, including when all Pro offers are used.
  const skydiveDraft = verifyDelivery && /\bSkydive\b/i.test(faqQuestion) && /ChatGPT/i.test(faqQuestion) &&
      /账号|账户|套餐|会员|订阅|\b(?:Plus|Pro)\b/i.test(faqQuestion);
  async function selectSkydive() {
    const story = publishedSources.find(item => cited(item) && !isUsed(item) &&
      originalLinks.has(faqSourceKey(item.sourceUrl)) && isSkydiveStory(item.title));
    if (!story || isRepeatedDailyFaq(faqQuestion, 'ChatGPT', recent)) return withoutOffer('skydive-source-unavailable');
    selection.matchedSources = 1;
    const rule = TOPICS.find(topic => topic.name === 'ChatGPT');
    const offers = context.faqHistoryUnavailable || context.catalogUrl !== CATALOG_URL ? [] :
      rankProducts(rule, '续费', context.products, recent)
        .filter(item => context.productUrls?.includes(item.url) && SKYDIVE_PRO.test(item.name))
        .sort((a, b) => Number(a.name.match(SKYDIVE_PRO)[1]) - Number(b.name.match(SKYDIVE_PRO)[1]))
        .slice(0, publishedSources.some(item => !cited(item) && !isUsed(item)) ? MAX_OFFER_CHECKS - 1 : MAX_OFFER_CHECKS);
    selection.shortlistedOffers = offers.length;
    let checkedOffers = 0;
    for (const offer of offers) {
      checkedOffers++;
      const product = await verifyAvailableShopProduct(offer, rule, '续费', fetchImpl, timeoutMs, selection);
      if (!product) continue;
      if (product.name !== offer.name) {
        selection.offerNameMismatch = true;
        continue;
      }
      const fallback = skydiveFaq(story.sourceUrl, product);
      if (isRepeatedDailyFaq(faqQuestionOf(fallback), 'ChatGPT', recent)) return withoutOffer('repeated-faq', {draftRepeated:true});
      return { ...context, scene: { topic: 'ChatGPT', product, sourceUrl: story.sourceUrl, useVerifiedCopy: true },
        delivery: { fallback, selection, checkedOffers } };
    }
    return withoutOffer('skydive-no-verified-offer', {sourceOnly:skydiveFaq(story.sourceUrl), checkedOffers});
  }
  let deferred = skydiveDraft ? await selectSkydive() : null;
  if (deferred?.scene) return deferred;

  const renameSource = verifyDelivery && publishedSources.find((evidence) =>
    !isUsed(evidence) && isGrokBuildRename(evidence.title) &&
    renameLinks.has(faqSourceKey(evidence.sourceUrl)) &&
    /^https:\/\/(?:x|twitter)\.com\/build\/status\/\d+(?:[?#]|$)/i.test(evidence.sourceUrl) &&
    (!originalFaq || renameDraft) && !isRepeatedDailyFaq(GROK_BUILD_QUESTION, 'Grok', recent));
  if (renameSource) {
    const [about, plans] = await Promise.all([GROK_BUILD_HOME, GROK_BUILD_PRICING]
      .map(url => fetchText(fetchImpl, url, timeoutMs).catch(() => '')));
    if (/\bCursor is now Grok Build\b/i.test(readableText(about))) {
      selection.matchedSources = 1;
      const free = grokBuildPlanFeatures(plans, 'free', 'Limited Grok Build agent requests');
      const supportsPlus = grokBuildPlanFeatures(plans, 'plus', 'Grok Build');
      let product = null;
      if (!context.faqHistoryUnavailable && (context.catalogVerified || context.catalogUrl === CATALOG_URL) && supportsPlus) {
        const freshProduct = context.products?.find(({ url, name }) => context.productUrls?.includes(url) &&
          GROK_BUILD_RENEWAL.test(name) && !recent.some(item => item.productUrls?.includes(url)));
        if (freshProduct) {
          selection.shortlistedOffers = 1;
          const verified = await verifyAvailableShopProduct(freshProduct, TOPICS.find(topic => topic.name === 'Grok'),
            'Grok Build 续费', fetchImpl, timeoutMs, selection);
          if (verified && GROK_BUILD_RENEWAL.test(verified.name)) product = verified;
        }
      }
      const copy = renderGrokBuildFaq(renameSource.sourceUrl, free, product);
      const checkedOffers = selection.shortlistedOffers;
      if (!product) deferred = withoutOffer('grok-build-no-verified-offer', { sourceOnly: copy, checkedOffers });
      else return { ...context, scene: { topic: 'Grok', product, sourceUrl: renameSource.sourceUrl, useVerifiedCopy: true },
        delivery: { fallback: copy, selection, checkedOffers } };
    }
  }

  if (context.faqHistoryUnavailable) return deferred || withoutOffer('published-faq-history-unavailable');
  if (!context.catalogUrl || !context.topics?.length) return deferred || withoutOffer('verified-catalog-unavailable');
  const candidates = publishedSources.flatMap((evidence) => {
    const { title, text, sourceUrl } = evidence;
    const { visible, primary, tier } = verifyDelivery ? faqEvidence(title, text) : { visible: text.replace(/^Url:.*$/gmi, '') };
    // “也支持 Codex 等 Agent 调用” describes a different tool. An
    // incidental integration must not consume a scarce checkout check.
    const compatible = /(?:还|也)?支持\s*Codex\s*等\s*(?:Agent|智能体)调用/gi;
    if (verifyDelivery && primary.length === 1 && primary[0].name === 'Codex' &&
        !/Codex/i.test(visible.replace(compatible, ''))) return [];
    // Refusals describe an incident, not a reason to buy a different account or tool.
    if (verifyDelivery && /无法显示此回复|网络安全请求|安全(?:审查|拦截|拒答)|无故拒答|拒答截断|trusted access for cyber/i.test(visible)) return [];
    // A quoted-reply failure is not a Codex use case or a reason to upgrade.
    if (verifyDelivery && /:codex-annotation\b|引用(?:回复|回答|提问|片段).{0,24}(?:报错|失败|卡住|截断|不回复)/i.test(visible)) return [];
    if (verifyDelivery && !tier && !/泄露|传闻|rumou?r|leaked/i.test(title) &&
        writingComparison(title + ' ' + (text.match(/^Content(?: Summary)?: (.+)$/m)?.[1] || '')) &&
        context.topics.includes('ChatGPT')) {
      return [{ topic: 'ChatGPT', sourceUrl, sourceText: text, sourceKeys: evidence.keys,
        writingTest: true, useText: 'ChatGPT 写作盲测', score: 0 }];
    }
    if (verifyDelivery && (/\bSkydive\b/i.test(visible) || (skydiveDraft && cited(evidence)))) return [];
    // A changelog may mention Business for a second capability, or just a team
    // dinner. Scope the offer to an explicitly confirmed rollout, not that aside.
    const namedPlan = verifyDelivery && !tier &&
      sourceUrl === 'https://help.openai.com/en/articles/6825453-chatgpt-release-notes' &&
      title.match(/\b(?:on|for) ChatGPT (Plus|Pro)$/i)?.[1];
    const rolloutPlan = namedPlan && new RegExp('^Content Summary: We[’\\x27]re rolling out [^.\\n]{1,140} (?:on|for|to) ChatGPT ' +
      namedPlan + '\\.', 'im').test(text) ? namedPlan : '';
    const googleRecovery = verifyDelivery && isGeminiAccountRecovery(title);
    const exactFaq = topic => cited(evidence) && matchesDailyFaqTopic(faqQuestion, topic.name);
    return TOPICS.filter((topic) => context.topics.includes(topic.name) && topic.pattern.test(visible) &&
      (!verifyDelivery || (title && !/IPO|融资|市值|估值|股价|黑洞|论文|诉讼|财报|裁员|收购|泄露|传闻/i.test(title) &&
        !(topic.name === 'Gemini' && isAccountSuspension(title) && !googleRecovery) &&
        !(/^(?:Grok|Cursor)$/.test(topic.name) && isGrokBuildRename(title)) &&
        (primary.includes(topic) || /^Project Name:/im.test(text)))))
      .flatMap((topic) => {
        const faqMatch = exactFaq(topic);
        const accountRecovery = topic.name === 'Gemini' && googleRecovery;
        const miniMaxModel = verifyDelivery && topic.name === 'MiniMax' ? miniMaxModelName(title.match(MINIMAX_HEAD_MODEL)?.[1]) : '';
        const miniMaxStory = miniMaxStories.get(faqSourceKey(sourceUrl));
        const miniMaxComparison = miniMaxModel && miniMaxStory?.featured === miniMaxModel && miniMaxStory.previous &&
          miniMaxComparedModel(visible) === miniMaxStory.previous ? miniMaxStory.previous : '';
        if (verifyDelivery && topic.name === 'MiniMax' && (!miniMaxComparison ||
            (originalFaq && (!faqMatch || !isFocusedMiniMaxFaq(originalFaq, faqQuestion, faqSources.size))))) return [];
        return [{ topic: topic.name, sourceUrl, sourceText: text, sourceKeys: evidence.keys, faqMatch, tier: verifyDelivery ? tier : '',
          rolloutPlan,
          useText: rolloutPlan ? title : accountRecovery ? 'Gemini 续费' : miniMaxComparison ? 'MiniMax 编程工作流 API' :
            verifyDelivery ? faqDeliveryText(visible, topic.name, faqMatch ? faqQuestion : '') +
              (faqMatch && /续费|到期|充值/.test(faqQuestion) ? ' 续费' : '') :
            faqMatch ? withoutFaqDraftOffer(originalFaq).markdown : text,
          accountRecovery, miniMaxModel, miniMaxComparison,
          frontendBlindTest: verifyDelivery && /^(?:Gemini|ChatGPT)$/.test(topic.name) &&
            /Arena/i.test(text) && /前端开发榜/.test(text) && /匿名盲测/.test(text) && /综合榜/.test(text),
          dictation: verifyDelivery && topic.name === 'ChatGPT' && isChatGptDictation(title),
          flow: verifyDelivery && topic.name === 'Gemini' && /\bGoogle Flow\b/i.test(visible) && ANTIGRAVITY.test(positiveUseText(visible)),
          score: (faqMatch ? 70 : cited(evidence) ? 50 : 0) + (/^(?:ChatGPT|Codex)$/.test(topic.name) ? 20 : 0) +
            (/skill|技能|工作流|编程|写代码/i.test(visible) ? 10 : 0) -
            (/登录|登入|OAuth|打不开|无法访问|封号/i.test(visible) ? 30 : 0),
        }];
      });
  });
  const fresh = candidates.filter((candidate) => !isUsed({ keys: candidate.sourceKeys }) && !recent.some((item) =>
    (item.topic?.toLowerCase() === candidate.topic.toLowerCase() && item.theme &&
      item.theme === getDailyFaqTheme(candidate.faqMatch ? faqQuestion : candidate.useText)))).sort((a, b) => b.score - a.score);
  selection.matchedSources = fresh.length;
  if (!fresh.length) return deferred || withoutOffer('no-fresh-published-source');
  const offersFor = (candidate) => {
    const rule = TOPICS.find(topic => topic.name === candidate.topic);
    let products = context.products || [];
    if (verifyDelivery && candidate.dictation) {
      const named = new Set(products.map(({ url }) => url));
      products = products.concat((context.productUrls || []).filter(url => DICTATION_RENEWAL_PATH.test(url) && !named.has(url))
        .map(url => ({ url, name: 'ChatGPT Plus 续费' })));
    }
    if (candidate.accountRecovery) {
      const named = new Set(products.map(({ url }) => url));
      products = products.concat((context.productUrls || []).filter(url => GEMINI_IOS_PLAN_PATH.test(url) && !named.has(url))
        .map(url => ({url, name: 'Gemini Pro iOS 充值'})));
    }
    if (candidate.writingTest) {
      // Full-price and discounted renewals can have different URLs but solve the same need.
      const renewal = name => /续费|充值/.test(name) && name.match(/ChatGPT\s+(Plus|Go)\b/i)?.[1].toLowerCase();
      const seen = new Set(products.filter(p => recent.some(r => r.productUrls?.includes(p.url))).map(p => renewal(p.name)));
      products = products.filter(({ name }) => renewal(name) && !seen.has(renewal(name)));
    }
    if (verifyDelivery) products = products.filter(({ url, name }) =>
      context.productUrls?.includes(url) && matchesDelivery(candidate, name));
    else if (candidate.topic === 'ChatGPT' && isChatGptDictation(candidate.sourceText.split('\n')[0])) return [];
    return rankProducts(rule, candidate.dictation ? '续费' : candidate.useText, products, recent);
  };
  const references = new Map();
  async function verifyScene({ product, ...scene }) {
    const rule = TOPICS.find((topic) => topic.name === scene.topic);
    const sourceUrl = new URL(scene.sourceUrl);
    const useText = scene.useText;
    const repository = sourceUrl.pathname.split('/').filter(Boolean);
    // Reuse the existing reference request for the cited release, not a generic plan page.
    const release = verifyDelivery && scene.topic === 'ChatGPT' && scene.faqMatch && !scene.dictation &&
      /^https:\/\/openai\.com\/index\/[a-z0-9-]+\/?$/.test(scene.sourceUrl) &&
      !/登录|登入|OAuth|Apple\s*ID|sign.?in|中转|\bAPI\b/i.test(useText);
    // A repository can document its integration, not the ChatGPT plan that runs Codex.
    const officialUrl = scene.accountRecovery ? GOOGLE_ACCOUNT_HELP : scene.dictation ? DICTATION_HELP : scene.flow ? FLOW_CREDITS_HELP
      : needsCodexPlanEvidence(rule, product) ? FAQ_OFFICIAL_PAGES.Codex
      : sourceUrl.hostname === 'github.com' && repository.length === 2
      ? 'https://raw.githubusercontent.com/' + repository.map(encodeURIComponent).join('/') + '/HEAD/README.md'
      : scene.topic === 'ChatGPT' && /登录|登入|OAuth|Apple\s*ID|sign.?in/i.test(scene.sourceText)
      ? 'https://help.openai.com/en/articles/7426629-why-cant-i-log-in-to-chatgpt'
      : release ? scene.sourceUrl.replace(/\/?$/, '/')
      : scene.topic === 'Gemini' && ANTIGRAVITY.test(positiveUseText(useText))
      ? 'https://antigravity.google/pricing' : FAQ_OFFICIAL_PAGES[scene.topic];
    if (!references.has(officialUrl)) references.set(officialUrl, loadFaqReference(officialUrl, fetchImpl, timeoutMs));
    const [official, verified] = await Promise.all([
      references.get(officialUrl),
      product ? verifyDelivery ? verifyAvailableShopProduct(product, rule, useText, fetchImpl, timeoutMs, selection, scene)
        : fetchText(fetchImpl, product.url, timeoutMs).then(html => {
          const name = readableText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '');
          return extractCanonical(html) === product.url && eligibleProduct(rule, name, useText) ? { ...product, name } : null;
        }).catch(() => null) : null,
    ]);
    const hasRecoveryEvidence = !scene.accountRecovery || (/停用|disabled/i.test(official?.text || '') && /申诉|appeal/i.test(official?.text || ''));
    const rejected = !verified ? 'delivery-or-stock' : !matchesDelivery(scene, verified.name) ? 'delivery-mismatch' :
      !hasSubscriptionEvidence(rule, verified, official) || !hasRecoveryEvidence || (scene.dictation && !dictationEvidence(official))
        ? 'missing-evidence' : '';
    const {freeNoTrial, ...offer} = verified || {};
    const googleRoundup = verifyDelivery && scene.topic === 'Gemini' && sourceUrl.hostname === 'blog.google' &&
      /^Content Summary: .*(?:month-by-month|year in review).*Gemini/im.test(scene.sourceText) &&
      /续费|充值/.test(offer.name) && !/中转|API/.test(offer.name);
    return { ...scene, official, product: rejected ? null : offer, rejected, freeNoTrial, googleRoundup };
  }
  const ranked = fresh.map(candidate => {
    let offers = offersFor(candidate);
    // A replacement question can be checked before spending a scarce verification slot.
    if (verifyDelivery && recent.length && !candidate.faqMatch) {
      offers = offers.filter(product => !isRepeatedDailyFaq(
        faqQuestionOf(sceneFallback({ ...candidate, product }, '')), candidate.topic, recent));
    }
    return { candidate, offers };
  });
  if (!verifyDelivery) {
    const { candidate, offers } = ranked.find(entry => entry.offers.length) || ranked[0];
    return { ...context, scene: await verifyScene({ ...candidate, product: offers[0] }) };
  }
  const picks = [];
  const shortlistedSources = new Set();
  const usedOffers = new Set();
  for (const { candidate, offers } of ranked) {
    const product = offers.find(offer => !usedOffers.has(offer.url));
    if (!product || candidate.sourceKeys.some(key => shortlistedSources.has(key))) continue;
    picks.push({ ...candidate, product });
    candidate.sourceKeys.forEach(key => shortlistedSources.add(key));
    usedOffers.add(product.url);
    if (picks.length === 1 && candidate.faqMatch) {
      const alternate = offers.find(offer => !usedOffers.has(offer.url));
      if (alternate) {
        picks.push({ ...candidate, product: alternate });
        usedOffers.add(alternate.url);
      }
    }
    if (picks.length >= MAX_OFFER_CHECKS) break;
  }
  for (const { candidate, offers } of ranked) {
    if (picks.length >= MAX_OFFER_CHECKS) break;
    for (const product of offers) {
      if (picks.length >= MAX_OFFER_CHECKS) break;
      if (!picks.some(pick => pick.sourceUrl === candidate.sourceUrl && pick.topic === candidate.topic && pick.product.url === product.url)) {
        picks.push({ ...candidate, product });
      }
    }
  }
  let checkedOffers = deferred?.delivery.checkedOffers || 0;
  picks.length = Math.min(picks.length, MAX_OFFER_CHECKS - checkedOffers);
  selection.failures = {};
  function reject(reason) {
    selection.failures[reason] = (selection.failures[reason] || 0) + 1;
    return null;
  }
  async function check(pick) {
    checkedOffers++;
    const scene = await verifyScene(pick);
    if (!scene.product) return reject(scene.rejected);
    // For deliveries that are easily confused, do not let prose change the verified terms.
    scene.useVerifiedCopy = scene.googleRoundup || Boolean(scene.tier) || scene.writingTest || scene.accountRecovery || scene.dictation || scene.flow || useFrontendTest(scene, scene.product) || /中转|\bAPI\b/i.test(scene.product.name) ||
      (scene.topic === 'Gemini' && ANTIGRAVITY.test(positiveUseText(scene.useText)));
    const fallback = sceneFallback(scene, originalFaq);
    const question = fallback.match(/^###\s+([^\r\n]+)/m)?.[1] || fallback.match(/^\*\*([^*\r\n]+[?？])\*\*\r?$/m)?.[1];
    if (isRepeatedDailyFaq(question, scene.topic, recent)) return reject('repeated-question');
    return { ...context, scene, delivery: { fallback } };
  }
  selection.shortlistedOffers = checkedOffers + picks.length;
  if (!picks.length) return deferred || withoutOffer('no-matching-unused-product');
  const completed = await check(picks[0]) || (await Promise.all(picks.slice(1).map(check))).find(Boolean) ||
    deferred || withoutOffer('no-candidate-passed-offer-checks');
  return { ...completed, delivery: { ...completed.delivery, checkedOffers, selection } };
}
