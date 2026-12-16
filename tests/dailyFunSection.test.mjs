import test from "node:test";
import assert from "node:assert/strict";

import {
  DAILY_FUN_WRITING_GUIDANCE,
  buildStandaloneDailyFunPromptInput,
  insertDailyFunSection,
  normalizeStandaloneDailyFunSection,
  selectStandaloneDailyFunCandidates,
} from "../src/dailyFunSection.js";
import { getSystemPromptSummarizationStepOne } from "../src/prompt/summarizationPromptStepZero.js";
import { buildDailyPromptSelection } from "../src/dailyPromptSelection.js";

test("an unused first-person story survives when TOP borrows both fun candidates", () => {
  const used = [
    "https://x.com/sama/status/2132515465570419164",
    "https://www.bestblogs.dev/en/status/2132507931153490419",
  ];
  const draft = used.map(url => "[今天的更新](" + url + ")").join("\n");
  const borrowed = used.map(url => "News Title: 模型更新\nUrl: " + url);
  const story = {
    type: "news", source: "Linux.do", url: "https://linux.do/t/topic/3361460",
    title: "DeepSekk-V4.1-Flash-1214 鹈鹕测试 VS 1212发布的GPT-6.3-ASTRA",
    description: "用HTM画鹈鹕骑自行车的动画。DeepSeek Harness 消耗时间：37分21秒，消耗余额：3.20 RMB。笑死了，就是因为它消耗了我三块钱测试，我决定发一个帖子，给佬友们看看效果。",
  };
  const { standaloneFunStories } = buildDailyPromptSelection({ news: [
    story,
    { ...story, url: "https://example.org/release", description: "开发者发布了新版本。" },
    { ...story, url: "https://example.org/promo", details: { lowEvidenceAiWorkflowPitch: true } },
  ] });
  assert.deepEqual(selectStandaloneDailyFunCandidates(draft, borrowed), []);
  const fresh = selectStandaloneDailyFunCandidates(draft, [...standaloneFunStories, ...borrowed]);
  assert.equal(fresh.length, 1);
  assert.ok(fresh[0].includes(story.url));
  assert.match(fresh[0], /3\.20 RMB/);
  assert.deepEqual(selectStandaloneDailyFunCandidates(draft + "\n[另一个帖子](https://linux.do/t/topic/1)", fresh), []);
});

test("standalone pool rejects the same experiment syndicated across sites, not a different use of the model", () => {
  const title = "开发者用 DeepSeek 画一只骑自行车的鹈鹕";
  const original = "News Title: " + title + "\nUrl: https://linux.do/t/topic/1";
  const draft = "### 1. 谁买的自行车？\n[实验过程](https://example.org/test)";
  const used = "Title: " + title + "\nUrl: https://example.org/test";
  const other = "Title: DeepSeek 替程序员给咖啡机排班\nUrl: https://x.com/dev/status/5";
  assert.deepEqual(selectStandaloneDailyFunCandidates(draft, [original, other], 5, [used]), [other]);
  assert.deepEqual(selectStandaloneDailyFunCandidates("### " + title, [original]), []);

  const same = "\nContent: " + "我把动图发给同事，结果他们都在找自行车的脚蹬。".repeat(5);
  const crossPost = "Title: 看看这个实验\nUrl: https://t.me/demo/8" + same;
  assert.deepEqual(selectStandaloneDailyFunCandidates("[案例](https://x.com/dev/status/5)", [crossPost], 5, [other + same]), []);
});

test("standalone story must cite its own candidate, not a borrowed link or a made-up URL", () => {
  const section = "### 暂停键离谁最近？\n[折纸视频](https://x.com/dev/status/7)";
  const candidates = ["Url: https://twitter.com/dev/status/7?s=20"];
  assert.equal(normalizeStandaloneDailyFunSection(section, candidates), "## **😄 AI趣闻**\n\n" + section);
  assert.equal(normalizeStandaloneDailyFunSection(section.replace("status/7", "status/8"), candidates), "");
  assert.equal(normalizeStandaloneDailyFunSection(section + " [镜像](https://example.org/post)", candidates), "");
  assert.deepEqual(selectStandaloneDailyFunCandidates(section, candidates), []);
});

test("selectStandaloneDailyFunCandidates excludes sources used in the published page", () => {
  const publishedMarkdown = [
    "## **🔥 今日焦点 TOP 10**",
    "",
    "### 1. Codex 帮音频转 MP4",
    "[开发者展示了音频转换过程](https://twitter.com/vista8/status/1)。",
  ].join("\n");
  const funItems = [
    "News Title: Codex 帮音频转 MP4\nUrl: https://x.com/vista8/status/1",
    "News Title: 程序员让 AI 改脚本\nUrl: https://x.com/dev/status/2",
    "News Title: 程序员让 AI 改脚本\nUrl: https://x.com/dev/status/2",
    "News Title: AI 把报错解释成小作文\nUrl: https://x.com/dev/status/3",
  ];

  const candidates = selectStandaloneDailyFunCandidates(publishedMarkdown, funItems, 5);

  assert.deepEqual(candidates, [
    "News Title: 程序员让 AI 改脚本\nUrl: https://x.com/dev/status/2",
    "News Title: AI 把报错解释成小作文\nUrl: https://x.com/dev/status/3",
  ]);
});

