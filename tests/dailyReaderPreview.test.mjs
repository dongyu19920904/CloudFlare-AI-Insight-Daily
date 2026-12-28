import test from 'node:test';
import assert from 'node:assert/strict';
import { groundDailyNewsSources } from '../src/dailyNewsGrounding.js';
import { normalizeDailyOutputPresentation } from '../src/dailySectionSanitizer.js';
import { recoverIndustryOpinion, reviewDailyDraft, scopeDailyClaims } from '../src/dailyDraftEvidence.js';
import { selectStandaloneDailyFunCandidates, quotedDailyFun } from '../src/dailyFunSection.js';
import { loadDailyFaqSceneContext, ensureDailyFaqProductLinks } from '../src/dailyShopFaq.js';
import { getDailyFaqTheme } from '../src/dailyStandaloneFaq.js';

test('reader sees an attributed forecast, not an announced obligation',()=>{
  const s='socialMedia Post by @demo\nUrl: https://x.com/demo/status/1\nContent: At some point boards will require this.';
  const md='## 行业变化与个人影响\n\n### 董事会将被迫给智能体开放数据\n\n[原帖](https://x.com/demo/status/1)是个人判断。';
  const out=scopeDailyClaims(md,[s]);
  assert.match(out,/### @demo 预测：董事会可能要给智能体开放数据/);
  assert.equal(scopeDailyClaims(out,[s]),out);
  assert.equal(scopeDailyClaims(md,[s.replace('At some point','Now')]),md);
});

test('a declared concern about a second activity must not become a second refusal in either section',()=>{
  const url='https://example.org/opinion';
  const s='Url: '+url+'\nContent Summary: 查看商品选项遭拒，也担心模型开发和调试工作受到类似限制。\nDate scope: 观点不是法律结论。';
  for (const heading of ['产品与功能更新','行业变化与个人影响']) {
    const doc='## '+heading+'\n\n### 编程助手拒绝帮查竞品，作者质疑\n\n[个人记录]('+url+')。';
    assert.match(scopeDailyClaims(doc,[s]),/拒绝查商品/);
    const named=doc.replace('编程助手拒绝帮查竞品，作者质疑','Claude 编程助手拒绝部分请求，引发讨论')
      .replace('[个人记录]','**助手拒绝帮查竞品，动机存疑。** [个人记录]')+'这是个人观点，具体受限范围和厂商规则尚无官方说明。';
    const safe=scopeDailyClaims(named,[s]);
    assert.doesNotMatch(safe,/Claude|拒绝帮查竞品|尚无官方说明/);
    assert.match(safe,/这是个人观点。/);
    assert.equal(scopeDailyClaims(safe,[s]),safe);
    assert.equal(scopeDailyClaims(doc,[s.replace('担心','未提及')]),doc);
  }
});

test('user reports in TOP keep original quotes; paraphrases and truncated captions are not quotes',()=>{
  const url='https://x.com/teacher/status/17';
  const text='有人问到为什么把检查放到交付前'.repeat(3);
  const claim='把最后才做的步骤分到前面的每一步去做。';
  const doc='## 今日焦点\n\n### 1. 从第一步就检查\n\n[作者]('+url+')说：**"'+claim+'"**\n\n!['+text+'](https://example.org/source.png "'+text+'")';
  const item='socialMedia Post by 作者\nUrl: '+url+'\nContent: '+text+'，我要举例。';
  const revised=scopeDailyClaims(doc,[item]);
  assert.match(revised,/大意是/);
  assert.match(revised,/!\[从第一步就检查\]/);
  assert.ok(scopeDailyClaims(doc,[item+claim]).includes('**"'+claim+'"**'));
  assert.equal(scopeDailyClaims(revised,[item]),revised);
});

test('a release about conversation summaries must be an actual release with a matching version',()=>{
  const u='https://github.com/demo/example/releases/tag/v1.2';
  const s='News Title: Example v1.2 版本说明\nSource: GitHub Releases\nUrl: '+u+'\nContent Summary: Long chats keep their first message when summarized, and forks preserve the rewritten history.\nEvidence Scope: 只谈该版本。';
  const doc='## 今日焦点\n\n### 1. 变化\n\n[更新记录]('+u+')。';
  const edit=item=>reviewDailyDraft(doc,{topCandidateItems:[item],dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  assert.match(edit(s),/首条消息/);
  assert.equal(edit(s.replace('Example v1.2','Example v1.3')),doc);
  assert.equal(edit(s.replace('keep','might keep')),doc);
});

test('use the same trending record for project claims, example, citation and star counts',()=>{
  const url='https://github.com/org/cli';
  const item='Project Name: cli\nSource: GitHub Trending Daily\nUrl: '+url+'\nOwner: org\nStars Today: 12\nTotal Stars: 345\nDescription: 读取并搜索 X、Reddit、YouTube——一个 CLI，零 API 费用。';
  const story='## 开源 TOP 项目\n\n### org/cli：能读七大平台\n\n[cli]('+url+') 不需要各平台的 API 密钥。';
  const img='\n\n![原配图](https://example.com/photo.jpg)\n\n---\n';
  const fixed=scopeDailyClaims(story+img,[item]);
  assert.ok(fixed.includes(url)&&fixed.endsWith(img));
  assert.doesNotMatch(fixed,/七大|密钥/);
  assert.match(fixed,/X.*Reddit.*12 星.*345 星/);
  assert.equal(scopeDailyClaims(fixed,[item]),fixed);
  for(const broken of ['Owner: org','Total Stars: 345','Project Name: cli','Stars Today: 12']) {
    assert.doesNotMatch(scopeDailyClaims(story,[item.replace(broken,'')]),/同一个词/);
  }
});
test('publication date cannot establish the day a scene was edited',()=>{
  const item='Url: https://example.org/edit\nContent Summary: The service quietly edited a scene.\nEvidence Scope: 媒体报道。';
  const doc='## 今日焦点\n\n### 1. 新片\n\n**上线五天后，片段已被替换。** [对比](https://example.org/edit)。';
  assert.equal(scopeDailyClaims(doc,[item]),doc.replace('上线五天后，',''));
  assert.equal(scopeDailyClaims(doc,[item.replace('a scene','a scene 5 days later')]),doc);
});

test('an edit is not concatenation; do not import other operations or assume a platform count from a sample',()=>{
  const post='https://linux.do/t/topic/52';
  const ev='Url: '+post+'\nContent Summary: 内部使用效果标注 Nova 2.0（日常单镜，最长 9s） PS：视频修改几何偏移、帧数偏差±0.3秒（画面对不齐） 单段上限 9 秒，需要拼接。';
  const review=item=>reviewDailyDraft('## 今日焦点 TOP 10\n\n### 1. 拼接时的偏差\n\n[记录]('+post+')。',{topCandidateItems:[item],dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  assert.match(review(ev),/Nova 2.0.*\n\n.*9 秒.*±0.3 秒/);
  assert.doesNotMatch(review(ev),/拼接时/);
  assert.match(review(ev.replace('9 秒','15 秒')),/拼接时/);
  const git='https://github.com/test/repo';
  const project='Url: '+git+'\nDescription: 搜索几个平台，一个 CLI，零 API 费用。';
  const doc='## 开源 TOP 项目\n\n### test/repo：一个 CLI 读取七平台，零 API 费用\n\n[repo 通过一条命令查看不同平台发布的内容]('+git+')，是本日日榜增量最高的 AI 项目。';
  const fixed=scopeDailyClaims(doc,[project]);
  assert.doesNotMatch(fixed,/七平台|增量最高/);
  assert.ok(fixed.includes('[repo]('+git+') 通过一条命令'));
  assert.equal(scopeDailyClaims(doc,[]),doc);
});

test('only replace a cut-off social caption that repeats the start of its own post',()=>{
  const url='https://example.org/post';
  const excerpt='读者在评论里分享这样一个故事'.repeat(4);
  const item='Url: '+url+'\nContent: '+excerpt+'，后来他们在周末一起看了那场比赛。';
  const doc='## 社媒精选\n\n### 和父亲一起看的比赛\n\n[读者来信]('+url+')。\n\n!['+excerpt+'](https://example.org/photo.jpg "'+excerpt+'")';
  assert.equal(scopeDailyClaims(doc,[item]),doc.replaceAll(excerpt,'和父亲一起看的比赛'));
  assert.equal(scopeDailyClaims(doc,[item.replace(excerpt,'不同来源')]),doc);
});

test('long independent clauses shorten without changing the cited title or image',()=>{
  const body='[作者为什么选择做这款能代替人类检查表格数据的工具](https://example.org/post)，这类代理会把两个单元格的差异写成一份有原文页码和修改时间的明细给用户查看对照。';
  const page='## 社媒精选\n### 两张表\n\n'+body+'\n\n!'+body+'\n\n虽然'+body;
  assert.equal(scopeDailyClaims(page,[]),page.replace('，这类代理','。这类代理'));
});

test('a separately generated summary cannot invent job titles or dates for the final three verified leads',()=>{
  const list=['Editor','Creator','Console'].map((app,n)=>'Source: @team\nUrl: https://x.com/team/status/34'+n+
    '\nContent Summary: All '+app+' users can now deploy their apps straight from their remote agents hosted on Cloud One!\nEvidence Scope: 产品团队原文。');
  const plan={topCandidateItems:list,dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}};
  const old='## 今日摘要\n\n\x60\x60\x60\n厂商员工上周推出功能。\n没发表官方声明。\n先看第 7 条。\n\x60\x60\x60\n\n';
  const top='## 今日焦点 TOP 10\n\n'+[0,1,2].map(i=>'### '+(i+1)+'. 工具\n\n[试试](https://x.com/team/status/34'+i+')。\n\n').join('');
  const draft=reviewDailyDraft(old+top,plan);
  const revised=scopeDailyClaims(draft,list);
  assert.ok(revised.startsWith('## 今日摘要\n\n\x60\x60\x60\nEditor 支持'));
  assert.deepEqual(revised.split('\x60\x60\x60')[1].trim().split('\n').map(s=>s.split(' ')[0]),['Editor','Creator','Console']);
  assert.equal(scopeDailyClaims(revised,list),revised);
  assert.equal(scopeDailyClaims(draft,list.slice(0,2)),draft);
  assert.equal(scopeDailyClaims(draft.replace('推出功能','[推出功能](https://example.org/s)'),list),draft.replace('推出功能','[推出功能](https://example.org/s)'));
});

test('judging a sample is not a universal win rate; require the comparison in the same study',()=>{
  const link='https://the-decoder.com/sample/';
  const source='Source: The Decoder\nUrl: '+link+'\nContent Summary: In a Group study, Example lost to human finalists in The New Yorker\'s cartoon caption contest 60 percent of the time. AI fell short on brevity and clarity. When A and B did the judging, though, they often preferred AI-written captions.\nEvidence Scope: 媒体报道。';
  const draft='## 今日焦点\n\n### 1. 比赛\n\n[研究]('+link+')。';
  const result=item=>reviewDailyDraft(draft,{topCandidateItems:[item],dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  assert.match(result(source),/Example 对上人类决赛选手，\*\*60% 的场次\*\*输了/);
  assert.equal(result(source.replace('often preferred','rarely preferred')),draft);
  const line='[开源工具](https://github.com/demo/demo) 专门处理长文档中的目录层级和复杂表格，输出 Markdown 或 JSON 格式，可直接接入 Agentic 工作流。';
  const long=line.replace('长文档','有几十页的多语言长文档');
  const doc='## 开源 TOP\n\n### 示例\n\n'+long+'\n\n假如'+long+'\n\n'+line;
  assert.equal(scopeDailyClaims(doc,[]),doc.replace('格式，可直接','格式。可直接'));
});

test('an edit is not a press statement: scope both the lead and the independent summary, without touching quotes',()=>{
  const url='https://example.org/montage';
  const item='News Title: Flix quietly edits a clip\nUrl: '+url+'\nContent Summary: Flix quietly edited an AI scene.\nEvidence Scope: 媒体报道，非官方声明。';
  const body='## 今日摘要\n\n~~~\nFlix 换了一段画面，没有发官方声明，导演谈了创作。\nOther 公司没有发官方声明。\nFlix 称“没有发官方声明”。\n~~~\n\n## 今日焦点\n\n### 1. 画面\n\n[报道]('+url+')。画面换了，没有**发布官方声明**。\n\n## 相关问题\n\nFlix 没有发官方声明。';
  const revised=scopeDailyClaims(body,[item]);
  assert.equal(revised,body.replace('，没有发官方声明，','，').replace('，没有**发布官方声明**',''));
  assert.equal(scopeDailyClaims(revised,[item]),revised);
  assert.equal(scopeDailyClaims(body,[item.replace('an AI scene','an AI scene without a statement')]),body);
  assert.equal(scopeDailyClaims(body,[item.replace(url,url+'2')]),body);
});

test('contrast recommendations and deployment tests require a complete attributed source, not just a matching title',()=>{
  const base='https://x.com/tools/status/345';
  const item='Source: @tools\nUrl: '+base+'\nContent Summary: All Editor users can now deploy their apps straight from their remote agents hosted on Cloud One!\nEvidence Scope: 产品团队原文。';
  const make=(src,url)=>reviewDailyDraft('## 今日焦点 TOP 10\n\n### 1. 测试\n\n**发布了。** [操作]('+url+')。在控制台检查部署选项里是否出现 **Cloud 代理**入口。\n\n![图](https://example.org/p.jpg)',{topCandidateItems:[src],dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  const remote=make(item,base);
  assert.match(remote,/所有 Editor 用户.*Cloud One.*改一个数字/);
  assert.doesNotMatch(remote,/控制台/);
  assert.match(remote,/!\[图\]/);
  for (const other of [item.replace('All ','Some '),item.replace('@tools','@unrelated')]) assert.match(make(other,base),/控制台/);
  const url='https://example.org/model';
  const api='Source: 报社\nUrl: '+url+'\nContent Summary: Xlab K2 模型 API 正式上线开放平台，支持 3 档推理强度（slow、normal 和 max）。官方表示，max 档位可能会过度思考，推荐默认使用 slow 或 normal。\nEvidence Scope: 媒体报道。';
  assert.match(make(api,url),/Xlab K2 有 3 档.*\n\n.*slow 或 normal.*各花了几秒/);
  assert.doesNotMatch(make(api.replace('3 档','4 档'),url),/各花了几秒/);
});

const now = Date.parse('2026-12-28T08:59:52Z');
test('different Jike bylines can coexist, but missing identities, reposts and same bylines stay out', () => {
  const post=(author,id,title,body) => 'socialMedia Post by '+author+'\nTitle: '+title+'\nUrl: https://m.okjike.com/originalPosts/'+id+'\nContent: '+body;
  const one=post('画家甲','aaaa','画家用画布试色','桌上摆满了各色颜料，三天画完了十张。');
  const title='用 AI 制作了一个城市漫游小工具';
  const two=post('程序员乙','bbbb',title,'制作「城市散步」。AI 很快做到了 60 分，但大楼看起来像贴在地上的纸片。');
  const published='### 画家用画布试色\n\n[配色过程](https://m.okjike.com/originalPosts/aaaa)';
  const pick=(x,y=one)=>selectStandaloneDailyFunCandidates(published,[x],5,[y]);
  assert.equal(pick(two).length,1);
  assert.deepEqual(pick(two.replace('程序员乙','画家甲')),[]);
  assert.deepEqual(pick(two.replace('程序员乙','Unknown')),[]);
  assert.deepEqual(pick(two,one.replace('画家甲','Unknown')),[]);
  assert.deepEqual(pick(two.replace(title,'画家用画布试色')),[]);
  assert.match(quotedDailyFun(pick(two)),/originalPosts\/bbbb.*贴在地上的纸片/);
  assert.equal(quotedDailyFun([two.replace('做到了 60 分','分数未知')]),'');
});

test('repair can restore one attributed opinion from a known independent author only', () => {
  const url='https://x.com/tester/status/123456';
  const old='## **行业变化与个人影响**\n\n### 如何管理工具\n\n这是作者[个人判断]('+url+')。\n\n---\n\n## 开源 TOP';
  const base='## 今日焦点\n\n### 1. 近期发布\n\n## 开源 TOP';
  const pool=['Url: '+url+'\nContent: Personal opinion'];
  const fixed=recoverIndustryOpinion(base,old,pool);
  assert.ok(fixed.includes('如何管理工具'));
  assert.equal(recoverIndustryOpinion(fixed,old,pool),fixed);
  assert.equal(recoverIndustryOpinion(base,old,[]),base);
  assert.equal(recoverIndustryOpinion(base,old.replace('个人判断','正式公告'),pool),base);
  const same=base+'\n\n[链接](https://x.com/tester/status/456)';
  assert.equal(recoverIndustryOpinion(same,old,pool),same);
});

test('do not turn individual timings into an official spec, deployment into a menu, or zero fees into zero credentials', () => {
  const note='https://linux.do/t/topic/123',post='https://x.com/team/status/121',repo='https://github.com/owner/project';
  const src=['Url: '+note+'\nContent Summary: 帧数偏差 ±0.4 秒',
    'Url: '+post+'\nContent Summary: Deploy today.\nEvidence Scope: 产品团队原文',
    'Url: '+repo+'\nDescription: 读取多个平台，零 API 费用'];
  const draft='## 今日焦点\n\n### 1. 时长\n\n官方允许**帧数偏差 ±0.4 秒**，[示例]('+note+')。\n\n### 2. 发布\n\n[部署]('+post+')，无需额外导出步骤。\n\n## 开源 TOP\n\n### 工具\n\n**一个 CLI 接入七个平台，不用申请 API Key。** [说明]('+repo+')。';
  const scoped=scopeDailyClaims(draft,src);
  assert.match(scoped,/据作者说，时长可能相差 \*\*±0.4 秒\*\*/);
  assert.doesNotMatch(scoped,/官方允许|无需额外导出|不用申请/);
  assert.equal(scopeDailyClaims(scoped,src),scoped);
  assert.equal(scopeDailyClaims(draft,src.map(x=>x.replace('0.4','0.6').replace('today','without export').replace('零 API 费用','免申请 API Key'))),draft);
});
test('a user timing estimate needs one attribution even on a second editing pass', () => {
  const url = 'https://linux.do/t/topic/123';
  const src = ['Url: '+url+'\nContent Summary: 内部标注，官方允许帧数偏差±0.4秒'];
  const line = '## 今日焦点\n### 1. 时长\n[记录]('+url+')。以 Seedance 2.0 为例，作者称';
  const expected = line + '时长可能相差 **±0.4 秒** 🎬。';
  for (const phrase of ['官方允许帧数偏差 **±0.4 秒**', '据作者说，时长可能相差 **±0.4 秒**']) {
    const raw = line + phrase + ' 🎬。';
    assert.equal(scopeDailyClaims(raw, src), expected);
    assert.equal(scopeDailyClaims(raw, []), raw);
  }
  assert.equal(scopeDailyClaims(expected, src), expected);
});

test('bylines and user tests remain scoped even after model repair and numeric emphasis', () => {
  const sources = [
    'Source: @writer\nUrl: https://x.com/writer/status/123\nContent Summary: We turned off the test.\nEvidence Scope: 当事人回应。',
    'Url: https://linux.do/t/topic/123\nContent Summary: 帧数偏差±0.4秒',
    'Url: https://github.com/test/demo\nDescription: 多平台，零 API 费用',
  ];
  const raw = '## 今日焦点\n### 1. 测试结束\nAnthropic 工程师在[测试说明](https://x.com/writer/status/123)里回应，公司表示若决定正式推出类似机制会提前说明。\n### 2. 偏差\n[记录](https://linux.do/t/topic/123)提到官方允许帧数偏差 ±**0.4 秒**。\n## 开源 TOP\n### 工具\n[演示](https://github.com/test/demo)，不需要各平台的 API Key。';
  const actual = scopeDailyClaims(raw,sources);
  assert.match(actual,/@writer 在/);
  assert.match(actual,/据作者说，时长可能相差 \*\*±0.4 秒\*\*/);
  assert.doesNotMatch(actual,/工程师|提前说明|不需要各平台|官方允许/);
  assert.equal(scopeDailyClaims(actual,sources),actual);
  assert.equal(scopeDailyClaims(raw,[]),raw);
});

test('long-step edit respects link text, conditions and quoted material', () => {
  const lead='请先把原始文档和需要翻译的部分放在同一个文件夹中进行备份，最后用你熟悉的编辑器打开校对后的译文并重新检查两份材料的区别。';
  const src='## 今日焦点\n\n### 1. 测试\n\n'+lead+'\n\n如果'+lead+'\n\n['+lead+'](https://example.org/item)\n\n“'+lead+'”';
  assert.equal(scopeDailyClaims(src,[]),src.replace('，最后用','。最后用'));
});
const daily = url => ({ type:'news', source:'SuperTechFans HackerNews', title:'AI report',
  description:'An aggregated account of the original story', published_date:'Mon, 28 Dec 2026 07:10:10 +0800', url });
const page = html => new Response(html, {headers: {'content-type':'text/html'}});
test('a completed limited experiment is not login advice; keep figures attached when repairing order',()=>{
  const post='https://x.com/editor/status/123456789';
  const response='Source: @editor\nUrl: '+post+'\nContent Summary: A test on some Desktop accounts to help us catch account farms and people who resell access. It didn’t read your chats and we’ve turned off the test.\nEvidence Scope: 当事人回应。';
  const others=Array.from({length:9},(_,i)=>'Source: publisher\nUrl: https://example.org/'+i+'\nContent Summary: A demo');
  const primary=[response,...others];
  const draft='## 今日焦点 TOP 10\n\n'+[...others,response].map((row,i)=>
    '### '+(i+1)+'. 事件'+i+'\n\n[原始报道]('+row.split('\n')[1].slice(5)+')。'+(row===response?'退出后重新登录。\n\n![原图](https://img.example/1.png)':'')).join('\n\n---\n\n')+'\n';
  const check=items=>reviewDailyDraft(draft,{topCandidateItems:items,dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  const result=check(primary);
  assert.match(result,/### 1\. Desktop[\s\S]+@editor[\s\S]+!\[原图\][\s\S]+### 2\. 事件0/);
  assert.doesNotMatch(result,/重新登录/);
  assert.equal((result.match(/^### /gm)||[]).length,10);
  assert.equal(check([response.replace('didn’t','did'),...others]),draft);
  assert.equal(check([response.replace('@editor','@someone'),...others]),draft);
});

test('a task leaderboard answers the shopping question without inventing score gaps or privileges',async()=>{
  const url='https://www.ithome.com/1/111/222.htm', product='https://www.aivora.cn/products/example';
  const example='News Title: Arena 本周综合榜与前端开发榜的变化\nSource: IT之家\nUrl: '+url+
     '\nContent Summary: Arena 综合榜和前端开发榜来自匿名盲测。谷歌 Gemini 4 Carbon 首次入榜。';
  const draft='## 今日焦点 TOP 10\n\n### 1. 选工具\n\n[榜单]('+url+')。';
  const name='Gemini Plus 充值续费';
  const ctx={catalogUrl:'https://www.aivora.cn/products',topics:['Gemini'],products:[{name,url:product}],productUrls:[product],recentFaqs:[]};
  const fetchImpl=async str=>str===product?page('<link rel="canonical" href="'+product+'"><h1>'+name+'</h1>'):
    Response.json({data:{slug:'example',title:{'zh-CN':name},is_sold_out:false,skus:[{is_active:true,is_sold_out:false,stock_status:'in_stock'}]}});
  const load=(text=example,context=ctx)=>loadDailyFaqSceneContext(draft,[text],context,{verifyDelivery:true,fetchImpl});
  const good=await load();
  assert.ok(good.scene?.useVerifiedCopy);
  assert.match(good.delivery.fallback,/前端开发单列.*手机.*续费/);
  assert.doesNotMatch(good.delivery.fallback,/误差|排名|解锁/);
  assert.ok(!((await load(example.replace('匿名盲测','其他测试'))).scene?.frontendBlindTest));
  assert.ok(!(await load(example,{...ctx,recentFaqs:[{productUrls:[product]}]})).scene);
});
test('Dec 28: use article publication, not HN arrival, modification, or the roundup date', async () => {
  const old = daily('https://epoch.ai/data-insights/nvidia-euv-capacity-share');
  const word = daily('https://www.nippon.com/en/articles/-/58275');
  const current = daily('https://joshstrange.com/2026/12/27/example/');
  const ordinary = {...old,source:'Publisher RSS',url:'https://example.org/rss'};
  const fixtures = new Map([
    [old.url,'<script type="application/ld+json">{"@graph":[{"@type":"Article","datePublished":"2026-12-22","dateModified":"2026-12-28"}]}</script>'],
    [word.url,'<meta content="2026-12-17T06:00:00+09:00" property="article:published_time">'],
    [current.url,'<meta property="article:published_time" content="2026-12-27T09:32:00-05:00">']
  ]);
  const news = [old,current,ordinary,word,daily('https://twitter.com/author/status/2136543791209455758'),
    daily('https://news.ycombinator.com/item?id=51063238')];
  const out = await groundDailyNewsSources({news},[],{now,fetchImpl:async url=>page(fixtures.get(url))});
  assert.deepEqual(out.data.news, [{...current,published_date:'2026-12-27T14:32:00.000Z'},ordinary]);
  assert.equal(out.requests,4);
  assert.equal(out.rows.filter(r=>r.reason==='outside-original-window').length,2);
  assert.equal(current.published_date, old.published_date);
});

test('unknown time, unrelated canonical, 48h boundary, future and source failure stay out of the daily pool', async () => {
  const stamp = t => '<meta property="article:published_time" content="'+new Date(t).toISOString()+'">';
  const pages = ['<meta property="article:modified_time" content="2026-12-28">',
    '<link rel="canonical" href="https://example.org/other">'+stamp(now),stamp(now-48*3600000),stamp(now+1),null,stamp(now-48*3600000+1)];
  const news = pages.map((_,i)=>daily('https://example.org/'+i));
  const result = await groundDailyNewsSources({news},[],{now,fetchImpl:async url=>{
    const html = pages[+url.at(-1)]; if (!html) throw Error('timeout'); return page(html);
  }});
  assert.deepEqual(result.data.news.map(x=>x.url),[news[5].url]);
  assert.equal(result.requests,6);
});

test('keep the verb when a long fact anchor is shortened and scope personal timing claims', () => {
  const url = 'https://linux.do/t/topic/3440280';
  const draft = '## 今日焦点 TOP 10\n\n### 1. 视频模型对照\n\n**Seedance 2.0 允许帧数偏差 ±0.4 秒。** 一位开发者在 Linux DO [整理了 Seedance、HappyWan、可灵三大系列]('+url+')的实际使用问题。官方允许帧数偏差，实测有误差。';
  const out = scopeDailyClaims(normalizeDailyOutputPresentation(draft),['Url: '+url+'\nContent Summary: 内部测试，帧数偏差±0.4秒']);
  assert.match(out,/作者提醒.*时长/);
  assert.match(out,/整理了\[Seedance/);
  assert.doesNotMatch(out,/2\.0  的/);
  assert.doesNotMatch(out,/官方允许|官方\*\*允许|DO \[视频模型对照\]/);
  assert.ok(out.includes(']('+url+')'));
});

test('product post supports deployment, not extra invitation terms or an inferred menu position', () => {
  const url = 'https://x.com/team/status/123';
  const draft = '## 产品与功能更新\n\n### 部署\n\n**全部用户都能用了，不限邀请名额。** [部署应用]('+url+')，无需额外导出步骤。部署入口在 Agent 操作界面内。';
  const src = 'Url: '+url+'\nContent Summary: All users can now deploy apps.\nEvidence Scope: 产品团队原文。';
  assert.doesNotMatch(scopeDailyClaims(draft,[src]),/邀请|界面|导出/);
  assert.equal(scopeDailyClaims(draft,[src.replace('deploy apps','deploy apps from menu')]),draft);
});

test('metered functions do not imply that every owner must subscribe',()=>{
  const url='https://www.androidauthority.com/device-123/';
  const source='News Title: Example 2 ends unlimited free AI features\nSource: Android Authority\nUrl: '+url+
    '\nContent Summary: Example is ending unlimited free access. Basic questions, translation, and audio summaries now count against a usage allowance, though alarms, timers, and music stay free.\nEvidence Scope: 媒体报道，须署名。';
  const raw='## 今日焦点 TOP 10\n\n### 1. Example 2 必须月付\n\n**结束了无限免费。** [说明]('+url+')。';
  const review=item=>reviewDailyDraft(raw,{topCandidateItems:[item],dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  const out=review(source);
  assert.match(out,/基础问答和翻译开始计入用量/);
  assert.match(out,/闹钟和计时器/);
  assert.doesNotMatch(out,/必须月付/);
  assert.equal(review(source.replace('stay free','also cost money')),raw);
});

test('a paraphrase is not a verbatim quote and a media excerpt cannot rule out an official response',()=>{
  const sources=['Url: https://linux.do/t/topic/123\nContent Summary: 帧数偏差±0.4秒',
    'Url: https://example.org/film\nContent Summary: An AI error was edited out of one shot.\nEvidence Scope: 媒体报道，非官方声明。'];
  const raw='## 今日焦点\n### 1. 节奏\n[体验](https://linux.do/t/topic/123)提到画面偏移，并自述"官方允许帧数偏差±0.4秒"。\n### 2. 场景\n[剪辑](https://example.org/film)改了一处。报道来自媒体，Netflix 未**发布官方说明**。';
  const out=scopeDailyClaims(raw,sources);
  assert.match(out,/作者估计时长可能相差/);
  assert.doesNotMatch(out,/据作者说|发布官方说明|自述"/);
  assert.equal(scopeDailyClaims(out,sources),out);
});

test('a short release note is not a verified installation recipe and never guarantees compatibility',()=>{
  const url='https://github.com/fastapi/fastapi/releases/tag/0.169.0';
  const note='News Title: FastAPI 0.169.0 版本说明\nSource: GitHub Releases\nUrl: '+url+
    '\nContent Summary: ✨ Add MCP support with app.mcp() and FastMCP.\nEvidence Scope: 只谈该版本。';
  const story='## 今日焦点 TOP 10\n\n### 1. FastAPI\n\n**只需升级。** [发布说明]('+url+')。其他现有路由不受影响。';
  const review=(s,item)=>reviewDailyDraft(s,{topCandidateItems:[item],dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  const fixed=review(story,note);
  assert.match(fixed,/app\.mcp\(\)/);
  assert.doesNotMatch(fixed,/只需升级|路由不受影响|pip install/);
  assert.equal(review(fixed,note),fixed);
  assert.equal(review(story,note.replace('Add MCP','Do not add MCP')),story);
});

test('a refusal is not an offer; select a different published writing exercise with a newly verified subscription', async () => {
  const incident='https://www.v2ex.com/t/1267891', study='https://example.org/study';
  const src=['News Title: Codex: 无法显示此回复，网络安全请求\nUrl: '+incident+'\nContent Summary: 每次都要新开对话。',
    'News Title: Humans judge GPT-6.2 captions\nUrl: '+study+'\nContent Summary: Human judges preferred shorter captions.'];
  const draft='## 今日焦点 TOP 10\n\n### 1. 投稿\n\n[个人遭遇]('+incident+')\n\n### 2. 评选\n\n[盲测]('+study+')\n\n## 相关问题\n\n### Codex 无故拒答？\n\n[帖子]('+incident+')';
  const catalogUrl='https://www.aivora.cn/products';
  const products=['Codex 无限助手','ChatGPT Plus 充值续费','ChatGPT Go 充值续费','ChatGPT Plus 充值续费【半价月卡】'].map((name,i)=>({name,url:catalogUrl+'/demo-'+i}));
  const ctx={catalogUrl,topics:['ChatGPT','Codex'],products,productUrls:products.map(p=>p.url),recentFaqs:[{productUrls:[products[1].url]}]};
  const fetchImpl=async url=>{
    const product=products.find(p=>String(url).endsWith(p.url.split('/').at(-1)));
    if(!product)return new Response('',{status:404});
    if(url===product.url)return page('<link rel="canonical" href="'+url+'"><h1>'+product.name+'</h1>');
    return Response.json({data:{slug:product.url.split('/').at(-1),title:{'zh-CN':product.name},is_sold_out:false,
      skus:[{is_active:true,is_sold_out:false,stock_status:'in_stock'}]}});
  };
  // Dec 28 raw generation changed the version punctuation inside a URL.
  // The study disappeared from the source join and the unused Go renewal was never checked.
  const cited='https://the-decoder.com/ai-models-think-gpt-6-2-astra-is-hilarious-humans-dont/';
  const bad=cited.replace('6-2','6.2');
  const items=[src[0],src[1].replace(study,cited)];
  const repair=(markdown,list=items)=>reviewDailyDraft(markdown,{topCandidateItems:list,
    dedupeReplacementItems:[],allocation:{reserved:{news:[],project:[]}}});
  const broken=draft.replace(study,bad)+'\n\n![caption]('+bad+')';
  assert.equal((await loadDailyFaqSceneContext(broken,items,ctx,{verifyDelivery:true,fetchImpl})).scene,undefined);
  const repaired=repair(broken);
  assert.equal(repaired,broken.replace('('+bad+')','('+cited+')'));
  assert.equal(repair(repaired),repaired);
  const verified=await loadDailyFaqSceneContext(repaired,items,ctx,{verifyDelivery:true,fetchImpl});
  assert.equal(verified.scene.product.url,products[2].url);
  assert.equal(repair(broken.replaceAll('the-decoder.com','example.net')),broken.replaceAll('the-decoder.com','example.net'));
  assert.equal(repair(broken,items.concat('Url: '+bad)),broken);
  const load=(items,context=ctx)=>loadDailyFaqSceneContext(draft,items,context,{verifyDelivery:true,fetchImpl});
  const selected=await load(src);
  assert.equal(selected.scene?.product.url,products[2].url);
  assert.ok(selected.scene.useVerifiedCopy);
  const out=await ensureDailyFaqProductLinks(draft,selected,{fetchImpl});
  const faq=out.markdown.split('相关问题').at(-1);
  assert.ok(faq.includes(study)&&faq.includes(products[2].url));
  assert.equal((await load(src,{...ctx,recentFaqs:[{productUrls:[products[1].url,products[2].url]}]})).scene,undefined);
  assert.doesNotMatch(faq,/拒答|无限助手|Codex/);
  assert.equal((await load([src[0]])).scene,undefined);
  assert.equal((await load([src[1]],{...ctx,recentFaqs:[{topic:'ChatGPT',theme:getDailyFaqTheme('ChatGPT 选标题哪版更吸引人？')}]})).scene,undefined);
  assert.equal((await load(src,{...ctx,faqHistoryUnavailable:true})).scene,undefined);
});
