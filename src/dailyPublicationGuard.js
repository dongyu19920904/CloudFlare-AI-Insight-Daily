import { getFromKV, storeInKV } from './kv.js';
import { validateDailyPublication } from './publishValidation.js';
import { DAILY_TOP_TARGET } from './dailyContentRules.js';

// History fallback and product checks can fan out. Count attempts, including failures.
export function countedShopFetch(stats, fetchImpl = fetch) {
    stats.dailyShopRequests ??= 0;
    return (...args) => {
        stats.dailyShopRequests++;
        return fetchImpl(...args);
    };
}

// External fetches only. Reserve 9 GitHub operations + Pages, 2 for retries,
// and up to 6 model requests per pass (draft, repair, summaries, fun and FAQ).
export function dailyMediaBudget(stats, backup = false) {
    if (!stats.usedCachedDailySourceData) return 0; // Live source fetching has no bounded cost.
    const spent = (backup ? 2 : 0) + stats.previousReplayLookbackDays +
        (stats.dailyArticleGrounding?.requests || 0) + (stats.dailyRadar?.requests || 0) +
        stats.dailyShopRequests + 6 * stats.dailyGenerationPasses;
    return Number.isFinite(spent) ? Math.max(0, 50 - 10 - 2 - spent) : 0;
}

function pendingKey(env, date) {
    return `pending-daily:v1:${env.GITHUB_REPO_OWNER}/${env.GITHUB_REPO_NAME}:${env.GITHUB_BRANCH || 'main'}:${date}`;
}

// Only the post-validation publication path writes this. It is not published history.
export async function savePendingDaily(env, date, markdown, rules) {
    try {
        await storeInKV(env.DATA_KV, pendingKey(env, date), { date, markdown, rules }, 1800);
    } catch (error) {
        console.warn('[Daily] Could not preserve failed publication:', error.message);
    }
}

export async function pendingDaily(env, date) {
    try {
        const draft = await getFromKV(env.DATA_KV, pendingKey(env, date));
        if (draft?.date !== date || typeof draft.markdown !== 'string' ||
            draft.rules?.hardMinimumTopItems !== DAILY_TOP_TARGET || !draft.rules.summaryText ||
            !draft.rules.enforceTopGithubProjectAllowlist) return null;
        return validateDailyPublication({ ...draft.rules, pageMarkdown: draft.markdown }).ok ? draft : null;
    } catch (error) {
        console.warn('[Daily] Pending draft unavailable:', error.message);
        return null;
    }
}
