import test from 'node:test';
import assert from 'node:assert/strict';
import { insertReading, loadReading, pickReading } from '../src/waytoagiReading.js';
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';
import { scopeDailyClaims } from '../src/dailyDraftEvidence.js';
import { fetchDailyAuthors } from '../src/dailyAuthorFeeds.js';
import { normalizeDailyTopEvidenceLinkLabels } from '../src/dailySectionSanitizer.js';
import { quotedDailyFun } from '../src/dailyFunSection.js';

const now = Date.parse('2027-01-02T01:00:00Z'), date = '2027-01-02';
test('the final sanitizer no longer inserts a headline into an attribution or breaks a quotation',()=>{
  const item='## **今日焦点 TOP 10**\n\n### 1. Anthropic 承认两起隐私事故处理迟缓\n\n负责人在[公开道歉说明](https://example.org/news)中确认，过去一周内披露了两起隐私事故，沟通太慢。';
  const md=normalizeDailyTopEvidenceLinkLabels(item);
  assert.match(md,/在公开道歉说明中确认，\[过去一周内披露了两起隐私事故\]/);
  assert.equal(normalizeDailyTopEvidenceLinkLabels(md),md);
  const quote=item.replace('过去一周内披露了两起隐私事故','他说「周四下午三点，不对，是周五」');
  assert.equal(normalizeDailyTopEvidenceLinkLabels(quote),quote);
});
test('a funny contrast requires the original first-person result',()=>{
  const src='News Title: 注意力\nUrl: https://linux.do/t/topic/3466542\nContent Summary: 我不再为了去消耗这些token。能看一部完整的54集电视剧。以前恨不得电脑后台开着codex，前台开着电视剧，平板玩着金铲铲，手机开着抖音。';
  assert.match(quotedDailyFun([src]),/54 集的电视剧/);
  assert.equal(quotedDailyFun([src.replace('54集','很多集')]),'');
});
const row = {
  title:'如何为智能体设置独立的验收步骤',
  url:'https://waytoagi.feishu.cn/wiki/MA4KwWwO4iwQKEkb91bcA0Apnjc', date:'2026-12-31',
  summary:'智能体说做完的报告真的能直接使用吗？比如可以用独立的验收环节查证研究报告里引用的链接是否真实有效，不要被完成报告误导。先用一条引用做对照，核对原文。'
};
const data = {generated_at:new Date(now-3600000).toISOString(),window_days:7,updates_7d:[row]};
const pick = (diff={}, prev=[]) => pickReading({...data,updates_7d:[{...row,...diff}]},date,prev,now);
const body = '## **今日焦点**\n\n内容\n\n## AI 趣闻\n\n趣闻原文\n\n## 相关问题\n\n问答原文\n';
test('one dated WaytoAGI excerpt and a separately labelled exercise, never another news item', () => {
  const story = pick(), ok=()=>({ok:true});
  const result=insertReading(body,story,ok);
  assert.ok(result.includes(row.title) && result.includes(row.url) && result.includes(row.date));
  assert.ok(result.includes(story.intro) && row.summary.startsWith(story.intro));
  assert.match(result,/日报自制示例/);
  assert.equal(result.replace(/^## .*知识干货[\s\S]*?(?=^## )/m,''),body);
  assert.equal(insertReading(result,story,ok),result);
  assert.equal(insertReading(body,story,()=>({ok:false})),body);
  assert.equal(insertReading(body,undefined,ok),body);
  assert.doesNotMatch(insertReading(body,pick({title:'AI 报告如何改进表达质量'}),ok),/waytoagi-check/);
});
test('reject stale snapshots, repeats, teasers, redirects and unrelated links; failure leaves the daily available',async()=>{
  for(const diff of [{date:'2026-12-30'},{date:'2027-01-03'},{url:row.url+'?foo=1'},
      {summary:''},{title:'[来点链接](https://example.com)'},{url:row.url.replace('.cn/', '.cn.example.org/')}])
    assert.equal(pick(diff),undefined);
  assert.equal(pick({},[{url:row.url}]),undefined);
  assert.equal(pick({},[{headline:row.title}]),undefined);
  for(const diff of [{root_url:row.url},{has_error:true},{generated_at:'2026-12-31'}])
    assert.equal(pickReading({...data,...diff},date,[],now),undefined);
  for(const fetcher of [async()=>{throw Error('timeout')},async()=>new Response('not json'),
      async()=>new Response('',{status:302}),async()=>new Response('x'.repeat(128001))])
    assert.equal(await loadReading(date,[],fetcher,now),undefined);
  assert.equal((await loadReading(date,[],async()=>Response.json(data),now)).url,row.url);
});
test('training and global privacy are not two opt-out switches to disable together',()=>{
  const url='https://t.me/aigc1024/29028';
  const md='## 今日摘要\n\nChatGPT 隐私开关要都关。\n\n## 今日焦点\n\n### 1. 两个开关都关\n\n[说明]('+url+') 全局隐私控制\n\n## 相关问题\n\n保留';
  const out=scopeDailyClaims(md,['News Title: 设置\nUrl: '+url+'\nContent Summary: 分别关闭为所有用户改进模型和打开全局隐私控制']);
  assert.doesNotMatch(out,/都关/);
  assert.match(out,/方向正好相反/);
  assert.match(out,/相关问题\n\n保留/);
  assert.match(scopeDailyClaims(md,[]),/两个开关都关/);
});
test('reposted parameter headline is not fresh, different versions and corrections survive',()=>{
  const pickVersion=title=>buildDailyPromptSelection({news:[{type:'news',title,
    source:'AIBase',url:'https://www.aibase.com/news/31563',published_date:new Date(now).toISOString(),
    description:'最新发布的人工智能大模型公布了完整的训练参数、代码及开源权重，用于代码补全和工具调用。'}]}, {},
    {now,replayItems:[{headline:'River-1-Base：4 人团队 60 天训出的 2.66T 开放权重模型'}]}).selectedContentItems.length;
  assert.equal(pickVersion('RiverAI 开源 River-1-Base，2.66T 大模型'),0);
  assert.equal(pickVersion('RiverAI 开源 River-2-Base，2.66T 大模型'),1);
  assert.equal(pickVersion('River-1-Base 2.66T 大模型修复了推理错误'),1);
});
test('budget pressure: request core release feeds once before aggregators', async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(String(url));
    if(requests.length>2)throw Error('Too many subrequests');
    return Response.json([]);
  });
  const pack=await fetchDailyAuthors(now,{includeBriefing:true});
  assert.match(requests[0],/openai\/codex\/releases/);
  assert.match(requests[1],/anthropics\/claude-code\/releases/);
  assert.equal(requests.length,new Set(requests).size);
  assert.equal(pack.failures['request-budget'],requests.length-2);
});
