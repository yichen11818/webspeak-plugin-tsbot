import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGIN_VERSION } from '../server/config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const packagePath = pkg.webspeakPlugin.packagePath;
const packageFile = path.join(root, packagePath);
const bytes = await readFile(packageFile);
const pack = JSON.parse(bytes.toString('utf8'));
const requireMetadata = process.argv.includes('--require-metadata');

assert.equal(manifest.apiVersion, 2);
assert.equal(manifest.permissions, undefined, 'API v2 manifests must not define permissions');
assert.equal(manifest.version, pkg.version, 'manifest.version and package.json.version must match');
assert.equal(PLUGIN_VERSION, manifest.version, 'server/config.mjs PLUGIN_VERSION and manifest.version must match');
assert.equal(manifest.server?.entry, 'server/main.mjs');
assert.deepEqual(pack.manifest, manifest, 'Package manifest differs from root manifest.json');
assert.ok(pack.files[manifest.client.entry], 'Missing client entry in package');
assert.ok(pack.files[manifest.server.entry], 'Missing server entry in package');
assert.equal(pack.files[manifest.client.entry].encoding, 'utf8');
assert.equal(pack.files[manifest.server.entry].encoding, 'utf8');

const clientIndexHtml = pack.files['client/index.html'].data;
assert.equal(clientIndexHtml.includes('<!-- TS_VUE_ENTRY -->'), false, 'client/index.html contains unresolved TS_VUE_ENTRY placeholder');
assert.equal(clientIndexHtml.includes('<!-- TS_VUE_STYLE -->'), false, 'client/index.html contains unresolved TS_VUE_STYLE placeholder');
assert.equal(/\s(?:src|href)="\/assets\//.test(clientIndexHtml), false, 'client/index.html must use relative ./assets/ paths');

let compared = 0;
for (const [name, file] of Object.entries(pack.files)) {
  assert.match(name, /^(client|server)\//, name);
  assert.ok(!name.split('/').some((part) => part === '' || part === '.' || part === '..'), name);
  assert.ok(['utf8', 'base64'].includes(file.encoding), name);
  assert.equal(typeof file.data, 'string', name);
  if (file.encoding === 'base64') {
    assert.match(file.data, /^[A-Za-z0-9+/]*={0,2}$/, name);
  }
  const stored = file.encoding === 'utf8' ? Buffer.from(file.data, 'utf8') : Buffer.from(file.data, 'base64');
  const sourceFile = name === 'client/LICENSE.txt' ? path.join(root, 'LICENSE') : path.join(root, name);
  const source = await readFile(sourceFile);
  assert.deepEqual(stored, source, `${name} differs from source on disk`);
  compared += 1;
}

const tempOut = path.join(os.tmpdir(), `webspeak-tsbot-check-${process.pid}.wplugin`);
try {
  execFileSync(process.execPath, [path.join(root, 'build.mjs'), root, tempOut], { stdio: 'pipe' });
  assert.deepEqual(await readFile(tempOut), bytes, 'Package build is not byte-for-byte reproducible');
} finally {
  await rm(tempOut, { force: true });
}

assert.ok(bytes.length <= 48 * 1024 * 1024, 'Package exceeds 48 MiB');
assert.ok(Object.keys(pack.files).length <= 4096, 'Package file count exceeds 4096');

const fullText = bytes.toString('utf8');
assert.equal(/(?:feral|japanesegradients|wyy\.infam\.top)/i.test(fullText), false, 'Forbidden reference found inside package');

try {
  const metadata = JSON.parse(await readFile(path.join(root, 'plugin.json'), 'utf8'));
  const sha = createHash('sha256').update(bytes).digest('hex');
  const matches =
    JSON.stringify(metadata.manifest) === JSON.stringify(manifest) &&
    metadata.package?.path === packagePath &&
    /^[a-f0-9]{40}$/.test(metadata.package?.ref ?? '') &&
    metadata.package?.sha256 === sha;
  if (matches) {
    console.log('Package and pinned distribution metadata verified.');
  } else if (requireMetadata) {
    assert.deepEqual(metadata.manifest, manifest);
    assert.equal(metadata.package.path, packagePath);
    assert.match(metadata.package.ref, /^[a-f0-9]{40}$/);
    assert.equal(metadata.package.sha256, sha);
  } else {
    console.log('Package verified; plugin.json not yet pinned to current commit.');
  }
} catch (error) {
  if (error.code !== 'ENOENT' || requireMetadata) throw error;
  console.log('Package verified; plugin.json has not been generated yet.');
}

console.log(`  files  : ${Object.keys(pack.files).length} (compared ${compared})`);
console.log(`  bytes  : ${bytes.length}`);
console.log(`  sha256 : ${createHash('sha256').update(bytes).digest('hex')}`);
