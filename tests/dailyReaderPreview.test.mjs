import test from 'node:test';
import assert from 'node:assert/strict';
import { groundDailyNewsSources } from '../src/dailyNewsGrounding.js';
import { normalizeDailyOutputPresentation } from '../src/dailySectionSanitizer.js';
import { scopeDailyClaims } from '../src/dailyDraftEvidence.js';
import { loadDailyFaqSceneContext, ensureDailyFaqProductLinks } from '../src/dailyShopFaq.js';
import { getDailyFaqTheme } from '../src/dailyStandaloneFaq.js';

const now = Date.parse('2026-12-28T08:59:52Z');
const daily = url => ({ type:'news', source:'SuperTechFans HackerNews', title:'AI report',
  description:'An aggregated account of the original story', published_date:'Mon, 28 Dec 2026 07:10:10 +0800', url });
const page = html => new Response(html, {headers: {'content-type':'text/html'}});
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