test("selectStandaloneDailyFunCandidates keeps prompt candidates omitted from the final page", () => {
  const candidates = selectStandaloneDailyFunCandidates(
    "## **🔥 今日焦点 TOP 10**\n\n### 1. 另一条新闻\n[另一项事实](https://example.com/news)。",
    ["News Title: 程序员让 AI 改脚本\nUrl: https://x.com/dev/status/2"],
    5,
  );

  assert.equal(candidates.length, 1);
  assert.match(candidates[0], /x\.com\/dev\/status\/2/);
});

test("buildStandaloneDailyFunPromptInput asks only for the AI fun section", () => {
  const prompt = buildStandaloneDailyFunPromptInput("2026-06-04", [
    "News Title: 程序员让 AI 改脚本\nUrl: https://x.com/dev/status/2",
  ]);

  assert.match(prompt, /2026-06-04/);
  assert.match(prompt, /## \*\*😄 AI趣闻\*\*/);
  assert.match(prompt, /不要输出日报其它栏目/);
  assert.match(prompt, /Hook -> What -> Punchline/);
  assert.match(prompt, /标题.*纯文本/);
  assert.match(prompt, /原始来源链接必须放在正文/);
  assert.match(prompt, /句子里自然成立的事实短语/);
  assert.match(prompt, /### 二次创作短标题/);
  assert.ok(prompt.indexOf("末句只留包袱") > prompt.indexOf("https://x.com/dev/status/2"));
  assert.match(prompt, /标出 2-4 个产品名、真实动作、关键数字或反常结果/);
  assert.match(prompt, /https:\/\/x\.com\/dev\/status\/2/);
});

test("a possible use is not a reported user experience", () => {
  const post = "Title: 音乐工具发布\nUrl: https://x.com/dev/status/7\nContent: 仅向订阅用户开放。可以上传手机录的哼唱，编出整首歌。";
  const draft = "### 整首歌\n\n有人把手机随口哼的旋律上传给 [音乐工具](https://x.com/dev/status/7)，本来只是想试试。";
  const result = normalizeStandaloneDailyFunSection(draft, [post]);
  assert.match(result, /想象一下/);
  assert.doesNotMatch(result, /有人把/);
  assert.equal(normalizeStandaloneDailyFunSection(result, [post]),result);
  const actual = normalizeStandaloneDailyFunSection(draft, [post + " 有人把旋律上传后测试了。"]);
  assert.match(actual, /有人把/);
});

test("release examples become explicit hypotheticals even without a statement of intent", () => {
  const post = "Title: 新工具发布\nUrl: https://x.com/dev/status/7\nContent: 也可以从你自己的声音开始：上传一段鼓点、吉他片段或手机录的哼唱，能编出整首歌。";
  const draft = "### 哼了段旋律，AI 给它配了乐队\n\n有人拿手机录了段哼唱，上传进 [**Lyria 4** 能把哼唱直接编成整首歌](https://x.com/dev/status/7)，出来的是完整编曲。";
  const result = normalizeStandaloneDailyFunSection(draft, [post]);
  assert.match(result, /想象一下，你拿手机录了段哼唱。\[/);
  assert.ok(result.endsWith(draft.slice(draft.indexOf("["))));
  assert.equal(normalizeStandaloneDailyFunSection(result, [post]),result);
  for (const lead of ["一位用户", "有个程序员", "有人"]) {
    const other = draft.replace("有人", lead);
    assert.match(normalizeStandaloneDailyFunSection(other, [post]), /想象一下/);
    assert.ok(normalizeStandaloneDailyFunSection(other, [post + " 作者亲测上传了哼唱。"]).endsWith(other));
  }
});

test("normalizeStandaloneDailyFunSection rejects source-less output", () => {
  const sourceLess = [
    "## **😄 AI趣闻**",
    "",
    "### AI 今天又犯迷糊",
    "没有来源链接的段落不能发布。",
  ].join("\n");

  assert.equal(normalizeStandaloneDailyFunSection(sourceLess), "");
});

test("main and standalone fun writers share the same concrete, source-faithful style guidance", () => {
  const main = getSystemPromptSummarizationStepOne("2026-11-04");
  const standalone = buildStandaloneDailyFunPromptInput("2026-11-04", ["News Title: 实验\nUrl: https://example.org/fun"]);
  for (const prompt of [main, standalone]) {
    assert.ok(prompt.includes(DAILY_FUN_WRITING_GUIDANCE));
    assert.match(prompt, /两三个真实细节/);
    assert.match(prompt, /不编造人物对白、心理或实际胜负/);
    assert.match(prompt, /不挪用事实或每天套同一句结尾/);
  }
});

test("insertDailyFunSection places valid section before trend prediction", () => {
  const markdown = [
    "## **今日AI资讯**",
    "",
    "## **🔥 重磅 TOP 1**",
    "",
    "### [Claude 更新](https://example.com/claude)",
    "正文。",
    "",
    "## **🔮 AI趋势预测**",
    "",
    "### 一个预测",
    "正文。",
  ].join("\n");
  const funSection = [
    "## **😄 AI趣闻**",
    "",
    "### AI 今天负责把锅端稳",
    "半夜改脚本最怕两件事：一个是需求变了，另一个是 AI 说它理解了。[开发者改脚本的实测原帖](https://x.com/dev/status/2) 里，代码跑起来了，报错也更客气了。以前是人看不懂机器，现在是机器先写一段安慰话，让人慢慢看不懂。",
  ].join("\n");

  const result = insertDailyFunSection(markdown, funSection);

  assert.match(result, /## \*\*😄 AI趣闻\*\*[\s\S]*## \*\*🔮 AI趋势预测\*\*/);
  assert.equal(result.match(/## \*\*😄 AI趣闻\*\*/g)?.length, 1);
});
