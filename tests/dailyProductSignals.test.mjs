import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeProductNews, productNews, releaseEntries } from '../src/dailyProductSignals.js';
import { fetchDailyAuthors, actionableIncidents, taskComparisons, readerUpdates } from '../src/dailyAuthorFeeds.js';
import { buildDailyPromptSelection, getDailyPublisherKey, normalizeReplayUrl } from '../src/dailyPromptSelection.js';
import { getDailyPromptPlan, buildDailyGenerationPromptInput, readerAngle } from '../src/dailyGenerationPromptInput.js';
import { loadDailyRadar, radarCoverage } from '../src/dailyRadar.js';
import { validateDailyPublication } from '../src/publishValidation.js';
import { capNewsItemsWithPublisherDiversity } from '../src/newsSourceDiversity.js';
import { reviewDailyRevision } from '../scripts/dailyPreviewEvents.mjs';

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

test('plain feed days retain the writing assignment; angles belong to a single source', () => {
  const stories = Array.from({length:10},(_,i) =>
    'News Title: 智能应用' + i + '\nSource: publisher ' + i +
    '\nUrl: https://source' + i + '.example.org/story\nContent Summary: ' +
    (i === 3 ? '配音时遇到卡顿，排查发现导入文件过大，修改后恢复。'
      : '编辑器公布了为配音工作提供帮助的新功能，后续将公布详情。'));
  const input = buildDailyGenerationPromptInput(stories);
  assert.match(input,/交稿顺序核对/);
  assert.match(input,/4 智能应用3｜问题卡在哪一步/);
  assert.equal(input.match(/｜问题卡在哪一步/g)?.length,1);
  assert.equal(input.match(/https:\/\/source/g)?.length,10);
  assert.doesNotMatch(buildDailyGenerationPromptInput(stories.slice(0,4)),/交稿顺序核对/);
});

test('angle follows evidence pairs, not a brand, a title, an asset or an imagined tutorial',()=>{
  const pick = text => readerAngle('News Title: 新模型实测失败，免费额度\nContent Summary: '+text);
  assert.match(pick('录音软件按每小时处理量计费，字幕翻译费用不含在内。'),/没算/);
  assert.match(pick('编辑器新增了两种对齐模式，支持在工具菜单里切换。'),/哪一步/);
  assert.match(pick('同一份录音分别做了两轮实测，记录两边各自的耗时。'),/条件/);
  assert.match(pick('制作流程里先导入乐谱，手工标注节拍再导出音频。'),/肉眼/);
  for(const text of ['仅有标题','目前展示的是一段样片，关于制作方没有进一步信息。[图片: 测试了同一款工具的速度]',
    '下篇分享工作流。这次只展示自动生成的字幕效果。','我们做了平台测试。另一个项目定价未公布。用户提交了每周反馈。'])
    assert.equal(pick(text),'');
});

test('skip attendance copy, retain concrete product announcements at conferences',()=>{
  const invite={...news(1),title:'倒计时1天！人工智能 AI 创新峰会，明天现场见',description:'参会指南：签到时间为上午八点，欢迎各位 AI 开发者到场。'};
  assert.equal(select([invite]).totalCandidateCount,0);
  assert.equal(select([{...invite,title:'开发者大会正式发布 AI 编辑器',description:'这款 AI 编程工具新增了文档摘要和离线预览。另附参会指南。'}]).totalCandidateCount,1);
});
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
  const thumb = 'https://upload.chinaz.com/2026/1228/123456789.png';
  const illustrated = await run({thumb,summary:record.summary+'<img src="'+thumb+'">'});
  assert.equal(illustrated[0].details.content_html, '<img src="'+thumb+'">');
  assert.ok(illustrated[0].description.includes('文档'));
  assert.ok(!illustrated[0].description.includes(thumb));
  assert.equal((await run({thumb}))[0].details.content_html,undefined);
  const foreign = thumb.replace('chinaz.com','example.com');
  assert.equal((await run({thumb:foreign,summary:record.summary+'<img src="'+foreign+'">'}))[0].details.content_html,undefined);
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

