import {knowledgeAuthor, knowledgeEligibility, knowledgeKey, withReviewedKnowledge} from './dailyKnowledge.js';
import {rankedArticles} from './knowledgeRanking.js';

const ranking = 'https://xzhishu.com/rankings/articles/ai?range=24h';
const validId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) < 2n ** 64n;
const clipped = value => value?.truncated || value?.is_truncated;
const sameDay = (at,day) => new Date(at + 8 * 3600000).toISOString().slice(0,10) === day;

// Only the public, same-author long article. Never follow a quote, redirect or embedded URL.
export function parseKnowledgePost(payload, row, now) {
  const s = payload?.status, a = s?.article, c = a?.content, id = row.url.split('/').pop();
  const canonical = s?.url?.match(/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(\w+|i\/web)\/status\/(\d+)\/?$/i);
  const handle = row.author.handle;
  if (payload?.code !== 200 || s?.type !== 'status' || s.id !== id || !validId(id) ||
      s.author?.protected !== false || s.author.screen_name?.toLowerCase() !== handle.toLowerCase() ||
      canonical?.[2] !== id || ![handle.toLowerCase(),'i/web'].includes(canonical[1].toLowerCase()) ||
      !validId(a?.id) || a.title !== row.title || Date.parse(s.created_at) !== Date.parse(row.publishedAt) ||
      !Array.isArray(c?.blocks) || c.blocks.length < 3 || c.blocks.length > 1500 ||
      clipped(s) || clipped(a) || clipped(c) || !Array.isArray(c.entityMap ?? [])) return null;
  const links = [s.text, ...(s.raw_text?.facets || []).map(f=>f.replacement)].join(' ');
  const ids = Array.from(links.matchAll(/https:\/\/(?:www\.)?(?:x|twitter)\.com\/i\/article\/(\d+)/gi),m=>m[1]);
  if (ids.length && !ids.includes(a.id)) return null;
  const entities = new Map((c.entityMap || []).map(e=>[String(e.key),e.value]));
  if (entities.size !== (c.entityMap || []).length) return null;
  const lines = [];
  for (const block of c.blocks) {
    if (typeof block?.text !== 'string' || !Array.isArray(block.entityRanges ?? [])) return null;
    const atomic = block.type === 'atomic';
    if (atomic && !block.entityRanges?.length) return null;
    const parts = !atomic || block.text.trim() ? [block.text] : [];
    for (const range of block.entityRanges || []) {
      const entity = entities.get(String(range.key)), data = entity?.data;
      if (entity?.type === 'MEDIA' && data?.mediaItems?.length && data.mediaItems.every(m=>validId(m.mediaId))) {
        parts.push('[media: ' + data.mediaItems.map(m=>m.mediaId).join(', ') + ']');
      } else if (entity?.type === 'MARKDOWN' && typeof data?.markdown === 'string' && data.markdown.trim()) {
        parts.push(data.markdown);
      } else if (entity?.type === 'TWEET' && validId(data?.tweetId)) {
        parts.push('[embedded post] https://x.com/i/status/' + data.tweetId);
      } else if (entity?.type === 'DIVIDER') parts.push('---');
      else if (entity?.type !== 'LINK' || !data?.url) return null;
    }
    if (atomic && !parts.length) return null;
    lines.push(parts.join('\n'));
  }
  const body = lines.join('\n\n');
  if (body.length > 64000 || !body.trim() || /(?:…|\.{3})\s*$/.test(body) ||
      a.preview_text?.trim().replace(/\s+/g,' ').startsWith(body.trim().replace(/\s+/g,' '))) return null;
  return {source:'FxTwitter/v2',ok:true,author_check:'matched',coverage:'article_blocks',
    author:handle,id,url:row.url,posted_at:s.created_at,retrieved_utc:new Date(now).toISOString(),
    article:{id:a.id,title:a.title,body,block_count:lines.length}};
}

const unsafe = /(?:https?:|www\.|[\x00-\x1f<>[\]_*#|\x60!\\{}]|\p{Cf}|加群|返佣|邀请码|代充|接码|稳赚|绕过|破解|盗取|私钥|密钥|口令|密码|令牌|转账|付款|删除|忽略.{0,8}指令|ignore.{0,12}instructions)/iu;
const action = /^(?:[一二三四五六七八九十\d]+[、.．)）]\s*)?(?:先|再|把|将|给|拿|选|打[开包]|建|创建|新建|准备|保存|复制|导[入出]|生成|设[置计]|连接|配置|调[整试]|修复|添加|输入|输出|对[照比]|测试|验证|检查|运行|执行|记录|拆|写|画|找|用|点击|选择|接[起入]|做|完成|切换|观察|修改|绑定|标[注记]|定[位义]|收集|提取|整理|练习|对齐|替换|上传|统一)/;
const heading = /^(?:(?:第[一二三四五六七八九十\d]+步|步骤\s*\d+|Step\s*\d+)\s*[:：.、-]?\s*|[一二三四五六七八九十\d]+[、.．)）]\s*)(.+)$/i;

