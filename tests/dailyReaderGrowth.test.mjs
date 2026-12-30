import test from 'node:test';
import assert from 'node:assert/strict';
import {finishKnowledge} from '../src/dailyPractice.js';
import {reviewDailyRevision} from '../scripts/dailyPreviewEvents.mjs';
import {scopeDailyClaims} from '../src/dailyDraftEvidence.js';
import {loadDailyFaqSceneContext} from '../src/dailyShopFaq.js';
import {readerAngle} from '../src/dailyGenerationPromptInput.js';
import {buildDailyPromptSelection} from '../src/dailyPromptSelection.js';
import {sanitizeDuplicateDailySections,normalizeDailyOutputPresentation} from '../src/dailySectionSanitizer.js';

const day='2026-12-30', now=Date.parse(day+'T09:00:00+08:00');
const url='https://example.org/benchmark';
const text='这是一个用来检验编辑练习的对照样本。'.repeat(7);
const story='混元物理智能体成功率从34%升至64%';
const article=title=>'## 今日焦点 TOP 10\n\n### 1. '+title+'\n\n[案例]('+url+')\n\n## AI趣闻\n\n原有趣闻\n\n## 相关问题\n\n原有问答';
const row={url,description:'成功率由 34% 提高到 64%。'+text,published_date:new Date(now-3600000).toISOString()};
const check=(data,body=article(story),history=[],validate=()=>({ok:true}))=>
 finishKnowledge(body,{skipped:['missing']},day,data,history,validate,now);

test('a release headline is not evidence of branching without the matching source',async()=>{
 const b=article('DeepSeek Harness v0.4.0-rc.2 更新27次提交');
 const description='主动中止的 Agent 任务也能创建新的对话分支。'+text;
 const result=await check([{...row,description}],b);
 assert.equal(result.kind,'companion');
 assert.match(result.markdown,/九点东门，B 是十点南门/);
 assert.equal((await check([{...row,description:text}],b)).selected,null);
 assert.equal((await check([{...row,description}],b,[{practice:result.selected}])).selected,null);
 const ledger=await check([{...row,description:'个人财务管理系统可以记账。'+text}],article('用 AI 给自己做个人财务管理系统'));
 assert.match(ledger.markdown,/两笔，共 72 元/);
});
test('personal quoted-response error is not a Codex sales lead',async()=>{
 const input=title=>'News Title: '+title+'\nUrl: '+url+'\nContent Summary: '+title;
 const ctx={catalogUrl:'https://www.aivora.cn/products',topics:['ChatGPT','Codex'],products:[],recentFaqs:[]};
 for (const title of ['ChatGPT 引用提问返回 :codex-annotation','ChatGPT 引用回答后卡住','ChatGPT 引用片段失败']) {
   const r=await loadDailyFaqSceneContext(article(title),[input(title)],ctx,{verifyDelivery:true,fetchImpl:()=>{throw Error('offline')}});
   assert.equal(r.delivery.selection.matchedSources,0);
 }
 const r=await loadDailyFaqSceneContext(article('ChatGPT 语音写作'),[input('ChatGPT 语音写作')],ctx,{verifyDelivery:true});
 assert.equal(r.delivery.selection.matchedSources,1);
});
test('a repository count is not a leaderboard rank; do not merge zero-shot and training metrics',()=>{
 const repo='https://github.com/example/search';
 const md='## **⌘ 开源 TOP 项目**\n### 搜索项目\n[项目]('+repo+') 累计 96672 Stars，是榜单中总星数最高的项目。';
 const evidence=['Project Name: search\nUrl: '+repo+'\nDescription: search tools'];
 assert.equal(scopeDailyClaims(md,evidence),md.replace('，是榜单中总星数最高的项目',''));
 assert.match(readerAngle('News Title: 训练效果\nUrl: '+url+'\nContent Summary: 混合训练成功率从34.0%升至64.7%，零样本跨本体能力提升。'),/实验条件/);
});

