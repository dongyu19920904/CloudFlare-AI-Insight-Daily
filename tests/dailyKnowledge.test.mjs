import { deliver } from '../scripts/submit-daily-knowledge.mjs';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discover, prepare, mergeAuthorPack } from '../scripts/prepare-daily-knowledge.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readDailyKnowledge, knowledgeAuthor, knowledgeEligibility, withReviewedKnowledge } from '../src/dailyKnowledge.js';
import { rankedArticles } from '../scripts/preview-daily-knowledge.mjs';

const day = '2026-12-23';
const at = Date.parse('2026-12-23T01:00:00Z');
const publishedAt = '2026-12-22T06:00:42Z';
const observedAt = '2026-12-23T00:51:00Z';
const id = String((BigInt(Date.parse(publishedAt)) - 1288834974657n) << 22n);
const url = 'https://x.com/lxfater/status/' + id;
const row = {
  author:{handle:'lxfater',category:'ai'}, url, title:'示例教程', publishedAt, observedAt,
  source:'https://xzhishu.com/rankings/articles/ai?range=24h', views:15000, bookmarks:200, rank:1,
};
const demo = 'https://lxfater.github.io/example/';
const body = '基础人形、骨骼绑定、衣服权重。'.repeat(70) + '\n' + demo;
const post = {
  url, author:'lxfater', id, ok:true, author_check:'matched', source:'FxTwitter/v2',
  posted_at:publishedAt, retrieved_utc:observedAt, coverage:'article_blocks',
  article:{title:row.title, id:'1234567890123456789',block_count:70,body},
};
const edit = {
  day, url, articleId:post.article.id, reviewedBodyHash:createHash('sha256').update(body).digest('hex'),
  evidence:['基础人形','骨骼绑定','衣服权重'], title:'动作对不对？', problem:'先验动作。',
  steps:['画人形','绑骨架','穿衣服'], check:'看手臂', limit:'先试后用', sourceLabel:'动作教程',
  topics:['3D 人物'], demo:{url:demo,note:'演示说明'},
};
const entry = {row,post,edit};
const base = '## **今日焦点 TOP 10**\n\n主刊内容\n\n## **AI 趣闻**\n\n笑点\n\n## **相关问题**\n\n答案\n';
const run = (entries, text = base, check = () => ({ok:true}), cutoff = at) =>
  withReviewedKnowledge(text, entries, day, cutoff, check);

test('24h window is anchored to the original status, not the collection time', () => {
  const boundary = Date.parse(publishedAt) + 86400000;
  assert.equal(knowledgeEligibility(row, boundary - 1), '');
  assert.equal(knowledgeEligibility(row, boundary), 'window');
  assert.equal(knowledgeEligibility(row, Date.parse(publishedAt) - 1), 'window');
  assert.equal(knowledgeEligibility({...row,publishedAt:observedAt}, at), 'time');
  assert.equal(knowledgeEligibility({...row,observedAt:'2026-12-23T01:00:01Z'}, at), 'observation');
  assert.equal(knowledgeAuthor('LxFater'),'public');
  assert.equal(knowledgeAuthor('unknown_author'),null);
});

test('one reviewed section before fun; running on the result is idempotent', async () => {
  const result = await run([entry,entry]);
  assert.equal(result.selected,id);
  assert.equal(result.markdown.split('## **知识干货**').length,2);
  assert.ok(result.markdown.includes(demo) && result.markdown.includes(url));
  assert.ok(result.markdown.indexOf('知识干货') < result.markdown.indexOf('AI 趣闻'));
  assert.equal((await run([entry],result.markdown)).markdown,result.markdown);
  for (const duplicate of ['3D人物','https://twitter.com/LXFATER/status/99',post.article.id]) {
    const text = duplicate + '\n' + base;
    assert.equal((await run([entry],text)).markdown,text);
  }
});

