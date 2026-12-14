import { buildDailyPromptSelection, getDailyPublisherKey, normalizeReplayUrl } from './dailyPromptSelection.js';
import { getDailyPromptPlan, getDailyPromptAllocationStats } from './dailyGenerationPromptInput.js';

function getPromptSourceUrl(item) {
  return /^Url:\s*(https?:\/\/\S+)/im.exec(String(item || ''))?.[1] || '';
}

export function shouldReselectDailySources(issues) {
  return issues.some(issue =>
    /Daily (?:top items are insufficient|TOP reuses|primary sections reuse|TOP items must contain an original source link|TOP GitHub project must come from)/i.test(issue)
  );
}

export function selectAlternateDailySources(allUnifiedData, env, selectedContentItems, requirements = {}) {
  const topUrls = (items, fun) => getDailyPromptPlan(items, fun).topCandidateItems.map(getPromptSourceUrl).filter(Boolean);
  const originalUrls = topUrls(selectedContentItems, requirements.dailyFunContentItems);
  const duplicates = requirements.duplicateSourceUrls || [];
  const duplicateKeys = new Set(duplicates.map(normalizeReplayUrl));
  const pool = duplicates.length ? Object.values(allUnifiedData).flat().filter(item => item?.url) : [];
  const publishers = new Set(pool.filter(item => duplicateKeys.has(normalizeReplayUrl(item.url))).map(getDailyPublisherKey));
  const blocked = [...duplicates, ...pool.filter(item => publishers.has(getDailyPublisherKey(item))).map(item => item.url)];
  const seen = new Set([...originalUrls, ...blocked].map(normalizeReplayUrl));

  // A previous post in the same thread is not a fresh replacement for a repeated source.
  for (const excludedUrl of new Set([...duplicates, ...originalUrls.reverse()])) {
    const alternative = buildDailyPromptSelection(allUnifiedData, env, {
      excludedSourceUrls: [...blocked, excludedUrl],
    });
    const alternativeUrls = topUrls(alternative.selectedContentItems, alternative.dailyFunContentItems);
    const addedSourceUrls = alternativeUrls.filter(url => !seen.has(normalizeReplayUrl(url)));
    if (!addedSourceUrls.length || alternativeUrls.length < (requirements.minimumTopItems || 10)) continue;

    const allocation = getDailyPromptAllocationStats(
      alternative.selectedContentItems,
      alternative.dailyFunContentItems
    );
    if (allocation.reservedProjectItems < (requirements.minimumOpenSourceItems || 0) ||
        allocation.reservedSocialItems < (requirements.minimumSocialItems || 0) ||
        allocation.reservedPaperItems < (requirements.minimumResearchItems || 0) ||
        allocation.reservedNewsItems < (requirements.minimumIndustryItems || 0)) continue;
    const topicSections = Math.min(allocation.reservedNewsItems, 2) +
      Number(allocation.reservedPaperItems > 0) +
      Number(allocation.reservedProjectItems > 0) +
      Number(allocation.reservedSocialItems > 0);
    if (topicSections < (requirements.minimumTopicSections || 0)) continue;

    return {
      ...alternative,
      excludedUrl,
      addedSourceUrls,
    };
  }

  return null;
}
