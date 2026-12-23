import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichDailySourceMedia } from '../src/dailySourceMedia.js';
import { sanitizeDuplicateDailySections, removeEmptyDailyTopicSections } from '../src/dailySectionSanitizer.js';
import { reviewDailyDraft, scopeDailyClaims } from '../src/dailyDraftEvidence.js';
import { analyzeDailyPresentationQuality } from '../src/dailyWritingQuality.js';

const news = (url, title, text) => 'News Title: ' + title + '\nUrl: ' + url + '\nContent Summary: ' + text;
const top = '## **今日焦点 TOP 10**\n\n';
const media = 'https://www.aibase.com/zh/news/32911';
const excerpt = news(media, '可灵 Preview', '480p低价样片利于低成本试错，但多步推理稳定性仍需观察。');
const story = '### 5. 视频模型升级\n\n据 AIBase 整理的[功能说明](' + media + ')，可先看样片。官方同时提示，多步推理稳定性仍在观察中。';
const plan = (items, reserved = []) => ({ topCandidateItems:items, dedupeReplacementItems:[], allocation:{reserved:{news:reserved}} });

test('restore missing TOP citations from two distinct clues, not the late item positions', () => {
  const articles = [
    news('https://example.org/talk', 'Dianne Penn 谈产品开发', '用 Skills 和 Cowork 提前做原型'),
    news('https://pi.dev/roam', 'Pi Roam 工作区', '目前处于 Alpha 阶段'),
    'socialMedia Post by a\nUrl: https://example.org/logs\nContent: Commontraces 以 CC0 公开编程会话',
  ];
  const raw = top + '### 8. Pi Roam 开始测试\n\n**共同工作。** Pi Roam 处于 Alpha 阶段。\n\n' +
    '### 9. Commontraces 收集会话\n\n记录按 **CC0** 公开。\n\n' +
    '### 10. 为什么先做 Skills 再做 Cowork\n\nDianne Penn 在访谈里谈了做原型的经历。';
  const expected = raw.replace('Pi Roam 处于', '[Pi Roam](https://pi.dev/roam) 处于')
    .replace('**CC0**', '**[CC0](https://example.org/logs)**').replace('Dianne Penn', '[Dianne Penn](https://example.org/talk)');
  assert.equal(reviewDailyDraft(raw, plan(articles)), expected);
  assert.equal(reviewDailyDraft(expected, plan(articles)), expected);
  const single = raw.split('### 9.')[0];
  for (const draft of [single.replace('Alpha', 'Beta'), single.replace('Alpha', '![Alpha](https://img.test/x)'),
    single + '## 社媒精选\n\n[同一篇](https://pi.dev/roam?utm_source=a)',
    single.replace('Alpha', 'Alpha https://other.test/x')]) {
    assert.equal(reviewDailyDraft(draft, plan(articles)), draft);
  }
  assert.equal(reviewDailyDraft(single, plan([...articles, articles[1].replace('pi.dev', 'other.test')])), single);
  assert.equal(reviewDailyDraft(single, plan([], articles)), single);
});

test('match independent Chinese evidence, not the brand, image caption, an overlapping phrase or a generic title', () => {
  const source = news(media, '暗物质探测器', '利用 Claude 开发开源轴子多物理有限元代码包');
  const headline = top + '### 7. Claude 帮物理学家画出暗物质探测器\n\n';
  const image = '![开源轴子多物理](https://img.test/example.jpg)\n\n';
  const body = '研究人员写出**开源轴子多物理**代码。';
  const raw = headline + image + body;
  assert.equal(reviewDailyDraft(raw, plan([source])), headline + image +
    body.replace('开源轴子多物理', '[开源轴子多物理](' + media + ')'));
  for (const draft of [headline + image + 'Claude 参与设计。', headline + '可以模拟暗物质探测器。',
    top + '### 7. Claude 更新\n\n' + body]) {
    assert.equal(reviewDailyDraft(draft, plan([source])), draft);
  }
});

test('keep the body link for each reserved repo when a repeated title link exceeds the section budget', () => {
  const repos = ['a', 'b', 'c'].map(name => 'https://github.com/org/' + name);
  const input = plan([]);
  input.allocation.reserved.project = repos.map(url => 'Project Name: project\nUrl: ' + url);
  const clean = '## **⌘ 开源 TOP 项目**\n\n' + repos.map(url =>
    '### ' + url.slice(19) + '：项目\n\n[代码](' + url + ')\n\n![图](https://img.test/demo)\n\n').join('') +
    '## 相关问题\n\n[另一个产品](https://other.test/)';
  const noisy = clean.replace('org/a', '[org/a](' + repos[0] + ')');
  assert.equal(reviewDailyDraft(noisy, input), clean);
  assert.equal(reviewDailyDraft(clean, input), clean);
  assert.equal(reviewDailyDraft(noisy, plan([])), noisy);
});

