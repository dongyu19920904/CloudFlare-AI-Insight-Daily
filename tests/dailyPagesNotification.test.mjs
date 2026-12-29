import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as pages from '../src/dailyPagesNotification.js';
import { scopeDailyClaims } from '../src/dailyDraftEvidence.js';
import { loadKnowledgePacket } from '../src/dailyKnowledge.js';
import { finishKnowledge } from '../src/dailyPractice.js';
import { convertPlaceholdersToMarkdownImages } from '../src/helpers.js';
import { resolveScheduledModeFromEvent } from '../src/scheduleRouting.js';

const approved = {
  GITHUB_REPO_OWNER: 'dongyu19920904', GITHUB_REPO_NAME: 'Hextra-AI-Insight-Daily',
  GITHUB_BRANCH: 'main', GITHUB_TOKEN: 'fixture',
};
const { normalizeDailyPagesVideos, notifyDailyPages } = pages;

test('sends a single publication notification to the configured AI Daily frontend', async () => {
  let called = 0;
  const result = await notifyDailyPages(approved, '2026-11-24', async (url, request) => {
    called++;
    assert.equal(url, 'https://api.github.com/repos/dongyu19920904/Hextra-AI-Insight-Daily/dispatches');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'manual');
    assert.deepEqual(JSON.parse(request.body), { event_type: 'ai-daily-report-ready', client_payload: { date: '2026-11-24' } });
    return new Response(null, { status: 204 });
  });
  assert.equal(called, 1);
  assert.deepEqual(result, { sent: true });
});

test('notification failure leaves publication to the regular Pages schedule, with no second call', async () => {
  let called = 0;
  const blocked = await notifyDailyPages(approved, '2026-11-24', async () => { called++; return new Response(null, { status: 403 }); });
  assert.deepEqual(blocked, { sent: false, reason: 'http-error', status: 403 });
  const unavailable = await notifyDailyPages(approved, '2026-11-24', async () => { called++; throw new Error('network'); });
  assert.deepEqual(unavailable, { sent: false, reason: 'notification-unavailable' });
  assert.equal(called, 2);
});

test('a redirected notification is rejected without sending credentials to a second URL', async () => {
  const urls = [];
  const result = await notifyDailyPages(approved, '2026-11-26', async (url, options) => {
    urls.push(url);
    assert.equal(options.redirect, 'manual');
    return new Response(null, { status: 302, headers: { Location: 'https://other.example/' } });
  });
  assert.deepEqual(urls, ['https://api.github.com/repos/dongyu19920904/Hextra-AI-Insight-Daily/dispatches']);
  assert.deepEqual(result, { sent: false, reason: 'http-error', status: 302 });
});

test('cannot notify another project, branch or invalid date', async () => {
  const noRequest = () => { assert.fail('No request expected'); };
  for (const env of [{ ...approved, GITHUB_REPO_NAME: 'CloudFlare-BioAI-Daily' }, { ...approved, GITHUB_BRANCH: 'other' }]) {
    assert.equal((await notifyDailyPages(env, '2026-11-24', noRequest)).reason, 'not-configured');
  }
  assert.equal((await notifyDailyPages(approved, 'invalid', noRequest)).reason, 'not-configured');
});

const date = '2026-11-28';
const groupedCron = '0,12,20,50 1 * * *';
const cron = minute => ({ cron: groupedCron, scheduledTime: Date.parse(`${date}T01:${minute}:12Z`) });

