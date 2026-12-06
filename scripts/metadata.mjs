import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ref = process.argv[2];
assert.match(ref ?? '', /^[a-f0-9]{40}$/, 'Provide the full 40-character immutable package commit SHA');

const settings = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const file = settings.webspeakPlugin.packagePath;
assert.match(file, /^packages\/[a-z0-9.-]+\.wplugin$/);

const commit = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
  cwd: root,
  encoding: 'utf8'
}).trim();
const committed = execFileSync('git', ['show', `${commit}:${file}`], {
  cwd: root,
  maxBuffer: 50 * 1024 * 1024
});
const current = await readFile(path.join(root, file));
assert.deepEqual(current, committed, 'Build and commit the .wplugin package before generating plugin.json');
assert.deepEqual(JSON.parse(current.toString('utf8')).manifest, manifest);

const metadata = {
  manifest,
  package: {
    ref: commit,
    path: file,
    sha256: createHash('sha256').update(committed).digest('hex')
  }
};
await writeFile(path.join(root, 'plugin.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
console.log(`Pinned metadata generated for ${manifest.id} v${manifest.version} at ${commit}`);
