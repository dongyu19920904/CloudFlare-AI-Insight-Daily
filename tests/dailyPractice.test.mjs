import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {finishKnowledge} from '../src/dailyPractice.js';
import {readerAngle} from '../src/dailyGenerationPromptInput.js';

const day='2026-12-29', now=Date.parse(day+'T09:04:00+08:00');
const url='https://mp.weixin.qq.com/s?__biz=example==&mid=22&idx=1&sn='+'a'.repeat(32);
function article(age=15) {
  const date=new Date(now-age*36e5).toISOString();
  const stamp=new Date(Date.parse(date)+28800000).toISOString().slice(0,16).replace('T',' ');
  const description='原创 示例 '+stamp+' 上海 模型变笨了吗？'+'固定同一个输入，核对输出的差异。'.repeat(58)+' 跳转微信打开';
  return {url,published_date:date,title:'模型变笨了吗？如何判断',description,
    details:{content_html:description+'<a href="'+encodeURIComponent(url)+'">跳转微信打开</a>'}};
}
const md='## 今日焦点 TOP 10\n\n### 1. 今天的新设备\n\n[阅读](https://example.org/test)\n\n## AI 趣闻\n\n笑点\n\n## 相关问题\n\n原有问答';
const run=(news,body=md,history=[],validate=()=>({ok:true}))=>finishKnowledge(body,{skipped:['missing']},day,news,history,validate,now);
test('a dated reader exercise remains distinct from the original article and survives missing ranking',async ()=>{
  const r=await run([article()]);
  assert.equal(r.kind,'reading');
  assert.match(r.markdown,/编辑练习/);
  assert.match(r.markdown,/130 元/);
  assert.ok(r.markdown.includes(']('+url+') · 2026-12-28'));
  assert.equal(r.markdown.replace(/## \*\*知识干货\*\*[\s\S]*?(?=## AI 趣闻)/,''),md);
  assert.equal((await run([article()],r.markdown)).markdown,r.markdown);
  assert.equal((await run([article()],md,[{practice:r.selected}])).markdown,md);
  assert.equal((await run([article()],md,[{url}])).markdown,md);
  assert.equal((await run([article()],md,[],()=>({ok:false}))).markdown,md);
  assert.equal((await run([article()],md,[],()=>{throw Error('validator')})).markdown,md);
});
test('strict 24h boundary; no stale, undated, mismatched, spoofed, promotional or partial reading',async()=>{
  assert.ok((await run([article(23.98)])).selected);
  for(const r of [article(24),article(-1),{...article(),published_date:article(1).published_date},
    {...article(),details:{}},{...article(),url:url.replace('qq.com','qq.com.evil')},
    {...article(),description:article().description.replace('上海','加群')},
    {...article(),description:article().description.slice(0,-12)},
    {...article(),details:article(3).details},{...article(),url:url.replace('22','23')},
    {...article(),title:'无关长文'}]){
    assert.equal((await run([r])).markdown,md);
  }
});
test('a companion exercise must match both cited story and source text; no twice-cited news or timer/FAQ change',async()=>{
  const body=md.replace('今天的新设备','智能体记忆怎么选');
  const r={url:'https://example.org/test',description:'记忆管理要保留有效的内容。'.repeat(15),published_date:article().published_date};
  const chosen=await run([r],body);
  assert.equal(chosen.kind,'companion');
  assert.equal(chosen.markdown.split(r.url).length,2);
  assert.match(chosen.markdown,/见今日焦点第 1 条/);
  assert.equal((await run([r],md)).markdown,md);
  assert.equal((await run([{...r,description:'完全无关的内容。'.repeat(20)}],body)).markdown,body);
  assert.equal((await run([{...r,published_date:article(24).published_date}],body)).markdown,body);
  assert.equal((await run([r],body,[{practice:chosen.selected}])).markdown,body);
});
test('use the real article not a media URL or a disclaimer to choose an angle',()=>{
  const angle=text=>readerAngle('News Title: 新闻\nUrl: https://example.org/穿帮镜头\nContent Summary: '+text);
  assert.match(angle('The movie has an AI error in a montage sequence.'),/画面|可见/);
  assert.match(angle('内测持续三个月后，我们决定暂停这个项目，转向插件。'),/收手/);
  assert.match(angle('这次访谈整理采用章节直达，播客由两位嘉宾轮流担任主持。'),/目录不能当结论/);
  assert.match(angle('用漫画翻译和双语字幕对比阅读，部分功能另行付费。'),/免费范围/);
  assert.match(angle('草案已提请审议，起草机构说明了拟调整的几项内容。'),/生效/);
  assert.doesNotMatch(angle('普通新闻没有提到这个电影镜头。这里只是转载。'),/揭晓/);
});
test('creator credits are not a video production technique; match the problem not AI 视频',async()=>{
  const body=md.replace('今天的新设备','AI 视频创作者收入来自平台额度而非商业客户');
  const r={url:'https://example.org/test',description:'AI 视频访谈：商业客户和平台额度分别给创作团队带来什么？'.repeat(5),published_date:article().published_date};
  const out=await run([r],body);
  assert.match(out.markdown,/净现金流入 240 元/);
  assert.doesNotMatch(out.markdown,/分镜/);
});
test('the retired exercise is not fetched, loaded or added on any daily route',()=>{
  const entry=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
  const schedule=readFileSync(new URL('../src/handlers/scheduled.js',import.meta.url),'utf8');
  assert.doesNotMatch(entry+schedule,/cloudKnowledge|dailyKnowledge|dailyPractice|prefetchCloudKnowledge|loadKnowledgePacket|finishKnowledge|withReviewedKnowledge/);
  const src=schedule.split('export async function handleScheduledDaily(')[1].split('async function publishValidatedDaily(')[0];
  assert.match(src,/await generateDailyMarkdown\(/);
  assert.match(src,/scopeDailyClaims\(/);
  assert.doesNotMatch(src,/dailyMediaBudget > debugInfo.dailySourceMediaRequests/);
});
