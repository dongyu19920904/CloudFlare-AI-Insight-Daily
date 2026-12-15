import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorCandidates, changelogEntries, fetchDailyAuthors, findAuthorPosts, prefetchDailyAuthors, verifiedPost } from '../src/dailyAuthorFeeds.js';
import { withOpenAiNote } from '../src/dailyOpenAiNote.js';
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';
import { buildDailyGenerationPromptInput, getDailyPromptAllocationStats } from '../src/dailyGenerationPromptInput.js';

const now = Date.parse('2026-12-14T04:45:00Z');
const id = '2132177882277662828';
const url = 'https://x.com/thsottiaux/status/' + id;
const reply = 'The 3X applies to the weekly limit, while the 5h limit remains unchanged on Plus.';
const data = { url, author_url:'https://x.com/thsottiaux', html:'<blockquote><p>Hey Stefano. ' + reply + '</p></blockquote>' };
const post = {handle:'thsottiaux', id};
const tibo = verifiedPost(post, data, now);
const main = '## **今日焦点 TOP 10**\n\n### 1. 焦点\n\n[正文](https://example.org)\n\n---\n\n## **社媒精选**\n\n正文\n\n## **相关问题**\n\n问答';
const valid = () => ({ok:true});

test('X discovery ranks explicit periods ahead of incidental references, ignores stale and lookalike links', () => {
  const links = '<article><p class="post-text">Check usage</p><a href="https://x.com/thsottiaux/status/2132328102026199477"></a></article>' +
    '<article><p class="post-text">' + reply + '</p><a href="' + url + '"></a></article>' +
    '<a href="https://x.com.evil.test/thsottiaux/status/2132328102026199477"></a>' +
    '<a href="https://x.com/other/status/2132328102026199477"></a>' +
    '<a href="https://x.com/emollick/status/2131471744556802165"></a>';
  assert.deepEqual(findAuthorPosts(links, now).map(t => t.id), [id,'2132328102026199477']);
  assert.deepEqual(findAuthorPosts(links, Date.parse('2026-12-14T01:00:00Z')).map(t => t.id), [id]);
  assert.equal(findAuthorPosts(links, Date.parse('2026-12-11')).length, 0);
});

test('post identity requires both the X account and exact post ID, not just an index label', () => {
  assert.ok(tibo);
  for (const wrong of [{author_url:'https://x.com/openai'}, {url:url+'1'}, {html:''}]) {
    assert.equal(verifiedPost(post, {...data, ...wrong}, now), null);
  }
  assert.equal(verifiedPost(post, data, now + 48*3600000), null);
});