test('a signed, limited response is not lost because a separate future decision is conditional', async () => {
  const text = 'We ran a test on some Claude Desktop accounts to detect account farms. We’ve turned off the test. More details if we ever use it again.';
  const record = post(text, 4, 'addyosmani');
  const existing = [deploy, reset].map(x => ({description:'Link: '+x.url}));
  const ids = [];
  const radar = await loadDailyRadar(existing, [], {now, fetchImpl:async link => {
    if (!link.includes('oembed')) return Response.json({generated_at:ago(1),window_hours:24,total_items:1,
      items:[{url:record.url,primary_url:record.url,title:'完全未经核实的定性'}]});
    const url = new URL(link).searchParams.get('url').replace('twitter.com','x.com');
    ids.push(url);
    return Response.json({url,author_url:url.split('/status/')[0],html:'<p>'+text+'</p>'});
  }});
  assert.equal(ids.length,2);
  assert.ok(ids.includes(record.url));
  const result = productNews(radar.productPosts,[],now);
  assert.equal(result.length,1);
  assert.match(top(result)[0],/当事人回应/);
  assert.doesNotMatch(top(result)[0],/未经核实的定性|产品团队原文/);
  assert.equal(productNews(result,[],now).length,0);
  for (const altered of [text.replace('some','all'),text.replace('We’ve','If we'),text+' We resumed.', 'Claude Desktop is now available for everybody today.']) {
    assert.deepEqual(productNews([{...record,description:altered}],[],now),[]);
  }
  assert.deepEqual(productNews([record],[{url:'https://example.org/story',title:'Claude Desktop 反滥用测试'}],now),[]);
  assert.deepEqual(productNews([record],[],now+20*3600000),[]);
});

test('reader actions: a real update, not metadata churn, and no resurrection of a resolved outage', () => {
  const id='abc123abc123';
  const update={incident_id:id,status:'resolved',created_at:ago(3),display_at:ago(3),body:'Check files in affected Claude Code sessions; do not delete the original.'};
  const parse=(edits={}, url='https://status.claude.com')=>actionableIncidents({page:{url},incidents:[
    {id,name:'Claude Code sessions',status:'resolved',incident_updates:[{...update,...edits}]}]},now);
  const item=parse()[0];
  const response=post('On some Claude Desktop accounts we ran a test. We turned off the test.',1,'addyosmani');
  assert.equal(top(productNews([response,item],[],now)).length,2);
  assert.match(top(productNews([item],[],now))[0],/服务状态原文/);
  assert.deepEqual(productNews([item],[{url:item.url}],now),[]);
  for (const changes of [{status:'investigating'},{incident_id:'other'},{created_at:ago(24),updated_at:ago(1)},
    {created_at:ago(-1)},{display_at:ago(-1)},{body:'All systems operational.'}]) assert.deepEqual(parse(changes),[]);
  assert.deepEqual(parse({},'https://status.claude.com.example.org'),[]);
});

test('a publisher comparison needs dated task evidence and must never be a product launch', () => {
  const rss='<rss><item><title>大模型周榜：GPT-6 与不同模型的表现</title><link>https://www.ithome.com/1/001/002.htm</link><description>Arena 前端任务第一名得 1600 分。各组比较的指标不同，不能横比。</description><pubDate>'+ago(2)+'</pubDate></item></rss>';
  const items=taskComparisons(rss,now);
  assert.equal(items.length,1);
  assert.match(top(productNews(items,[],now))[0],/媒体榜单/);
  for (const x of [rss.replace('Arena',''),rss.replace('前端',''),rss.replace(ago(2),ago(27)),rss.replace('.com/','.com.evil/')])
    assert.deepEqual(taskComparisons(x,now),[]);
});

test('a damaged optional briefing does not hide other news or create a fetch in the cold main path',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    if(url.includes('status.claude.com'))return new Response('{');
    if(url.includes('ithome.com'))return new Response('',{status:503});
    return new Response('');
  });
  await fetchDailyAuthors(now);
  assert.ok(calls.every(url=>!/status.claude.com|ithome.com|androidauthority.com|openclaw|fastapi/.test(url)));
  const pack=await fetchDailyAuthors(now,{includeBriefing:true});
  assert.deepEqual(pack.errors.sort(),['claude-status','it-comparison']);
  assert.deepEqual(mergeProductNews([news(1)],pack,[],[],now).news,[news(1)]);
});

test('a published practical tutorial survives generic 编程助手 overlap but not a real repeat', async () => {
  const title='一张插画交给 AI 编程助手，Kanadeus 让角色动起来还能逐帧批注';
  const url='https://www.aibase.com/zh/news/43139';
  const article={Id:43139,title,addtime:ago(2),summary:'离线教学可以对比两次画面，导出尚不支持其他引擎。'.repeat(6)};
  const html='<link rel="canonical" href="'+url+'"><h1>'+title+'</h1><script>self.__next_f.push('+
    JSON.stringify([1,JSON.stringify([{article}])])+')</script>';
  const from = headline=>loadDailyRadar([{title:headline,url:'https://other.example/x'}],[],{now,fetchImpl:async link=>{
    if(link===url) return new Response(html);
    if(link==='https://www.aibase.com/zh/news')return new Response('<a href="/zh/news/43139">');
    return Response.json({generated_at:ago(1),window_hours:24,total_items:1,items:[{url,primary_url:url}]});
  }});
  assert.equal((await from('当编程助手可以拒绝帮你开发竞品 (Pulling Up the Ladder, Locking Down the Future)')).items[0].url,url);
  assert.deepEqual((await from(title)).items,[]);
});

