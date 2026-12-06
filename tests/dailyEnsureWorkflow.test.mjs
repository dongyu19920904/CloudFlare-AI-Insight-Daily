import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/ensure-daily-journal.yml', import.meta.url), 'utf8');
const config = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');

test('daily recovery reads the Worker data branch even if Pages is the default branch', () => {
  const ref = config.match(/^GITHUB_BRANCH = "([^"]+)"/m)?.[1];
  assert.equal(ref, 'main');
  assert.equal(workflow.match(/^\s+FRONTEND_DATA_REF: (\S+)$/m)?.[1], ref);
  const urls = workflow.split(/\r?\n/).filter(line => line.includes('/contents/content/cn/'));
  assert.equal(urls.length, 5);
  for (const url of urls) assert.ok(url.trimEnd().endsWith('?ref=${FRONTEND_DATA_REF}"'), url);
});

test('a GitHub read error is not treated as a missing daily edition', () => {
  const preflight = workflow.match(/id: check\r?\n([\s\S]+?)(?=\r?\n      - name:)/)?.[1] ?? '';
  assert.match(preflight, /elif \[ "\$PAGE_STATUS_CODE" = "404" \]; then\s+echo "exists=false"/);
  assert.match(preflight, /Cannot determine daily page state[^\r\n]*\r?\n\s+exit 1/);
  assert.match(preflight, /Cannot determine daily home state[^\r\n]*\r?\n\s+exit 1/);
});
