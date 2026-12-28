import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeProductNews, productNews, releaseEntries } from '../src/dailyProductSignals.js';
import { fetchDailyAuthors } from '../src/dailyAuthorFeeds.js';
import { buildDailyPromptSelection, getDailyPublisherKey, normalizeReplayUrl } from '../src/dailyPromptSelection.js';
import { getDailyPromptPlan, buildDailyGenerationPromptInput } from '../src/dailyGenerationPromptInput.js';
import { loadDailyRadar, radarCoverage } from '../src/dailyRadar.js';
import { validateDailyPublication } from '../src/publishValidation.js';
import { capNewsItemsWithPublisherDiversity } from '../src/newsSourceDiversity.js';

const now = Date.parse('2026-12-28T09:00:00+08:00');
const ago = h => new Date(now - h * 3600000).toISOString();
const post = (description, h = 1, handle = 'thsottiaux') => ({
  url: 'https://x.com/' + handle + '/status/' + ((BigInt(Date.parse(ago(h)) - 1288834974657) << 22n).toString()),
  handle, description, published_date: ago(h),
});
const reset = post('We reset Codex usage limits today.');
const deploy = post('All Antigravity users can now deploy their apps straight from their remote agents hosted on Google Cloud!', 6, '_mohansolo');
const repo = 'deepseek-ai/deepseek-harness', tag = 'dsh-v0.4.0-rc.1';
const home = 'https://github.com/' + repo;
const release = { html_url: home + '/releases/tag/' + tag, tag_name: tag, published_at: ago(2), prerelease: true,
  draft: false, body: '- Added session search for tool calls in previous conversations.' };
const news = (i, url = 'https://blog' + i + '.example.org/article') => ({
  url, title: 'AI 测试 ' + i, source: 'blog' + i, description: '实测 AI 处理文件。这里是工具的具体操作以及导出效果。', type: 'news', published_date: ago(2),
});
const select = rows => buildDailyPromptSelection({ news: rows }, {}, { now });
const top = rows => {
  const s = select(rows);
  return getDailyPromptPlan(s.selectedContentItems, s.dailyFunContentItems).topCandidateItems;
};

test('verified Tibo reset competes for TOP, hints, hearsay, missing scope and stale posts do not', () => {
  const valid = productNews([reset], [], now);
  assert.equal(valid.length, 1);
  const rows = [...Array.from({length:16}, (_,i)=>news(i)), ...valid];
  const sample = select(valid);
  assert.equal(sample.totalCandidateCount,1,JSON.stringify(sample));
  assert.ok(top(rows)[0].includes(reset.url),JSON.stringify(top(rows).map(text=>text.slice(0,82))));
  for (const row of [post('At 4pm PST today, something was pressed. It takes 10-15 minutes for the world to notice.'),
    post('Maybe we reset Codex usage limits today.'), post('We reset Codex usage limits today.',48),
    post(reset.description,-1), post(reset.description,1,'notOpenAI'),
    { ...reset, url:reset.url.replace('thsottiaux','impostor') }, post('We reset Codex usage limits today. But that was rolled back.')])
    assert.deepEqual(productNews([row], [], now), []);
});

test('same round, changed scope, new dated round and withdrawal are distinct', () => {
  const old = post(reset.description, 25);
  const prev = [{ title:'查看原文', headline:'Codex 额度重置', url:old.url, editionDate:'2026-12-27' }];
  assert.equal(productNews([old],prev,now).length,0);
  assert.equal(productNews([post('We reset Codex usage limits.')],prev,now).length,0);
  assert.equal(productNews([reset],prev,now).length,1);
  assert.equal(productNews([reset,old,post(reset.description,2,'OpenAI')],[],now).length,1);
  assert.equal(productNews([post('We reset Codex usage limits for Plus.'),post('We reset Codex usage limits for Pro.',2)],[],now).length,2);
  assert.equal(productNews([old,post('Correction: the Codex usage limits reset was rolled back.')],[],now).length,0);
});

test('real product action replaces its repost, without treating another feature as the same event', () => {
  const action = productNews([deploy],[],now);
  const mention = {...news(2),title:'Google Antigravity 支持云端直接部署网页',description:'把应用发给朋友，实现远程部署。'};
  const two = top([mention,...action]);
  assert.equal(two.length,1);
  assert.ok(two[0].includes(deploy.url));
  assert.equal(productNews([deploy],[{title:mention.title}],now).length,0);
  assert.equal(productNews([deploy],[{title:'Antigravity 现在支持 30 种语言'}],now).length,1);
});