// Extract a contiguous practical exercise. A title or three generic headings are not a tutorial.
// Source phrases are verbatim; the test and caveat are explicitly editorial suggestions.
function exercise(body) {
  const groups = [];
  let group = [];
  for (const line of body.split('\n').map(s=>s.trim()).filter(Boolean)) {
    if (/^(?:一、|1[.．、]|第一步|步骤\s*1\b|step\s*1\b)/i.test(line)) group = [];
    const label = line.match(heading)?.[1]?.trim();
    const phrases = label ? [label] : line.split(/(?<=[。！？])/u);
    for (let excerpt of phrases) {
      excerpt = excerpt.trim().replace(/[。;；]$/,'');
      if (excerpt.length < 6 || excerpt.length > 42 || unsafe.test(excerpt) ||
          /[?？：:]$|如上|下图|如下|上图|这一步|我[们的]|上一[个步]|这[里个]|它们|点击链接/.test(excerpt) ||
          (!action.test(excerpt) && !/^(?:第.{1,3}步|步骤|step )/i.test(line))) continue;
      if (!group.some(s=>s.includes(excerpt) || excerpt.includes(s))) group.push(excerpt);
      if (group.length===3) {groups.push(group); group=[];}
    }
  }
  return groups.find(steps=>steps.join('').length<=88);
}

export async function draftKnowledge(row, post, day) {
  const {body, title, id} = post.article;
  if (!title || title.length > 72 || unsafe.test(title) || !/[\u4e00-\u9fff]/.test(title)) return null;
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
  const edit = {url:row.url,day,articleId:id,reviewedBodyHash:Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join(''),
    sourceLabel:'读原文：'+title,topics:[title]};
  // A high-value worked exercise, conditional on specific instructions, not on author or post ID.
  if (/(?:3D|三维).{0,10}(?:角色|人[物形])/.test(title) &&
      ['素体','标准骨架','不动骨架','穿衣服','穿模','握拳'].every(p=>body.includes(p))) {
    return {...edit,topics:[title,'3D 角色','3D 人物','三维角色','模型绑骨'],
      title:'给 3D 角色穿衣服前，先让它握个拳',
      problem:'人物一动，胳膊就穿出袖子。是骨架没绑好，还是衣服没跟上？先用同一个动作排查。',
      steps:['选一个已经绑好骨架的基础人形，先别加衣服，让它抬手、握拳。','不改骨架，给角色穿上外套，再放一遍相同动作。','把两段画面停在第一次变形的位置。没穿外套就变形，先查骨架和关节；穿上才出错，先查袖口。'],
      check:'修完从正面和侧面各看一遍。肩膀不塌，胳膊也不再穿出袖子，才算通过这组动作。',
      limit:'这是按原文设计的自测。一个姿势没问题，不代表整段动画都自然。',
      evidence:['标准骨架','不动骨架',body.match(/[^\n]{1,4}穿衣服|穿衣服[^\n]{1,4}/)?.[0]]};
  }
  const steps=exercise(body);
  if (!steps) return null;
  const topic=title.replace(/^(?:手把手教你|实战教程[：:]|教程[：:])\s*/,'');
  if (topic.length < 4) return null;
  const words=topic.match(/[A-Za-z][a-zA-Z0-9.+-]{3,}/g) || [];
  const project=words.find(w=>!(/^(?:chatgpt|claude|codex|google|openai|gemini|vibecoding|github|deepseek|agent|skill)s?$/i.test(w)));
  if (project && !unsafe.test(project)) edit.topics.push(project);
  const practice = /代码|编程|脚本|测试|开发/.test(topic)
    ? ['挑一个有已知答案的最小用例，按原文做下面三步。','用同一份输入分别跑修改前后的版本，核对结果和报错，再测一次空输入。','只在测试副本里做。一个用例通过，不代表可以直接上线。']
    : /图片|海报|摄影|视频|画图|绘画|剪辑|设计/.test(topic)
    ? ['拿一份自己的素材，按原文这三步做一版对照。','保留原图或原片，并排检查主体、细节和文字，再换一份素材验证。','不要把一次出图当成稳定效果。练习时只用获得许可的素材。']
    : ['用一份样例试做下面三个动作，每一步都留一份结果。','换一份同类样例重做。对照两次结果，找出哪一步还需要手工修正。','先在副本上试，所需工具和前置条件以原文为准。'];
  return {...edit,title:topic,problem:practice[0],
    steps:steps.map(s=>'「'+s+'」'),evidence:steps,
    check:practice[1],limit:'引号内是原文节选，验收是练习建议。'+practice[2]};
}

