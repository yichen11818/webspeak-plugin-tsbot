import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('client/index.html and client/LICENSE.txt satisfy WebSpeak API v2 packaging contract', async () => {
  const [rootLicense, clientLicense, html] = await Promise.all([
    readFile(path.join(root, 'LICENSE'), 'utf8'),
    readFile(path.join(root, 'client', 'LICENSE.txt'), 'utf8'),
    readFile(path.join(root, 'client', 'index.html'), 'utf8')
  ]);
  assert.equal(clientLicense, rootLicense);
  assert.equal(html.includes('<!-- TS_VUE_ENTRY -->'), false);
  assert.equal(html.includes('<!-- TS_VUE_STYLE -->'), false);
  assert.equal(/\s(?:src|href)="\/assets\//.test(html), false);
});

test('scripts/check.mjs verifies built .wplugin integrity and reproducibility', () => {
  const output = execFileSync(process.execPath, [path.join(root, 'scripts', 'check.mjs')], {
    cwd: root,
    encoding: 'utf8'
  });
  assert.match(output, /Package/);
});