test('official release proof is exact, not a repository pass; prereleases retain the label', () => {
  const entries = releaseEntries(repo,[release],now);
  const rows = productNews(entries,[],now);
  const choice = select(rows);
  assert.deepEqual(choice.allowedTopGithubProjectUrls,[release.html_url]);
  assert.match(choice.selectedContentItems[0],/预发布版，不是稳定版/);
  const input = buildDailyGenerationPromptInput(choice.selectedContentItems,[]);
  assert.ok(input.includes(release.html_url));
  for (const url of [home,home+'/issues/70477',home+'/pull/1',release.html_url]) {
    assert.equal(select([news(1,url)]).totalCandidateCount,0);
  }
  const validation = url => {
    const result = validateDailyPublication({pageMarkdown:'## **今日焦点 TOP 1**\n\n### 1. 版本更新\n\n[查阅改动]('+url+') 提供了检索历史会话的新方法。\n\n## 其他\n',
      summaryText:'版本发布',enforceTopGithubProjectAllowlist:true,allowedTopGithubProjectUrls:choice.allowedTopGithubProjectUrls});
    return [...result.issues,...result.warnings].filter(i=>/GitHub project must/.test(i));
  };
  assert.equal(validation(release.html_url).length,0);
  assert.equal(validation(home).length,1);
  assert.equal(validation(release.html_url+'2').length,1);
});
test('publication time, note, exact repository and tag are required, not edits or draft dates', () => {
  for (const changes of [{draft:true},{published_at:ago(49),updated_at:ago(1)}, {published_at:undefined},
    {body:'Bump dependencies'}, {tag_name:'v4'}, {html_url:release.html_url.replace('github.com','github.com.example')},
    {html_url:home+'/issues/1'}]) assert.deepEqual(releaseEntries(repo,[{...release,...changes}],now),[]);
});

test('one rate-limited release feed does not cancel peers, no GitHub credentials and bounded requests', async t => {
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (!url.startsWith('https://api.github.com/')) return new Response('');
    calls.push([url,options.redirect,!!options.signal,!!options.headers.Authorization]);
    if (url.includes('openai/codex')) return new Response('',{status:403});
    return Response.json(url.includes(repo)?[release]:[]);
  });
  const pack=await fetchDailyAuthors(now);
  assert.equal(calls.length,3);
  assert.ok(calls.every(([,mode,bounded,auth])=>mode==='manual' && bounded && !auth));
  assert.deepEqual(pack.errors,['openai/codex']);
  assert.equal(pack.items[0].url,release.html_url);
});

test('radar X uses matched author and original, not the aggregator or an arbitrary address; HN keeps id', async () => {
  const run = async (items,author,existing=[]) => {
    const calls=[];
    const result=await loadDailyRadar(existing,[],{now,fetchImpl:async url=>{
      calls.push(url);
      if (url.startsWith('https://publish.x.com/')) return Response.json({
        author_url:'https://x.com/'+author,url:deploy.url,html:'<p>'+deploy.description+'</p>'});
      const list = url.includes('daily-brief')?[]:items.map(url=>({url}));
      return Response.json({generated_at:ago(1),window_hours:24,items:list,total_items:list.length});
    }});
    return {...result,calls};
  };
  const keys=[deploy.url,deploy.url.replace('x.com','twitter.com'),deploy.url.replace('_mohansolo','unknown'),
    'https://news.ycombinator.com/item?id=1','https://news.ycombinator.com/item?id=2'];
  const ok=await run(keys,deploy.handle);
  assert.equal(ok.stats.day,4);
  assert.equal(ok.calls.length,3);
  assert.equal(ok.productPosts[0].description,deploy.description);
  assert.equal(ok.productPosts[0].fromIndex,true);
  assert.deepEqual((await run(keys,'other')).productPosts,[]);
  const quote=await run([],deploy.handle,[{description:'Forward Link: '+deploy.url}]);
  assert.equal(quote.productPosts[0].fromIndex,false);
  assert.equal(radarCoverage('## 相关问题\n[介绍]('+deploy.url+')',[{...news(1,deploy.url),details:{viaRadar:true}}]).inBody,0);
});

