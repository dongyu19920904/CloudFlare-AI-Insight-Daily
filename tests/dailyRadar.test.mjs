import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDailyRadar, radarCoverage } from '../src/dailyRadar.js';
import { reviewPreviewEvents } from '../scripts/dailyPreviewEvents.mjs';
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';
import { buildDailyGenerationPromptInput, getDailyPromptPlan, getDailyPromptItemEventKey } from '../src/dailyGenerationPromptInput.js';

const now = Date.parse('2026-12-16T01:00:00Z');
test('vendor notice corroborates a dated AI device incident, not an unrelated report or a new fetch target',async()=>{
  const href='https://www.theverge.com/tech/1234/device-notice';
  const check=async(host,age)=>{
    const calls=[];
    const out=await loadDailyRadar([],[],{now,fetchImpl:async url=>{
      calls.push(url);
      if(url===dayUrl)return Response.json({window_hours:24,total_items:2,generated_at:new Date(now),
        items:[{url:'https://www.theverge.com/other'},{url:'https://'+host+(host.includes('/')?'':'/notice')}]});
      if(url.includes('theverge.com/rss'))return new Response('<feed><entry><title>Plaud says someone accessed private recordings</title>'+
        '<published>'+new Date(now-age*36e5).toISOString()+'</published><link rel="alternate" href="'+href+'"/>'+
        '<content>AI voice recorder company disclosed a data breach. Only some accounts may be involved. It is not a device failure.</content></entry></feed>');
      return new Response('',{status:404});
    }});
    assert.ok(!calls.some(x=>x.includes(host)));
    return out.items.length;
  };
  assert.equal(await check('security.plaud.ai',2),1);
  assert.equal(await check('security.notplaud.ai',2),0);
  assert.equal(await check('security.plaud.ai',25),0);
  const alt='www.engadget.com/2361670/plaud-users-recordings-transcriptions-and-ai-summaries-were-accessed-in-cybersecurity-incident';
  assert.equal(await check(alt,7),1);
  assert.equal(await check(alt,25),0);
  assert.equal(await check(alt.replace('plaud','other'),7),0);
  assert.equal(await check(alt.replace('recordings','images'),7),0);
  assert.equal(await check(alt.replace('www.engadget.com','www.engadget.com.example.org'),7),0);
});
const briefUrl = 'https://news.learnprompt.pro/data/daily-brief.json';
const dayUrl = 'https://news.learnprompt.pro/data/latest-24h.json';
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
    assert.equal(options.redirect, 'manual');
    if (url === dayUrl) return new Response('', {status:503});
    if (url === briefUrl) return Response.json({ generated_at: new Date(now).toISOString(), window_hours:24,
      total_items:index.length, items:index.map(i => ({ primary_url:i.url, title:'bogus', summary:'invented', persona_review:'opinion' })), ...meta });
    if (fail && url.includes(fail)) throw Error('offline');
    const host = new URL(url).hostname.replace(/^blog\.github\.com$/, 'github.blog');
    return new Response(feed(rss.filter(i => wrong ||
      new URL(i.url).hostname.replace(/^blog\.github\.com$/, 'github.blog') === host)));
  };
  const out = await loadDailyRadar(existing, previous, {now, fetchImpl});
  return { ...out, calls };
}

test('a model launch and an unrelated story naming its competitors are different events', async () => {
  const grok = candidate('https://the-decoder.com/grok-5-in-beta/',
    'SpaceXSI launches Grok 5 in beta narrowing the gap with OpenAI and Anthropic',
    'Grok 5 is launching as the new flagship AI model for coding, engineering, and knowledge work.');
  const incident = {title:'跨年大瓜！OpenAI、Anthropic隐私暴雷，Tibo打脸', url:'https://36kr.com/p/1234'};
  const input = {index:[grok], rss:[grok]};
  assert.equal((await replay({...input, existing:[incident]})).items.length, 1);
  assert.equal((await replay({...input, existing:[grok]})).items.length, 0);
  assert.equal((await replay({...input, existing:[{...incident,title:grok.title}]})).items.length, 0);
});

