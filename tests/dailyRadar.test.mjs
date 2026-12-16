import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDailyRadar } from '../src/dailyRadar.js';
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';
import { buildDailyGenerationPromptInput, getDailyPromptPlan } from '../src/dailyGenerationPromptInput.js';

const now = Date.parse('2026-12-16T01:00:00Z');
const briefUrl = 'https://news.learnprompt.pro/data/daily-brief.json';
const github = 'https://blog.github.com/changelog/2026-12-15-copilot-use/';
const google = 'https://blog.google/innovation-and-ai/flow/';
const openai = 'https://openai.com/business/customer-stories/review';
const candidate = (url, title, description, age = 2) => ({
  url, title, description, date: new Date(now - age * 3600000).toUTCString(),
});
const stories = [
  candidate(github, 'GitHub Copilot now supports computer use in cloud sessions',
    'You can now run and test applications in a cloud session without setting up your local machine.'),
  candidate(google, 'A creative agent in Google Flow',
    'Google Flow agent enters experimental preview for AI Ultra, helping turn briefs into finished videos.'),
  candidate(openai, 'How Meesho lets AI clear low-risk pull requests',
    'Built with the Codex SDK, this code review system flags higher-risk changes for human review.'),
];
function feed(items) {
  return '<rss><channel>' + items.map(i => '<item><title>' + i.title + '</title><link>' + i.url +
    '</link><pubDate>' + i.date + '</pubDate><description><![CDATA[' + i.description +
    ']]></description></item>').join('') + '</channel></rss>';
}
async function replay({ index = stories, rss = stories, meta = {}, existing = [], previous = [], fail = '', wrong = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    if (url === briefUrl) return Response.json({ generated_at: new Date(now).toISOString(), window_hours:24,
      total_items:index.length, items:index.map(i => ({ primary_url:i.url, title:'bogus', summary:'invented', persona_review:'opinion' })), ...meta });
    if (fail && url.includes(fail)) throw Error('offline');
    const host = new URL(url).hostname;
    return new Response(feed(rss.filter(i => wrong ||
      new URL(i.url).hostname.replace(/^blog\.github\.com$/, 'github.blog') === host)));
  };
  const out = await loadDailyRadar(existing, previous, {now, fetchImpl});
  return { ...out, calls };
}

test('radar can only discover an original; URLs, copy and timestamps come from the fixed feeds', async () => {
  const attack = {url:'https://openai.com.evil.invalid/index/fake'};
  const { items, stats, calls } = await replay({ index: [...stories, attack] });
  assert.equal(stats.requests, 4);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map(item => item.url), stories.map(item => item.url));
  assert.doesNotMatch(JSON.stringify(items), /bogus|invented|opinion/);
  assert.equal(items[0].published_date, new Date(stories[0].date).toISOString());
  assert.ok(!calls.includes(attack.url));
  assert.deepEqual((await replay({ index:[attack] })).calls, [briefUrl]);
  assert.equal((await replay({ index: [stories[1]], rss: [stories[0]], wrong:true })).items.length, 0);
});

test('stale, future, malformed, oversized and timed-out discovery never block the daily', async () => {
  for (const meta of [{generated_at:new Date(now - 25 * 3600000)}, {generated_at:new Date(now+1)},
    {generated_at:'bad'}, {total_items:2}, {window_hours:48}, {items:null}]) {
    const result = await replay({meta});
    assert.equal(result.items.length, 0);
    assert.equal(result.calls.length, 1);
  }
  for (const value of ['bad json', 'x'.repeat(400001)]) {
    const result = await loadDailyRadar([], [], {now,fetchImpl: async () => new Response(value)});
    assert.deepEqual(result.items, []);
  }
  const one = await replay({fail:'google'});
  assert.equal(one.stats.failedFeeds, 1);
  assert.equal(one.items.length, 2);
  const timer = setTimeout(() => {}, 1000);
  try {
    const timeout = await loadDailyRadar([], [], {now,deadlineMs:10,fetchImpl: (_, {signal}) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))});
    assert.equal(timeout.stats.status, 'timeout');
    assert.deepEqual(timeout.items, []);
  } finally { clearTimeout(timer); }
});

