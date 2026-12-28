import { getDailyPublisherKey } from './dailyPromptSelection.js';
import { getDailyEditorialPriority } from './dailyEditorialSignals.js';

export function capNewsItemsWithPublisherDiversity(items, maxItems, referenceTime = Date.now()) {
  if (items.length <= maxItems) return items;
  items = items.map((item) => ({ item, priority: getDailyEditorialPriority(item, referenceTime) }))
    .sort((a, b) => b.priority - a.priority).map(({ item }) => item);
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
