import { getDailyPublisherKey } from './dailyPromptSelection.js';
import { dailySignalTime, getDailyEditorialPriority, isTitleOnlyDailyItem, isUnconfirmedDailyModelRumor } from './dailyEditorialSignals.js';
import { normalizeGithubProjectUrl } from './githubTopProjectDedupe.js';

export function capNewsItemsWithPublisherDiversity(items, maxItems, referenceTime = Date.now()) {
  if (items.length <= maxItems) return items;
  items = items.map((item) => ({ item, priority: getDailyEditorialPriority(item, referenceTime) }))
    .sort((a, b) => b.priority - a.priority).map(({ item }) => item);
  // The main editor can use only one story per publisher. Protect distinct
  // usable headlines first; repositories and bare reactions still fill gaps.
  if (maxItems >= 10 && items.some(row => row.title)) {
    const selected = new Set(), counts = new Map();
    const usable = items.filter(item => !normalizeGithubProjectUrl(item.url) &&
      /[\p{L}\p{N}]{2}/u.test(item.title || item.description || '') && !item.details?.lowEvidenceAiWorkflowPitch &&
      !isTitleOnlyDailyItem(item) && !isUnconfirmedDailyModelRumor(item));
    const fresh = usable.filter(item => {
      const age = referenceTime - dailySignalTime(item);
      return age >= 0 && age <= 24 * 3600000;
    });
    // Never displace today's usable stories solely because an older publisher is missing.
    for (const group of [fresh, usable]) for (const limit of [1, 2, Infinity]) {
      for (const item of group) {
        if (selected.has(item)) continue;
        const publisher = getDailyPublisherKey(item);
        if ((counts.get(publisher) || 0) >= limit) continue;
        selected.add(item);
        counts.set(publisher, (counts.get(publisher) || 0) + 1);
        if (selected.size === maxItems) return usable.filter(row => selected.has(row));
      }
    }
    if (selected.size) return [...usable, ...items.filter(row => !selected.has(row))].slice(0, maxItems);
  }
  const diversitySlots = Math.min(15, Math.max(1, Math.floor(maxItems * 0.3)));
  const selected = new Set(items.slice(0, maxItems - diversitySlots));
  const publishers = new Set([...selected].map(getDailyPublisherKey));
  for (const item of items.slice(maxItems - diversitySlots)) {
    const publisher = getDailyPublisherKey(item);
    if (publishers.has(publisher)) continue;
    selected.add(item);
    publishers.add(publisher);
    if (selected.size >= maxItems) break;
  }
  for (const item of items) {
    if (selected.size >= maxItems) break;
    selected.add(item);
  }
  return items.filter((item) => selected.has(item));
}
