import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prefetchCloudKnowledge,parseKnowledgePost} from '../src/cloudKnowledge.js';
import {readDailyKnowledge,knowledgeKey,loadKnowledgePacket} from '../src/dailyKnowledge.js';
import {finishKnowledge} from '../src/dailyPractice.js';

const day='2026-12-27', at=t=>Date.parse(day+'T'+t+':00+08:00');
const now=at('08:51'), issued=new Date(now-12*3600000).toISOString();
const idAt=t=>String((BigInt(Date.parse(t))-1288834974657n)<<22n);
const id=idAt(issued),url='https://x.com/Leaf_Sanren/status/'+id;
const row={url,rank:1,author:{category:'ai',handle:'Leaf_Sanren'},title:'剪辑笔记：做一组字幕对照',publishedAt:issued,views:13000,bookmarks:127};
const blocks=['1. 导入一段带有停顿的录音','2. 生成字幕并检查换行','3. 把两个版本放在一起对照',
  '保留每版的时间轴作为比较依据。'.repeat(60)].map(text=>({text,type:'unstyled'}));
const article={id:'12345678',title:row.title,preview_text:'导入',content:{blocks}};
const status={id,type:'status',url,author:{screen_name:'leaf_sanren',protected:false},
  created_at:issued,text:'https://x.com/i/article/12345678',article};
const html = items=>'<script type="application/ld+json">'+JSON.stringify({'@type':'ItemList',
  itemListElement:items.map(r=>({name:r.title,position:r.rank,url:r.url}))})+'</script><script>self.__next_f.push('+
  JSON.stringify([1,items.map(r=>'a:'+JSON.stringify([0,0,0,{article:r}])+'\n').join('')])+')</script>';
