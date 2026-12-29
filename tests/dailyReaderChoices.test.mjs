import test from 'node:test';
import assert from 'node:assert/strict';
import { isMajorDailyProductUpdate, hasReaderDemo, focusDailyDigestItem } from '../src/dailyEditorialSignals.js';
import { buildDailyPromptSelection } from '../src/dailyPromptSelection.js';
import { getDailyPromptPlan, readerAngle } from '../src/dailyGenerationPromptInput.js';
import { scopeDailyClaims } from '../src/dailyDraftEvidence.js';
import { extractFeedItems } from '../src/dataSources/rss-news.js';
import { readerUpdates, fetchDailyAuthors } from '../src/dailyAuthorFeeds.js';
import { mergeProductNews } from '../src/dailyProductSignals.js';
import { enrichDailySourceMedia } from '../src/dailySourceMedia.js';

const now = Date.parse('2026-12-29T01:00:12Z');
const item = (title, description, url, age=1) => ({type:'news',title,description,url,source:'来源',
  published_date:new Date(now-age*3600000).toISOString(),details:{}});
const select = news => buildDailyPromptSelection({news},{},{now});
const top = news => {
  const s = select(news);
  return getDailyPromptPlan(s.selectedContentItems, s.dailyFunContentItems).topCandidateItems;
};

test('a roadmap joke, a naked share and reaction counters do not win launch slots', () => {
  const joke=item('🔁 预测一下接下来 Grok 4.8 的更新路线图：','下周为了对标 Gemini，我们决定继续训练，明年预计发布测试版。','https://t.me/channel/93');
  const trueNews=item('Gemini 发布编辑模式','Gemini 团队现已开放新的编辑工具，用户可以对比编辑前后的内容。','https://blog.google/products/gemini/edit');
  assert.equal(isMajorDailyProductUpdate(joke),false);
  assert.equal(isMajorDailyProductUpdate(trueNews),true);
  const reaction=item('笑死，全是百倍提示词','笑死，全是百倍提示词。 💬 32 🔄 6 ❤️ 179 👀 42337 📊 71 ⚡ Powered by xgo.ing','https://x.com/author/status/1234');
  const share=item('Agent 架构手记','这篇 Agent 存算分离架构手记讲得特别透。值得细看。','https://m.okjike.com/originalPosts/612345');
  assert.equal(top([joke,reaction,share,trueNews]).length,1);
  assert.match(top([joke,reaction,share,trueNews])[0],/blog\.google/);
});

const demo='工具今日正式上线。官方演示中，用户输入一条动作指令，在预览窗口看到新增的按钮。完整构建仍需要电脑。';
test('an aging radar recap cannot outrank a new hands-on report merely by getting a launch bonus twice',()=>{
  const recap={...item('Gemini 发布图像功能','Gemini 发布新模型，可生成一组有趣的图片。','https://the-decoder.com/post/',31),
    details:{sourceKind:'radar-media',radarScore:68}};
  const fresh=item('AI 照片处理实测','实测了这款 AI 修图工具，上传后可以查看修改前后对比图，保留原图便于验证。','https://media.example.org/guide');
  const list=select([recap,fresh]).selectedContentItems;
  assert.equal(list.length,2);
  assert.ok(list[0].includes(fresh.url));
  const digest=focusDailyDigestItem({title:'AI 日报：模型动态',details:{
    content_html:'<p><strong>1、AI 工具今日发布</strong></p><p>保留正文</p><p><strong>2、其他消息</strong></p>'}});
  assert.equal(digest.title,'AI 工具发布');
  assert.doesNotMatch(digest.description,/今日发布|其他消息/);
});
test('recent, inspectable demo with a limitation can win the same publisher; no slot guaranteed for an empty teaser',()=>{
  const change={sourceKind:'daily-product',change:'readerUpdate'};
  const control={...item('Kimi API 支持 5 档推理强度','官方推荐默认使用普通档位，复杂任务可选择更高档位。','https://www.ithome.com/1/048/778.htm',11),details:change};
  const newer={...item('工具新增预览功能',demo,'https://www.ithome.com/1/048/818.htm'),details:change};
  const list=top([control,newer]);
  assert.equal(list.length,1);
  assert.ok(list[0].includes(newer.url));
  assert.match(readerAngle(list[0]),/演示/);
  assert.equal(hasReaderDemo('官方演示中用户点击新按钮，打开预览。'),false);
  assert.ok(top([control,{...newer,description:'官方演示中用户点击新按钮，打开预览，效果见演示。'}])[0].includes(control.url));
  assert.ok(top([control,{...newer,published_date:new Date(now-25*3600000).toISOString()}])[0].includes(control.url));
});

