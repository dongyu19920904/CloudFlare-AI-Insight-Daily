// src/index.js
import { withWorkerConfigDefaults } from './workerConfig.js';
import { prefetchCloudKnowledge } from './cloudKnowledge.js';
import { handleModelConnectionProbe } from './modelConnectionProbe.js';
import { handleWriteData } from './handlers/writeData.js';
import { handleGetContent } from './handlers/getContent.js';
import { handleGetContentHtml } from './handlers/getContentHtml.js';
import { handleGenAIContent, handleGenAIPodcastScript, handleGenAIDailyAnalysis } from './handlers/genAIContent.js';
import { handleGenAIDailyPage } from './handlers/genAIDailyPage.js';
import { handleMediaProxy } from './handlers/mediaProxy.js';
import { handleCommitToGitHub } from './handlers/commitToGitHub.js';
import { handleRss } from './handlers/getRss.js';
import { handleWriteRssData, handleGenerateRssContent } from './handlers/writeRssData.js';
import { handleFoloCookieAdmin } from './handlers/foloCookieAdmin.js';
import { dataSources } from './dataFetchers.js';
import { handleLogin, isAuthenticated, handleLogout } from './auth.js';
import { getFromKV } from './kv.js';
import { getISODate } from './helpers.js';
import { resolveScheduledModeFromEvent } from './scheduleRouting.js';
import {
    buildScheduledProgressStatus,
    getScheduledStatusKey,
    inferScheduledOutcome,
    storeScheduledRunStatus,
} from './scheduledStatus.js';
import { repairDailyHomePointer } from './dailyHomeRepair.js';
import { repairAccountOpportunityHomePointer, repairOpportunityHomePointer } from './opportunityHomeRepair.js';
import { fetchAndStoreSourceCategory } from './dailySourcePrefetch.js';
import {
    handleScheduled,
    handleScheduledDaily,
    handleScheduledDailyPrefetch,
    handleScheduledOpportunity,
    handleScheduledAccountOpportunity,
} from './handlers/scheduled.js';

function getSpecifiedDate(url) {
    const dateParam = url.searchParams.get('date');
    return dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null;
}

function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
}

function validateTestTriggerSecret(url, env) {
    const expectedKey = String(env.TEST_TRIGGER_SECRET || '').trim();
    if (!expectedKey) {
        console.error('CRITICAL: TEST_TRIGGER_SECRET is not configured; refusing test trigger access.');
        return jsonResponse({
            error: 'TEST_TRIGGER_SECRET is not configured. Configure the Worker secret before using test trigger endpoints.',
        }, 503);
    }

    const secretKey = String(url.searchParams.get('key') || '').trim();
    if (secretKey !== expectedKey) {
        return jsonResponse({
            error: 'Unauthorized. Please provide correct secret key.',
        }, 401);
    }

    return null;
}

async function queueScheduledMode(ctx, env, mode, specifiedDate) {
    const statusKey = getScheduledStatusKey(mode, specifiedDate);
    const queuedAt = new Date().toISOString();

    await storeScheduledRunStatus(env.DATA_KV, mode, specifiedDate, {
        state: 'queued',
        mode,
        date: specifiedDate || 'current date',
        queuedAt,
    }, {
        ttl: 86400,
    });

    ctx.waitUntil((async () => {
        await storeScheduledRunStatus(env.DATA_KV, mode, specifiedDate, {
            state: 'running',
            mode,
            date: specifiedDate || 'current date',
            queuedAt,
            startedAt: new Date().toISOString(),
        }, {
            ttl: 86400,
        });

        try {
            const debug = await runScheduledMode(mode, env, specifiedDate);
            await storeScheduledRunStatus(env.DATA_KV, mode, specifiedDate, {
                state: 'success',
                mode,
                date: specifiedDate || 'current date',
                queuedAt,
                finishedAt: new Date().toISOString(),
                debug: debug || null,
            }, {
                ttl: 86400,
            });
        } catch (error) {
            console.error(`Async scheduled ${mode} trigger failed`, error);
            await storeScheduledRunStatus(env.DATA_KV, mode, specifiedDate, {
                state: 'error',
                mode,
                date: specifiedDate || 'current date',
                queuedAt,
                finishedAt: new Date().toISOString(),
                error: error?.message || String(error),
                stack: error?.stack ? String(error.stack) : '',
            }, {
                ttl: 86400,
            });
        }
    })());

    return statusKey;
}