test('news overflow keeps each usable publisher before second servings and is capacity neutral', () => {
  const many=Array.from({length:40},(_,i)=>news(i,'https://t.me/channel/'+i));
  const others=Array.from({length:12},(_,i)=>news(i));
  const pool=[news(1,home),...many,...others];
  const rows=capNewsItemsWithPublisherDiversity(pool,12,now);
  assert.equal(new Set(rows.map(getDailyPublisherKey)).size,12);
  assert.ok(!rows.some(i=>i.url===home));
  assert.equal(capNewsItemsWithPublisherDiversity(pool,50,now).length,50);
  assert.deepEqual(capNewsItemsWithPublisherDiversity([many[0]],50,now),[many[0]]);
  const late = others.map(item=>({...item,published_date:ago(35)}));
  const combined=capNewsItemsWithPublisherDiversity([...late,...many],12,now);
  assert.ok(combined.every(item=>many.includes(item)));
});

test('real repost loses to its verified original, not to a broken or stale lookup', () => {
  const rep = {...news(1),description:'功能体验 Link: '+deploy.url};
  const original = Object.freeze([rep,news(2)]);
  assert.strictEqual(mergeProductNews(original,null,[],[],now).news,original);
  const merged = mergeProductNews(original,null,[deploy],[],now);
  assert.deepEqual(merged.news.map(i=>i.url),[deploy.url,original[1].url]);
  assert.equal(merged.news[0].details.viaRadar,undefined);
  assert.equal(original[0],rep);
  assert.equal(select(merged.news).dailyFunContentItems.some(t=>t.includes(deploy.url)),false);
  assert.equal(select([{...news(1),'title':'Codex 终于要重置了，再过一天其实也自然重置了'}]).totalCandidateCount,0);
});

test('distinct HN ids and changelog headings survive replay but campaign params do not', () => {
  const path='https://news.ycombinator.com/item?id=';
  assert.notEqual(normalizeReplayUrl(path+'55'),normalizeReplayUrl(path+'56'));
  assert.equal(normalizeReplayUrl(path+'55&utm_medium=x'),normalizeReplayUrl(path+'55'));
  const log='https://developers.openai.com/codex/changelog/#codex-';
  assert.notEqual(normalizeReplayUrl(log+'26'),normalizeReplayUrl(log+'27'));
});

test('AIbase cross-checks the Chinese list, article ID, canonical, headline, dated original and evidence', async () => {
  const raw='https://www.aibase.com/news/123',cn='https://www.aibase.com/zh/news/123';
  const title='Gemini 新增文档导出支持';
  const record={Id:123,title,addtime:ago(2),summary:'用户可以在对话中选择文档，再通过菜单导出到云端。'.repeat(5)};
  async function run(change={},canonical=cn,index='/news/123',prior=[]) {
    const article={...record,...change};
    const frame=JSON.stringify([1,JSON.stringify([{article}])]);
    const page='<link rel="canonical" href="'+canonical+'"><h1>'+title+'</h1><script>self.__next_f.push('+frame+')</script>';
    const result=await loadDailyRadar([],prior,{now,fetchImpl:async url=>{
      if (url===cn) return new Response(page);
      if (url==='https://www.aibase.com/zh/news') return new Response('<a href="'+index+'">标题</a>');
      return Response.json({generated_at:ago(1),window_hours:24,total_items:1,items:[{url:raw,primary_url:cn,title:'错误营销标题'}]});
    }});
    return result.items;
  }
  const accepted=await run();
  assert.equal(accepted[0].title,title);
  assert.equal(accepted[0].url,cn);
  assert.equal(accepted[0].details.sourceKind,'radar-media');
  for (const change of [{Id:1},{title:'另一个标题'},{addtime:ago(50)},{addtime:ago(-1)},{addtime:''},{summary:'仅标题'}]) {
    assert.deepEqual(await run(change),[]);
  }
  assert.deepEqual(await run({},'https://example.net/wrong'),[]);
  assert.deepEqual(await run({},cn,'/news/124'),[]);
  assert.deepEqual(await run({},cn,'/news/123',[{url:raw}]),[]);
});

test('an original with an explicit action beats plans and changes nothing when already used', () => {
  const log = {handle:'changelog',title:'Codex app',description:'### New features - Added a full history search panel in the settings menu.',
    published_date:ago(1),url:'https://developers.openai.com/codex/changelog/#codex-app-2026-12-27'};
  const rows=productNews([log],[],now);
  assert.ok(top([news(1),...rows])[0].includes(log.url));
  assert.equal(productNews([log],[{url:log.url}],now).length,0);
  assert.deepEqual(productNews([{...log,description:'We might release a new panel soon.'}],[],now),[]);
});
