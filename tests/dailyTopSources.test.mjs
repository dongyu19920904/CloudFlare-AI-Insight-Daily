import test from 'node:test';
import assert from 'node:assert/strict';
import { extractNumberedDailyItems } from '../src/dailyMarkdownItems.js';
import { ensureUniqueDailyTopSources } from '../src/dailySectionSanitizer.js';
import { buildDailyGenerationPromptInput, countDailyTopEligiblePromptItems, getDailyPromptPlan } from '../src/dailyGenerationPromptInput.js';
import { validateDailyPublication } from '../src/publishValidation.js';
import { shouldReselectDailySources, selectAlternateDailySources } from '../src/dailyAlternateSelection.js';
import { getSystemPromptSummarizationStepOne } from '../src/prompt/summarizationPromptStepZero.js';
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';

const news = Array.from({length: 9}, (_, i) => 'News Title: AI update ' + i + '\nUrl: https://news.example/' + i);
const post = 'socialMedia Post by reporter\nContent: AI 模型的长任务实测\nUrl: ';
const article = 'https://math.mit.edu/~drew/erh/';
const github = 'https://github.com/openai/math';
const heading = '## **今日焦点 TOP 10**\n\n';

test('a titled source before a secondary GitHub link is still the primary article', () => {
  const md = heading + '### 1. Lean 复核\n\n![图](https://img.example/a.png)\n\n'
    + '[独立复核]( <' + article + '> "检查范围")和[配套代码](' + github + ')。';
  const [item] = extractNumberedDailyItems(md);
  assert.equal(item.url, article);
  assert.equal(item.bodyLinks.length, 2);
  assert.equal(item.sourceLink.title, '独立复核');
  const [balanced] = extractNumberedDailyItems('### 1. 测试\n\n[报告](https://example.org/a_(b) "标题")');
  assert.equal(balanced.url, 'https://example.org/a_(b)');
});

test('rebuilding ten distinct items preserves the only original link in a retained legacy heading', () => {
  const linked = '### 1. [独立复核](' + article + ')\n\n仅标题有链接。';
  const other = Array.from({length: 9}, (_, i) =>
    '### ' + (i + 2) + '. 资讯 ' + i + '\n\n[来源](https://source.example/' + Math.min(i, 7) + ')');
  const md = heading + [linked, ...other, '## 产品与功能更新\n\n### 独立补位\n\n[原文](https://other.example/report)'].join('\n\n');
  const rebuilt = ensureUniqueDailyTopSources(md);
  const items = extractNumberedDailyItems(rebuilt);
  assert.equal(items[0].url, article);
  assert.equal(items.length, 10);
  assert.equal(new Set(items.map(i => i.url)).size, 10);
  assert.equal(items[9].url, 'https://other.example/report');
  assert.equal(ensureUniqueDailyTopSources(rebuilt), rebuilt);
});

test('only candidates with real HTTP(S) destinations count toward ten, including supplemental slots', () => {
  for (const invalid of ['undefined', 'https://', 'ftp://invalid.example/', 'https://a b']) {
    assert.equal(countDailyTopEligiblePromptItems([...news, post + invalid]), 9);
    assert.equal(countDailyTopEligiblePromptItems(news, [post + invalid]), 9);
  }
  const filled = buildDailyGenerationPromptInput(news, [post + 'https://x.com/reporter/status/1']);
  assert.match(filled, /今日焦点最多使用 1 条社媒/);
  assert.match(filled, /TOP 候选 10:/);
});

test('a tight TOP allocation does not promise the same social posts to another section', () => {
  const posts = Array.from({length: 5}, (_, i) => post + 'https://x.com/author' + i + '/status/1');
  const input = buildDailyGenerationPromptInput([...news.slice(0, 5), ...posts]);
  assert.match(input, /预留 0 条社媒候选；今日焦点最多使用 5 条社媒/);
  assert.match(input, /TOP 候选 10:/);
  assert.match(getSystemPromptSummarizationStepOne('2026-12-14'), /预留为零就省略/);
});

test('a social replacement may fill a broken news slot without borrowing reserved posts', () => {
  const extras = Array.from({length: 6}, (_, i) =>
    'socialMedia Post by author' + i + '\nContent: AI 实测 ' + i + '\nUrl: https://x.com/author' + i + '/status/1');
  const input = buildDailyGenerationPromptInput([...news, 'News Title: AI news\nUrl: https://example.org/a'], extras);
  assert.match(input, /预留 3 条社媒候选；今日焦点最多使用 1 条社媒/);
  assert.match(input, /另有 1 条替换素材/);
});