function getScheduledEventDate(event) {
    const scheduledTime = Number(event?.scheduledTime);
    const dateObj = Number.isFinite(scheduledTime) ? new Date(scheduledTime) : new Date();
    return getISODate(dateObj);
}

async function tryStoreScheduledRunStatus(kvNamespace, mode, dateOrAlias, status, options = {}) {
    try {
        return await storeScheduledRunStatus(kvNamespace, mode, dateOrAlias, status, options);
    } catch (error) {
        console.warn(`Failed to store scheduled ${mode} status: ${error?.message || String(error)}`);
        return [];
    }
}

function createScheduledProgressReporter(kvNamespace, mode, dateOrAlias, baseStatus, storeOptions = {}) {
    return async (phase, details = {}) => {
        const status = buildScheduledProgressStatus(baseStatus, phase, details);
        await tryStoreScheduledRunStatus(kvNamespace, mode, dateOrAlias, status, storeOptions);
    };
}

async function runScheduledEventWithStatus(event, env, ctx) {
    const mode = resolveScheduledModeFromEvent(event, env);
    const date = getScheduledEventDate(event);
    const cron = String(event?.cron || '');
    const scheduledTime = Number.isFinite(Number(event?.scheduledTime)) ? Number(event.scheduledTime) : null;
    const startedAt = new Date().toISOString();
    const baseStatus = {
        mode,
        date,
        source: 'cron',
        cron,
        scheduledTime,
        startedAt,
    };

    const storeOptions = {
        includeCurrentAlias: true,
    };
    const reportProgress = createScheduledProgressReporter(
        env.DATA_KV,
        mode,
        date,
        baseStatus,
        storeOptions
    );

    await reportProgress('starting', { progress: 0 });

    try {
        const debug = await handleScheduled(event, env, ctx, null, 'auto', { reportProgress });
        // The normal source caches have finished. Never run from a manual, recovery or publishing request.
        if (mode === 'daily-prefetch' && cron === env.DAILY_PREFETCH_CRON_SCHEDULE && debug) {
            debug.knowledgePrefetch = await prefetchCloudKnowledge(env.DATA_KV, date);
        }
        const outcome = inferScheduledOutcome(mode, debug);
        await tryStoreScheduledRunStatus(env.DATA_KV, mode, date, {
            ...baseStatus,
            state: 'success',
            phase: 'completed',
            progress: 100,
            finishedAt: new Date().toISOString(),
            ...outcome,
            debug: debug || null,
        }, storeOptions);
        return debug;
    } catch (error) {
        await tryStoreScheduledRunStatus(env.DATA_KV, mode, date, {
            ...baseStatus,
            state: 'error',
            phase: 'failed',
            finishedAt: new Date().toISOString(),
            error: error?.message || String(error),
            stack: error?.stack ? String(error.stack) : '',
        }, storeOptions);
        throw error;
    }
}

async function runScheduledMode(mode, env, specifiedDate, options = {}) {
    const fakeEvent = { scheduledTime: Date.now(), cron: '' };
    const fakeCtx = { waitUntil: (promise) => promise };

    if (mode === 'daily-prefetch') {
        return handleScheduledDailyPrefetch(fakeEvent, env, fakeCtx, specifiedDate, options);
    }

    if (mode === 'account-opportunity') {
        return handleScheduledAccountOpportunity(fakeEvent, env, fakeCtx, specifiedDate, options);
    }

    if (mode === 'opportunity') {
        return handleScheduledOpportunity(fakeEvent, env, fakeCtx, specifiedDate, options);
    }

    if (mode === 'daily') {
        return handleScheduledDaily(fakeEvent, env, fakeCtx, specifiedDate, options);
    }

    return handleScheduled(fakeEvent, env, fakeCtx, specifiedDate, 'all', options);
}