test('an indexed author comparison needs its own dated Atom original, not the index copy',async()=>{
  const post='https://simonwillison.net/2026/Dec/15/grok-5-river-1/';
  const fetchImpl=async url=>url===briefUrl ? Response.json({generated_at:new Date(now).toISOString(),
      window_hours:24,total_items:1,items:[{primary_url:post}]}) :
    url==='https://simonwillison.net/atom/everything/' ? new Response('<feed><entry><title>Grok 5 and River-1-Base</title><link href="'+post+'" rel="alternate"/><published>2026-12-15T22:20:00Z</published><summary>These two labs have announced models this week. Their internal benchmarks should not be confused with independent tests.</summary></entry></feed>'):
    new Response('',{status:404});
  const a=await loadDailyRadar([],[],{now,fetchImpl});
  assert.equal(a.items[0]?.url,post);
  assert.equal((await loadDailyRadar([],[],{now,fetchImpl:async url=>url.includes('simonwillison.net')?new Response('',{status:403}):fetchImpl(url)})).items.length,0);
});

test('radar can only discover an original; URLs, copy and timestamps come from the fixed feeds', async () => {
  const attack = {url:'https://openai.com.evil.invalid/index/fake'};
  const { items, stats, calls } = await replay({ index: [...stories, attack] });
  assert.equal(stats.requests, 5);
  assert.equal(stats.responses, 5);
  assert.ok(calls.includes('https://blog.github.com/changelog/feed/'));
  assert.equal(items.length, 3);
  assert.deepEqual(items.map(item => item.url), stories.map(item => item.url));
  assert.doesNotMatch(JSON.stringify(items), /bogus|invented|opinion/);
  assert.equal(items[0].published_date, new Date(stories[0].date).toISOString());
  assert.ok(!calls.includes(attack.url));
  assert.deepEqual((await replay({ index:[attack] })).calls, [briefUrl, dayUrl]);
  assert.equal((await replay({ index: [stories[1]], rss: [stories[0]], wrong:true })).items.length, 0);
});

test('independent media: prefer a measured comparison, remove the RSS footer and keep attribution', async () => {
  const a = candidate('https://the-decoder.com/ai-caption-test/', 'How humans judge AI captions',
    'In a blind study, human judges preferred short captions 61 percent of the time. AI judges preferred puns.<p>The article <a href="/">Duplicated title</a> appeared first on The Decoder.</p>');
  const b = candidate('https://the-decoder.com/ai-vision/', 'Company rolls out AI model',
    'The company released its new model for a group of designers who work with images and video.');
  const { items, calls } = await replay({ index: [b, a], rss: [b, a] });
  assert.deepEqual(calls.filter(x=>x.includes('decoder')), ['https://the-decoder.com/feed/']);
  assert.deepEqual(items.map(i=>i.url), [a.url]);
  assert.equal(items[0].details.sourceKind, 'radar-media');
  assert.doesNotMatch(items[0].description, /Duplicated|appeared first|invented/);
  assert.match(buildDailyPromptSelection({ news: items }, {}, {now}).selectedContentItems[0], /媒体报道，非官方声明/);
  const other = { ...a, url: 'https://the-decoder.com.example.org/ai-caption-test/' };
  assert.equal((await replay({index:[other],rss:[other]})).calls.length, 2);
  for (const bad of [{...a,date:''}, {...a,date:new Date(now-49*3600000).toUTCString()}, {...a,description:'AI'}, other]) {
    assert.equal((await replay({index:[a],rss:[bad],wrong:true})).items.length,0);
  }
  assert.equal((await replay({index:[a],rss:[a],previous:[a]})).items.length,0);
});

test('Workers fetch never follows a redirect or accepts a 302 body as radar data', async () => {
  const calls = [];
  const { items, stats } = await loadDailyRadar([], [], { now, fetchImpl: async (url, options) => {
    calls.push([url, options.redirect]);
    if (url === dayUrl) throw new TypeError('offline');
    const body = { generated_at: new Date(now).toISOString(), window_hours: 24, total_items: 1,
      items: [{ primary_url: github }] };
    return Response.json(body, { status: 302, headers: { Location: 'https://outside.invalid/' } });
  } });
  assert.deepEqual(calls, [[briefUrl, 'manual'], [dayUrl, 'manual']]);
  assert.equal(stats.requests, 2);
  assert.equal(stats.responses, 1);
  assert.deepEqual(items, []);
});

