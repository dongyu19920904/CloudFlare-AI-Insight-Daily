import test from 'node:test';
import assert from 'node:assert/strict';
import { dailySignalTime, isMajorDailyProductUpdate, getDailyEditorialPriority } from '../src/dailyEditorialSignals.js';
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';
import { getDailyPromptPlan } from '../src/dailyGenerationPromptInput.js';
import { capNewsItemsWithPublisherDiversity } from '../src/newsSourceDiversity.js';
import { withOpenAiNote } from '../src/dailyOpenAiNote.js';

const now = Date.parse('2026-12-28T09:00:00+08:00');
const story = (title, description, age, url = 'https://example.org/post') =>
  ({ title, description, type: 'news', url, published_date: new Date(now - age * 3600000).toISOString() });
const score = item => getDailyEditorialPriority(item, now);
const select = news => buildDailyPromptSelection({ news }, {}, { now });
const plan = news => {
  const s = select(news);
  return getDailyPromptPlan(s.selectedContentItems, s.dailyFunContentItems);
};

test('same publisher: deployment beats a more recent pre-launch team photo at cache and TOP', () => {
  const photo = story('GPT-3 发布前的 OpenAI 团建合影', 'Found an old gem: Open AI offsite pic pre GPT 3 launch', 15,
    'https://x.com/dotey/status/2137122953053749354');
  const app = story('Google Antigravity 能把 AI 写好的网页应用直接发布上线', '在对话中发布应用，拿到一个可分享的网址。', 19,
    'https://x.com/dotey/status/2137059469611630721');
  assert.equal(isMajorDailyProductUpdate(photo), false);
  assert.equal(isMajorDailyProductUpdate(app), true);
  assert.deepEqual(capNewsItemsWithPublisherDiversity([photo, app], 1, now), [app]);
  for (const items of [[photo, app], [app, photo]]) {
    const p = plan(items);
    assert.equal(p.topCandidateItems.length, 1);
    assert.ok(p.topCandidateItems[0].includes(app.url));
    assert.equal(p.socialSectionItems.length, 0);
  }
});

test('comparisons, support requests and historical background are not launches', () => {
  for (const item of [
    story('QGO 对比 ChatGPT、Claude 和 Gemini', 'QGO 推出一项新服务，提供持久记忆。', 1),
    story('今天用 ChatGPT 解决了投屏问题', '旧设备停用系统更新，重启后可以播放。', 4),
    story('英伟达 AI 芯片新增光刻需求，约六成来自内存', '文章估算英伟达的内存消耗。', 2),
    story('Codex desktop 一直提示有更新', '你们也是这样吗？', 2),
    story('AI 公司介绍 Claude 的体验', '作者做了对比。另一个产品已经支持这一功能。', 1),
    story('英伟达要靠开放基础模型追赶对手', '英伟达的开放模型分为五条线。', 4),
  ]) assert.equal(isMajorDailyProductUpdate(item), false, item.title);
  const current = story('AMD 收购世界模型公司', '公司说明了交易情况。', 6);
  const old = story('World Labs（已被 AMD 收购）展示 3D 模型', '这家已被 AMD 收购的公司介绍了模型。', 6);
  assert.ok(score(current) > score(old));
  assert.ok(score(old) < 45);
  assert.equal(isMajorDailyProductUpdate(story('不用再复制粘贴两个 Claude 窗口了', '前后端来回切换。Claude Code 现已支持跨项目通信。', 2)), true);
});

test('12h, 24h, older; no fresh credit on discovery dates, invalid clocks or future dates', () => {
  const n = age => story('AI 编辑器实测', '作者记录了编辑器的操作过程。', age);
  assert.ok(score(n(12)) > score(n(12.01)));
  assert.ok(score(n(24)) > score(n(24.01)));
  assert.equal(score(n(-1)), score({...n(2), published_date: ''}));
  assert.equal(score(n(-1)), score({...n(1), source: 'SuperTechFans HackerNews'}));
  assert.equal(score(n(-1)), score({...n(1), source: 'BestBlogs.dev'}));
  const roundup = { ...n(1), source:'SuperTechFans HackerNews',
    description:'AI 工具 | 发布时间：2026-12-27 00:19:30 +08:00 # https://news.ycombinator.com/item?id=123' };
  assert.equal(score(roundup), score(n(33)));
  assert.equal(score({...roundup, published_date:n(40).published_date}), score(n(40)));
  assert.equal(score({...roundup, description:'文本中的发布时间：2026-12-25'}), score(n(-1)));
  for (const type of ['project', 'paper']) assert.equal(score({...n(2), type}), score({...n(40), type}));
  assert.ok(score(story('DeepSeek 发布新模型', '新模型已在开放平台提供。', 37, 'https://api-docs.deepseek.com/news/release')) > score(n(1)));
  assert.ok(score(story('AI 模特上身图', '制作流程：整理角度图、生成、对照实物。', 5)) > score(n(5)));
});

