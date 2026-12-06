import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const outFile = path.join(root, pkg.webspeakPlugin.packagePath);
await mkdir(path.dirname(outFile), { recursive: true });
execFileSync(process.execPath, [path.join(root, 'build.mjs'), root, outFile], { stdio: 'inherit' });
