import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect, compare, report } from '../scripts/daily-copydesk.mjs';
import { getSystemPromptSummarizationStepOne } from '../src/prompt/summarizationPromptStepZero.js';

const ids = md => inspect(md).findings.map(f => f.id);

test('daily prompt permits factual endings, not a compulsory reader action', () => {
  const prompt = getSystemPromptSummarizationStepOne('2026-12-15');
  assert.match(prompt, /不必每条都以建议结尾/);
  assert.doesNotMatch(prompt, /第四句只解释影响|第四句再写影响/);
  assert.match(prompt, /保留比较对象、统计口径和转述限定/);
});

test('12/15 copydesk flags interchangeable advice and repeated repository framing', () => {
  const before = [
    '正在观望 AI 冲击的从业者，不妨对照自己的边界做取舍。',
    '对 AI 影像历史化方向感兴趣的创作者可留意后续进展。',
    ...['A','B','C'].map(name => '### ' + name + '\n[' + name + ' 已公开仓库代码](https://example.com)，当日新增 61 星。')
  ].join('\n\n');
  assert.ok(ids(before).includes('F10'));
  assert.ok(ids(before).includes('F11'));
  assert.match(report(before), /L1 /);
  assert.match(report(before, true), /直接改稿/);
  assert.doesNotMatch(report(before), /直接改稿/);
  assert.deepEqual(ids('他问同行怎么应对这种焦虑。帖子没有列出生成步骤。'), []);
});

test('quoted material, metadata, code, media and link targets are not author prose', () => {
  const md = ['---','title: 先说结论','---','### 先说结论','“先说结论”','~~~js','先说结论','~~~',
    '![先说结论](https://example.org/img)', '[数据](https://a.test/可关注后续)', '## 今日摘要','~~~','先说结论：更新。','~~~'].join('\n');
  assert.deepEqual(ids(md), ['F03']);
  assert.match(report(md), /L13/);
});

test('one genuine contrast is not a repeated pivot; window and reference-only rhythm', () => {
  const pivot = '不是涨价，而是计量单位变了。';
  assert.ok(!ids(pivot.repeat(2)).includes('F01'));
  assert.ok(ids(pivot.repeat(3)).includes('F01'));
  assert.ok(!ids(pivot.repeat(2) + '长'.repeat(801) + pivot).includes('F01'));
  const observation = inspect('一二三四。五六七八。九十百千。万亿兆京。甲乙丙丁。戊己庚辛。壬癸子丑。寅卯辰巳。');
  assert.equal(observation.score, 0);
  assert.equal(observation.findings[0].id, 'F23');
  assert.equal(inspect('我实测耗时 1.7 秒。').score, 0);
});

test('check the rewrite for new performative voice and cap repeated clues', () => {
  const text = '你问得非常好。我认。这不是一个问题，是个机会。';
  assert.ok(ids(text).includes('F04'));
  assert.ok(ids(text).includes('F05'));
  const result = inspect((text + '不妨对照自己的需求。\n').repeat(10));
  assert.equal(result.findings.find(f => f.id === 'F10').points, 12);
  assert.ok(result.score <= 10);
});

test('compare per story: keep URL parentheses, numbers, media and heading changes visible', () => {
  const md = '### A\n[效果](https://a.test/a(b)) 21.5%。\n![图](https://a.test/p "图")\n### B\n<video src="x"></video>';
  assert.deepEqual(compare(md, md.replace('效果', '展示效果')), []);
  for (const [from, to, kind] of [['(b)', '(c)', 'links'], ['21.5%', '21.5', 'numbers'], ['"图"', '"图2"', 'links'], ['"x"', '"y"', 'media'], ['### B', '### C', 'heading']]) {
    assert.ok(compare(md, md.replace(from, to)).some(s => s.endsWith(kind)));
  }
  assert.ok(compare(md, md.replace('### B', '').replace('[效果]', '### B\n[效果]')).length);
});
