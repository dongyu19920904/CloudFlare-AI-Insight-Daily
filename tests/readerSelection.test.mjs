import test from 'node:test';
import assert from 'node:assert/strict';
import { canLoadReading, insertReading, loadReading, pickReading } from '../src/waytoagiReading.js';
import { isUsableDailyMediaUrl } from '../src/dailySectionSanitizer.js';
import { normalizeDailyPagesMarkdown } from '../src/dailyPagesNotification.js';

test('large PNG figures keep the exact source inside the existing proxy, never rewrite prose, examples or signed URLs',()=>{
  for(const url of ['https://platform.theverge.com/wp-content/uploads/sites/2/plaud-note-pro.png',
    'https://raw.githubusercontent.com/t8y2/motty/main/assets/readme-hero.png']){
    const md='![演示]('+url+' "原图")', view=normalizeDailyPagesMarkdown(md);
    const proxy=new URL(view.split('](')[1].split(' ')[0]);
    assert.equal(proxy.hostname,'images.weserv.nl');assert.equal(proxy.searchParams.get('url'),url);
    assert.equal(proxy.searchParams.get('w'),'960');assert.equal(normalizeDailyPagesMarkdown(view),view);
    for(const other of [md.slice(1),md.replace('.png','.png?sig=test'),'~~~\n'+md+'\n~~~',md.replace('.com/','.com.example/')] ){
      assert.equal(normalizeDailyPagesMarkdown(other),other);
    }
  }
});

test('a WeChat teaser is not an illustration of the experiment; retain the source figure',()=>{
  const url='https://mmbiz.qpic.cn/sz_mmbiz_jpg/abc/';
  assert.equal(isUsableDailyMediaUrl(url+'300?wxtype=jpeg&wxfrom=0'),false);
  assert.equal(isUsableDailyMediaUrl(url+'640?wxtype=jpeg&wxfrom=0'),true);
  assert.equal(isUsableDailyMediaUrl('https://example.com/images/300'),true);
});

test('three distinct photos permit a bounded reading lookup without using the final request',()=>{
  const pics=[1,2,3].map(i=>'![image](https://example.org/'+i+'.png)').join('\n');
  assert.equal(canLoadReading(2,pics),true);
  assert.equal(canLoadReading(1,pics),false);
  assert.equal(canLoadReading(2,pics.replace('3.png','1.png')),false);
  assert.equal(canLoadReading(3,''),true);
});
test('a desktop-only source cannot give an all-clear for other clients',()=>{
  const md='## 相关问题\n**如果你用的是网页版或移动端，此次事件不涉及你。** 据[报道](https://example.org/a)，问题只出在桌面版。[续费](https://www.aivora.cn/)。';
  const src='News Title: 更新\nUrl: https://example.org/a\nContent Summary: 关闭后桌面版仍上传，已停用。';
  const out=scopeDailyClaims(md,[src]);
  assert.doesNotMatch(out,/不涉及你|只出在/);assert.match(out,/续费/);
  assert.equal(scopeDailyClaims(md,[src+'明确不涉及移动端和网页版。']),md);
});
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';
import { scopeDailyClaims } from '../src/dailyDraftEvidence.js';
import { fetchDailyAuthors } from '../src/dailyAuthorFeeds.js';
import { normalizeDailyTopEvidenceLinkLabels } from '../src/dailySectionSanitizer.js';
import { quotedDailyFun } from '../src/dailyFunSection.js';

const now = Date.parse('2027-01-02T01:00:00Z'), date = '2027-01-02';
test('a paid-tier list is not a coupon; keep the resolution and the right figure, not the other company',()=>{
  const good='https://img.36krcdn.com/update.jpg', wrong='https://img.36krcdn.com/lead.jpg';
  const description='新闻背景。Tibo 确认，即便用户关闭分析，Codex 也会发回代码。'+ '背景介绍。'.repeat(120)+
    'OpenAI 已停用相关功能。后续还要审计。 [图片: '+good+'] 其他公司的 Free、Pro、Max 和 Ultra 用户。';
  const row={url:'https://www.36kr.com/p/101',title:'OpenAI、Anthropic 隐私事件',description,source:'36氪',type:'news',
    published_date:new Date(now-3600000).toISOString(),details:{content_html:description+'<img src="'+wrong+'"><img src="'+good+'">'}};
  const pick=v=>buildDailyPromptSelection({news:[{...row,...v}]},{},{now,replayItems:[]}).selectedContentItems.join('');
  assert.match(pick({}),/OpenAI 已停用/);
  assert.ok(pick({}).includes(good) && !pick({}).includes(wrong));
  assert.doesNotMatch(pick({}),/welfare\/freebie/);
  assert.match(pick({title:'ChatGPT 优惠限免福利'}),/welfare\/freebie/);
  assert.doesNotMatch(pick({description:description.replace('确认','未经证实')}),/只写这处异常/);
});
test('a nested video source retains the actual clip but cannot inject an unrelated host',()=>{
  const clip='https://video.twimg.com/amplify_video/123/vid/avc1/1280x720/demo.mp4?tag=29';
  const row={type:'news',source:'test',title:'AI Mac 语音输入法可以改口',description:'AI 语音输入法按住说话，松开后只留下纠正的时间。',
    url:'https://x.com/tool/status/2139084602140729603',published_date:new Date(now-3600000).toISOString()};
  const demo=url=>buildDailyPromptSelection({news:[{...row,details:{content_html:row.description+'<video><source src="'+url+'"></video>'}}]},
    {},{now,replayItems:[]}).mediaCandidates.flatMap(x=>x.placeholders).join('');
  assert.ok(demo(clip).includes(clip));
  assert.equal(demo(clip.replace('twimg.com','twimg.com.example.org')),'');
});
test('the page count of a manuscript group is not an edition total; keep the same illustration',()=>{
  const url='https://www.36kr.com/p/4137097086166792';
  const input='## 今日摘要\n\nOpenAI 论文共19125页。\n\n## 今日焦点\n\n### 1. 数学物理论文\n\n[报道]('+url+')。\n\n![旧图注](https://example.net/a.png)\n\n---\n';
  const source='News Title: 数学\nSource: 36氪\nUrl: '+url+'\nContent Summary: OpenAI 更新数学仓库。一共55篇论文，朗兰兹纲领相关的一组手稿就长达19125页。证明尚待学界检验。';
  const out=scopeDailyClaims(input,[source]);
  assert.match(out,/不是整批的总页数/);
  assert.doesNotMatch(out,/论文共19125页/);
  assert.ok(out.includes('https://example.net/a.png'));
  assert.doesNotMatch(scopeDailyClaims(input,[source.replace('相关的一组','全部')]),/不是整批/);
});
test('quoted reset scoped identically in social and top, unrelated updates untouched',()=>{
  const url='https://x.com/dotey/status/2139141975789977705';
  const source='Title: Antigravity\nUrl: '+url+'\nContent: Varun Mohan: reset for all Gemini quota on Antigravity Link: https://x.com/_mohansolo/status/2139131737057951781';
  for(const section of ['今日焦点','社媒精选']) {
    const raw='## '+section+'\n\n### '+(section==='今日焦点'?'1. ':'')+'Antigravity 新年消息\n\n[新年公告]('+url+')。';
    assert.match(scopeDailyClaims(raw,[source]),/Gemini 网页版或 API/);
    assert.doesNotMatch(scopeDailyClaims(raw,[source.replace('reset','question')]),/网页版或 API/);
  }
});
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
