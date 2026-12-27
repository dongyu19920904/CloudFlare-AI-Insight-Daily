// Offline regression fixture for the old handoff. No production credentials, path or upload command.
import {createHash} from 'node:crypto';
import {knowledgeKey, withReviewedKnowledge} from '../src/dailyKnowledge.js';
const dayAt = now => new Date(now + 8 * 3600000).toISOString().slice(0,10);
const sha = data => createHash('sha256').update(data).digest('hex');

export function checkDeliveryTime(day, now) {
  const start = Date.parse(day + 'T08:15:00+08:00');
  if (day !== dayAt(now) || now < start || now >= start + 30 * 60000) throw Error('Outside editorial window');
}

export async function deliver({day, knowledge, read, put, journal, clock = Date.now}) {
  checkDeliveryTime(day,clock());
  if (knowledge.length !== 1) throw Error('Expected one approved original');
  const entry = knowledge[0];
  const approved = await withReviewedKnowledge('## 相关问题\n',knowledge,day,clock(),()=>({ok:true}));
  if (!approved.selected || Date.parse(entry.row.publishedAt) <= Date.parse(day+'T09:12:00+08:00')-86400000) {
    throw Error('Missing evidence or too old for both publication windows');
  }
  const key = knowledgeKey(day);
  const body = JSON.stringify({day, knowledge});
  if (Buffer.byteLength(body) > 96000) throw Error('Oversized packet');
  const receipt = {key, post:approved.selected, sha256:sha(body)};
  const current = await read(key);
  if (current === body) return {...receipt,status:'already-present'};
  if (current !== null) throw Error('Occupied key; do not replace');
  checkDeliveryTime(day,clock());
  // Exclusive file survives an interrupted request and a stale "not found" read.
  journal('intent',receipt);
  await put(key,body);
  if (await read(key) !== body) throw Error('Receipt pending. Read only; no second PUT.');
  journal('confirmed',receipt);
  return {...receipt,status:'confirmed'};
}