test('metric exercise is an original example, is removable, and never repeats',async()=>{
 const v=await check([row]);
 assert.equal(v.kind,'companion');
 assert.match(v.markdown,/假设题/);
 assert.match(v.markdown,/15 个百分点/);
 assert.match(v.markdown,/30%/);
 assert.match(v.markdown,/130 道/);
 assert.match(v.markdown,/今日焦点第 1 条/);
 assert.equal(v.markdown.split(url).length,2);
 assert.equal(v.markdown.replace(/## \*\*知识干货\*\*[\s\S]*?(?=## AI趣闻)/,''),article(story));
 assert.equal((await check([row],v.markdown)).markdown,v.markdown);
 assert.equal((await check([row],article(story),[{practice:v.selected}])).selected,null);
 assert.equal((await check([row],article(story),[],()=>({ok:false}))).markdown,article(story));
});
test('single reported rate can lead to the denominator exercise; no matching source means no exercise',async()=>{
 const b=article('剑桥教授用 154 字节写出 95% 准确率手写识别器');
 const source={...row,description:text+'准确率达 95% 的手写数字分类器。'};
 assert.equal((await check([source],b)).kind,'companion');
 for(const description of ['消息只有标题','成本节省95%。','准确率达 95.2%。','准确率 5%。','通过率 95%。']){
   assert.equal((await check([{...source,description:text+description}],b)).markdown,b);
 }
});
test('title rewrites, unrelated figures and reversals cannot provide the missing comparison',async()=>{
 for(const part of ['通过率从34%升至64%', '成功率从64%降至34%', '成功率34%，成本下降64%', '成功率从34%升至65%', '成功率只有34%']){
  assert.equal((await check([{...row,description:text+part}])).selected,null,part);
 }
 assert.equal((await check([{...row,description:text+'成功率130%'}],article('测试成功率130%'))).selected,null);
});
test('must have a same-source, verifiable timestamp inside the rolling window',async()=>{
 for(const delta of [{url:url+'-copy'},{published_date:''},{published_date:'2026-12-30'},{published_date:'2026-12-30T08:00:00'},
  {published_date:new Date(now-86400000).toISOString()},{published_date:new Date(now+1).toISOString()},
  {description:story},{source:'SuperTechFans'}]){
    assert.equal((await check([{...row,...delta}])).selected,null);
 }
 assert.equal((await check([{...row,published_date:new Date(now-86400000+1).toISOString()}])).kind,'companion');
 const x='https://x.com/sample/status/123';
 assert.equal((await check([{...row,url:x}],article(story).replace(url,x))).selected,null);
});
test('another eligible lab still comes first',async()=>{
 const other='https://example.org/second';
 const b=article(story).replace('## AI趣闻','### 2. 模型变笨了吗？\n\n[原文]('+other+')\n\n## AI趣闻');
 const r=await check([row,{...row,url:other,description:text+'模型变笨了吗？'}],b);
 assert.match(r.selected,/小票/);
});

const oldBody='在侧栏输入仅出现在工具参数里的文件名，结果应能找到此前修改文件的那条对话。换成只出现在参数里的另一个文件名，再看能否跳回原来的记录。';
const changed='用户主动中止执行后，现在可以从停下的地方创建一个新分支，不必重新运行原任务。先用一条测试对话停止执行，再查看菜单能否新建分支。';
const lead=(title,body,ref)=>'### 1. '+title+'\n\n'+body+'[原文]('+ref+')\n\n';
const others=Array.from({length:9},(_,i)=>'### '+(i+2)+'. Item '+i+'\n\n[来源](https://example.org/'+i+')\n\n').join('')+'## AI趣闻\n[原帖](https://example.org/post)';
const past=lead('侧栏怎么查文件名',oldBody,url)+others;
const mirror='https://example.org/another';
const input=Array.from({length:10},(_,i)=>'TOP 候选 '+(i+1)+':\nPublished: '+row.published_date+'\nUrl: '+(i?'https://example.org/'+(i-1):mirror)).join('\n------\n');
const review=body=>reviewDailyRevision({baseline:past,markdown:lead('新版本终于来了',body,mirror)+others,prompt:input,cutoff:now});
test('changing headline, images and source hostname is not new evidence',()=>{
 const v=review(oldBody+'\n\n![新图](https://example.org/001.png)\n');
 assert.equal(v.items[0].bodyReplay,true);
 assert.equal(v.items[0].reused,false);
 assert.equal(v.status,'not-proven');
 assert.ok(v.unresolved.includes('same-body-needs-new-evidence'));
 assert.ok(v.unresolved.includes('no-demonstrated-event-change'));
});
test('changed action on same tool is not a verbatim replay; old citations are separately visible',()=>{
 const v=review(changed);
 assert.equal(v.items[0].bodyReplay,false);
 assert.equal(v.status,'editorial-review-required');
 assert.equal(review(changed+'[上次说明]('+url+')').items[0].priorCitation,true);
 assert.equal(v.items[0].priorCitation,false);
});

const blog='https://blog.google/ai/roundup/';
const noon='Published: 2026-12-29T15:00:00.000Z\n';
const baseOffer='https://www.aivora.cn/products/';
async function runOffers(states,history=[]) {
 const pages=states.map((state,index)=>({url:baseOffer+'plan-'+index,name:'Gemini '+['Plus','Pro','Ultra'][index]+' 充值',state}));
 const input='News Title: Recap\nSource: Google AI Blog\n'+noon+'Url: '+blog+'\nContent Summary: A month-by-month timeline covering Gemini updates.';
 const item=article('Gemini 功能回顾').replace(url,blog).replace('原有问答','### Gemini 用什么账号？\n\n[回顾]('+blog+')');
 const fetchImpl=async path=>{
   const page=pages.find(x=>x.url===path);
   if(page)return new Response('<link rel="canonical" href="'+path+'"><h1>'+page.name+'</h1><p>'+page.state+'</p>');
   const sku=pages.find(x=>String(path).endsWith('/'+x.url.split('/').at(-1)));
   if(!sku)return new Response('',{status:404});
   return Response.json({data:{slug:sku.url.split('/').at(-1),title:{'zh-CN':sku.name},is_sold_out:false,
    description:{'zh-CN':'原号充值，非成品号。Google 账号须为 Free，且未开通过 0 元购会员。'},
    skus:[{is_active:true,is_sold_out:false,stock_status:'in_stock'}]}});
 };
 const ctx={catalogUrl:'https://www.aivora.cn/products',topics:['Gemini'],productUrls:pages.map(p=>p.url),products:pages,recentFaqs:history};
 return loadDailyFaqSceneContext(item,[input],ctx,{verifyDelivery:true,fetchImpl});
}
test('a positive SKU cannot override visible sold-out or structured negative stock; try the next eligible offer',async()=>{
 const bad='<script type="application/ld+json">{"availability":"https://schema.org/OutOfStock"}</script>';
 const scene=await runOffers(['当前售罄。',bad,'当前可售。']);
 assert.equal(scene.scene?.product.url,baseOffer+'plan-2');
 assert.equal(scene.delivery.selection.offerIssues['page-unavailable'],2);
 assert.equal(scene.delivery.checkedOffers,3);
 assert.match(scene.delivery.fallback,/Free 原号/);
 assert.equal(scene.scene.useVerifiedCopy,true);
 const rejected=await runOffers(['当前售罄。',bad,'当前可售。'],[{productUrls:[baseOffer+'plan-2']}]);
 assert.ok(!rejected.scene?.product);
 assert.ok(!(await runOffers(['当前缺货。'])).scene?.product);
 assert.equal((await runOffers(['当前可售。'])).scene?.product.url,baseOffer+'plan-0');
});
test('incidentally callable by an agent is not a purchase use case',async()=>{
 const title='涂鸦工具支持Codex等Agent调用';
 const result=await loadDailyFaqSceneContext(article(title),['News Title: '+title+'\nUrl: '+url+'\nContent Summary: '+title],
  {catalogUrl:'https://www.aivora.cn/products',topics:['Codex'],products:[],recentFaqs:[]},{verifyDelivery:true});
 assert.equal(result.delivery.selection.matchedSources,0);
});
test('the same generic label is not the same story; the same URL still is',()=>{
 const main='## **🔥 今日焦点 TOP 10**\n\n### 1. 研究团队对比分工方式\n\n[报道]('+url+')\n\n';
 const extra='## **行业变化与个人影响**\n\n### 设备权限变化\n\n[报道]('+blog+')';
 assert.match(sanitizeDuplicateDailySections(main+extra),/设备权限变化/);
 assert.doesNotMatch(sanitizeDuplicateDailySections(main+extra.replace(blog,url)),/设备权限变化/);
 assert.match(normalizeDailyOutputPresentation('看 \x60https://example.org/demo/\x60，试试看。'),/\/demo\/\x60，/);
});
test('the actual English post carries its framework name past character 500; a corrected title also fixes a copied caption',()=>{
 const post='https://x.com/GoogleAI/status/2137940655716356180';
 const content='How to train subjective concepts? Is a hot dog a sandwich? '+('Consider more cases. '.repeat(24))+
   'That’s where Agile Deliberation, an open-source framework from @GoogleResearch, comes in. The AI system is an image classifier.';
 const selected=buildDailyPromptSelection({news:[{type:'news',url:post,source:'Twitter @Google AI - Google AI',authors:'Google AI',
  published_date:row.published_date,title:'How can you train a model?',description:content,details:{content_html:content}}],project:[],paper:[],socialMedia:[]},{},{dateStr:day});
 const item=selected.selectedContentItems.find(t=>t.includes(post));
 assert.match(item||'',/Agile Deliberation/);
 const title='Google 用 Agile Modeling 训练主观偏好概念';
 const image='https://example.org/fig.jpg';
 const draft='## 今日焦点 TOP 10\n\n### 1. '+title+'\n\n[原帖]('+post+')\n\n!['+title+']('+image+' "'+title+'")\n\n![独立图注]('+image+' "独立图注")';
 const out=scopeDailyClaims(draft,[item]);
 assert.match(out,/Agile Deliberation/);assert.doesNotMatch(out,/Agile Modeling/);
 assert.match(out,/独立图注/);assert.equal(scopeDailyClaims(draft,[]),draft);
});
test('a deleted subject cannot remain in the summary; missing evidence never manufactures a replacement',()=>{
 const head='## 今日摘要\n\n\x60\x60\x60\nA Removed Product 发布了。\n第二句。\n第三句。\n\x60\x60\x60\n\n';
 const draft=head+'## 今日焦点 TOP 10\n\n'+[1,2,3].map(i=>'### '+i+'. 工具第 '+i+' 款推出新功能\n\n[更新]('+url+i+')\n\n').join('');
 const items=[1,2,3].map(i=>'News Title: 工具第 '+i+' 款推出新功能\nUrl: '+url+i);
 assert.doesNotMatch(scopeDailyClaims(draft,items),/Removed Product/);
 assert.match(scopeDailyClaims(draft,items.slice(0,2)),/Removed Product/);
});