test('break long independent explanations after, never inside, the citation', () => {
  const link = '[某模型已向个人订阅用户分批开放](https://x.test/update?lang=cn)';
  const item = top + '### 2. 更新\n\n**新入口。** 团队在官方更新日志中宣布，' + link +
    '，用户可在现有的控制台中查看具体开放进度并根据需要手动配置个人**工作流**。';
  const source = news('https://x.test/update?lang=cn', '最新消息', '发布日志');
  assert.equal(scopeDailyClaims(item, [source]), item.replace('，用户可', '。用户可'));
  for (const other of [item.replace('团队在官方更新日志中宣布，', '如果'), item.replace('，用户可', '，才可以')]) {
    assert.equal(scopeDailyClaims(other, [source]), other);
  }
});

test('single-source limits are not multipliers; preserve the destination, media and the FAQ', () => {
  const claim = '**长视频直出上限翻倍。**';
  const item = '### 8. 视频更新\n\n' + claim + ' [更新](' + media + ')';
  const other = '\n\n![开源模型](https://img.test/1)\n\n## **相关问题**\n\n' + item;
  const raw = top + item + other;
  const fact = news(media, '可灵', '单次最长45秒直出');
  const fixed = scopeDailyClaims(raw, [fact]);
  assert.equal(fixed, raw.replace(claim, '**单次最长直出 45 秒。**'));
  assert.equal(scopeDailyClaims(fixed, [fact]), fixed);
  assert.equal(scopeDailyClaims(raw, [fact + '，上限翻倍']), raw);
  assert.match(scopeDailyClaims(raw.replace('视频更新', '45 秒直出'), [fact + '，低价样片和正片']), /先看样片，再做正片/);
  assert.equal(scopeDailyClaims(raw, [fact.replace(media, media + '0')]), raw);
  const multi = raw.replace('更新]', '1](https://example.org/a) [更新]');
  assert.equal(scopeDailyClaims(multi, [fact]), multi);
});

test('preserve source scope for licensing, firsts, dated shares, editorial motives and translation', () => {
  const first = news('https://x.test/a', 'Acme', 'The first decision model from Acme is an open-weight model. Over 20% of all requests on Platform from mid-September to late October 2026.');
  const second = news('https://x.test/b', 'Example 曾计划买下书籍来训练 AI', '书籍用于 AI 训练。');
  const funny = 'Url: https://x.test/c\nContent: 歌词翻译保留旋律。官方列出的语言不含中文。';
  const raw = top + '### 1. Acme 发布首个决策模型\n\n**开源模型。** [详情](https://x.test/a)。官方引用 Platform 数据，称模型请求已占全部请求的两成以上。\n\n' +
    '### 2. Example 曾计划买书以规避版权训练\n\n[新闻](https://x.test/b)\n\n' +
    '## AI趣闻\n\n### 音乐\n\n[功能](https://x.test/c)。官方支持语言列了六种。哼的那段旋律完好保留了，歌词翻译的语言列表里，没有中文。';
  const result = scopeDailyClaims(raw, [first, second, funny]);
  assert.match(result, /Acme 发布自家首个决策模型/);
  assert.match(result, /开放权重模型/);
  assert.match(result, /Example 曾计划买下书籍来训练 AI/);
  const cover = '![Example 曾计划买书以规避版权训练 · 原文封面](https://img.test/a "Example 曾计划买书以规避版权训练 · 原文封面")';
  const custom = '![图书馆](https://img.test/b "图书馆")';
  const photos = '\n\n' + cover + '\n\n' + custom;
  assert.equal(scopeDailyClaims(raw.replace('\n\n## AI趣闻', photos + '\n\n## AI趣闻'), [first, second, funny]),
    result.replace('\n\n## AI趣闻', photos.replaceAll('买书以规避版权训练', '买下书籍来训练 AI') + '\n\n## AI趣闻'));
  assert.match(result, /歌词翻译支持的语言有六种。翻到最后，没有中文/);
  assert.doesNotMatch(result, /已占全部|规避|完好保留/);
  const supported = first.replace('late October 2026', 'today') + ' open source, world’s first.';
  assert.equal(scopeDailyClaims(raw, [supported]), raw);
});

