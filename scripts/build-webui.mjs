import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webuiDir = path.join(root, 'webui');
const clientDir = path.join(root, 'client');
const assetsDir = path.join(clientDir, 'assets');
const distHtml = path.join(clientDir, 'index.html');
const TEXT_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.txt']);

async function normalizeLfDir(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await normalizeLfDir(full);
    } else if (entry.isFile() && TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) {
      const raw = await readFile(full, 'utf8');
      if (raw.includes('\r\n')) {
        await writeFile(full, raw.replace(/\r\n/g, '\n'), 'utf8');
      }
    }
  }
}

await rm(assetsDir, { recursive: true, force: true });
await mkdir(clientDir, { recursive: true });

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
execFileSync(npmCmd, ['run', 'build'], {
  cwd: webuiDir,
  stdio: 'inherit',
  shell: process.platform === 'win32'
});

const builtHtml = await readFile(distHtml, 'utf8');
const scriptMatch = builtHtml.match(/<script\s+[^>]*src="([^"]+)"/i);
if (!scriptMatch) {
  throw new Error('Could not locate built JS module entry in client/index.html');
}
const styleMatch = builtHtml.match(/<link\s+[^>]*rel="stylesheet"[^>]*href="([^"]+)"/i);
if (!styleMatch) {
  throw new Error('Could not locate built CSS asset in client/index.html');
}

const normalizeRel = (href) => (href.startsWith('./') ? href : `./${href.replace(/^\/+/, '')}`);
const vueEntry = normalizeRel(scriptMatch[1]);
const vueStyle = normalizeRel(styleMatch[1]);

const template = (await readFile(path.join(root, 'scripts', 'boot-index.template.html'), 'utf8')).replace(/\r\n/g, '\n');
const preloadBlock = [
  `<link rel="modulepreload" href="${vueEntry}" fetchpriority="high" />`,
  `  <link rel="preload" href="${vueStyle}" as="style" fetchpriority="high" />`
].join('\n');

const rendered = template
  .replace('<!-- TS_ASSET_PRELOAD -->', preloadBlock)
  .replace('<!-- TS_VUE_ENTRY -->', vueEntry)
  .replace('<!-- TS_VUE_STYLE -->', vueStyle);

await writeFile(distHtml, rendered, 'utf8');
await copyFile(path.join(webuiDir, 'public', 'favicon.svg'), path.join(clientDir, 'favicon.svg'));
await copyFile(path.join(root, 'LICENSE'), path.join(clientDir, 'LICENSE.txt'));
await normalizeLfDir(clientDir);

console.log(`Built WebUI assets -> client/ (entry: ${vueEntry}, style: ${vueStyle})`);
