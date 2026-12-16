import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enrichDailySourceMedia } from '../src/dailySourceMedia.js';
import { sanitizeDuplicateDailySections, removeEmptyDailyTopicSections } from '../src/dailySectionSanitizer.js';
import { reviewDailyDraft } from '../src/dailyDraftEvidence.js';
import { analyzeDailyPresentationQuality } from '../src/dailyWritingQuality.js';

const news = (url, title, text) => 'News Title: ' + title + '\nUrl: ' + url + '\nContent Summary: ' + text;
const top = '## **今日焦点 TOP 10**\n\n';
const media = 'https://www.aibase.com/zh/news/32911';
const excerpt = news(media, '可灵 Preview', '480p低价样片利于低成本试错，但多步推理稳定性仍需观察。');
const story = '### 5. 视频模型升级\n\n据 AIBase 整理的[功能说明](' + media + ')，可先看样片。官方同时提示，多步推理稳定性仍在观察中。';
const plan = (items, reserved = []) => ({ topCandidateItems:items, dedupeReplacementItems:[], allocation:{reserved:{news:reserved}} });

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

const feature = 'https://openai.com/business/customer-stories/meesho-code-review-codex';
const support = '咕咕在底层直接支持 14 种 Agent harness，分别是 Claude Code、Codex、OpenCode、Qwen Code。';
const release = news('https://linux.do/t/topic/3367494', '【开源自荐】咕咕，企业级、生产可用的开源联机版 Grokbot，底层直接支持 Claude Code、Codex、OpenCode 等 14 种 Agent',
  '介绍下我们的新项目咕咕，我们是来自国智院和上交的开源小组。 咕咕 是一个数字员工与团队协作平台，要解决人加人加 AI 的工作场景。我们发现人和多个 Agent 之间的分工与交接也需要一层框架，我们称它为协作层的 harness。');
const dedicated = news(feature, 'OpenAI 客户案例', 'Meesho uses Codex for code review.');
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
