import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as content from '../src/contentUtils.js';
import { countedShopFetch, dailyMediaBudget, pendingDaily, savePendingDaily } from '../src/dailyPublicationGuard.js';
import { enrichDailySourceMedia } from '../src/dailySourceMedia.js';
import { archiveDailyTelegramImages } from '../src/dailyTelegramImageArchive.js';

const date = '2026-12-17';
const summaryText = '今天最重要的模型更新已经落地。\n产品与开源工具开始围绕真实工作流竞争。\n读者可以先看焦点，再挑一个工具小范围试用。';
const markdown = '## **今日摘要**\n\n```\n' + summaryText + '\n```\n\n## **今日焦点 TOP 10**\n\n' +
    Array.from({length:10}, (_,i)=> '### '+(i+1)+'. '+['模型开源','智能客服','终端测试','音频转写','图片编辑','视觉理解','语音通话','研究工具','桌面协作','代码部署'][i]+
    '新进展\n\n**AI 有了新功能。** 根据[官方介绍](https://example'+i+'.org/blog)可以在测试区试用，留意具体开放时间。').join('\n\n---\n\n');
const rules = { minimumTopItems:10, hardMinimumTopItems:10, summaryText, enforceTopGithubProjectAllowlist:true };
const stats = { usedCachedDailySourceData: true, previousReplayLookbackDays: 3, dailyRadar: {requests: 11},
  dailyArticleGrounding: {requests: 0}, dailyShopRequests: 9, dailyGenerationPasses: 1 };

test('failed and concurrent FAQ fetches count across passes, not across editions', async () => {
  const stats = {};
  const read = countedShopFetch(stats, async () => { throw Error('timeout'); });
  await Promise.allSettled([read(), read()]);
  await countedShopFetch(stats, async () => 'ok')();
  assert.equal(stats.dailyShopRequests, 3);
  const other = {};
  countedShopFetch(other);
  assert.equal(other.dailyShopRequests, 0);
});

test('Dec 17: even a full media queue must leave room for all writes and Pages', async () => {
  const beforeMedia = 3 + 11 + 9 + 6; // history, radar, FAQ, model
  const maxRequests = dailyMediaBudget(stats, false);
  assert.ok(maxRequests >= 4);
  const items = Array.from({length: 10}, (_, i) => ({ url: 'https://news.example.org/story-' + i, title: 'News ' + i }));
  const markdown = '## 今日焦点 TOP 10\n' + items.map(({url, title}, i) =>
    '### ' + (i+1) + '. ' + title + '\n\n[链接](' + url + ')\n\n').join('');
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return new Response(null, {status:302,headers:{Location:'https://news.example.org/next'}});
  };
  const result = await enrichDailySourceMedia(markdown, {news:items}, {}, {fetchImpl, maxRequests});
  assert.equal(calls, maxRequests);
  assert.equal(result.requestCount, calls);
  assert.ok(beforeMedia + calls + 10 <= 50);
  assert.equal(dailyMediaBudget(stats, true), maxRequests - 2);
  assert.equal(dailyMediaBudget({...stats, dailyGenerationPasses:2}), Math.max(0,maxRequests - 6));
  assert.equal(dailyMediaBudget({...stats, usedCachedDailySourceData:false}), 0);
  assert.equal(dailyMediaBudget({...stats, dailyShopRequests:27}), 0);
  const noMedia = await enrichDailySourceMedia(markdown, {news:items}, {}, {fetchImpl, maxRequests:0});
  assert.equal(calls, maxRequests);
  assert.equal(noMedia.markdown, markdown);
  const count = async () => { calls++; throw Error('should not run'); };
  await archiveDailyTelegramImages('### 标题\n[帖子](https://t.me/aigc1024/12345)', [
    {postKey:'aigc1024-12345', imageUrl:'https://example.org/post.jpg'}
  ],date,{}, {maxImages:0,fetchImage:count,getFileSha:count});
  assert.equal(calls,maxRequests);
});