test('missing, stale, or mismatched evidence never changes the base', async () => {
  for (const change of [
    {row:{bookmarks:undefined}}, {row:{views:9999}}, {row:{bookmarks:99}}, {row:{source:'other'}},
    {post:{author:'other'}}, {post:{posted_at:observedAt}}, {post:{coverage:'excerpt'}},
    {post:{retrieved_utc:'2026-12-23T01:02:00Z'}}, {post:{article:{...post.article,body:body+'x'}}},
    {post:{article:{...post.article,body:'摘要'}}}, {edit:{day:'2026-12-22'}},
    {edit:{evidence:['没有原文依据']}}, {edit:{demo:{url:demo+'other/',note:'演示'}}},
    {edit:{steps:['一步']}}, {edit:{title:'[bad](https://invalid.example)'}},
  ]) {
    const bad = {row:{...row,...change.row},post:{...post,...change.post},edit:{...edit,...change.edit}};
    assert.equal((await run([bad])).markdown,base,JSON.stringify(change));
  }
  for (const data of [[], null, [null], [{}]]) assert.equal((await run(data)).markdown,base);
  for (const check of [()=>({ok:false}),()=>{throw Error('invalid');}])
    assert.equal((await run([entry],base,check)).markdown,base);
  assert.equal((await run([entry],base,undefined,Date.parse(publishedAt)+86400000)).markdown,base);
});

test('public ranking requires matching index and article data; page scripts are never executed', () => {
  const index = '<script type="application/ld+json">' + JSON.stringify({'@type':'ItemList',
    itemListElement:[{url,position:1,name:row.title}]}) + '</script>';
  const stream = x => '<script>self.__next_f.push(' +
    JSON.stringify([1,'a:'+JSON.stringify([0,0,0,{article:x}])+'\n']) + ')</script>';
  assert.deepEqual(rankedArticles(index + stream(row),observedAt),[row]);
  assert.deepEqual(rankedArticles(index + stream({...row,title:'不同文章'}),observedAt),[]);
  assert.deepEqual(rankedArticles(stream(row),observedAt),[]);
  assert.deepEqual(rankedArticles(index + '<script>throw Error()</script>',observedAt),[]);
});