test('language course training camps cannot crowd a real robotics story out of the same feed', () => {
  const item = (id, title, description) => ({
    type: 'news', url: 'https://t.me/example/' + id, title, description, source: 'AI news',
  });
  const course = item(1, '分享一套英语学习课程', '从零开始学语法，100课 + 50课训练营，适合零基础学习。');
  const robot = item(2, '周末在香港山里跟着机器人爬了两天山', '20 支战队让机器人走出实验室，在真实的山地环境里搞了一场越野赛。');
  const training = item(3, '开源训练营', '开发者使用 GPU 做大模型训练，分享参数设置。');
  assert.equal(buildDailyPromptSelection({news:[course]}).selectedContentItems.length, 0);
  assert.match(buildDailyPromptSelection({news:[course,robot]}).selectedContentItems.join(''), /越野赛/);
  assert.equal(buildDailyPromptSelection({news:[training]}).selectedContentItems.length, 1);
});

test('with ten stories and two spare news candidates, keep one for fun and offer the other for replacement', () => {
  const input = buildDailyGenerationPromptInput([...news, 'News Title: AI news\nUrl: https://example.org/a'],
    ['News Title: AI 趣闻专用\nUrl: https://example.org/fun', 'News Title: AI 研究\nUrl: https://example.org/study']);
  assert.match(input, /去重备用 1:/);
  assert.match(input, /https:\/\/example.org\/study/);
  assert.doesNotMatch(input, /https:\/\/example.org\/fun/);
});

test('a repeated creator post is replaced with a new TOP source, not an older post in the same thread', () => {
  const data = { news: Array.from({length: 12}, (_, i) => ({
    type: 'news', title: 'AI news ' + i, description: 'AI model test details ' + i,
    url: 'https://feed-' + i + '.example.org/entry', published_date: '2026-12-14',
  })) };
  data.news.push(...[1, 2].map(i => ({type: 'news', title: 'AI 键盘任务复测 ' + i,
    description: '作者核对音频和运行日志，报告复现条件和限制。', url: 'https://x.com/op7418/status/' + i})));
  const original = buildDailyPromptSelection({ news: data.news.slice(3) });
  const repeated = original.selectedContentItems.find(item => item.includes('/op7418/')).match(/^Url: (.+)$/m)[1];
  const alternative = selectAlternateDailySources(data, {}, original.selectedContentItems, {
    duplicateSourceUrls: [repeated], dailyFunContentItems: original.dailyFunContentItems,
  });
  assert.ok(alternative);
  assert.equal(alternative.excludedUrl, repeated);
  assert.doesNotMatch(alternative.selectedContentItems.join(''), /op7418/);
  assert.ok(alternative.addedSourceUrls.every(url => url.startsWith('https://feed-')));
});

test('a repeated backup does not count as new when promoted from the same pool', () => {
  const data = {news:Array.from({length:13}, (_, i) => ({
    type: 'news', title: 'AI item ' + i, description: 'AI result details ' + i,
    url: 'https://outlet-' + i + '.example.org/article',
  }))};
  const original = buildDailyPromptSelection(data);
  const plan = getDailyPromptPlan(original.selectedContentItems, original.dailyFunContentItems);
  assert.equal(plan.dedupeReplacementItems.length, 1);
  const repeated = plan.dedupeReplacementItems[0].match(/^Url: (.+)$/m)[1];
  const select = minimumIndustryItems => selectAlternateDailySources(data, {}, original.selectedContentItems, {
    duplicateSourceUrls: [repeated + '?utm_source=test'], dailyFunContentItems: original.dailyFunContentItems,
    minimumIndustryItems,
  });
  // Releasing one of the two reserved articles allows a genuinely new TOP source.
  const alternative = select(1);
  assert.deepEqual(alternative.addedSourceUrls, [data.news[11].url]);
  assert.ok(!alternative.selectedContentItems.some(item => item.includes(repeated)));
  assert.equal(select(2), null);
});

test('actual missing and off-list source rejections both allow one same-day reselection, never a bypass', () => {
  for (const [source, expected] of [
    ['![配图](https://cdn.example/demo.png)', /must contain an original source link/],
    ['[另一个仓库](' + github + ')', /must come from today's GitHub Trending/],
  ]) {
    const verdict = validateDailyPublication({summaryText: '今日摘要', pageMarkdown: heading + '### 1. 模型实验\n\n' + source,
      enforceTopGithubProjectAllowlist: true, allowedTopGithubProjectUrls: []});
    const issue = verdict.issues.find(s => expected.test(s));
    assert.ok(issue);
    assert.equal(verdict.ok, false);
    assert.match(issue, /: #1$/);
    assert.equal(shouldReselectDailySources([issue]), true);
  }
  assert.equal(shouldReselectDailySources([]), false);
  assert.equal(shouldReselectDailySources(['Daily TOP reuses the same source URL']), true);
  assert.equal(shouldReselectDailySources(['Unrelated validation issue']), false);
});