async function runScheduledModeWithStatus(mode, env, specifiedDate, source = 'manual', options = {}) {
    const date = specifiedDate || getISODate();
    const statusDateOrAlias = specifiedDate || null;
    const startedAt = new Date().toISOString();
    const baseStatus = {
        mode,
        date,
        source,
        dryRun: Boolean(options.dryRun),
        startedAt,
    };

    const storeOptions = {
        ttl: 86400,
    };
    const reportProgress = createScheduledProgressReporter(
        env.DATA_KV,
        mode,
        statusDateOrAlias,
        baseStatus,
        storeOptions
    );

    await reportProgress('starting', { progress: 0 });

    try {
        const debug = await runScheduledMode(mode, env, specifiedDate, {
            ...options,
            reportProgress,
        });
        const outcome = inferScheduledOutcome(mode, debug);
        await tryStoreScheduledRunStatus(env.DATA_KV, mode, statusDateOrAlias, {
            ...baseStatus,
            state: 'success',
            phase: 'completed',
            progress: 100,
            finishedAt: new Date().toISOString(),
            ...outcome,
            debug: debug || null,
        }, storeOptions);
        return debug;
    } catch (error) {
        await tryStoreScheduledRunStatus(env.DATA_KV, mode, statusDateOrAlias, {
            ...baseStatus,
            state: 'error',
            phase: 'failed',
            finishedAt: new Date().toISOString(),
            error: error?.message || String(error),
            stack: error?.stack ? String(error.stack) : '',
        }, storeOptions);
        throw error;
    }
}