test('the README platform applies to the complete project entry, not just words next to plugin', async () => {
  const url = 'https://github.com/openai/plugins';
  const intro = '# Plugins\n\nThis repository contains a curated collection of Codex plugin examples.';
  const fetchImpl = async () => Response.json({download_url:'https://raw.githubusercontent.com/openai/plugins/main/README.md',content:btoa(intro)});
  const input = '## **开源 TOP 项目**\n\n### openai/plugins：Codex 插件开发示例库\n\n' +
    '[openai/plugins 已公开官方插件开发规范与示例代码](' + url + ')，帮助开发者为 ChatGPT 构建外部工具接入能力。仓库使用 JavaScript，当日新增 **106 Stars**，累计 **9205 Stars**。想给 ChatGPT 接入自定义工具或服务的开发者，可以从这里找到官方参考实现起步。\n\n---\n## 社媒精选\n\nChatGPT 更新';
  const data = {project:[{url,details:{language:'JavaScript',starsToday:106,totalStars:9205}}]};
  const {markdown} = await enrichDailySourceMedia(input,data,{},{fetchImpl});
  const [project, next] = markdown.split('---');
  assert.match(project,/Codex 插件开发示例/);
  assert.doesNotMatch(project,/ChatGPT|规范|官方参考实现/);
  for (const part of [url,'106 Stars','9205 Stars','JavaScript']) assert.ok(project.includes(part));
  assert.equal(next,'\n## 社媒精选\n\nChatGPT 更新');
  assert.equal((await enrichDailySourceMedia(markdown,data,{},{fetchImpl})).markdown,markdown);
});

test('a scoped English rollout stays scoped without inferring English-only from a generic article', () => {
  const source = news(media,'Computer use','It is now available in English on personal Google accounts for users over 18.');
  const input = top + '### 1. 电脑控制\n\n**免费开放。** [报道](' + media + ')显示，已向个人账户开放。\n\n---\n\n## 其他\n\n正文';
  const fixed = reviewDailyDraft(input,plan([source]));
  assert.match(fixed,/个人账户开放。[^。\n]*英语/);
  const withIcon = input.replace('个人账户开放', '个人 Google 账户开放\u{1F193}');
  assert.match(reviewDailyDraft(withIcon,plan([source])),/账户开放\u{1F193}。[^。\n]*英语/u);
  assert.equal(reviewDailyDraft(fixed,plan([source])),fixed);
  assert.equal(reviewDailyDraft(input,plan([source.replace('in English on','in English and French on')])),input);
  assert.equal(reviewDailyDraft(input,plan([source.replace('available','not available')])),input);
});

test('a rollout can be described in different words and still needs the cited language', () => {
  const item = news(media, 'Desktop release', 'But now it’s available in English on personal Google accounts for users over 18 in the US, India, Japan, and Korea.');
  for (const scope of ['18 岁以上个人账户免费开放\u{1F5B1}\uFE0F', '个人账号现在也能用', '开放给个人 Google 账户']) {
    const draft = top + '### 3. 个人账户免费开放\n\n**无需订阅。** [报道](' + media + ')，现已对四国' + scope + '。Windows 版今日起支持本地文件夹连接。';
    const fixed = reviewDailyDraft(draft,plan([item]));
    assert.match(fixed.split('Windows')[0], /英语/);
    assert.doesNotMatch(fixed, /今日起/);
    const next = reviewDailyDraft(draft.replace('。Windows', '。**mac**OS 应用更新。Windows'),plan([item]));
    assert.match(next, /英语环境。\*\*mac\*\*OS/);
    const closing = reviewDailyDraft(top + '### 1. 新功能\n\n**现已向个人账户开放。**[报道](' + media + ')',plan([item]));
    assert.match(closing, /开放。\*\*报道明确提到的是英语环境。/);
    assert.equal(reviewDailyDraft(fixed,plan([item])),fixed);
    assert.equal(reviewDailyDraft(draft,plan([item.replace('in English on','in English and French on')])),draft);
  }
});