test('authors provide candidates, not guaranteed entries or official quota claims', () => {
  const social = ['poteto','emollick','simonw','fchollet'].map((handle,i) => {
    const key = (BigInt(id) + BigInt(i+1)).toString();
    const author_url = 'https://x.com/' + handle;
    return verifiedPost({handle, id:key}, {author_url, url:author_url+'/status/'+key,
      html:'<p>Keras supports low-bit quantization. Memory use in model inference can be reduced by 2-bit packing.</p>'}, now);
  });
  const candidates = authorCandidates([...social, tibo], now);
  assert.equal(candidates.social.length, 4);
  assert.equal(candidates.updates.length, 1);
  assert.ok(buildDailyPromptSelection({socialMedia:candidates.social}).totalCandidateCount > 0);
  const extra = buildDailyPromptSelection({socialMedia:candidates.social}).selectedContentItems;
  const before = getDailyPromptAllocationStats([],[]);
  const input = buildDailyGenerationPromptInput([],[],extra);
  assert.match(input,/为社媒精选单独预留 [1-3] 条/);
  assert.match(input,/【社媒精选专用候选素材】[\s\S]*https:\/\/x\.com\//);
  assert.doesNotMatch(input.split('【社媒精选专用候选素材】')[0], /https:\/\/x\.com\//);
  assert.deepEqual(getDailyPromptAllocationStats([],[]),before);
});

test('poteto discovery uses one recent original X post, never the index text or an official note', async t => {
  const handle = 'poteto';
  const author_url = 'https://x.com/poteto';
  const original = author_url + '/status/' + id;
  const body = 'Grok Bot can use a test case to check the result of a coding task before handing it back.';
  const item = (path, hint) => '<div class="timeline-item"><a href="' + path +
    '#m"></a><div class="tweet-content media-body">' + hint + '</div></div>';
  const html = item('/poteto/status/2126754224843473374', 'AI old pinned') +
    item('/another/status/2132328102026199477', 'AI retweet') +
    item('https://evil.test/poteto/status/2132328102026199477', 'AI forged') +
    item('/poteto/status/2132328102026199477', 'my weekend') +
    item('/poteto/status/' + id, 'pstack index text should not be forwarded');
  let aggregate = '', requests = 0;
  t.mock.method(globalThis, 'fetch', async link => {
    if (link.includes('www.nitter.gq/poteto')) return new Response(html);
    if (link.includes('grossretention.com')) return new Response(aggregate);
    if (!link.includes('publish.x.com')) return new Response('');
    requests++;
    assert.equal(new URL(link).searchParams.get('url'), 'https://twitter.com/poteto/status/' + id);
    return Response.json({author_url, url:original, html:'<p>' + body + '</p>'});
  });
  for (const page of ['', '<a href="' + original + '">same post</a>']) {
    requests = 0;
    aggregate = page;
    const pack = await fetchDailyAuthors(now);
    assert.equal(requests, 1);
    assert.deepEqual(pack.errors, []);
    const {social, updates} = authorCandidates(pack.items, now);
    assert.equal(social.length, 1);
    assert.equal(social[0].description, body);
    assert.equal(social[0].authors, '@poteto');
    assert.deepEqual(updates, []);
    const extra = buildDailyPromptSelection({socialMedia:social}).selectedContentItems;
    assert.ok(buildDailyGenerationPromptInput([],[],extra).split('【社媒精选专用候选素材】')[1]?.includes(original));
  }
  assert.equal(verifiedPost({handle,id}, data, now), null);
  const tips = { ...tibo, handle, description: 'Try writing your prompts as acceptance checks and compare the result with a concrete example.' };
  assert.equal(authorCandidates([tips], now).social.length, 1);
  assert.equal(authorCandidates([{...tips,handle:'simonw'}], now).social.length, 0);
  assert.equal(authorCandidates([tips], now + 48*3600000).social.length, 0);
  assert.deepEqual(authorCandidates([{...tibo,handle,description:'Unrelated '.repeat(10)}],now).social,[]);
  assert.deepEqual(authorCandidates([{...tibo,handle,description:'Grok Bot'}],now).social,[]);
});

test('a slow or failed feed never consumes the others: X lookup starts before the log returns', async t => {
  let release;
  const log = new Promise(resolve=>{release=resolve;});
  t.mock.method(globalThis,'fetch',async (link, options)=>{
    assert.equal(options.redirect, 'error');
    if (link.includes('learn.chatgpt.com')) {
      options.signal.addEventListener('abort', ()=>release(new Response('',{status:504})));
      return log;
    }
    if (link.includes('grossretention.com')) return new Response('',{status:503});
    if (link.includes('www.nitter.gq')) throw new Error('profile unavailable');
    if (link.includes('openai.com/news/')) return new Response('<rss></rss>');
    if (link.includes('codexreset-news.com')) return new Response('<a href="'+url+'">not a source</a>');
    assert.equal(new URL(link).host,'publish.x.com');
    release(new Response('<rss></rss>'));
    return Response.json(data);
  });
  const result = await fetchDailyAuthors(now);
  assert.deepEqual(result.items, [tibo]);
  assert.deepEqual(result.errors.sort(), ['authors','poteto']);
});

test('official feed trusts only dated complete entries with specific first-party links', () => {
  const link = 'https://developers.openai.com/codex/changelog/#codex-2026-12-13-app';
  const entry = '<item><title>Codex app</title><link>'+link+'</link><pubDate>Sun, 13 Dec 2026 00:00:00 GMT</pubDate>'+
    '<content:encoded>&lt;p&gt;Added usage dashboard&lt;/p&gt;</content:encoded></item>';
  const entries = changelogEntries(entry + entry.replace('openai.com','openai.com.evil.test') + entry.slice(0,-9),now);
  assert.equal(entries.length, 1);
  assert.equal(changelogEntries(entry, now + 48*3600000).length, 0);
  const result = withOpenAiNote(main, entries, [], valid);
  assert.ok(result.includes(link));
  assert.ok(withOpenAiNote(main, [...entries,tibo], [], valid).includes(url));
  assert.equal(withOpenAiNote(main, entries, [{title:'Codex 用量页发布说明'}], valid),main);
  assert.equal(result.split('## **OpenAI 使用提醒**').length,2);
});

test('after TOP, before other sections: employee scope, no automatic promise or second insertion', () => {
  const result = withOpenAiNote(main,[tibo],[],valid);
  assert.match(result, /Tibo.*周额度.*五小时上限不变/);
  assert.doesNotMatch(result, /已到账|全员|官方宣布/);
  assert.ok(result.indexOf('使用提醒') > result.indexOf('正文'));
  assert.ok(result.indexOf('使用提醒') < result.indexOf('社媒精选'));
  assert.equal(result.slice(result.indexOf('## **社媒精选')),main.slice(main.indexOf('## **社媒精选')));
  assert.equal(withOpenAiNote(result,[tibo],[],valid),result);
});

test('no evidence, duplicate event, invalid supplement and earlier editions preserve exact original', () => {
  for (const text of [main+' [旧链接]('+url.replace('x.com','twitter.com')+')', main+' Plus 周额度有变化']) {
    assert.equal(withOpenAiNote(text,[tibo],[],valid),text);
  }
  assert.equal(withOpenAiNote(main,[tibo],[{url}],valid),main);
  assert.equal(withOpenAiNote(main,[tibo],[],()=>({ok:false})),main);
  for (const description of ['Thanks!', 'Could we reset Codex usage limits?', 'We have not reset Codex limits.', 'Free month giveaway']) {
    assert.equal(withOpenAiNote(main,[{...tibo,description}],[],valid),main);
  }
});

test('an explicit reset points readers to their own plan; does not infer a reset from a multiplier', () => {
  const item = {...tibo,description:'We just reset Codex rate limits for Pro.'};
  assert.match(withOpenAiNote(main,[item],[{title:'周额度和五小时窗口'}],valid),/Codex Pro 额度重置.*适用的套餐/);
  assert.equal(withOpenAiNote(main,[item],[{title:'Codex Pro 额度重置'}],valid),main);
  assert.match(withOpenAiNote(main,[item],[{title:'Codex Plus 额度重置'}],valid),/Codex Pro 额度重置/);
  assert.equal(withOpenAiNote(main,[{...item, description:'3X across all usage.'}],[],valid),main);
});

test('prefer the attributable announcement over staff and do not infer scope from mentions', () => {
  const reset = {...tibo,description:'We just reset Codex usage limits for Plus users.'};
  const official = {...reset,handle:'OpenAIDevs',url:'https://x.com/OpenAIDevs/status/2132328102026199477'};
  assert.ok(withOpenAiNote(main,[tibo,reset,official],[],valid).includes(official.url));
  assert.equal(withOpenAiNote(main,[{...official,url}],[],valid),main);
  for (const description of ['We reset Codex limits yesterday.', 'We reset Codex limits?','We reset Codex limits for some people.',
    'ChatGPT voice input is not available.', 'We added voice input for another tool, unlike ChatGPT.']) {
    assert.equal(withOpenAiNote(main,[{...tibo,description}],[],valid),main);
  }
  assert.match(withOpenAiNote(main,[{...official,description:'Rolling out voice input for ChatGPT.'}],[],valid), /ChatGPT 语音输入分批推送/);
});

test('prefer AI reporting over a newer unrelated post without trusting the index copy', () => {
  const html = '<li><p>Astra 6.3 is out</p><a href="https://x.com/simonw/status/2131886021113713028"></a></li>' +
    '<li><p>Login elsewhere</p><a href="https://x.com/simonw/status/2132181246231060504"></a></li>';
  assert.equal(findAuthorPosts(html,now)[0].id,'2131886021113713028');
  assert.deepEqual(authorCandidates([{...tibo, handle:'simonw', description:'Unrelated '.repeat(10)}],now).social,[]);
});

test('both prefetch paths share only the optional key; KV failures are non-fatal', async t => {
  t.mock.method(Date, 'now', () => now);
  const calls = t.mock.method(globalThis, 'fetch', async link => {
    if (link.includes('publish.x.com')) return Response.json(data);
    return new Response(link.includes('codexreset-news.com') ? '<a href="'+url+'">' : '');
  });
  const day = '2026-12-14';
  const store = new Map([[day+'-socialMedia','[]']]);
  const kv = {get: key => store.get(key), put: (key, value) => store.set(key,value)};
  assert.deepEqual(await prefetchDailyAuthors(kv,day),{count:1,cached:false,errors:[]});
  assert.deepEqual(await prefetchDailyAuthors(kv,day),{count:1,cached:true,errors:[]});
  assert.equal(calls.mock.callCount(),6);
  assert.deepEqual(JSON.parse(store.get(day+'-daily-authors')).items,[tibo]);
  assert.deepEqual(await prefetchDailyAuthors({get:()=>null,put:()=>{throw Error('full');}},day),{skipped:true});
  assert.equal(store.get(day+'-socialMedia'),'[]');
});

test('public newsroom and changelog retain release names and feature labels, not rolling promises', () => {
  const feed = '<item><title><![CDATA[Introducing GPT‑6.3 Astra]]></title><description><![CDATA[Introducing GPT‑6.3 Astra.]]></description>' +
    '<link>https://openai.com/index/introducing-gpt-6-3-astra</link><pubDate>Sun, 13 Dec 2026 06:00:00 GMT</pubDate></item>';
  const news = authorCandidates(changelogEntries(feed,now),now).updates;
  assert.match(withOpenAiNote(main,news,[],valid),/GPT-6\.3 Astra 发布/);
  assert.equal(withOpenAiNote(main+' GPT‑6.3 Astra',news,[],valid),main+' GPT‑6.3 Astra');
  const app = {handle:'changelog',title:'ChatGPT for iOS',url:'https://developers.openai.com/codex/changelog/#codex-2026-12-10-mobile',
    description:'# ChatGPT for iOS ### New features - Use **Read Aloud** on completed replies in Cloud tasks.'};
  assert.match(withOpenAiNote(main,[app],[],valid),/Read Aloud/);
  assert.equal(withOpenAiNote(main,[{...app,description:app.description.replace('New features','Bug fixes')}],[],valid),main);
});

test('ignore retracted updates even when the announcement itself looks valid', () => {
  for (const description of ['We added ChatGPT voice input. We rolled it back.',
    'We added ChatGPT voice input. We rolled the feature back.',
    'We added ChatGPT voice input. Only for an internal demo.',
    'We rolled the feature back. We reset ChatGPT limits.',
    'We have paused this. We reset Codex limits.', reply + ' Correction: this was incorrect.']) {
    assert.equal(withOpenAiNote(main,[{...tibo,description}],[],valid),main);
  }
});