function publicationFixture({ healthy = false, failedWrite = false, draft = 'Fixture daily', expected = draft,
  evidenceItems = [], valid = true } = {}) {
  const schedule = readFileSync(new URL('../src/handlers/scheduled.js', import.meta.url), 'utf8');
  // Exercise the actual router, backup and publish tail without a model, network or Git write.
  const backup = schedule.slice(schedule.indexOf('async function handleScheduledDailyBackup('),
    schedule.indexOf('async function handleScheduledOpportunityBackup('));
  const router = schedule.slice(schedule.indexOf('export async function handleScheduled(')).replace(/^export /, '');
  const dailyStart = schedule.indexOf('    const scoped = scopeDailyClaims(');
  assert.ok(dailyStart > 0);
  const dailyTail = schedule.slice(dailyStart, schedule.indexOf('export async function handleScheduledOpportunity('));
  const actions = [];
  const handlers = runInNewContext(`${backup}\n${router}\n
    async function handleScheduledDaily(event, env, ctx, specifiedDate, options) {
      const dateStr = specifiedDate || getISODate();
      const dryRun = Boolean(options.dryRun);
      const debugInfo = { dailyMediaBudget: 8, dailySourceMediaRequests: 8 };
      const replayItems = [];
      const knowledge = dateStr === getISODate() ? loadKnowledgePacket(env.DATA_KV, dateStr, Date.now()) : null;
      const finalRules = {};
      let dailySummaryMarkdownContent = draft, outputOfCall3 = 'Fixture summary';
      ${dailyTail}
    ({ scheduled: handleScheduled, daily: handleScheduledDaily })`, {
    resolveScheduledModeFromEvent, loadKnowledgePacket, finishKnowledge,
    getISODate: () => date,
    getYearMonth: value => value.slice(0, 7),
    reportScheduledProgress: async () => {},
    checkScheduledOutputHealth: async () => ({ healthy }),
    buildSkippedScheduledResult: (_date, _mode, skipReason) => ({ skipReason }),
    draft, evidenceItems, scopeDailyClaims, checkFinal: () => ({ ok: valid }),
    archiveDailyTelegramImages: async () => ({ archivedCount: 0 }),
    telegramImageCandidates: [], allUnifiedData: {}, extractTelegramDailyImageCandidate: () => null,
    normalizeDailyPagesMarkdown: pages.normalizeDailyPagesMarkdown,
    commitDailyOutputs: async (_env, day, markdown) => {
      assert.equal(markdown, expected);
      if (failedWrite) throw new Error('Fixture homepage write failed');
      actions.push(`write:${day}`);
    },
    notifyDailyPages: (env, day) => notifyDailyPages(env, day, async (_url, request) => {
      assert.equal(JSON.parse(request.body).client_payload.date, day);
      actions.push(`notify:${day}`);
      return new Response(null, { status: 204 });
    }),
    rememberPublishedDailyFaq: async () => {}, storePublishedDailyGithubTopProjects: async () => {},
    console: { log() {}, warn(message) { assert.fail(message); } },
  });
  const env = { ...approved, DAILY_CRON_SCHEDULE: '0 1 * * *', DAILY_BACKUP_CRON_SCHEDULE: '12 1 * * *' };
  return { actions, scheduled: (event, options = {}) => handlers.scheduled(event, env, {}, null, 'auto', options),
    manual: specifiedDate => handlers.daily({ cron: '' }, env, {}, specifiedDate, {}) };
}

test('both publication paths apply the same cited corrections and keep the original if validation fails', async () => {
  const draft = '## 今日焦点 TOP 10\n\n### 8. 视频\n\n**视频直出上限翻倍。** [更新](https://news.test/release)';
  const evidenceItems = [['Url: https://news.test/release\nContent Summary: 单次最长30秒直出']];
  for (const valid of [true, false]) {
    const expected = valid ? draft.replace('视频直出上限翻倍', '单次最长直出 30 秒') : draft;
    const fixture = publicationFixture({ draft, expected, evidenceItems, valid });
    const preview = await fixture.scheduled(cron('00'), { dryRun: true });
    assert.equal(preview.dailyPreviewMarkdown, expected);
    assert.deepEqual(fixture.actions, []);
    await fixture.scheduled(cron('00'));
    assert.deepEqual(fixture.actions, [`write:${date}`, `notify:${date}`]);
  }
});

test('the grouped primary and recovering backup crons both notify after writing the full edition', async () => {
  for (const minute of ['00', '12']) {
    const fixture = publicationFixture();
    const result = await fixture.scheduled(cron(minute));
    assert.equal(result.dailyPublished, true);
    assert.deepEqual(fixture.actions, [`write:${date}`, `notify:${date}`], `cron at minute ${minute}`);
    assert.equal(result.dailyPagesNotification?.sent, true);
  }
});

test('a healthy backup, a preview or a failed write cannot notify Pages', async () => {
  const healthy = publicationFixture({ healthy: true });
  assert.equal((await healthy.scheduled(cron('12'))).skipReason, 'daily-output-healthy');
  assert.deepEqual(healthy.actions, []);
  const preview = publicationFixture();
  assert.equal((await preview.scheduled(cron('12'), { dryRun: true })).dailyWouldPublish, true);
  assert.deepEqual(preview.actions, []);
  const failed = publicationFixture({ failedWrite: true });
  await assert.rejects(failed.scheduled(cron('12')), /Fixture homepage write failed/);
  assert.deepEqual(failed.actions, []);
});

test('manual publication retains its distinction between a pinned date and the current edition', async () => {
  const pinned = publicationFixture();
  assert.equal((await pinned.manual(date)).dailyPagesNotification, undefined);
  assert.deepEqual(pinned.actions, [`write:${date}`]);
  const current = publicationFixture();
  assert.equal((await current.manual(null)).dailyPagesNotification?.sent, true);
  assert.deepEqual(current.actions, [`write:${date}`, `notify:${date}`]);
});