test('unchanged, edited or missing evidence cannot prove a better automatic edition',()=>{
  const ids=Array.from({length:10},(_,i)=>i+1);
  const draft=seq=>seq.map((id,n)=>'### '+(n+1)+'. Story '+id+'\n[事实](https://source.example/'+id+')\n').join('\n')+
    '\n## AI趣闻\n[原帖](https://fun.example/1)';
  const prompt=seq=>seq.map((id,n)=>'TOP 候选 '+(n+1)+':\nPublished: '+ago(3)+'\nUrl: https://source.example/'+id).join('\n------\n');
  const same=[2,1,...ids.slice(2)], revised=[11,12,13,...ids.slice(3)];
  const check=(body,order,edited=false)=>reviewDailyRevision({baseline:draft(ids),markdown:body,prompt:prompt(order),cutoff:now,edited});
  const cosmetic=check(draft(same).replaceAll('Story','改写标题'),same);
  assert.equal(cosmetic.inPrior,10);
  assert.ok(cosmetic.unresolved.includes('no-demonstrated-event-change'));
  assert.equal(check(draft(ids),revised).missedLeads.length,3);
  const alt=(seq,label)=>reviewDailyRevision({baseline:draft(ids),markdown:draft(seq),
    prompt:prompt(revised)+'\n------\n'+label+' 1:\nPublished: '+ago(32)+'\nUrl: https://source.example/19',cutoff:now});
  const last=[...revised.slice(0,9),19];
  const spare=alt(last,'去重备用');
  assert.equal(spare.items[9].replacement,1);
  assert.equal(spare.items[9].hours,32);
  assert.equal(spare.within24h,9);
  assert.ok(alt(last,'社媒候选').unresolved.includes('unverified-top'));
  assert.ok(alt([19,...revised.slice(1)],'去重备用').unresolved.includes('selected-leads-missing-from-body'));
  assert.equal(check(draft(revised),revised,true).status,'not-proven');
  assert.equal(check(draft(revised),revised).status,'editorial-review-required');
  assert.ok(check(draft(revised).split('## AI趣闻')[0],revised).unresolved.includes('missing-fun'));
});


test('reader updates need the dated publisher text, not a teaser, a launch rumour or a freebie',()=>{
  const it='https://www.ithome.com/1/048/778.htm';
  const title='月之暗面 Kimi K3.2 Flash 模型 API 上线，支持 5 档推理强度';
  const desc='月之暗面今日宣布，Kimi K3.2 Flash 模型 API 正式上线 Kimi 开放平台，支持 5 档推理强度（low、medium、high、xhigh 和 max）。推荐默认使用 medium 或 high，仅在复杂任务中使用 xhigh 或 max。';
  const update=(heading=title,text=desc,url=it,h=2,outlet='ithome')=>readerUpdates(
    '<rss><channel><item><title>'+heading+'</title><link>'+url+'</link><pubDate>'+ago(h)+'</pubDate><description>'+text+'</description></item></channel></rss>',outlet,now);
  const hit=update();
  assert.equal(hit[0].url,it);
  assert.match(top(productNews(hit,[],now))[0],/媒体报道，须署名/);
  assert.match(top(productNews(hit,[],now))[0],/档位用同一道题/);
  assert.doesNotMatch(top(productNews(hit,[],now))[0],/开始计量/);
  const launch=productNews(hit,[],now);
  assert.equal(top(launch.concat(productNews([deploy],[],now)))[0].includes(it),true);
  assert.equal(top([{...launch[0],published_date:ago(24)}]).length,0);
  const many=select(launch.concat(Array.from({length:16},(_,i)=>news(i))));
  assert.match(buildDailyGenerationPromptInput(many.selectedContentItems,many.dailyFunContentItems),/交稿顺序核对/);
  for(const bad of [update('被曝'+title),update(title,title),update(title,desc,it+'?ref=1'),
    update(title,desc,it,24),update(title,desc,it,-1),update(title,'这只是网友猜测。'.repeat(13))])assert.deepEqual(bad,[]);
  const mobile='https://www.androidauthority.com/rabbit-r1-free-ai-features-subscription-3750135/';
  const body='Rabbit has released its R1 Rebirth update, ending unlimited free access to the device’s AI features. Translation and audio summaries now count against a usage allowance, though alarms and timers stay free.';
  const loss=update('Rabbit R1 ends free AI features, and owners now need a plan',body,mobile,3,'mobile');
  assert.equal(loss[0].url,mobile);
  assert.match(top(productNews(loss,[],now))[0],/开始计量/);
  assert.doesNotMatch(top(productNews(loss,[],now))[0],/档位用同一道题/);
  const detailed=update('Rabbit R1 ends free AI features, pay $20 or use your API key',body+' Old price: $20.',mobile,3,'mobile')[0];
  const flagged=lead=>validateDailyPublication({summaryText:'功能变化',pageMarkdown:
    '## **今日焦点 TOP 1**\n\n### 1. R1 基础问答开始计量\n\n**'+lead+'。** [计量说明]('+mobile+')。\n\n## 其他\n'
  }).issues.some(issue=>issue.includes('welfare/freebie'));
  assert.equal(flagged('R1 Rebirth 更新结束了无限免费 AI 功能'),false);
  assert.equal(flagged('R1 限免三天'),true);
  assert.equal(flagged('结束了无限免费，另送免费额度'),true);
  assert.match(detailed.title,/ends unlimited free AI/);
  assert.match(detailed.description,/usage allowance.*stay free/);
  assert.doesNotMatch(detailed.title+detailed.description,/\$20/);
  assert.ok(top(productNews(loss,[],now))[0].includes(mobile));
  assert.equal(top(productNews([{...loss[0],description:body+' A promo code gives a discount.'}],[],now)).length,0);
  assert.deepEqual(productNews(loss,[{url:mobile}],now),[]);
});