test('an editing demonstration can be funny; a coffee ad is not the same thing',()=>{
  const title='电视剧穿帮，桌上摆了一杯咖啡';
  const clip=item(title,'演示用 AI 一句话去掉画面里的咖啡杯，运动视频还要靠逐帧追踪保证前后帧光影一致。','https://x.com/film/status/123400');
  const other=item(title,'咖啡优惠券现在可以买了，AI 也喜欢。','https://x.com/cafe/status/123401');
  const {standaloneFunStories}=select([clip,other]);
  assert.equal(standaloneFunStories.length,1);
  assert.ok(standaloneFunStories[0].includes(clip.url));
});

test('only remove redundant labels when the headline and attribution keep the scope',()=>{
  const url='https://linux.do/t/topic/12893';
  const evidence='News Title: 我的 AI 创业经历\nUrl: '+url+'\nContent Summary: 我试了三个月，后来决定暂停。';
  const md='## 今日焦点 TOP 10\n### 1. 一位创业者暂停开发\n\n**这是创始人自述，不是产品发布。** ⚙️ LINUX DO 用户 Jia [写道]('+url+')，他试了三个月。';
  const out=scopeDailyClaims(md,[evidence]);
  assert.ok(!out.includes('这是创始人'));
  assert.ok(out.includes('用户 Jia'));
  assert.equal(scopeDailyClaims(out,[evidence]),out);
  assert.match(scopeDailyClaims(md.replace('一位',''),[evidence]),/这是创始人/);
  assert.equal(scopeDailyClaims(md,[]),md);
});

test('dated publisher image is opt-in and verified; unrelated CDN, stale entries and HTML responses cannot supply it',async()=>{
  const url='https://www.androidauthority.com/example-3743120/';
  const image='https://www.androidauthority.com/wp-content/uploads/2026/12/device.jpg';
  const xml='<rss><channel><item><title>AI app adds device controls</title><link>'+url+'</link><pubDate>'+new Date(now-7200000).toUTCString()+'</pubDate><media:content url="'+image+'" medium="image"/><description><![CDATA[The AI assistant now lets users set timers from settings on their devices. The new option is available to subscribers only.]]></description></item></channel></rss>';
  assert.equal(extractFeedItems(xml)[0].cover,undefined);
  const rows=readerUpdates(xml,'mobile',now);
  assert.equal(rows[0].feedImage,image);
  assert.equal(readerUpdates(xml.replace(image,'https://www.androidauthority.com.example.org/foo.jpg'),'mobile',now)[0].feedImage,undefined);
  assert.equal(readerUpdates(xml,'mobile',now+86400000).length,0);
  const data=mergeProductNews([],{items:rows},[],[],now);
  assert.equal(data.news[0].details.feedImage,image);
  const md='## 今日焦点 TOP 10\n\n### 1. 应用控制\n\n[应用新增入口]('+url+')。';
  const run=async (ok)=>enrichDailySourceMedia(md,{news:data.news},{},{maxRequests:1,fetchImpl:async dest=>{
    assert.equal(dest,image);
    return new Response(ok?new Uint8Array([255,216,255,217]):'bad!',{headers:{'content-type':'image/jpeg'}});
  }});
  const result=await run(true);
  assert.equal(result.requestCount,1);
  assert.equal(result.insertedCount,1);
  assert.ok(result.markdown.includes(image));
  assert.equal((await run(false)).markdown,md);
});

test('feed errors expose no arbitrary message and do not prevent other sources returning',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    if (url.includes('api.github.com')) throw new Error('Too many subrequests: hidden text');
    return new Response('unavailable',{status:503});
  });
  const {items, failures}=await fetchDailyAuthors(now);
  assert.deepEqual(items,[]);
  assert.ok(failures['http-503']>0 && failures['request-budget']>0);
  assert.doesNotMatch(JSON.stringify(failures),/hidden/);
});