export default {
    async scheduled(event, env, ctx) {
        env = withWorkerConfigDefaults(env);
        await runScheduledEventWithStatus(event, env, ctx);
    },
    async fetch(request, env, ctx) {
        env = withWorkerConfigDefaults(env);
        const url = new URL(request.url);
        const path = url.pathname;
        const isRssWrite = path === '/writeRssData' || path === '/generateRssContent';

        if (path === '/mediaProxy' && (request.method === 'GET' || request.method === 'HEAD')) {
            return await handleMediaProxy(request);
        }

        const requiredEnvVars = [
            'DATA_KV', 'OPEN_TRANSLATE', 'USE_MODEL_PLATFORM',
            'GITHUB_TOKEN', 'GITHUB_REPO_OWNER', 'GITHUB_REPO_NAME', 'GITHUB_BRANCH',
            'LOGIN_USERNAME', 'LOGIN_PASSWORD',
            'PODCAST_TITLE', 'PODCAST_BEGIN', 'PODCAST_END',
            'FOLO_COOKIE_KV_KEY', 'FOLO_DATA_API', 'FOLO_FILTER_DAYS',
        ];

        const platform = String(env.USE_MODEL_PLATFORM || '').toUpperCase();
        if (platform.startsWith('OPEN')) {
            requiredEnvVars.push('DEFAULT_OPEN_MODEL', 'OPENAI_API_KEY');
        } else if (platform.startsWith('ANTHROPIC')) {
            requiredEnvVars.push('DEFAULT_ANTHROPIC_MODEL', 'ANTHROPIC_API_KEY');
        } else {
            requiredEnvVars.push('GEMINI_API_URL', 'DEFAULT_GEMINI_MODEL');
        }

        const missingVars = requiredEnvVars.filter((varName) => !env[varName]);
        if (platform.startsWith('ANTHROPIC')) {
            const hasAnthropicBaseUrl = Boolean(env.ANTHROPIC_BASE_URL || env.ANTHROPIC_API_URL);
            if (!hasAnthropicBaseUrl) missingVars.push('ANTHROPIC_BASE_URL');
        } else if (platform.startsWith('OPEN')) {
            const hasOpenAIBaseUrl = Boolean(env.OPENAI_BASE_URL || env.OPENAI_API_URL);
            if (!hasOpenAIBaseUrl) missingVars.push('OPENAI_API_URL');
        }

        if (!platform.startsWith('OPEN') && !platform.startsWith('ANTHROPIC')) {
            const hasGeminiKey = Boolean(env.GEMINI_API_KEY || env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY);
            if (!hasGeminiKey) missingVars.push('GEMINI_API_KEY');
        }

        if (missingVars.length > 0) {
            console.error(`CRITICAL: Missing environment variables/bindings: ${missingVars.join(', ')}`);
            const errorPage = `
                <!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Configuration Error</title></head>
                <body style="font-family: sans-serif; padding: 20px;"><h1>Server Configuration Error</h1>
                <p>Essential environment variables or bindings are missing: ${missingVars.join(', ')}. The service cannot operate.</p>
                <p>Please contact the administrator.</p></body></html>`;
            return new Response(errorPage, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }

        console.log(`Request received: ${request.method} ${path}`);

        if (path === '/login') {
            return await handleLogin(request, env);
        } else if (path === '/logout') {
            return await handleLogout(request, env);
        } else if (path === '/getContent' && request.method === 'GET') {
            return await handleGetContent(request, env);
        } else if (path.startsWith('/rss') && request.method === 'GET') {
            return await handleRss(request, env);
        } else if (path === '/testModelConnection') {
            return await handleModelConnectionProbe(request, env);
        } else if (path === '/testFoloCookie' && (request.method === 'GET' || request.method === 'POST')) {
            const authError = validateTestTriggerSecret(url, env);
            if (authError) return authError;
            return await handleFoloCookieAdmin(request, env);
        } else if (path === '/testFetchCategory' && request.method === 'GET') {
            const authError = validateTestTriggerSecret(url, env);
            if (authError) return authError;

            const category = url.searchParams.get('category');
            if (!category || !dataSources[category]) {
                return new Response(JSON.stringify({
                    success: false,
                    error: `Invalid category. Available categories: ${Object.keys(dataSources).join(', ')}`
                }), {
                    status: 400,
                    headers: { 'Content-Type': 'application/json; charset=utf-8' }
                });
            }

            const specifiedDate = getSpecifiedDate(url);
            const result = await fetchAndStoreSourceCategory(env, category, specifiedDate || getISODate());
            return new Response(JSON.stringify({
                success: true,
                ...result,
            }), {
                status: 200,
                headers: { 'Content-Type': 'application/json; charset=utf-8' }
            });
        } else if (path === '/testTriggerScheduledStatus' && request.method === 'GET') {
            const authError = validateTestTriggerSecret(url, env);
            if (authError) return authError;
            const specifiedDate = getSpecifiedDate(url);
            const mode = url.searchParams.get('mode') || 'daily';
            const statusKey = url.searchParams.get('statusKey') || getScheduledStatusKey(mode, specifiedDate);
            const status = await getFromKV(env.DATA_KV, statusKey);
            return new Response(JSON.stringify({
                success: true,
                statusKey,
                status: status || null,
            }), {
                status: 200,
                headers: { 'Content-Type': 'application/json; charset=utf-8' }
            });
        } else if (path === '/testRepairDailyHome' && request.method === 'GET') {
            const authError = validateTestTriggerSecret(url, env);
            if (authError) return authError;
            const specifiedDate = getSpecifiedDate(url) || getISODate();
            const result = await repairDailyHomePointer(env, specifiedDate);
            return new Response(JSON.stringify({
                success: true,
                message: `Daily home pointer repaired for date: ${specifiedDate}`,
                ...result,
                timestamp: new Date().toISOString(),
            }), {
                status: 200,
                headers: { 'Content-Type': 'application/json; charset=utf-8' }
            });
        } else if (
            (path === '/testRepairOpportunityHome' ||
                path === '/testRepairAccountOpportunityHome') &&
            request.method === 'GET'
        ) {
            const authError = validateTestTriggerSecret(url, env);
            if (authError) return authError;
            const specifiedDate = getSpecifiedDate(url) || getISODate();
            const isAccountOpportunity = path === '/testRepairAccountOpportunityHome';
            const result = isAccountOpportunity
                ? await repairAccountOpportunityHomePointer(env, specifiedDate)
                : await repairOpportunityHomePointer(env, specifiedDate);
            return new Response(JSON.stringify({
                success: true,
                message: `${isAccountOpportunity ? 'Account opportunity' : 'Opportunity'} home pointer repaired for date: ${specifiedDate}`,
                ...result,
                timestamp: new Date().toISOString(),
            }), {
                status: 200,
                headers: { 'Content-Type': 'application/json; charset=utf-8' }
            });
        } else if (
            (path === '/testTriggerScheduled' ||
                path === '/testTriggerScheduledDaily' ||
                path === '/testTriggerScheduledOpportunity' ||
                path === '/testTriggerScheduledAccountOpportunity') &&
            request.method === 'GET'
        ) {
            const authError = validateTestTriggerSecret(url, env);
            if (authError) return authError;
            const specifiedDate = getSpecifiedDate(url);
            const requestedMode = url.searchParams.get('mode');
            const runAsync = url.searchParams.get('async') === '1';
            const runStream = url.searchParams.get('stream') === '1';
            const dryRun = url.searchParams.get('dryRun') === '1';
            const forceRun = ['1', 'true'].includes(String(url.searchParams.get('force') || '').toLowerCase());
            const mode =
                path === '/testTriggerScheduledDaily'
                    ? 'daily'
                    : path === '/testTriggerScheduledOpportunity'
                      ? 'opportunity'
                      : path === '/testTriggerScheduledAccountOpportunity'
                        ? 'account-opportunity'
                        : requestedMode === 'daily' || requestedMode === 'opportunity' || requestedMode === 'account-opportunity' || requestedMode === 'all'
                        ? requestedMode
                        : 'daily';
            try {
                if (
                    dryRun &&
                    mode !== 'daily' &&
                    mode !== 'opportunity' &&
                    mode !== 'account-opportunity'
                ) {
                    return jsonResponse({
                        success: false,
                        error: 'dryRun is only supported for daily, opportunity, and account-opportunity generation test triggers.',
                        mode,
                    }, 400);
                }
                if (dryRun && runAsync) {
                    return jsonResponse({
                        success: false,
                        error: 'dryRun cannot be combined with async=1. Use stream=1 or a synchronous request.',
                        mode,
                    }, 400);
                }
                if (runStream) {
                    const encoder = new TextEncoder();
                    const stream = new ReadableStream({
                        start(controller) {
                            const write = (payload) => {
                                controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
                            };
                            const startedAt = new Date().toISOString();
                            write({
                                success: true,
                                state: 'running',
                                mode,
                                date: specifiedDate || 'current date',
                                dryRun,
                                startedAt,
                            });

                            const heartbeat = setInterval(() => {
                                write({
                                    state: 'running',
                                    mode,
                                    date: specifiedDate || 'current date',
                                    dryRun,
                                    heartbeatAt: new Date().toISOString(),
                                });
                            }, 15000);

                            runScheduledModeWithStatus(mode, env, specifiedDate, 'test-trigger-stream', {
                                dryRun,
                                ignoreQualitySkipMarker: forceRun,
                            })
                                .then((debug) => {
                                    write({
                                        success: true,
                                        state: 'success',
                                        message: `Scheduled ${mode} task completed${specifiedDate ? ` for date: ${specifiedDate}` : ' for current date'}`,
                                        mode,
                                        date: specifiedDate || 'current date',
                                        dryRun,
                                        finishedAt: new Date().toISOString(),
                                        debug: debug || null,
                                    });
                                })
                                .catch((error) => {
                                    write({
                                        success: false,
                                        state: 'error',
                                        error: error?.message || String(error),
                                        stack: error?.stack ? String(error.stack) : '',
                                        mode,
                                        date: specifiedDate || 'current date',
                                        dryRun,
                                        finishedAt: new Date().toISOString(),
                                    });
                                })
                                .finally(() => {
                                    clearInterval(heartbeat);
                                    controller.close();
                                });
                        },
                    });

                    return new Response(stream, {
                        status: 200,
                        headers: {
                            'Content-Type': 'application/x-ndjson; charset=utf-8',
                            'Cache-Control': 'no-store',
                        },
                    });
                }

                if (runAsync) {
                    const statusKey = await queueScheduledMode(ctx, env, mode, specifiedDate);
                    return new Response(JSON.stringify({
                        success: true,
                        queued: true,
                        statusKey,
                        message: `Scheduled ${mode} task queued${specifiedDate ? ` for date: ${specifiedDate}` : ' for current date'}`,
                        mode,
                        date: specifiedDate || 'current date',
                        timestamp: new Date().toISOString(),
                    }), {
                        status: 202,
                        headers: { 'Content-Type': 'application/json; charset=utf-8' }
                    });
                }
                const debug = await runScheduledModeWithStatus(mode, env, specifiedDate, 'test-trigger', {
                    dryRun,
                    ignoreQualitySkipMarker: forceRun,
                });
                return new Response(JSON.stringify({
                    success: true,
                    message: `Scheduled ${mode} task completed${specifiedDate ? ` for date: ${specifiedDate}` : ' for current date'}`,
                    mode,
                    date: specifiedDate || 'current date',
                    dryRun,
                    timestamp: new Date().toISOString(),
                    debug: debug || null,
                }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json; charset=utf-8' }
                });
            } catch (error) {
                return new Response(JSON.stringify({
                    success: false,
                    error: error.message,
                    mode,
                    date: specifiedDate || 'current date',
                    timestamp: new Date().toISOString()
                }), {
                    status: 500,
                    headers: { 'Content-Type': 'application/json; charset=utf-8' }
                });
            }
        }

        if (isRssWrite && request.method !== 'POST') {
            return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
        }
        const { authenticated, cookie: newCookie } = await isAuthenticated(request, env);
        if (!authenticated) {
            const loginUrl = new URL('/login', url.origin);
            loginUrl.searchParams.set('redirect', url.pathname + url.search);
            return Response.redirect(loginUrl.toString(), 302);
        }
        if (isRssWrite && request.headers.get('Origin') !== url.origin) {
            return new Response('Expected a same-origin RSS write request', { status: 403 });
        }

        let response;
        try {
            if (path === '/writeData' && request.method === 'POST') {
                response = await handleWriteData(request, env);
            } else if ((path === '/getContentHtml' || path === '/') && request.method === 'GET') {
                const dataCategories = Object.keys(dataSources).map((key) => ({
                    id: key,
                    name: dataSources[key].name
                }));
                response = await handleGetContentHtml(request, env, dataCategories);
            } else if (path === '/genAIContent' && request.method === 'POST') {
                response = await handleGenAIContent(request, env);
            } else if (path === '/genAIPodcastScript' && request.method === 'POST') {
                response = await handleGenAIPodcastScript(request, env);
            } else if (path === '/genAIDailyAnalysis' && request.method === 'POST') {
                response = await handleGenAIDailyAnalysis(request, env);
            } else if (path === '/genAIDailyPage' && request.method === 'GET') {
                response = await handleGenAIDailyPage(request, env);
            } else if (path === '/commitToGitHub' && request.method === 'POST') {
                response = await handleCommitToGitHub(request, env);
            } else if (path === '/writeRssData' && request.method === 'POST') {
                response = await handleWriteRssData(request, env);
            } else if (path === '/generateRssContent' && request.method === 'POST') {
                response = await handleGenerateRssContent(request, env);
            } else if (
                (path === '/triggerScheduled' ||
                    path === '/triggerScheduledDaily' ||
                    path === '/triggerScheduledOpportunity' ||
                    path === '/triggerScheduledAccountOpportunity') &&
                request.method === 'GET'
            ) {
                const specifiedDate = getSpecifiedDate(url);
                const requestedMode = url.searchParams.get('mode');
                const runAsync = url.searchParams.get('async') === '1';
                const mode =
                    path === '/triggerScheduledDaily'
                        ? 'daily'
                        : path === '/triggerScheduledOpportunity'
                          ? 'opportunity'
                          : path === '/triggerScheduledAccountOpportunity'
                            ? 'account-opportunity'
                          : requestedMode === 'daily' || requestedMode === 'opportunity' || requestedMode === 'account-opportunity' || requestedMode === 'all'
                            ? requestedMode
                            : 'daily';
                if (runAsync) {
                    const statusKey = await queueScheduledMode(ctx, env, mode, specifiedDate);
                    response = new Response(JSON.stringify({
                        success: true,
                        queued: true,
                        statusKey,
                        message: `Scheduled ${mode} task queued${specifiedDate ? ` for date: ${specifiedDate}` : ''}`,
                        mode,
                        date: specifiedDate || 'current date',
                        timestamp: new Date().toISOString(),
                    }), {
                        status: 202,
                        headers: { 'Content-Type': 'application/json; charset=utf-8' }
                    });
                } else {
                    const debug = await runScheduledModeWithStatus(mode, env, specifiedDate, 'manual-trigger');
                    response = new Response(JSON.stringify({
                        success: true,
                        message: `Scheduled ${mode} task triggered successfully${specifiedDate ? ` for date: ${specifiedDate}` : ''}`,
                        mode,
                        date: specifiedDate || 'current date',
                        timestamp: new Date().toISOString(),
                        debug: debug || null,
                    }), {
                        status: 200,
                        headers: { 'Content-Type': 'application/json; charset=utf-8' }
                    });
                }
            } else {
                return new Response(null, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
            }
        } catch (error) {
            console.error('Unhandled error in fetch handler:', error);
            return new Response(`Internal Server Error: ${error.message}`, { status: 500 });
        }

        if (newCookie) {
            response.headers.append('Set-Cookie', newCookie);
        }
        return response;
    }
};