test('only the actual OpenClaw / FastAPI release changes qualify, not a quote in the next patch',()=>{
  const check=(name,tag,body)=>releaseEntries(name,[{...release,tag_name:tag,prerelease:false,
    html_url:'https://github.com/'+name+'/releases/tag/'+tag,body}],now);
  const change='- ✨ Add MCP support with app.mcp() and FastMCP. PR #16000 by @author';
  assert.deepEqual(check('fastapi/fastapi','0.169.1','> '+change+'\n- Fix a typo in the HTTP client documentation.'),[]);
  assert.equal(check('fastapi/fastapi','0.169.0',change)[0].description,'✨ Add MCP support with app.mcp() and FastMCP.');
  const chat='Long chats keep their first message when summarized, and forks preserve the rewritten history.';
  assert.equal(check('openclaw/openclaw','v2026.12.22',chat+' (#100)')[0].description,chat);
});

test('radar uses the dated original, spends one AIbase detail request and ignores speculative first rows',async()=>{
  const cn='https://www.aibase.com/zh/news/123', tr='https://www.techradar.com/entertainment/film/ai-scene';
  const title='Gemini 新增文档导出支持';
  const article={Id:123,title,addtime:ago(2),summary:'用户可以在对话中选择文档，再通过菜单导出到云端。'.repeat(5)};
  const frame=JSON.stringify([1,JSON.stringify([{article}])]);
  const run=async (withTr=true,h=2)=>{
    const calls=[];
    const urls=[cn+'4',cn,...(withTr?[tr]:[])];
    const result=await loadDailyRadar([],[],{now,fetchImpl:async u=>{
      calls.push(u);
      if(u==='https://www.aibase.com/zh/news')return new Response('<a href="/news/1234"><h3>被曝测试新功能</h3></a><a href="/news/123"><h3>'+title+'</h3></a>');
      if(u===cn)return new Response('<link rel="canonical" href="'+cn+'"><h1>'+title+'</h1><script>self.__next_f.push('+frame+')</script>');
      if(u==='https://www.techradar.com/feeds.xml')return new Response('<rss><channel><item><title>Netflix edited an AI hallucination out of a film</title><link>'+tr+'</link><pubDate>'+ago(h)+'</pubDate><description>'+
        'An AI error has been removed from the sequence. The wagon driver faced the opposite way to the horse. '.repeat(4)+'</description></item></channel></rss>');
      return Response.json({generated_at:ago(1),window_hours:24,total_items:urls.length,items:urls.map(url=>({url,primary_url:url}))});
    }});
    assert.deepEqual(calls.filter(u=>u.includes('www.aibase.com/zh/news/')),[cn]);
    assert.ok(result.items.some(r=>r.url===cn));
    assert.equal(calls.filter(u=>u.includes('techradar.com')).length,Number(withTr));
    return result.items.some(r=>r.url===tr);
  };
  assert.equal(await run(),true);
  assert.equal(await run(false),false);
  assert.equal(await run(true,49),false);
});

test('a visual mishap can supply the fun desk, ordinary release copy cannot',()=>{
  const item={...news(1),type:'socialMedia',title:'我用 AI 试着建模',authors:'设计师',
    description:'许多朋友有共鸣。用 AI 制作地图，建模粗糙、只有俯视、一切都像薄薄的面片一样贴在地上。'};
  const fun = row=>buildDailyPromptSelection({socialMedia:[row]}, {}, {now}).standaloneFunStories;
  assert.equal(fun(item).length,1);
  assert.equal(fun({...item,description:'我自己做的建模产品已发布，支持三维建模和地面投影。'}).length,0);
});