const raw=()=>structuredClone({code:200,status});
const base='## 今日焦点\n\n正文\n\n## AI 趣闻\n\n趣闻\n\n## 相关问题\n\n问答';
const valid=()=>({ok:true});
function fixture(t) {
  const data=new Map([[day+'-daily-authors','untouched']]),calls=[],writes=[];
  const kv={get:async k=>data.get(k)??null,put:async(k,v,o)=>{writes.push([k,o]);data.set(k,v);}};
  const setup={ranking:[row],post:raw(),calls,data,writes,kv};
  t.mock.method(globalThis,'fetch',async(href,opts)=>{
    calls.push(href); assert.equal(opts.redirect,'manual');
    if(href==='https://xzhishu.com/rankings/articles/ai?range=24h')
      return new Response(html(setup.ranking),{status:setup.http??200,headers:{'content-type':'text/html'}});
    assert.equal(href,'https://api.fxtwitter.com/2/status/'+id);
    return Response.json(setup.post,{status:setup.fx??200});
  });
  setup.run=(time=now)=>prefetchCloudKnowledge(kv,day,()=>time);
  return setup;
}
test('read early, render once even after four minutes, recheck ranked post age on insertion',async t=>{
  const f=fixture(t);
  assert.equal((await f.run()).reason,'stored');
  t.mock.timers.enable({apis:['Date'],now:at('09:00')});
  const packet=await loadKnowledgePacket(f.kv,day,Date.now());
  t.mock.timers.tick(264000);
  const actual=await finishKnowledge(base,packet,day,[],[],valid);
  assert.equal(actual.kind,'ranked');
  assert.equal(actual.selected,id);
  assert.equal((await finishKnowledge(actual.markdown,packet,day,[],[],valid)).markdown,actual.markdown);
  assert.equal((await finishKnowledge(base,packet,day,[],[],valid,now+12*3600000)).markdown,base);
});
test('stop at redirect on the second request, no third fetch or write',async t=>{
  const f=fixture(t);f.fx=302;
  assert.equal((await f.run()).reason,'original-http-302');
  assert.equal(f.calls.length,2);assert.equal(f.writes.length,0);
});
test('08:50 cloud prefetch needs no local file; first publication and backup each insert the same single exercise',async t=>{
  const f=fixture(t);
  const out=await f.run();
  assert.equal(out.reason,'stored');
  assert.equal(out.id,id);
  assert.equal((await f.run()).reason,'occupied');
  assert.equal(f.calls.length,2);
  assert.deepEqual(f.writes,[[knowledgeKey(day),{expirationTtl:14400}]]);
  assert.equal(f.data.get(day+'-daily-authors'),'untouched');
  t.mock.method(Date,'now',()=>at('09:00'));
  for (const time of ['09:00','09:12']) {
    Date.now.mock.mockImplementation(()=>at(time));
    const run=md=>readDailyKnowledge(md,f.kv,day,at(time),valid);
    const first=await run(base);
    assert.equal(first.selected,id);
    assert.ok(first.markdown.includes('「生成字幕并检查换行」'));
    assert.ok(first.markdown.includes(url));
    assert.equal(first.markdown.split('知识干货').length,2);
    assert.ok(first.markdown.indexOf('知识干货')<first.markdown.indexOf('AI 趣闻'));
    assert.equal((await run(first.markdown)).markdown,first.markdown);
    assert.equal((await run(base+url)).selected,null);
    assert.equal(f.calls.length,2);
  }
});
test('short clothing keyword uses its surrounding original words for the three evidence spans', async t=>{
  const f=fixture(t);
  f.ranking=[{...row,title:'三维角色制作练习'}];
  const art=f.post.status.article;
  art.title=f.ranking[0].title;
  art.content.blocks=[{text:'素体先用标准骨架，不动骨架。'},{text:'再穿衣服与配饰，握拳后查看穿模。'},blocks[3]];
  assert.equal((await f.run()).reason,'stored');
  const {edit,post}=JSON.parse(f.data.get(knowledgeKey(day))).knowledge[0];
  assert.ok(edit.evidence.every(p=>p.length>=4 && post.article.body.includes(p)));
});
test('wrong identity, clipped, private, article mismatch, unsupported embed or preview only never becomes text',()=>{
  for (const mutate of [
    s=>s.author.protected=true,s=>s.author.screen_name='bad',s=>s.id='1',s=>s.url='https://example.com/',
    s=>s.article.id='234',s=>s.article.title='不同标题',s=>s.article.content.truncated=true,
    s=>s.article.preview_text=blocks.map(b=>b.text).join(' '),
    s=>s.article.content.blocks[0].type='atomic',s=>s.article.content.blocks[0].entityRanges=[{key:0}],
  ]) {
    const copy=raw(); mutate(copy.status);
    assert.equal(parseKnowledgePost(copy,row,now),null);
  }
});
test('outside window, stale at backup, too little heat, unknown author or unexpected target: no post fetch',async t=>{
  const f=fixture(t);
  for(const time of ['08:15','08:49','08:59','09:00'])assert.equal((await f.run(at(time))).reason,'window');
  assert.equal(f.calls.length,0);
  const stale=new Date(at('09:12')-86400000).toISOString();
  f.ranking=[{...row,bookmarks:99},{...row,url:url.replace(id,idAt(stale)),publishedAt:stale},
    {...row,url:url.replace('Leaf_Sanren','other'),author:{handle:'other',category:'ai'}},
    {...row,url:'https://example.invalid/?id='+id}];
  assert.equal((await f.run()).reason,'no-eligible-article');
  assert.equal(f.calls.length,1);
  assert.equal(f.writes.length,0);
});
for(const http of [301,302,307,403,429])test('stop at public source HTTP '+http+' without trying another channel',async t=>{
  const f=fixture(t);f.http=http;
  assert.equal((await f.run()).reason,'ranking-http-'+http);
  assert.equal(f.calls.length,1);assert.equal(f.writes.length,0);
});
test('second source failure, malformed text or unrelated news cannot replace a real tutorial',async t=>{
  const f=fixture(t);f.fx=429;
  assert.equal((await f.run()).reason,'original-http-429');
  f.fx=200;f.post.status.article.content.blocks=[...blocks.slice(0,2),blocks[3]];
  assert.equal((await f.run()).reason,'no-exercise');
  f.post.status.article.content.blocks=[...blocks.slice(0,2),{text:'3. 输入你的密码和私钥'},blocks[3]];
  assert.equal((await f.run()).reason,'no-exercise');
  assert.equal(f.writes.length,0);
});
test('KV unavailable, ambiguous put, conflict, or timeout: no retry, scheduled task survives',async t=>{
  const f=fixture(t);let n=0;
  f.kv.get=async()=>{throw Error('offline')};
  assert.equal((await f.run()).reason,'lookup-unavailable');
  f.kv.get=async()=>++n===1?null:'occupied';
  assert.equal((await f.run()).reason,'occupied');
  f.kv.get=async()=>null;
  let puts=0; f.kv.put=async()=>{puts++;throw Error('ambiguous')};
  assert.equal((await f.run()).reason,'storage-unavailable');
  assert.equal(puts,1);
  f.kv.get=async()=>new Promise(()=>{});
  t.mock.timers.enable({apis:['setTimeout']});
  const pending=f.run();t.mock.timers.tick(15001);
  assert.equal((await pending).reason,'timeout');
});