test('stale, future, malformed, oversized and timed-out discovery never block the daily', async () => {
  for (const meta of [{generated_at:new Date(now - 25 * 3600000)}, {generated_at:new Date(now+1)},
    {generated_at:'bad'}, {total_items:2}, {window_hours:48}, {items:null}]) {
    const result = await replay({meta});
    assert.equal(result.items.length, 0);
    assert.equal(result.calls.length, 2);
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

test('verified radar stories compete before the prompt fills; keep projects, fun and publisher limits', async () => {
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
  assert.deepEqual(after.dailyFunContentItems,before.dailyFunContentItems);
  assert.equal(after.selectedCounts.project,1);
  assert.ok(after.selectedContentItems.some(s => s.includes(github)));
  const samePublisher = { ...original, title:'AI 模型更新', url:'https://github.blog/changelog/another' };
  assert.equal(pick([samePublisher,...items]).selectedContentItems.filter(s => /https:\/\/(?:github\.blog|blog\.github\.com)\//.test(s)).length,1);
  assert.equal(after.selectedContentItems.filter(s => s.includes(google) || s.includes(original.url)).length,1);
  const plan = getDailyPromptPlan(after.selectedContentItems,after.dailyFunContentItems);
  assert.ok(plan.topCandidateItems.some(x => x.includes(github)));
  const weak = Array.from({length:10},(_,i)=>({...original,title:'AI case '+i,description:'A creative writing assistant for AI users: '+i,url:'https://notes'+i+'.example.org/story'}));
  const full = {DAILY_PROMPT_MAX_ITEMS:'11'};
  const merged = pick([...weak,...items],full);
  assert.equal(merged.selectedCounts.project,1);
  const top = getDailyPromptPlan(merged.selectedContentItems,merged.dailyFunContentItems).topCandidateItems;
  assert.equal(top.length,10);
  assert.ok(top.slice(0,4).some(s => s.includes(github)));
  assert.ok(top.some(s => s.includes(google)));
});

test('a WIRED hands-on story needs a dated publisher match, not a radar blurb', async () => {
  const url='https://www.wired.com/story/print-at-home';
  const load=async (age,slug='print-at-home',description='Using AI chatbots and 3D printers, people are making toys and other small objects at home.',unavailable=false)=>{
    const calls=[];
    const {items}=await loadDailyRadar([],[],{now,fetchImpl:async target=>{
      calls.push(target);
      if (target===briefUrl) return new Response('',{status:503});
      if (target===dayUrl) return Response.json({window_hours:24,total_items:1,generated_at:new Date(now),items:[{url,title:'fake detail'}]});
      if (target===url+'/') return unavailable ? new Response('',{status:503}) : new Response(
        '<article><h1>Vibe Printing</h1><p>A parent designed a custom 3D keychain for every student in their child’s class instead of bringing candy to school.</p></article>');
      return new Response('<rss><channel><item><link>https://www.wired.com/story/'+slug+'/</link><title>Vibe Printing</title><pubDate>'+
        new Date(now-age*3600000).toUTCString()+'</pubDate><description>'+description+'</description></item></channel></rss>');
    }});
    // The matched, dated RSS permalink (not the URL in the index) is the sole allowed article read.
    const article = age===15 ? [url+'/'] : [];
    assert.deepEqual(calls.sort(),[briefUrl,dayUrl,'https://www.wired.com/feed/rss',...article].sort());
    return items;
  };
  const items=await load(15);
  assert.equal(items.length,1);
  assert.equal(items[0].details.sourceKind,'radar-media');
  assert.match(items[0].details.articleEvidence.excerpt,/keychain/);
  const fallback = await load(15,undefined,undefined,true);
  assert.match(fallback[0].description,/3D printers/);
  assert.equal(fallback[0].details.articleEvidence,undefined);
  assert.doesNotMatch(items[0].description,/fake detail/);
  assert.equal((await load(49)).length,0);
  assert.equal((await load(12,'unrelated')).length,0);
  assert.equal((await load(12,'print-at-home','AI is the future of everything, according to an opinion survey about manufacturing.')).length,0);
});

test('full radar day can supply a dated Atom story outside the brief; no fake author, date or welfare', async () => {
  const url = 'https://www.theverge.com/ai-artificial-intelligence/1234/gemini-mac';
  const unsafe = 'https://www.theverge.com.attacker.example/ai/1234/attack';
  const calls = [];
  const load = (published, previous=[]) => loadDailyRadar([], previous, {now,fetchImpl:async target=>{
    calls.push(target);
    if (target===briefUrl) throw new Error('brief unavailable');
    if (target===dayUrl) return Response.json({window_hours:24,total_items:2,generated_at:new Date(now),
      items:[{url,title:'fake',recommend_reason_zh:'invented'}, {url:unsafe}]});
    if (target===url) return new Response('unavailable',{status:503});
    return new Response('<feed><entry><title>Gemini computer use is now free on Mac</title><link href="'+url+'" rel="alternate"/>'+
      '<updated>'+new Date(now).toISOString()+'</updated>'+published+'<content><![CDATA[Google says Gemini can run tasks in a background window in its macOS app and show a preview in chat.]]></content></entry></feed>');
  }});
  const date='<published>'+new Date(now-3600000).toISOString()+'</published>';
  const {items}=await load(date);
  assert.equal(items.length,1);
  assert.ok(!calls.includes(unsafe));
  const result=buildDailyPromptSelection({news:items});
  const top=getDailyPromptPlan(result.selectedContentItems).topCandidateItems.join('');
  assert.match(top,/媒体报道，非官方声明/);
  assert.doesNotMatch(top,/invented|fake|welfare/);
  assert.equal((await load('')).items.length,0);
  assert.equal((await load(date,[{url}])).items.length,0);
  const page='## 今日焦点 TOP 10\n\n### 1. Gemini\n\n[功能]('+url+')\n\n## 相关问题\n\n[重复]('+url+')';
  assert.equal(radarCoverage(page,items).inTop,1);
  assert.equal(radarCoverage(page,items).inBody,1);
  assert.equal(radarCoverage(page.slice(page.indexOf('## 相关问题')),items).inBody,0);
  const outside=page.replace('今日焦点 TOP 10','◉ 社媒精选');
  assert.equal(radarCoverage(outside,items).inTop,0);
  assert.equal(radarCoverage(outside,items).inBody,1);
  const focus='## **🔥 今日焦点 TOP 10**\n\n### 1. 另一个事件\n\n[原文](https://example.org/different)\n\n';
  assert.equal(radarCoverage(focus+outside,items).inTop,0);
  assert.equal(radarCoverage(focus+'[报道]('+url+')',items).inTop,1);
  assert.equal(radarCoverage(focus+'![封面]('+url+')',items).inTop,0);
  assert.equal(radarCoverage(focus+outside.replace('◉ 社媒精选','⌘ 开源 TOP 项目'),items).inTop,0);
  assert.equal(radarCoverage(page.replace('今日焦点 TOP 10','**🔥 今日焦点 TOP 10**'),items).inTop,1);
});

test('two indexes share a single publisher read; the original dated release outranks an unrelated repost title', async () => {
  const url='https://help.openai.com/en/articles/6825453-chatgpt-release-notes';
  let reads=0;
  const load=(date,previous=[],existing=[])=>loadDailyRadar(existing,previous,{now,fetchImpl:async request=>{
    if (request===url) {
      reads++;
      return new Response('<h1>'+date+'</h1><h2>Email your dot on ChatGPT Plus</h2><p>We are rolling out email for dots on ChatGPT Plus. Once you have access, you can send it tasks from your inbox.</p><h2>Other release</h2>');
    }
    return Response.json({generated_at:new Date(now),window_hours:24,total_items:1,
      items:[{primary_url:url,url,title:'invented quota reset'}]});
  }});
  const {items,stats}=await load('December 15, 2026');
  assert.equal(stats.requests,3);
  assert.equal(reads,1);
  assert.equal(items.length,1);
  assert.match(items[0].title,/Email your dot/);
  assert.doesNotMatch(JSON.stringify(items),/invented|Other release/);
  assert.equal((await load('December 10, 2026')).items.length,0);
  const prior = {url, title:'另一个已发布的功能', editionDate:'2026-12-14'};
  assert.equal((await load('December 15, 2026',[prior])).items.length,1);
  for(const old of [{...prior,editionDate:'2026-12-15'},{url},{...prior,title:items[0].title}]) {
    assert.equal((await load('December 15, 2026',[old])).items.length,0);
  }
  assert.equal((await load('December 15, 2026',[],[{url}])).items.length,0);
});

test('a speculative quota question and a recycled old survey do not take slots from new verified releases', async () => {
  const {items}=await replay();
  const notes=[{...stories[0],title:'有没有人的 codex 重置了呀',url:'https://www.v2ex.com/t/1264711',description:'昨天用了 50% 今天又 100% 了，是不是出了 bug？'},
    {...stories[0],title:'年轻人如何看待 AI 影视',url:'https://example.org/2026/05/04/ai',description:'受访者对 AI 在影视制作中的应用态度有不同变化。'}]
    .map(item=>({...item,type:'news',published_date:item.date}));
  const merged=buildDailyPromptSelection({news:[...items,...notes]});
  assert.doesNotMatch(merged.selectedContentItems.join(''),/1264711|2026\/05\/04/);
  assert.equal(merged.selectedContentItems.length,3);
  const key=t=>getDailyPromptItemEventKey('Title: '+t);
  assert.ok(key('OpenAI发布Skydive，能实时操作电脑'));
  assert.equal(key('OpenAI发布Skydive，能实时操作电脑'),key('OpenAI 发布革命性的新产品 Skydive 跳伞'));
  assert.notEqual(key('OpenAI 发布 Aurora 2'),key('OpenAI 发布 Aurora 3'));
});

test('a second account cannot put a supplemental social launch back in a TOP replacement slot', () => {
  const news = Array.from({length:10}, (_,i) => 'News Title: Story ' + i + '\nUrl: https://example.org/news/' + i);
  const post = (i, title) => 'socialMedia Post by author' + i + '\nTitle: ' + title +
    '\nUrl: https://x.com/author' + i + '/status/12345670' + i + '\nContent: ' + title;
  const social = post(1, 'OpenAI发布Skydive，能实时操作电脑');
  const duplicate = post(2, 'OpenAI 发布革命性的新产品 Skydive 跳伞');
  const plan = getDailyPromptPlan(news, [post(0, '趣闻'), social, duplicate, post(3, '另一个独立实测')]);
  assert.ok(plan.socialSectionItems.includes(social));
  assert.equal(plan.topCandidateItems.length,10);
  assert.ok(!plan.dedupeReplacementItems.includes(duplicate));
});

test('preview catches Skydive in TOP and social despite distinct URLs; a FAQ citation is not a story', () => {
  const a = 'https://m.okjike.com/originalPosts/6b20707ddad3a5d399f1e04d';
  const b = 'https://x.com/Gorden_Sun/status/2132656842186899516';
  const prompt = '去重备用 1:\nTitle: OpenAI发布Skydive，能实时操作电脑\nUrl: ' + a +
    '\n------\n社媒候选 2:\nTitle: OpenAI 发布革命性的新产品 Skydive 跳伞\nUrl: ' + b;
  const top = '## 今日焦点 TOP 10\n### 1. 操控电脑\n[操作](' + a + ')\n';
  const social = '## 社媒精选\n### 实时视频\n[视频](' + b + '?ref=test)\n';
  const faq = '## **相关问题**\n### 谁能用？\n[来源](' + b + ')\n';
  const report = reviewPreviewEvents(top + social + faq, [prompt]);
  assert.equal(report.matched, 2);
  assert.deepEqual(report.duplicates, [{key:'product-launch:openai:skydive:',titles:['1. 操控电脑','实时视频']}]);
  assert.deepEqual(reviewPreviewEvents(top + '[演示](' + b + ')\n' + faq, [prompt]).duplicates, []);
  assert.equal(reviewPreviewEvents(top, []).matched, 0);
});