test('a signed Jike player is removed without losing the source, adjacent video or picture', () => {
  const post = '[即刻原帖](https://m.okjike.com/originalPosts/6b20707ddad3a5d399f1e04d)';
  const video = 'https://videocdnv2.ruguoapp.com/demo.mp4';
  const original = convertPlaceholdersToMarkdownImages('[视频: https://video.twimg.com/example.mp4]');
  const picture = '![配图](https://cdnv2.ruguoapp.com/picture.jpg)';
  assert.match(original, /<video controls/);
  for (const query of ['?sign=example&t=1', '?t=1&sign=example', '?sign=example&amp;t=1']) {
    const player = convertPlaceholdersToMarkdownImages('[视频: ' + video + query + ']');
    assert.match(player, /<video controls/);
    const body = [post, player, original, picture].join('\n');
    assert.equal(pages.normalizeDailyPagesMarkdown(body), [post, '', original, picture].join('\n'));
  }
  const stable = convertPlaceholdersToMarkdownImages('[视频: ' + video + ']');
  assert.equal(normalizeDailyPagesVideos(stable), stable);
});

test('legacy HTTP videos emitted by the Worker become links before the Pages import', () => {
  const markdown = convertPlaceholdersToMarkdownImages(`Headline\n\n[\u89c6\u9891: http://media.example.test/old.mp4]\n\n[\u56fe\u7247: https://media.example.test/new.mp4]\n\n[\u89c6\u9891: https://user:password@media.example.test/invalid.mp4]`);
  const safe = normalizeDailyPagesVideos(markdown);
  assert.match(safe, /^Headline/);
  assert.match(safe, /\]\(<http:\/\/media\.example\.test\/old\.mp4>\)/);
  assert.match(safe, /<video controls[^>]* src="https:\/\/media\.example\.test\/new\.mp4"><\/video>/);
  assert.doesNotMatch(safe, /src="http:\/\/|user:password/);
  const schedule = readFileSync(new URL('../src/handlers/scheduled.js', import.meta.url), 'utf8');
  assert.match(schedule, /normalizeDailyPagesMarkdown\(publicationMarkdown\);\s+return publishValidatedDaily\(env, dateStr, publicationMarkdown,/);
});

const tick = String.fromCharCode(96);
const dec03Draft = 'VideoCaptioner (' + tick + '<br>' + tick + ' inline subtitle split).\n\n## FAQ\n\nThe other sections stay.';
const dec03Expected = dec03Draft.replace(tick + '<br>' + tick, '&lt;br&gt;');

test('Dec 3 cron and preview give Pages the same visible inline tag rather than raw markup', async () => {
  for (const minute of ['00', '12']) {
    const fixture = publicationFixture({ draft: dec03Draft, expected: dec03Expected });
    const preview = await fixture.scheduled(cron(minute), { dryRun: true });
    assert.equal(preview.dailyPreviewMarkdown, dec03Expected);
    assert.deepEqual(fixture.actions, []);
    await fixture.scheduled(cron(minute));
    assert.deepEqual(fixture.actions, [`write:${date}`, `notify:${date}`]);
  }
});

test('literal tag normalization keeps line endings and ordinary code, and is idempotent', () => {
  const single = tick + '<br>' + tick;
  const double = tick.repeat(2) + '<BR/>' + tick.repeat(2);
  const plain = tick + 'const x = 1' + tick;
  const original = [single + ' ' + single, double, plain, '[Read](https://example.org/)'].join('\r\n\r\n');
  const result = pages.normalizeDailyPagesMarkdown(original);
  assert.equal(result, ['&lt;br&gt; &lt;br&gt;', '&lt;BR/&gt;', plain, '[Read](https://example.org/)'].join('\r\n\r\n'));
  assert.equal(pages.normalizeDailyPagesMarkdown(result), result);
});

test('Pages normalization does not mistake escaped backticks, code blocks, or raw markup for prose', () => {
  const single = tick + '<br>' + tick;
  const fence = [tick.repeat(3), single, tick.repeat(3)].join('\n');
  const escaped = '\\' + single;
  const incomplete = tick + '<br>';
  const raw = '<br>\n\n{{< notice >}}';
  const references = '[demo]: https://example.org/ "' + single + '"\n\n[demo]';
  const overlapping = 'Demo \\' + single + '<br>' + tick + ' end.';
  const shortcut = '[' + tick + '<BR>' + tick + ']\n\n[' + single + ']: https://example.org/';
  const inlineLink = '[' + single + '](https://example.org/)';
  const shortcode = '{{< notice text="' + single + '" >}}';
  for (const unchanged of [fence, escaped, incomplete, raw, references, overlapping, shortcut, inlineLink,
    shortcode, '    ' + single, fence + '\n\n' + single]) {
    assert.equal(pages.normalizeDailyPagesMarkdown(unchanged), unchanged);
  }
  const multiline = [tick, '<br>', tick];
  const mixed = multiline.join('\r\n') + '\r\n\r\n' +
    [tick.repeat(3), ...multiline, tick.repeat(3), '', ''].join('\n');
  assert.equal(pages.normalizeDailyPagesMarkdown(mixed + tick + '<hr>' + tick), mixed + '&lt;hr&gt;');
});