test('an explicit quoted post dates the signal, not an arbitrary link or a product rollout', () => {
  const original = 'https://x.com/_mohansolo/status/2136898716070227969';
  const app = story('Google Antigravity 能把 AI 写好的网页应用直接发布上线', '生成可分享的链接。 Link: ' + original, 19,
    'https://x.com/dotey/status/2137059469611630721');
  const unrelated = {...app, description:'生成可分享的链接。 对比：' + original};
  assert.equal(new Date(dailySignalTime(app)).toISOString(), '2026-12-26T18:55:30.226Z');
  assert.equal(dailySignalTime(unrelated), Date.parse(app.published_date));
  assert.equal(dailySignalTime({...app, description:{}}), Date.parse(app.published_date));
  assert.ok(score(app) < score(unrelated));
  assert.match(plan([app]).topCandidateItems[0], /Earlier post\/discussion: 2026-12-26T18:55:30.226Z.*不是功能生效时间/);
});

test('a link preview with a two-word reaction is not a new story; added evidence survives', () => {
  const article = '<a href="https://example.org/2026/12/123456.html">AI 工具支持新的文档整理功能，提供操作说明</a>';
  const repost = story('也有了', '转发', 3, 'https://m.okjike.com/originalPosts/abc');
  const item = text => ({...repost, details:{content_html:article+'<br>'+text}});
  assert.equal(select([item('也有了')]).totalCandidateCount, 0);
  assert.equal(select([item('我用 AI 工具实测了三份合同，发现表格的页码也可以保留。')]).totalCandidateCount, 1);
  assert.equal(select([story('AI 工具发布', '原站访问受限，未能核对全文。', 1)]).totalCandidateCount, 0);
  assert.equal(select([story('AI 写作', 'AI 写作进入新时代', 1)]).totalCandidateCount, 0);
});

test('an editor language switch is relevant, independent from a Gemini model; hardware Switch is not', () => {
  const editor = story('Antigravity 终于支持简体中文了，现在一共支持 30 种语言的界面',
    'Google Antigravity: Switch languages anytime without restarting under Settings > Appearance > Language.', 18, 'https://x.com/op7418/status/2136359269536874540');
  const model = story('Gemini 新增推理选项', 'Google 介绍了模型选项的适用范围。', 10, 'https://blog.google/updates/test');
  const games = story('任天堂 Switch 2 日本涨价', '某位 AI 从业者准备换游戏主机。', 2, 'https://example.com/shop');
  const p = plan([editor, model, games]);
  assert.equal(p.topCandidateItems.length, 2);
  for (const item of [editor, model]) assert.ok(p.topCandidateItems.some(t => t.includes(item.url)));
  assert.equal(select([story('智谱开源GLM-5.4', '开放完整权重，介绍循环架构。', 3)]).totalCandidateCount, 1);
  assert.equal(select([story('Seedance2.6上线即梦', '可以制作视频短片。', 3)]).totalCandidateCount, 1);
});

test('repository mirrors, bare requests and points rebates do not use TOP seats', () => {
  const examples = ['GitHub - example/ai-reader：AI 阅读器支持 MCP', 'AI 工具的并行测试 · 用户提交的 Pull Request #712',
    '求推荐靠谱的 AI 工具', 'AI 服务节日活动，用多少额度返多少积分'];
  for (const title of examples) assert.equal(plan([story(title, '面向 AI 开发者的活动或说明。', 2)]).topCandidateItems.length, 0, title);
});

test('different captions sharing one article do not compete twice; different originals survive', () => {
  const t = story('机器人如何分享训练数据', '机器人的实验记录', 12, 'https://t.me/test/111');
  const j = story('也看到了', 'AI 工具应用访谈', 3, 'https://m.okjike.com/originalPosts/abc');
  const linked = (n, url) => ({...n,details:{content_html:'<a href="'+url+'">'+n.description+'</a><a href="https://t.me/channel">频道</a>这是来自团队的一篇详细访谈，介绍了数据整理过程。'}});
  const article = 'https://research.example.org/2026/12/321654.html';
  assert.equal(select([linked(t, article+'?from=t'), linked(j, article+'?from=j')]).selectedContentItems.length, 1);
  assert.equal(select([linked(t, article), linked(j, article.replace('321','987'))]).selectedContentItems.length, 2);
});

test('social reserve preserves the best post for TOP only with sufficient other posts', () => {
  const social = Array.from({length:4}, (_, i) => 'socialMedia Post by author'+i+'\nUrl: https://x.com/author'+i+'/status/1\nContent: AI 工具实测案例 '+i);
  const news = Array.from({length:12}, (_, i) => 'News Title: AI news '+i+'\nUrl: https://news.example.org/'+i);
  const full = getDailyPromptPlan([...social, ...news]);
  assert.equal(full.topCandidateItems.length, 10);
  assert.ok(full.topCandidateItems.includes(social[0]));
  assert.ok(full.topCandidateItems.includes(social[1]));
  assert.deepEqual(full.socialSectionItems, social.slice(2));
  assert.deepEqual(getDailyPromptPlan([...social, ...news.slice(0,6)]).socialSectionItems, []);
  assert.deepEqual(getDailyPromptPlan([...social.slice(0,2), ...news]).socialSectionItems, social.slice(0,2));
});

test('a hint is not a reset, but a specific confirmed announcement can be covered', () => {
  const md = '## 今日焦点 TOP 10\n\n今日更新\n\n## 前沿研究\n正文';
  const run = description => withOpenAiNote(md, [{handle:'thsottiaux', url:'https://x.com/thsottiaux/status/2137338978378641753', description}], [], () => ({ok:true}));
  assert.equal(run('At 4pm PST today, something was pressed. It takes 10-15 minutes for the world to notice.'), md);
  assert.match(run('We reset Codex limits for Plus users.'), /使用提醒/);
});