test('daily discovery uses one public request and separates prospects; a changed page creates no file', async t => {
  const dir = mkdtempSync(join(tmpdir(),'daily-knowledge-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'sample.html');
  const index = '<script type="application/ld+json">' + JSON.stringify({'@type':'ItemList',
    itemListElement:[{url,position:1,name:row.title}]}) + '</script>';
  const html = index + '<script>self.__next_f.push(' +
    JSON.stringify([1,'a:'+JSON.stringify([0,0,0,{article:row}])+'\n']) + ')</script>';
  t.mock.method(Date,'now',()=>at);
  let calls = 0;
  const response = value => new Response(value,{headers:{'content-type':'text/html'}});
  const out = await discover(file, async (href, opts) => {
    assert.equal(href,row.source);
    assert.equal(opts.redirect,'error');
    calls++;
    return response(html);
  });
  assert.equal(calls,1);
  assert.equal(out.public[0].url,url);
  assert.equal(out.followed.length,0);
  await assert.rejects(discover(file, async () => response(html)),/EEXIST/);
  await assert.rejects(discover(join(dir,'bad.html'), async () => response('')),/Empty/);
  assert.equal(existsSync(join(dir,'bad.html')),false);

  const review = join(dir,'sample.json');
  writeFileSync(review, JSON.stringify(edit));
  writeFileSync(join(dir,'knowledge-' + id + '.json'),JSON.stringify(post));
  const cutoff = new Date(at).toISOString();
  utimesSync(file, new Date(at), new Date(at));
  const pack = await prepare(file,cutoff,[review,review]);
  assert.equal(pack.knowledge.length,1);
  assert.equal((await run(pack.knowledge)).selected,id);
  assert.equal((await prepare(file,observedAt,[review])).knowledge.length,0);
});

test('local handoff preserves regular authors and never overwrites a different draft', () => {
  const cached = {items:[{handle:'test'}],errors:['unavailable']};
  assert.equal(mergeAuthorPack(cached,{knowledge:[]},day),cached);
  const packet = {knowledge:[entry]};
  const merged = mergeAuthorPack(cached,packet,day);
  assert.deepEqual(merged,{...cached,...packet});
  assert.equal(cached.knowledge,undefined);
  assert.equal(mergeAuthorPack(merged,packet,day),merged);
  assert.throws(()=>mergeAuthorPack(merged,{knowledge:[entry,entry]},day),/reconcile/);
  assert.throws(()=>mergeAuthorPack(cached,packet,'2026-12-22'),/issue/);
  assert.throws(()=>mergeAuthorPack({},packet,day),/author data/);
});

const deadline = Date.parse('2026-12-23T08:45:00+08:00');
const seen = '2026-12-23T08:19:00+08:00';
const reviewed = {row:{...row,observedAt:seen},post:{...post,retrieved_utc:seen},edit};

test('one editor packet reaches only the isolated issue key; same release or conflict never overwrites', async () => {
  const values = new Map([[day+'-daily-authors','regular']]);
  const actions = [];
  const writer = {
    day, knowledge:[reviewed], clock:()=>deadline-1,
    read:async key=>values.get(key)??null,
    put:async (key,value)=>{actions.push(key);values.set(key,value);},
    journal:kind=>actions.push(kind),
  };
  const result = await deliver(writer);
  assert.equal(result.status,'confirmed');
  const key=day+'-daily-knowledge';
  assert.equal((await deliver(writer)).status,'already-present');
  assert.equal(values.get(day+'-daily-authors'),'regular');
  const reads=[];
  const storage={get:async k=>{reads.push(k);return values.get(k);}};
  const valid=()=>({ok:true});
  const real=Date.now;
  try {
    Date.now=()=>at;
    const first=await readDailyKnowledge(base,storage,day,at,valid);
    assert.equal(first.selected,id);
    assert.equal((await readDailyKnowledge(first.markdown,storage,day,at,valid)).markdown,first.markdown);
    assert.equal((await readDailyKnowledge(base,storage,day,at-240000,valid)).markdown,base);
    assert.deepEqual(reads,[key,key]);
  } finally { Date.now=real; }
  values.set(key,'other packet');
  await assert.rejects(deliver(writer),/Occupied/);
  assert.deepEqual(actions,['intent',key,'confirmed']);
});

test('editor timeout or uncertain result cannot cause a second write',async()=>{
  const written = new Set();
  let writes=0;
  const writer={day,knowledge:[reviewed],clock:()=>deadline-1000,
    read:async()=>null, put:async()=>{writes++},
    journal:kind=>{if(written.has(kind))throw Error('occupied'); written.add(kind);}};
  const attempts=await Promise.allSettled([deliver(writer),deliver(writer)]);
  assert.deepEqual(attempts.map(v=>v.status),['rejected','rejected']);
  assert.equal(writes,1);
  assert.ok(attempts.some(v=>v.reason.message.includes('Receipt pending')));
  await assert.rejects(deliver({...writer,clock:()=>deadline}),/window/);
  await assert.rejects(deliver({...writer,clock:()=>deadline-1800001}),/window/);
  await assert.rejects(deliver({...writer,knowledge:[entry]}),/evidence/);
  await assert.rejects(deliver({...writer,read:async()=>{throw Error('read failed')}}),/read failed/);
  assert.equal(writes,1);
});

test('a slow, corrupt, mismatched or unavailable optional cache leaves the edition intact',async()=>{
  for(const get of [
    async()=>'{', async()=>null, async()=>{throw Error('offline')},
    async()=>JSON.stringify({day:'2026-12-22',knowledge:[entry]}),
    async()=>new Promise(()=>{}),
  ]) {
    const result=await readDailyKnowledge(base,{get},day,Date.now(),()=>({ok:true}));
    assert.equal(result.markdown,base);
    assert.equal(result.selected,null);
    assert.equal(result.skipped.length,1);
  }
});

test('ranking failure records HTTP status and does not retry',async()=>{
  let calls=0;
  await assert.rejects(discover('unused',async()=>{calls++;return new Response('',{status:429});}),/HTTP 429/);
  assert.equal(calls,1);
});
