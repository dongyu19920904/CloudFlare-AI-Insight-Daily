import test from "node:test";
import assert from "node:assert/strict";

import { getSystemPromptSummarizationStepOne } from "../src/prompt/summarizationPromptStepZero.js";
import { getSystemPromptSummarizationStepThree } from "../src/prompt/summarizationPromptStepThree.js";

test("daily prompt uses the V3 topic structure without duplicating the summary", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-08-01");

  assert.match(prompt, /## \*\*🔥 今日焦点 TOP 10\*\*/);
  assert.match(prompt, /## \*\*⚡ 产品与功能更新\*\*/);
  assert.match(prompt, /## \*\*🧪 前沿研究\*\*/);
  assert.match(prompt, /## \*\*◎ 行业变化与个人影响\*\*/);
  assert.match(prompt, /## \*\*⌘ 开源 TOP 项目\*\*/);
  assert.match(prompt, /## \*\*◉ 社媒精选\*\*/);
  assert.match(prompt, /至少输出上面五个专业栏目中的三个/);
  assert.match(prompt, /对应栏目不得只写 1 条/);
  assert.match(prompt, /约 2200-3000 个中文字符/);
  assert.match(prompt, /不要生成“今日摘要”“3分钟读懂今天”/);
  assert.doesNotMatch(prompt, /## \*\*📌 值得关注\*\*/);
  assert.doesNotMatch(prompt, /## \*\*🔮 AI趋势预测/);
});

test("daily prompt preserves date tolerance, dedupe, AI relevance, and GitHub safeguards", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-08-01");

  assert.match(prompt, /2026-08-01 当天素材/);
  assert.match(prompt, /近 12 小时.*近 24 小时.*前 48 小时/);
  assert.doesNotMatch(prompt, /48-60 小时/);
  assert.match(prompt, /转载时间不是首发时间/);
  assert.match(prompt, /暗示不是兑现/);
  assert.match(prompt, /同一 URL 只能出现一次/);
  assert.match(prompt, /纯手机、游戏主机、VPN、生活方式/);
  assert.match(prompt, /Source: GitHub Trending Daily/);
  assert.match(prompt, /最近 7 天/);
  assert.match(prompt, /GitHub Search/);
  assert.match(prompt, /今日焦点不放 GitHub 仓库推荐/);
  assert.match(prompt, /仓库推荐只写入开源 TOP 项目栏目，不得进入今日焦点/);
  assert.match(prompt, /GitHub Search、媒体报道或社媒顺手提到的仓库不能绕过当日日榜限制进入开源栏目/);
  assert.match(prompt, /进入当日日榜只证明项目当天获得关注/);
  assert.match(prompt, /不得写成“今日发布”“正式上线”或“开放使用”/);
  assert.match(prompt, /严格服从输入开头的“栏目候选预算”/);
  assert.match(prompt, /先各预留 2 条给开源 TOP 和社媒精选/);
  assert.match(prompt, /社媒原帖数量不得超过“栏目候选预算”给出的上限/);
  assert.match(prompt, /主候选 -> 去重备用/);
  assert.match(prompt, /专用区素材不得为了凑满 TOP 回流/);
  assert.doesNotMatch(prompt, /主候选 -> 去重备用 -> 尚未使用的专用区素材/);
  assert.match(prompt, /候选编号、合格数量、淘汰原因和补位过程属于内部信息/);
});

test("daily prompt rejects low-evidence promotions and requires factual media captions", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-08-01");

  assert.match(prompt, /Placement Hint: This is a low-evidence AI workflow pitch/);
  assert.match(prompt, /羊毛、优惠、代金券、免费额度、带货和强收益承诺/);
  assert.match(prompt, /Media References/);
  assert.match(prompt, /事实性短标题/);
  assert.match(prompt, /不要写 `image`、`图片`、`AI资讯图片`/);
  assert.match(prompt, /所有事实、数字、功能、价格和判断依据必须来自输入素材/);
});

test("daily prompt adapts human-writing principles without replacing the digest format", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-08-01");

  assert.match(prompt, /每条使用 3-5 个完整短句/);
  assert.match(prompt, /普通句子优先控制在 18-32 个显示字符/);
  assert.match(prompt, /原则上不得超过 55 个/);
  assert.match(prompt, /不使用分号串联两个独立判断/);
  assert.match(prompt, /最多保留 3 个最重要的/);
  assert.match(prompt, /中文正文使用全角逗号/);
  assert.match(prompt, /严格区分已经开放、邀请测试、预告即将提供、长期愿景、媒体转述和行业猜测/);
  assert.match(prompt, /标题只能写到素材能够直接证明的位置/);
  assert.match(prompt, /不得补成作者或用户已经注册、付款、部署、成功运行/);
  assert.match(prompt, /保留现有短标题、编号、Markdown 链接、图片、列表、表格和已有 FAQ 结构/);
  assert.match(prompt, /少用“这意味着”“值得关注”“意义重大”代替具体判断/);
  assert.doesNotMatch(prompt, /成稿正文严禁冒号/);
});

test("daily prompt gives plain yellow conclusions and contextual cyan source links distinct roles", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-08-01");

  assert.match(prompt, /普通新闻、研究和社媒的三级标题必须是一句 14-30 个显示字符的关键结论/);
  assert.match(prompt, /开源标题保留 `owner\/repo`/);
  assert.match(prompt, /用途说明控制在 8-16 个显示字符/);
  assert.match(prompt, /不得包含 Markdown 链接/);
  assert.match(prompt, /正文不得以 Markdown 链接开头/);
  assert.match(prompt, /第二句或首段中部/);
  assert.match(prompt, /优先链接官方来源/);
  assert.match(prompt, /二次创作的关键结论句/);
  assert.match(prompt, /6-18 字的.*黄色短结论/);
  assert.match(prompt, /今日焦点每条再从来源直接支持的数字、关键能力、限制或反常结果中选 2 个不同重点/);
  assert.match(prompt, /通常恰好保留 3 处黄色/);
  assert.match(prompt, /作者名、媒体名、情绪反应、空泛评价和来源标签不能染黄/);
  assert.match(prompt, /链接文案控制在 8-24 个显示字符/);
  assert.match(prompt, /不要把“频道整理显示、频道介绍称、频道提到、有人发帖”当固定句首/);
  assert.match(prompt, /禁止把“某某整理的技术细节”/);
  assert.match(prompt, /不能只写“实测推文”/);
  assert.match(prompt, /媒体链接只能写成“报道\/整理”/);
  assert.match(prompt, /使用 4-5 个完整短句/);
  const example = prompt.split('示例格式：')[1].split('\n![')[0];
  assert.match(example, /^### 1\. [^\[\]\n]{14,30}$/m);
  assert.match(example, /^\*\*[^*\n]{6,18}\*\*.+\[[^\]]{8,24}\]\(URL\)/m);
  assert.equal((example.match(/\*\*[^*\n]+\*\*/g) || []).length, 3);
  assert.doesNotMatch(example, /^### .*\[/m);
});

test("daily prompt uses one semantic emoji only in news body text", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-09-26");

  assert.match(prompt, /每条正文放 1 个与报道主题直接对应的 emoji/);
  assert.match(prompt, /严肃或待核实题材只用中性标记/);
  assert.match(prompt, /不要放进三级标题、来源链接文字、黄色加粗、图片说明或 FAQ/);
  assert.match(prompt, /Emoji 只是扫读标记，不替代事实与链接，不增加原定句数和字数/);
  assert.match(prompt, /不要用 🚀、📈、💰 暗示素材未证明的发布、增长或盈利/);
});

test("AI fun remains source-driven and optional without blocking the daily", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-08-01");

  assert.match(prompt, /一个人 \+ 一个工具 \+ 一个动作 \+ 一个反常结果/);
  assert.match(prompt, /12-24 个中文字符/);
  assert.match(prompt, /Hook -> What -> Punchline/);
  assert.match(prompt, /两三个真实细节/);
  assert.match(prompt, /写不出完整、有来源、有真实细节的趣闻时，省略整个栏目/);
  assert.match(prompt, /缺少趣闻不得影响其他栏目发布/);
  assert.match(prompt, /不靠“离谱、笑死、太抽象”充当笑点/);
});

test("daily prompt keeps FAQ optional, sourced, and commercially relevant", () => {
  const prompt = getSystemPromptSummarizationStepOne("2026-08-01");

  assert.match(prompt, /这是可选栏目/);
  assert.match(prompt, /优先输出 1 条/);
  assert.match(prompt, /证据不够时省略整个栏目/);
  assert.match(prompt, /推荐限当前目录里与同一工具直接相关的交付/);
  assert.match(prompt, /用户会真实搜索的具体问题/);
  assert.match(prompt, /爱窝啦·AI账号店/);
  assert.match(prompt, /已核实目录 URL/);
  assert.match(prompt, /商品目录只能证明店内公开展示某类服务/);
  assert.match(prompt, /官方公告、官方文档或官方价格页/);
  assert.match(prompt, /不得补成“十分之一、一个数量级、翻倍”等数字/);
  assert.match(prompt, /正文最多出现 1 个主站链接/);
  assert.match(prompt, /不得添加 UTM 参数/);
  assert.match(prompt, /不得自行猜测商品或分类 URL/);
  assert.match(prompt, /统一访问多个模型/);
  assert.match(prompt, /不得编造某个产品正在销售/);
  assert.match(prompt, /套餐价格、支付方式、支持地区、模型权限、调用额度/);
  assert.match(prompt, /输入没有这些官方事实时必须换一个有来源可回答的问题/);
  assert.match(prompt, /不要把 GPT-4o 当成默认主推模型/);
  assert.match(prompt, /不要输出“素材不足”“无法生成”“请补充素材”/);
  assert.match(prompt, /只输出最终 Markdown 正文/);
});

test("summary prompt asks for three progressive sentences instead of parallel headlines", () => {
  const prompt = getSystemPromptSummarizationStepThree();

  assert.match(prompt, /大事件/);
  assert.match(prompt, /主线变化/);
  assert.match(prompt, /来自不同条目.*适用限制/);
  assert.match(prompt, /不要三句都讲同一件事/);
  assert.doesNotMatch(prompt, /接住同一件事/);
  assert.match(prompt, /只给一个能核对结果的小动作/);
  assert.match(prompt, /读者判断/);
  assert.match(prompt, /不能复述第一句/);
  assert.match(prompt, /不要写成三条并列新闻/);
  assert.match(prompt, /每行 24-44 个中文字符/);
  assert.match(prompt, /只输出 3 行纯文本/);
  assert.match(prompt, /不得补成“十分之一、一个数量级、翻倍”等数字/);
});