test('annual output is not the cumulative estimate; retain the web rate, links and other stories', () => {
  const source = news(media, '报告', '每 15 天生成一个公开网页库的文本量。估计到 2026 年 12 月，模型累计输出约为人类历来写下的数字文本的 1.7 倍。');
  const draft = top + '### 9. 研究\n\n**大模型年产文本已超人类历史数字写作总量。** [研究报告](' + media + ')估算每 **15 天**生成一份，累计约 1.7 倍。';
  const fixed = reviewDailyDraft(draft,plan([source]));
  assert.match(fixed, /累计.*估|估.*累计/);
  assert.doesNotMatch(fixed,/年产文本已超/);
  assert.ok(fixed.endsWith(draft.slice(draft.indexOf('[研究'))));
  for (const other of [source.replace('累计','年度'),source.replace('1.7','0.7'),source.replace(media,media+'2')]) {
    assert.equal(reviewDailyDraft(draft,plan([other])),draft);
  }
});

test('social headlines and counts retain the limits of the linked original, not another post', () => {
  const url = 'https://m.okjike.com/originalPosts/one';
  const source = 'Url: ' + url + '\nContent: 发布不到 12 小时就冒出十个 “OpenSkydive”。';
  const second = 'Url: ' + url + '2\nContent: 未经同任务实测，不能断言两者完全平替。';
  const draft = top + '## **社媒精选**\n\n### 发布 12 小时内涌现同名克隆项目\n\n**发布 12 小时，十几个「OpenSkydive」冒出来了。** [记录](' + url + ')。\n\n---\n\n### A 与 B 架构取向不同，不能互相平替\n\n[对比](' + url + '2) 未经同任务实测，不能断言两者完全平替。';
  const selection = { ...plan([]), socialSectionItems:[source,second] };
  const fixed = reviewDailyDraft(draft,selection);
  assert.match(fixed,/不到 12 小时，十个「OpenSkydive」/);
  const variant = source.replace('不到 12 小时就冒出十个','不足 9 小时就有 20个');
  assert.match(reviewDailyDraft(draft.replace('12 小时，十几个','9 小时，二十多个'),{ ...plan([]), socialSectionItems:[variant] }), /不足 9 小时，20个/);
  assert.match(fixed,/### A 与 B 架构取向不同\n/);
  assert.ok(fixed.endsWith('未经同任务实测，不能断言两者完全平替。'));
  assert.equal(reviewDailyDraft(fixed,selection),fixed);
  assert.equal(reviewDailyDraft(draft,{...plan([]),socialSectionItems:[source.replace('OpenSkydive','Other'),second.replace('不能断言','确认')]}),draft);
});

test('media opinion is not a vendor announcement; preserve citations, supported statements and FAQ', () => {
  const faq = '\n\n## **相关问题**\n\n### 一问\n\n官方同时提示，多步推理稳定性仍在观察中。';
  const input = top + story + faq;
  const result = reviewDailyDraft(input, plan([excerpt]));
  assert.equal(result, top + story.replace('官方同时提示', '报道同时提到') + faq);
  assert.equal(reviewDailyDraft(result, plan([excerpt])), result);
  assert.equal(reviewDailyDraft(input, plan([excerpt.replace('但', '但官方提示，')])), input);
  assert.equal(reviewDailyDraft(input, plan([excerpt.replace('32911', '32910')])), input);
  assert.equal(reviewDailyDraft(input.replace('官方同时提示', '官方发布'), plan([excerpt])), input.replace('官方同时提示', '官方发布'));
  const other = input.replace('多步推理稳定性', '区域推广时间');
  assert.equal(reviewDailyDraft(other, plan([excerpt])), other);
});

test('only the cited repository README can correct the target of a plugin example', async () => {
  const url = 'https://github.com/openai/plugins';
  const entry = '### openai/plugins：ChatGPT 插件参考实现与接入规范\n\n[openai/plugins 收录了官方插件示例代码](' + url + ')，今日新增 **106 Stars**。想接入 ChatGPT 插件的开发者可以从示例入手。';
  const input = '## **开源 TOP 项目**\n\n' + entry;
  const calls = [];
  const replay = async (text, repo = 'openai/plugins') => {
    const fetchImpl = async address => {
      calls.push(address);
      return Response.json({content:btoa(text),download_url:'https://raw.githubusercontent.com/' + repo + '/main/README.md'});
    };
    return (await enrichDailySourceMedia(input, {project:[{url,description:'OpenAI插件'}]}, {}, {fetchImpl})).markdown;
  };
  const intro = '# Plugins\n\nThis repository contains a curated collection of Codex plugin examples.';
  const result = await replay(intro);
  assert.deepEqual(calls,['https://api.github.com/repos/openai/plugins/readme']);
  assert.match(result,/openai\/plugins：Codex 插件/);
  assert.match(result,/接入 Codex 插件/);
  assert.doesNotMatch(result,/ChatGPT|接入规范/);
  assert.ok(result.includes(url) && result.includes('**106 Stars**'));
  assert.equal(await replay(intro,'wrong/repo'), input);
  assert.equal(await replay('Install ChatGPT or Codex to test different plugins.'), input);
  assert.equal(await replay('Codex and ChatGPT plugin examples'), input);
  assert.equal(await replay('A collection for several platforms.\n' + intro), input);
});

test('TOP does not repeat a separate linked social item by the same author about the same launch', () => {
  const p = { ...plan([]), socialSectionItems: [news(media, '工具发布', '新功能')] };
  const main = top + '### 3. Skydive 发布\n\n[操作电脑](' + media + ')。';
  const aside = 'hidecloud 在即刻补充说，发布不到 12 小时已出现大量套壳的“开源版 Skydive”。';
  const post = '\n\n## **◉ 社媒精选**\n\n### Skydive\n\nhidecloud 在[即刻](https://m.okjike.com/originalPosts/123)指出，Skydive 发布不到 12 小时已有多款套壳。';
  assert.equal(reviewDailyDraft(main + aside + post,p),main + post);
  for (const other of ['',post.replace('hidecloud','other'),post.replaceAll('Skydive','Other'),post.replace('12 小时','24 小时')]) {
    assert.equal(reviewDailyDraft(main + aside + other,p),main + aside + other);
  }
});

test('a price explicitly attributed to the final render cannot be used for the sample', () => {
  const proof = news(media, '视频 Preview', '480p样片低成本验证，正片 最低 0.57元/s');
  const text = top + '### 4. 视频更新\n\n[可灵视频更新](' + media + ')。480p 样片定价 **0.57 元/秒**起，可以低成本验证效果再出正片。';
  const fixed = reviewDailyDraft(text,plan([proof]));
  assert.match(fixed,/正片.{0,10}0\.57 元\/秒/);
  assert.doesNotMatch(fixed,/样片定价/);
  assert.equal(reviewDailyDraft(fixed,plan([proof])),fixed);
  assert.equal(reviewDailyDraft(text,plan([proof.replace('0.57','0.67')])),text);
  assert.equal(reviewDailyDraft(text,plan([proof.replace('正片','样片')])),text);
});

test('the exact README can specify a missing platform without a guessed integration contract', async () => {
  const url = 'https://github.com/openai/plugins';
  const text = '## **开源 TOP 项目**\n\n### openai/plugins：OpenAI 官方插件开发示例库\n\n[openai/plugins 仓库](' + url + ')收录了 OpenAI 官方维护的插件开发示例，帮助开发者了解插件接入规范。今日新增 **106 Stars**。';
  const fetchImpl=async()=>Response.json({download_url:'https://raw.githubusercontent.com/openai/plugins/main/README.md',
    content:btoa('# Plugins\n\nThis repository contains a curated collection of Codex plugin examples.')});
  const {markdown}=await enrichDailySourceMedia(text,{project:[{url}]},{},{fetchImpl});
  assert.match(markdown,/openai\/plugins：Codex 插件开发示例/);
  assert.doesNotMatch(markdown,/接入规范/);
  assert.ok(markdown.includes(url) && markdown.includes('106 Stars'));
  const alternate = '## **开源 TOP 项目**\n\n### openai/plugins：接入 OpenAI 插件能力\n\n[示例代码](' + url +
    ')展示了如何向 OpenAI 插件系统注册并对接外部工具。今日新增 **106 Stars**。想为自己的 Web 服务接入 Codex 插件调用链的开发者可以从这里起步。仓库简介未注明适配平台细节，以实际 README 为准。';
  const fixed = await enrichDailySourceMedia(alternate,{project:[{url}]},{},{fetchImpl});
  assert.match(fixed.markdown,/openai\/plugins：Codex 插件开发示例/);
  assert.doesNotMatch(fixed.markdown,/注册并对接|适配平台|调用链/);
  assert.ok(fixed.markdown.includes(url) && fixed.markdown.includes('106 Stars'));
});

const feature = 'https://openai.com/business/customer-stories/meesho-code-review-codex';
const support = '咕咕在底层直接支持 14 种 Agent harness，分别是 Claude Code、Codex、OpenCode、Qwen Code。';
const release = news('https://linux.do/t/topic/3367494', '【开源自荐】咕咕，企业级、生产可用的开源联机版 Grokbot，底层直接支持 Claude Code、Codex、OpenCode 等 14 种 Agent',
  '介绍下我们的新项目咕咕，我们是来自国智院和上交的开源小组。 咕咕 是一个数字员工与团队协作平台，要解决人加人加 AI 的工作场景。我们发现人和多个 Agent 之间的分工与交接也需要一层框架，我们称它为协作层的 harness。');
const dedicated = news(feature, 'OpenAI 客户案例', 'Meesho uses Codex for code review.');
test('a customer case about confirmed bugs is not a claim about security vulnerabilities', () => {
  const text = top + '\n\n## 产品与功能更新\n\n### 客户案例\n\n[客户案例](' + feature + ')：系统会自动检测代码中的已知漏洞模式。';
  const evidence = news(feature,'案例','This system checks for proven bugs.');
  assert.match(reviewDailyDraft(text,plan([evidence])),/检查代码中已证实的缺陷/);
  assert.equal(reviewDailyDraft(text,plan([evidence + ' Security vulnerabilities included.'])),text);
  assert.equal(reviewDailyDraft(text,plan([dedicated])),text);
});
const section = '\n\n## **产品与功能更新**\n\n### Meesho 代码审查\n\n[人工复核高风险变更](' + feature + ')。';
const line = n => '### ' + n + '. 测试 ' + n + '\n\n[独立事件](https://different.example/' + n + ')。';
const duplicate = top + Array.from({length:10},(_,i)=>i===8 ? '### 9. Meesho 审查\n\n[高风险转人工](' + feature + '/?utm_source=rss)。' : line(i+1)).join('\n\n---\n\n') + section;

test('recover one reserved story with a distinct, attributed unused TOP original, never a section donor', () => {
  const selection = plan([release + support],[dedicated]);
  const result = removeEmptyDailyTopicSections(sanitizeDuplicateDailySections(reviewDailyDraft(duplicate, selection)));
  assert.equal(result.match(/^### \d+\./gm).length,10);
  assert.equal(result.match(/meesho-code-review-codex/g).length,1);
  assert.ok(result.endsWith(section));
  assert.match(result,/### 9\. 咕咕/);
  assert.match(result.replaceAll('**',''),/支持 Claude Code、Codex、OpenCode 等 14 种 Agent/);
  const quality = analyzeDailyPresentationQuality(top + result.slice(result.indexOf('### 9.'), result.indexOf('### 10.')));
  assert.equal(quality.topItemCount,1);
  assert.equal(quality.underHighlightedItemCount,0);
  assert.equal(quality.awkwardFactLinkCount,0);
  assert.match(result,/https:\/\/linux.do\/t\/topic\/3367494/);
  assert.doesNotMatch(result,/企业级|生产可用|Grokbot/);
  assert.ok(result.includes(line(8)) && result.includes(line(10)));
  assert.equal(reviewDailyDraft(result, selection),result);
  for (const other of [plan([], [dedicated,release]),plan([release],[]),plan([excerpt],[dedicated]),
    plan([release.replace('linux.do/t/topic','github.com') + support],[dedicated]),
    plan([release.replace('咕咕 是','另一款 是') + support],[dedicated])]) {
    assert.equal(reviewDailyDraft(duplicate, other),duplicate);
  }
  const alreadyUsed = duplicate + '\n\n## **社媒精选**\n\n### 新帖\n\n[详情](https://linux.do/t/topic/3367494)';
  assert.equal(reviewDailyDraft(alreadyUsed,selection),alreadyUsed);
  assert.equal(reviewDailyDraft(duplicate.replace(section, ''),selection),duplicate.replace(section, ''));
});

test('a truncated post requires same-source confirmation of named tools and count, not just a title', () => {
  const selection = plan([release],[dedicated]);
  const url = 'https://linux.do/t/topic/3367494';
  const replay = (description, link = url) => reviewDailyDraft(duplicate, selection, [{ url:link, description }]);
  assert.match(replay(support),/### 9\. 咕咕/);
  assert.equal(replay(support, url + '1'), duplicate);
  assert.equal(reviewDailyDraft(duplicate, selection), duplicate);
  for (const other of ['不支持', '计划支持', '预计支持']) assert.equal(replay(support.replace('支持', other)), duplicate);
  assert.equal(replay(support.replace('14','4')), duplicate);
  assert.equal(replay(support.replace('Agent','软件')), duplicate);
  assert.equal(replay(support.replace('Codex','Cursor')), duplicate);
});
