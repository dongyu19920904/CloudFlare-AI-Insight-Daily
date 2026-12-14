import test from 'node:test';
import assert from 'node:assert/strict';
import { extractNumberedDailyItems } from '../src/dailyMarkdownItems.js';
import { ensureUniqueDailyTopSources } from '../src/dailySectionSanitizer.js';
import { buildDailyGenerationPromptInput, countDailyTopEligiblePromptItems } from '../src/dailyGenerationPromptInput.js';
import { validateDailyPublication } from '../src/publishValidation.js';
import { shouldReselectDailySources } from '../src/dailyAlternateSelection.js';
import { getSystemPromptSummarizationStepOne } from '../src/prompt/summarizationPromptStepZero.js';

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