test('only an intact, validated draft from this date and target can be recovered', async () => {
  let saved;
  const env = { GITHUB_REPO_OWNER:'owner', GITHUB_REPO_NAME:'daily', GITHUB_BRANCH:'main',
    DATA_KV: {put: async (key,value,options) => {saved={key,value,options};}, get: async key => key===saved.key?saved.value:null} };
  await savePendingDaily(env,date,markdown,rules);
  assert.ok(saved.options.expirationTtl <= 3600);
  assert.equal((await pendingDaily(env,date)).markdown, markdown);
  assert.equal(await pendingDaily(env,'2026-12-18'),null);
  assert.equal(await pendingDaily({...env,GITHUB_BRANCH:'test'},date),null);
  saved.value=JSON.stringify({...JSON.parse(saved.value),markdown:'## 今日摘要'});
  assert.equal(await pendingDaily(env,date),null);
  saved.value='{';
  assert.equal(await pendingDaily(env,date),null);
});

function publication() {
  const source=readFileSync(new URL('../src/handlers/scheduled.js',import.meta.url),'utf8');
  const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
  const dayPath='content/cn/2026-12/'+date+'.md', home='content/cn/_index.md';
  const kv=new Map(), writes=[], events=[];
  const env={DAILY_TITLE:'爱窝啦 AI 日报',GITHUB_REPO_OWNER:'owner',GITHUB_REPO_NAME:'daily',
    DATA_KV:{get:async key=>kv.get(key),put:async(key,v)=>kv.set(key,v)}};
  const files=new Map([[home,'---\nnext: /2026-12/2026-12-16\n---\n']]);
  const failure={path:''};
  const read=async (env,path)=>{
    if(path===failure.path) throw Error('Too many subrequests by single Worker invocation');
    return files.get(path);
  };
  const handlers=runInNewContext([
    part('async function commitDailyOutputs(', 'async function commitOpportunityOutputs('),
    part('function extractHomeNextPath(', 'async function handleScheduledOpportunityBackup('),
    part('async function publishValidatedDaily(', 'export async function handleScheduledOpportunity('),
    '({ publishValidatedDaily, handleScheduledDailyBackup })',
  ].join('\n'),{
    ...content,savePendingDaily,pendingDaily,getISODate:()=>date,formatDateToChinese:()=>date,
    buildBaseDebugInfo:()=>({}),reportScheduledProgress:async()=>{},
    handleScheduledDaily:async()=>events.push('generate'),
    getGitHubFileSha:async(env,path)=>await read(env,path)?'previous':null,
    getGitHubFileContent:read,
    createOrUpdateGitHubFile:async(env,path,body)=>{writes.push(path);files.set(path,body);},
    notifyDailyPages:async()=>{events.push('notify');return {sent:true};},
    rememberPublishedDailyFaq:async()=>events.push('faq'),
    storePublishedDailyGithubTopProjects:async()=>events.push('projects'),
  });
  return {files,dayPath,home,kv,writes,events,failure,
    publish:()=>handlers.publishValidatedDaily(env,date,markdown,{}, {},true,rules),
    backup:(options={})=>handlers.handleScheduledDailyBackup({cron:'0,12,20,50 1 * * *'},env,{},null,options)};
}

for(const partial of [false,true]) test('09:12 recovers the validated 09:00 edition after '+(partial?'partial publication':'the first GET failed'),async()=>{
  const f=publication();
  f.failure.path=partial?f.home:'daily/'+date+'.md';
  await assert.rejects(f.publish(),/Too many subrequests/);
  assert.equal(f.kv.size,1);
  assert.deepEqual(f.events,[]);
  assert.ok(!f.files.get(f.home).includes(date));
  f.failure.path='';
  const result=await f.backup();
  assert.equal(result.dailyResumed,true);
  assert.equal(result.dailyPublished,true);
  assert.equal(f.files.get('daily/'+date+'.md'),markdown);
  assert.ok(f.files.get(f.dayPath).includes(markdown));
  assert.equal(f.writes.filter(p=>p===f.dayPath).length,1);
  assert.ok(f.files.get(f.home).includes('/2026-12/'+date));
  assert.equal((await f.backup()).skipReason,'daily-output-healthy');
  assert.deepEqual(f.events,['notify','faq','projects']);
});

test('a pending copy cannot overwrite a later manual edit or be published from dry-run',async()=>{
  const f=publication();
  f.failure.path=f.home;
  await assert.rejects(f.publish(),/Too many subrequests/);
  f.failure.path='';
  const edited=markdown+'\n编辑校对';
  f.files.set(f.dayPath,edited);
  await f.backup({dryRun:true});
  assert.deepEqual(f.events,['generate']);
  await assert.rejects(f.backup(),/refusing to overwrite/);
  assert.equal(f.files.get(f.dayPath),edited);
  assert.deepEqual(f.events,['generate']);
});
