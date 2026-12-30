import { getDailyPromptItemEventKey } from '../src/dailyGenerationPromptInput.js';
import { dailyInlineLinkRanges, extractDailyMarkdownLinks, extractNumberedDailyItems } from '../src/dailyMarkdownItems.js';
import { normalizeReplayUrl, isSameDailyPromptEventTitle } from '../src/dailyPromptSelection.js';

// Compare the model's actual news sections, not just the pre-generation allocation.
// Multiple citations inside one story and FAQ references aren't additional stories.
export function reviewPreviewEvents(markdown, prompts) {
  const sources = new Map();
  for (const prompt of prompts) {
    if (typeof prompt !== 'string') continue;
    for (const block of prompt.split(/^------\s*$/m)) {
      const item = block.split(/^(?:TOP 候选|去重备用|栏目新闻候选|社媒候选|开源候选|研究候选|值得关注候选) \d+:[ \t]*\r?\n/m)[1];
      const url = item?.match(/^Url: (\S+)/m)?.[1];
      if (url) sources.set(normalizeReplayUrl(url), getDailyPromptItemEventKey(item));
    }
  }
  const hits = new Map();
  let matched = 0;
  const body = markdown.split(/^##[ \t]+[^\n]*(?:相关问题|FAQ|AI\s*趣闻)/mi)[0];
  const stories = body.split(/^###[ \t]+/m).slice(1);
  for (const story of stories) {
    const urls = extractDailyMarkdownLinks(story.split(/^##[ \t]+/m)[0]).map(link => normalizeReplayUrl(link.url));
    if (urls.some(url => sources.has(url))) matched++;
    for (const key of new Set(urls.map(url => sources.get(url)).filter(Boolean))) {
      if (!hits.has(key)) hits.set(key, []);
      hits.get(key).push(story.split(/\r?\n/, 1)[0]);
    }
  }
  return { stories: stories.length, matched, recognizedEvents: hits.size,
    duplicates: [...hits].filter(([, titles]) => titles.length > 1).map(([key, titles]) => ({key, titles})) };
}

// Editorial comparison only. A new headline or mirror URL is not new evidence.
function narrative(body) {
  for (const link of dailyInlineLinkRanges(body).reverse()) {
    body = body.slice(0,link.start) + (link.image ? '' : link.title) + body.slice(link.end);
  }
  const prose = body.replace(/<[^>]+>/g,'').replace(/[\s*_]+/gu,'');
  return prose.length>=45 ? prose : '';
}
// Evidence for a redesign review only. Never gate the scheduled daily.
export function reviewDailyRevision({baseline, markdown, prompt, cutoff, edited = false}) {
  const prior = String(baseline || '').split(/^##[ \t]+[^\n]*(?:相关问题|FAQ)/mi)[0];
  const oldLinks = new Set(extractDailyMarkdownLinks(prior).map(l => normalizeReplayUrl(l.url)));
  const oldTop = extractNumberedDailyItems(prior);
  const priorBodies = new Set(oldTop.map(o=>narrative(o.body)).filter(Boolean));
  const oldStories = prior.split(/^###[ \t]+/m).slice(1).map(block => {
    const title = block.split('\n')[0].replace(/^\d+\.\s*/, '');
    return {title, key:getDailyPromptItemEventKey('Title: '+title+'\n'+block.split(/^##\s/m)[0])};
  });
  const candidates = new Map();
  for (const block of String(prompt || '').split(/^------\s*$/m)) {
    const match = block.match(/^(TOP 候选|去重备用) (\d+):[ \t]*\r?\n([\s\S]*)/m);
    if (!match) continue;
    const [, category, number, data] = match;
    const url = data.match(/^Url: (\S+)/m)?.[1];
    const published = data.match(/^Earlier post\/discussion: (\S+)/m)?.[1] ||
      data.match(/^Published: (\S+)/m)?.[1];
    if (url && !candidates.has(normalizeReplayUrl(url))) candidates.set(normalizeReplayUrl(url), {
      ...(category === 'TOP 候选' ? {slot:Number(number)} : {replacement:Number(number)}), key:getDailyPromptItemEventKey(data),
      time:/T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(published) ? Date.parse(published) : NaN
    });
  }
  const items = extractNumberedDailyItems(markdown).map(row => {
    const link = row.bodyLinks.map(l => normalizeReplayUrl(l.url)).find(key=>candidates.has(key));
    const source = candidates.get(link);
    const bodyReplay = priorBodies.has(narrative(row.body));
    const priorCitation = row.bodyLinks.some(l=>oldLinks.has(normalizeReplayUrl(l.url)));
    const possibleRepeat = bodyReplay || oldStories.some(o => (source?.key && o.key === source.key) || isSameDailyPromptEventTitle(row.title,o.title));
    const hours = (cutoff - source?.time) / 3600000;
    return {number:row.number, title:row.title, link, slot:source?.slot, replacement:source?.replacement, reused:oldLinks.has(link),
      possibleRepeat, bodyReplay, priorCitation, hours:Number.isFinite(hours) && hours>=0 ? hours : null};
  });
  const matched = new Set(items.map(i => i.link).filter(Boolean));
  const missedLeads = [...candidates].filter(([url,row])=>row.slot<=3 && !matched.has(url)).map(([url])=>url);
  const unresolved = [];
  if (edited) unresolved.push('edited-not-automatic');
  if (items.some(i=>i.bodyReplay && !i.reused)) unresolved.push('same-body-needs-new-evidence');
  if (oldTop.length!==10) unresolved.push('missing-comparable-baseline');
  if (items.length!==10 || matched.size!==10 || items.some((i,n)=>i.number!==n+1)) unresolved.push('unverified-top');
  if (items.some(i=>i.hours===null)) unresolved.push('unknown-source-time');
  if (missedLeads.length) unresolved.push('selected-leads-missing-from-body');
  if (items.length>=3 && items.slice(0,3).every(i=>i.reused || i.possibleRepeat))
    unresolved.push('lead-stories-need-new-evidence');
  if (!items.some(i=>i.link && !i.reused && !i.possibleRepeat)) unresolved.push('no-demonstrated-event-change');
  const fun = String(markdown || '').split(/^##[ \t]+[^\n]*AI\s*趣闻[^\n]*\n/m)[1]?.split(/^##[ \t]/m)[0];
  if (!fun || !extractDailyMarkdownLinks(fun).length) unresolved.push('missing-fun');
  return {status:unresolved.length?'not-proven':'editorial-review-required', unresolved, missedLeads,
    inPrior:items.filter(i=>i.reused).length, within12h:items.filter(i=>i.hours!==null && i.hours<=12).length,
    within24h:items.filter(i=>i.hours!==null && i.hours<=24).length, items};
}