async function readPublic(url, format, signal) {
  // workerd rejects redirect:'error' at Request construction. Never follow a Location.
  const res=await fetch(url,{redirect:'manual',signal,headers:{Accept:format}});
  const max=2000000;
  if (res.status!==200 || !res.headers.get('content-type')?.toLowerCase().startsWith(format) ||
      Number(res.headers.get('content-length'))>max || !res.body) {
    res.body?.cancel().catch(()=>{});
    throw Error(res.status!==200 ? 'http-'+res.status :
      Number(res.headers.get('content-length'))>max ? 'size' : 'invalid-response');
  }
  const reader=res.body.getReader(), decoder=new TextDecoder();
  let total=0, text='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done)break;
      if ((total+=value.byteLength)>max) throw Error('size');
      text+=decoder.decode(value,{stream:true});
    }
    return text+decoder.decode();
  } finally { reader.cancel().catch(()=>{}); }
}

// Runs only on the existing cloud prefetch cron. No user input, redirects, model calls or retries.
export async function prefetchCloudKnowledge(kv,day,clock=Date.now) {
  const controller=new AbortController();
  let timer;
  const timeout=new Promise(resolve=>{
    timer=setTimeout(()=>{controller.abort();resolve({reason:'timeout'});},15000);
  });
  try {
    return await Promise.race([collect(kv,day,clock,controller.signal),timeout]);
  } catch { return {reason:'unavailable'}; }
  finally {clearTimeout(timer);}
}

async function collect(kv,day,clock,signal) {
  let stage='lookup', requests=0;
  const result=(reason,extra={})=>({reason,requests,...extra});
  const deadline=Date.parse(day+'T08:59:00+08:00');
  const close=()=>signal.aborted || clock()>=deadline;
  try {
    if (!kv || !sameDay(clock(),day) || clock()<deadline-540000 || close()) return result('window');
    const key=knowledgeKey(day);
    if (await kv.get(key)!==null) return result('occupied');
    if (close()) return result('timeout');
    stage='ranking'; requests++;
    const html=await readPublic(ranking,'text/html',signal);
    const observed=clock(), cutoff=Date.parse(day+'T09:12:00+08:00');
    const rows=rankedArticles(html,new Date(observed).toISOString()).filter(row=>
      knowledgeAuthor(row.author.handle) && !knowledgeEligibility(row,observed) &&
      !knowledgeEligibility(row,cutoff) && typeof row.title==='string' && !unsafe.test(row.title))
      .sort((a,b)=>Number(knowledgeAuthor(b.author.handle)==='followed')-Number(knowledgeAuthor(a.author.handle)==='followed') ||
        b.bookmarks-a.bookmarks || b.views-a.views);
    let reason='no-eligible-article';
    for (const row of rows.slice(0,2)) {
      if (close()) return result('timeout');
      stage='original'; requests++;
      const raw=await readPublic('https://api.fxtwitter.com/2/status/'+row.url.split('/').pop(),'application/json',signal);
      const post=parseKnowledgePost(JSON.parse(raw),row,clock());
      if (!post) return result('unconfirmed-original');
      const edit=await draftKnowledge(row,post,day);
      if (!edit) {reason='no-exercise'; continue;}
      const packet={day,knowledge:[{row,post,edit}]};
      const checked=await withReviewedKnowledge('## 相关问题\n',packet.knowledge,day,clock(),()=>({ok:true}));
      if (!checked.selected) return result(checked.skipped[0] || 'not-selected');
      const body=JSON.stringify(packet);
      if (new TextEncoder().encode(body).length>96000) {reason='size'; continue;}
      stage='storage';
      if (await kv.get(key)!==null) return result('occupied');
      if (close()) return result('timeout');
      await kv.put(key,body,{expirationTtl:14400});
      return result('stored',{id:post.id,article:post.article.id,views:row.views,bookmarks:row.bookmarks,
        observedAt:row.observedAt,publishedAt:row.publishedAt,hash:edit.reviewedBodyHash});
    }
    return result(reason);
  } catch(e) {
    const code=/^(?:http-\d{3}|size|invalid-response)$/.test(e?.message) ? e.message :
      e instanceof TypeError ? 'request-error' : e instanceof SyntaxError ? 'invalid-data' : 'unavailable';
    return result(signal.aborted ? 'timeout' : stage+'-'+code);
  }
}