test('require a dated substantial official excerpt and choose one actionable story per publisher', async () => {
  const story = stories[0];
  for (const field of [{date:''}, {date:'bad'}, {date:new Date(now + 60000).toUTCString()},
    {date:new Date(now - 49 * 3600000).toUTCString()}, {description:''}, {description:'Short.'}]) {
    assert.equal((await replay({rss:[{...story,...field}]})).items.length,0);
  }
  const another = candidate('https://openai.com/index/report','Industry outlook',
    'A new survey of developers and knowledge workers about their expectations for next year.');
  const opts = { index:[another,stories[2],stories[2]], rss:[another,stories[2]] };
  const { items } = await replay(opts);
  assert.deepEqual(items.map(i => i.url), [openai]);
  assert.equal((await replay({ ...opts, existing:[{url:openai + '?utm=test'}] })).items.length,0);
  assert.equal((await replay({ ...opts, previous:[{title:stories[2].title}] })).items.length,0);
  assert.equal((await replay({index:[story],previous:[{urlKey:'github.blog/changelog/2026-12-15-copilot-use'}]})).items.length,0);
  assert.equal((await replay({index:[story],previous:[{title:'GitHub Copilot 云端会话支持电脑操作'}]})).items.length,0);
});

test('a customer headline cannot supply an approval rule missing from the RSS evidence', async () => {
  const story = candidate('https://openai.com/business/customer-stories/meesho-code-review-codex/',
    stories[2].title, 'Built with GPT‑6.1 Sol and the Codex SDK, Meesho’s code review system checks for proven bugs and flags higher-risk changes for human review.');
  const sample = { index:[story], rss:[story] };
  const { items } = await replay(sample);
  assert.equal(items[0].title, story.title);
  assert.equal((await replay({ ...sample, previous:[{ title:story.title }] })).items.length, 0);
  const prompt = news => {
    const selected = buildDailyPromptSelection({ news }, {});
    return buildDailyGenerationPromptInput(selected.selectedContentItems, selected.dailyFunContentItems);
  };
  const input = prompt(items);
  assert.ok(input.includes(story.url) && input.includes(story.description));
  assert.doesNotMatch(input, /clear low-risk pull requests/i);
  assert.match(input, /仅有官方摘要/);
  assert.match(input, /个人自述写成个例.*净值为负.*项目简介/);
  const ordinary = prompt([{ ...items[0], details:{} }]);
  assert.ok(ordinary.includes(story.title));
  assert.doesNotMatch(ordinary, /仅有官方摘要/);
  const release = prompt((await replay({ index:[stories[0]] })).items);
  assert.ok(release.includes(stories[0].title));
  assert.match(release, /仅有官方摘要/);
});

test('do not displace existing choices, fun or a full prompt; a GitHub changelog is not a repository', async () => {
  const original = { type:'news', title:'Google 发布 Lyria 4', url:'https://example.com/lyria', source:'Google news',
    description:'Google 推出生成式 AI 音乐模型 Lyria 4，支持局部重写已经录制的片段。', published_date:stories[0].date };
  const project = {type:'project',source:'GitHub Trending',title:'demo/demo-ai',url:'https://github.com/demo/demo-ai',
    description:'AI code generation tool',details:{sourceKind:'trending-daily'}};
  const env = {DAILY_PROMPT_PROJECT_LIKE_HARD_CAP:'1'};
  const { items } = await replay();
  const pick = (news, more={}) => buildDailyPromptSelection({news,project:[project]}, {...env,...more});
  const before = pick([original]);
  const after = pick([original,...items]);
  assert.equal(before.selectedCounts.project,1);
  assert.ok(before.selectedContentItems.every(x => after.selectedContentItems.includes(x)));
  assert.deepEqual(after.dailyFunContentItems,before.dailyFunContentItems);
  assert.equal(after.selectedCounts.project,1);
  assert.ok(after.selectedContentItems.some(s => s.includes(github)));
  const samePublisher = { ...original, title:'AI 模型更新', url:'https://github.blog/changelog/another' };
  assert.ok(!pick([samePublisher,...items]).selectedContentItems.some(s => s.includes(github)));
  assert.ok(!after.selectedContentItems.some(s => s.includes(google)));
  const plan = getDailyPromptPlan(after.selectedContentItems,after.dailyFunContentItems);
  assert.ok(plan.topCandidateItems.some(x => x.includes(github)));
  const full = {DAILY_PROMPT_MAX_ITEMS:'2'};
  assert.deepEqual(pick([original,...items],full).selectedContentItems,pick([original],full).selectedContentItems);
});
