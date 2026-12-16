import { getDailyPromptItemEventKey } from '../src/dailyGenerationPromptInput.js';
import { extractDailyMarkdownLinks } from '../src/dailyMarkdownItems.js';
import { normalizeReplayUrl } from '../src/dailyPromptSelection.js';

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
