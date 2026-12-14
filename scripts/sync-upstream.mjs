import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webuiDir = path.join(root, 'webui');
const overlayDir = path.join(root, 'webui-overlay');
const upstreamMetaPath = path.join(root, 'upstream.json');

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.vue', '.css', '.html',
  '.json', '.svg', '.md', '.txt', '.yml', '.yaml', '.env', '.gitignore'
]);

const EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'dist-demo']);
const EXCLUDED_REL_PATHS = new Set([
  'src/demo',
  '.env.demo',
  'vitest.config.ts',
  'public/social-preview.jpg',
  'public/sw.js',
  'public/manifest.webmanifest'
]);

function parseArgs(argv) {
  const opts = {
    source: '',
    repo: 'yichen11818/NeteaseTSBot',
    ref: 'main',
    commit: '',
    latestRelease: false,
    bump: '',
    version: '',
    force: false,
    checkOnly: false,
    dryRun: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--source') opts.source = argv[++i] || '';
    else if (arg === '--repo') opts.repo = argv[++i] || opts.repo;
    else if (arg === '--ref') opts.ref = argv[++i] || opts.ref;
    else if (arg === '--commit') opts.commit = argv[++i] || '';
    else if (arg === '--latest-release') opts.latestRelease = true;
    else if (arg === '--bump') opts.bump = argv[++i] || '';
    else if (arg === '--version') opts.version = argv[++i] || '';
    else if (arg === '--force') opts.force = true;
    else if (arg === '--check-only') opts.checkOnly = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node scripts/sync-upstream.mjs [options]

Options:
  --source <dir>       Sync from a local NeteaseTSBot checkout (or web/ directory)
  --repo <owner/name>  Upstream GitHub repository (default: yichen11818/NeteaseTSBot)
  --ref <branch|tag>   Upstream git ref to download when --source is omitted (default: main)
  --latest-release     Resolve latest GitHub release tag as --ref
  --commit <sha>       Pin a specific upstream commit SHA
  --bump <mode>        Version bump when changes occur: patch | minor | major | none (default: patch)
  --version <X.Y.Z>    Explicit plugin version to set
  --force              Re-sync even when upstream web/ content hash is unchanged
  --check-only         Only check whether upstream web/ differs from upstream.json
  --dry-run            Compute result without writing files`);
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (opts.bump && !['patch', 'minor', 'major', 'none'].includes(opts.bump)) {
    throw new Error(`Invalid --bump value: ${opts.bump} (expected patch|minor|major|none)`);
  }
  if (opts.version && !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(opts.version)) {
    throw new Error(`Invalid --version value: ${opts.version}`);
  }
  return opts;
}

function isTextFile(relPath) {
  const base = path.basename(relPath).toLowerCase();
  if (base === 'license' || base === '.keep') return true;
  return TEXT_EXTENSIONS.has(path.extname(relPath).toLowerCase());
}

function shouldExclude(relPosix) {
  const parts = relPosix.split('/');
  if (parts.some((p) => EXCLUDED_DIRS.has(p))) return true;
  for (const excluded of EXCLUDED_REL_PATHS) {
    if (relPosix === excluded || relPosix.startsWith(`${excluded}/`)) return true;
  }
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(relPosix)) return true;
  return false;
}

async function listIncludedFiles(baseDir, prefix = '') {
  const entries = (await readdir(baseDir, { withFileTypes: true })).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  );
  const files = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (shouldExclude(rel)) continue;
    const full = path.join(baseDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listIncludedFiles(full, rel)));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files;
}

async function readNormalizedBuffer(filePath, relPosix) {
  const raw = await readFile(filePath);
  if (isTextFile(relPosix)) {
    const text = raw.toString('utf8').replace(/\r\n/g, '\n');
    return Buffer.from(text, 'utf8');
  }
  return raw;
}

async function computeWebContentHash(webDir, files) {
  const hash = createHash('sha256');
  for (const rel of files) {
    hash.update(`file:${rel}\0`);
    const buf = await readNormalizedBuffer(path.join(webDir, rel), rel);
    hash.update(buf);
    hash.update('\0');
  }
  return hash.digest('hex');
}

function tryGit(cwd, args) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    return '';
  }
}

async function githubApiJson(url) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'webspeak-plugin-tsbot-sync'
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const resp = await fetch(url, { headers });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`GitHub API ${url} returned HTTP ${resp.status}: ${body.slice(0, 200)}`);
  }
  return await resp.json();
}

async function resolveLocalSource(sourceDir, opts) {
  const abs = path.resolve(sourceDir);
  const candidateWeb = path.join(abs, 'web');
  let webDir = abs;
  let repoDir = abs;
  try {
    const st = await stat(candidateWeb);
    if (st.isDirectory()) {
      webDir = candidateWeb;
    }
  } catch {
    // Allow pointing directly to the web/ folder
    repoDir = path.dirname(abs);
  }
  const pkgCheck = path.join(webDir, 'package.json');
  await stat(pkgCheck);

  const commit = opts.commit || tryGit(repoDir, ['rev-parse', 'HEAD']) || 'local';
  const webTreeSha = tryGit(repoDir, ['rev-parse', 'HEAD:web']) || '';
  const exactTag = tryGit(repoDir, ['describe', '--tags', '--exact-match']);
  const described = exactTag || tryGit(repoDir, ['describe', '--tags', '--always']);
  const branch = tryGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const ref = opts.ref !== 'main' ? opts.ref : (exactTag || (branch && branch !== 'HEAD' ? branch : 'main'));
  const version = exactTag || described || (commit !== 'local' ? commit.slice(0, 7) : 'local');

  return {
    webDir,
    cleanup: async () => {},
    meta: {
      repo: opts.repo,
      ref,
      commit,
      version,
      webTreeSha
    }
  };
}

async function resolveRemoteSource(opts) {
  let targetRef = opts.commit || opts.ref || 'main';
  let releaseTag = '';
  if (opts.latestRelease && !opts.commit) {
    const latest = await githubApiJson(`https://api.github.com/repos/${opts.repo}/releases/latest`);
    releaseTag = String(latest.tag_name || '').trim();
    assert.ok(releaseTag, 'Failed to resolve latest GitHub release tag');
    targetRef = releaseTag;
  }

  const commitInfo = await githubApiJson(
    `https://api.github.com/repos/${opts.repo}/commits/${encodeURIComponent(targetRef)}`
  );
  const commit = String(commitInfo.sha || '').trim();
  assert.match(commit, /^[a-f0-9]{40}$/, `Could not resolve commit SHA for ${targetRef}`);

  let webTreeSha = '';
  try {
    const treeInfo = await githubApiJson(
      `https://api.github.com/repos/${opts.repo}/contents/web?ref=${encodeURIComponent(commit)}`
    );
    if (Array.isArray(treeInfo)) {
      const rootTree = await githubApiJson(
        `https://api.github.com/repos/${opts.repo}/git/trees/${encodeURIComponent(commit)}`
      );
      const webEntry = (rootTree?.tree || []).find((entry) => entry.path === 'web' && entry.type === 'tree');
      if (webEntry?.sha) webTreeSha = String(webEntry.sha);
    }
  } catch {
    // Non-fatal; webContentHash still guarantees deterministic change detection
  }

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'tsbot-upstream-'));
  const tarballPath = path.join(tempRoot, 'upstream.tar.gz');
  const extractDir = path.join(tempRoot, 'extracted');
  await mkdir(extractDir, { recursive: true });

  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const headers = { 'user-agent': 'webspeak-plugin-tsbot-sync' };
  if (token) headers.authorization = `Bearer ${token}`;
  const tarUrl = `https://api.github.com/repos/${opts.repo}/tarball/${encodeURIComponent(commit)}`;
  const resp = await fetch(tarUrl, { headers });
  if (!resp.ok) {
    await rm(tempRoot, { recursive: true, force: true });
    throw new Error(`Failed to download tarball ${tarUrl}: HTTP ${resp.status}`);
  }
  const arrayBuf = await resp.arrayBuffer();
  await writeFile(tarballPath, Buffer.from(arrayBuf));

  execFileSync('tar', ['-xzf', tarballPath, '-C', extractDir], { stdio: 'pipe' });
  const extractedEntries = await readdir(extractDir, { withFileTypes: true });
  const topDir = extractedEntries.find((e) => e.isDirectory());
  if (!topDir) {
    await rm(tempRoot, { recursive: true, force: true });
    throw new Error('Extracted upstream archive has no top-level directory');
  }
  const webDir = path.join(extractDir, topDir.name, 'web');
  await stat(path.join(webDir, 'package.json'));

  const version = releaseTag || (/^v\d/.test(targetRef) ? targetRef : `${targetRef}@${commit.slice(0, 7)}`);

  return {
    webDir,
    cleanup: async () => rm(tempRoot, { recursive: true, force: true }),
    meta: {
      repo: opts.repo,
      ref: releaseTag || opts.ref,
      commit,
      version,
      webTreeSha
    }
  };
}

function replaceOnce(content, target, replacement, label) {
  const idx = content.indexOf(target);
  assert.notEqual(idx, -1, `Sync transform failed: missing anchor [${label}]`);
  assert.equal(content.indexOf(target, idx + 1), -1, `Sync transform failed: ambiguous anchor [${label}]`);
  return content.slice(0, idx) + replacement + content.slice(idx + target.length);
}

async function editText(relPath, transformFn) {
  const fullPath = path.join(webuiDir, relPath);
  const before = (await readFile(fullPath, 'utf8')).replace(/\r\n/g, '\n');
  const after = transformFn(before).replace(/\r\n/g, '\n');
  assert.notEqual(after, before, `Sync transform produced no change for ${relPath}`);
  await writeFile(fullPath, after, 'utf8');
}

async function stripStandalonePwaFromIndexHtml() {
  const fullPath = path.join(webuiDir, 'index.html');
  const before = (await readFile(fullPath, 'utf8')).replace(/\r\n/g, '\n');
  let after = before.replace(/\s*<link\s+rel="manifest"[^>]*\/?>\n?/i, '\n');
  after = after.replace(/\s*<script\s+type="module">[\s\S]*?serviceWorker[\s\S]*?<\/script>\n?/i, '\n');
  if (after !== before) {
    await writeFile(fullPath, after, 'utf8');
  }
}

async function applyWebSpeakTransforms({ upstreamHasHostRuntime = false } = {}) {
  // Modern upstream NeteaseTSBot exposes src/hostRuntime.ts, which webui-overlay/src/hostRuntime.ts
  // cleanly replaces without any brittle string-anchor patching on views/utilities.
  if (upstreamHasHostRuntime) {
    await stripStandalonePwaFromIndexHtml();
    return;
  }

  // Legacy fallback for pre-hostRuntime upstream tags (e.g. <= v1.4.1)
  // 1. App.vue: WebSpeak status bar + bilingual revoked/readonly/host banner
  await editText('src/App.vue', (src) => {
    let out = replaceOnce(
      src,
      "import { DEMO_MODE } from './demoMode'",
      "import { DEMO_MODE } from './demoMode'\nimport { wsPluginState } from './webspeak'",
      'App.vue:import-wsPluginState'
    );
    if (out.includes('const { t, toggleLocale } = useI18n()')) {
      out = replaceOnce(
        out,
        'const { t, toggleLocale } = useI18n()',
        'const { t, bi, toggleLocale } = useI18n()',
        'App.vue:useI18n-bi'
      );
    } else {
      assert.match(
        out,
        /const\s*\{[^}]*\bbi\b[^}]*\}\s*=\s*useI18n\(\)/,
        'Sync transform failed: missing anchor [App.vue:useI18n-bi]'
      );
    }
    out = replaceOnce(
      out,
      'const isAuthRoute = computed(() => Boolean(route.meta.authPage))',
      [
        'const isAuthRoute = computed(() => Boolean(route.meta.authPage))',
        'const statusBarText = computed(() => {',
        "  if (wsPluginState.revoked) return bi('WebSpeak 应用会话已结束，请重新打开面板', 'WebSpeak session ended. Reopen the app panel.')",
        "  if (wsPluginState.isWebSpeak && wsPluginState.controlPolicy === 'readonly') return bi('只读模式 · 仅可浏览与查看状态', 'Read-only mode · Browse & view status only')",
        "  if (wsPluginState.isWebSpeak && wsPluginState.controlPolicy === 'host' && !wsPluginState.canControl) {",
        "    const hostName = wsPluginState.hostNickname || wsPluginState.hostId || bi('房主', 'Host')",
        "    return bi(`房主模式 · 当前由「${hostName}」控制播放`, `Host mode · Controlled by \"${hostName}\"`)",
        '  }',
        "  return ''",
        '})'
      ].join('\n'),
      'App.vue:statusBarText'
    );
    out = replaceOnce(
      out,
      '<div v-if="DEMO_MODE" role="note"',
      [
        '<div v-if="statusBarText" role="status" class="demo-banner flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 bg-blue-50 px-4 py-1.5 text-xs text-blue-900 md:px-6">',
        '          <span>{{ statusBarText }}</span>',
        '          <RouterLink v-if="!wsPluginState.revoked && wsPluginState.controlPolicy === \'host\'" to="/settings" class="font-semibold underline underline-offset-2">{{ bi(\'权限设置\', \'Permissions\') }}</RouterLink>',
        '        </div>',
        '        <div v-else-if="DEMO_MODE" role="note"'
      ].join('\n'),
      'App.vue:status-banner'
    );
    return out;
  });

  // 2. theme.ts: scoped localStorage key + WebSpeak host theme sync
  await editText('src/theme.ts', (src) => {
    let out = `import { getWebSpeakHostTheme, isWebSpeakRuntime, registerHostThemeSync, scopedKey } from './webspeak'\n\n${src}`;
    out = replaceOnce(
      out,
      "const THEME_STORAGE_KEY = 'tsbot-theme-mode'",
      "const THEME_STORAGE_KEY = scopedKey('tsbot-theme-mode')",
      'theme.ts:storage-key'
    );
    out = replaceOnce(
      out,
      "function detectPreferredTheme(): ThemeId {\n  if (typeof window !== 'undefined'",
      "function detectPreferredTheme(): ThemeId {\n  if (isWebSpeakRuntime()) {\n    return getWebSpeakHostTheme()\n  }\n  if (typeof window !== 'undefined'",
      'theme.ts:detectPreferredTheme'
    );
    out = replaceOnce(
      out,
      'export function applyTheme(mode: ThemeId): void {',
      'export function applyTheme(mode: ThemeId, persist = true): void {',
      'theme.ts:applyTheme-sig'
    );
    out = replaceOnce(
      out,
      '  try {\n    localStorage.setItem(THEME_STORAGE_KEY, mode)\n  } catch {\n  }',
      '  if (persist) {\n    try {\n      localStorage.setItem(THEME_STORAGE_KEY, mode)\n    } catch {\n    }\n  }',
      'theme.ts:applyTheme-persist'
    );
    out = replaceOnce(
      out,
      'export function initializeTheme(): ThemeId {\n  const mode = getInitialTheme()\n  applyTheme(mode)\n  return mode\n}',
      [
        'export function initializeTheme(): ThemeId {',
        '  const hasStored = Boolean(readStoredTheme())',
        '  const mode = getInitialTheme()',
        '  applyTheme(mode, hasStored)',
        '  registerHostThemeSync((hostTheme) => {',
        '    if (!readStoredTheme()) {',
        '      applyTheme(hostTheme, false)',
        '    }',
        '  })',
        '  return mode',
        '}'
      ].join('\n'),
      'theme.ts:initializeTheme'
    );
    return out;
  });

  // 3. playerSkin.ts: scoped localStorage keys
  await editText('src/playerSkin.ts', (src) => {
    let out = replaceOnce(
      src,
      "import { AMBIENT_PRESETS } from './utils/ambientPresets'",
      "import { AMBIENT_PRESETS } from './utils/ambientPresets'\nimport { scopedKey } from './webspeak'",
      'playerSkin.ts:import-scopedKey'
    );
    out = replaceOnce(out, "const SKIN_STORAGE_KEY = 'tsbot-player-skin'", "const SKIN_STORAGE_KEY = scopedKey('tsbot-player-skin')", 'playerSkin.ts:skin-key');
    out = replaceOnce(out, "const LAYOUT_STORAGE_KEY = 'tsbot-player-layout'", "const LAYOUT_STORAGE_KEY = scopedKey('tsbot-player-layout')", 'playerSkin.ts:layout-key');
    out = replaceOnce(out, "const OVERRIDE_STORAGE_KEY = 'tsbot-player-skin-overrides-v2'", "const OVERRIDE_STORAGE_KEY = scopedKey('tsbot-player-skin-overrides-v2')", 'playerSkin.ts:override-key');
    out = replaceOnce(out, "const COVER_SYNC_STORAGE_KEY = 'tsbot-player-cover-sync'", "const COVER_SYNC_STORAGE_KEY = scopedKey('tsbot-player-cover-sync')", 'playerSkin.ts:cover-sync-key');
    return out;
  });

  // 4. i18n/index.ts: scoped localStorage key + WebSpeak hostLanguage / configLocale sync
  await editText('src/i18n/index.ts', (src) => {
    let out = replaceOnce(
      src,
      "import { enUS } from './en-US'",
      "import { enUS } from './en-US'\nimport { getWebSpeakPreferredLanguage, isWebSpeakRuntime, registerHostLanguageSync, scopedKey } from '../webspeak'",
      'i18n/index.ts:import-webspeak'
    );
    out = replaceOnce(
      out,
      "const STORAGE_KEY = 'tsbot-locale'",
      "const STORAGE_KEY = scopedKey('tsbot-locale')",
      'i18n/index.ts:storage-key'
    );
    out = replaceOnce(
      out,
      '  const saved = normalizeLocale(stored)\n  if (saved) return saved\n  const nav = normalizeLocale(browserLang)',
      [
        '  const saved = normalizeLocale(stored)',
        '  if (saved) return saved',
        '  if (isWebSpeakRuntime()) {',
        '    const wsLocale = normalizeLocale(getWebSpeakPreferredLanguage())',
        '    if (wsLocale) return wsLocale',
        '  }',
        '  const nav = normalizeLocale(browserLang)'
      ].join('\n'),
      'i18n/index.ts:detectInitialLocale'
    );
    out = replaceOnce(
      out,
      '  return detected\n}\n\nexport function setLocale',
      [
        '  registerHostLanguageSync((lang) => {',
        '    if (!normalizeLocale(safeGetStorage(STORAGE_KEY))) {',
        '      const next = normalizeLocale(lang)',
        '      if (next) {',
        '        locale.value = next',
        '        syncDocumentLang(next)',
        '      }',
        '    }',
        '  })',
        '  return detected',
        '}',
        '',
        'export function setLocale'
      ].join('\n'),
      'i18n/index.ts:initI18n-sync'
    );
    return out;
  });

  // 5. utils/favorites.ts: scoped storage keys
  await editText('src/utils/favorites.ts', (src) =>
    replaceOnce(
      src,
      "const SONGS_KEY = 'tsbot:fav:songs'\nconst PLAYLISTS_KEY = 'tsbot:fav:playlists'",
      "import { scopedKey } from '../webspeak'\n\nconst SONGS_KEY = scopedKey('tsbot:fav:songs')\nconst PLAYLISTS_KEY = scopedKey('tsbot:fav:playlists')",
      'favorites.ts:storage-keys'
    )
  );

  // 6. utils/likesCache.ts: scoped IndexedDB database name
  await editText('src/utils/likesCache.ts', (src) =>
    replaceOnce(
      src,
      "const DB_NAME = 'tsbot_likes_cache_db'",
      "const DB_NAME = 'community.webspeak-tsbot:tsbot_likes_cache_db'",
      'likesCache.ts:db-name'
    )
  );

  // 7. utils/logger.ts: scoped log_level storage key
  await editText('src/utils/logger.ts', (src) => {
    let out = replaceOnce(
      src,
      "localStorage.getItem('tsbot_log_level')",
      "localStorage.getItem('community.webspeak-tsbot:log_level')",
      'logger.ts:getItem'
    );
    out = replaceOnce(
      out,
      "localStorage.setItem('tsbot_log_level',",
      "localStorage.setItem('community.webspeak-tsbot:log_level',",
      'logger.ts:setItem'
    );
    return out;
  });

  // 8. views/PlaylistsView.vue: scoped sessionStorage state key
  await editText('src/views/PlaylistsView.vue', (src) =>
    replaceOnce(
      src,
      "const STATE_KEY = 'tsbot:state:/playlists'",
      "const STATE_KEY = 'community.webspeak-tsbot:state:/playlists'",
      'PlaylistsView.vue:state-key'
    )
  );

  // 9. views/LikesView.vue: scoped sort preference storage key
  await editText('src/views/LikesView.vue', (src) => {
    let out = replaceOnce(
      src,
      "import { useI18n } from '../i18n'",
      "import { useI18n } from '../i18n'\nimport { serverStorageKey } from '../servers'",
      'LikesView.vue:import-serverStorageKey'
    );
    out = replaceOnce(
      out,
      "const SORT_STORAGE_KEY = 'tsbot:likes:sort'",
      "const SORT_STORAGE_KEY = serverStorageKey('tsbot:likes:sort')",
      'LikesView.vue:sort-key'
    );
    return out;
  });

  // 10. views/SearchView.vue: scoped search-history key + hash-safe RouterLink for /settings
  await editText('src/views/SearchView.vue', (src) => {
    let out = replaceOnce(
      src,
      "import { DEMO_MODE } from '../demoMode'",
      "import { serverStorageKey } from '../servers'\nimport { DEMO_MODE } from '../demoMode'\n\nconst SEARCH_HISTORY_KEY = serverStorageKey('search-history')",
      'SearchView.vue:search-history-key'
    );
    out = replaceOnce(
      out,
      "localStorage.getItem('search-history')",
      'localStorage.getItem(SEARCH_HISTORY_KEY)',
      'SearchView.vue:get-search-history'
    );
    out = replaceOnce(
      out,
      "localStorage.setItem('search-history',",
      'localStorage.setItem(SEARCH_HISTORY_KEY,',
      'SearchView.vue:set-search-history'
    );
    const cookieLinkReplacement = [
      '          <RouterLink',
      '            v-else',
      '            to="/settings"',
      '            class="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"',
      '          >',
      '            <Settings :size="16" />',
      "            {{ bi('配置与说明', 'Settings & Info') }}",
      '          </RouterLink>'
    ].join('\n');
    const routerCookieTarget = [
      '          <RouterLink',
      '            v-else',
      '            to="/cookie"',
      '            class="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"',
      '          >',
      '            <Settings :size="16" />',
      "            {{ t('search.configureQQ') }}",
      '          </RouterLink>'
    ].join('\n');
    const anchorCookieTarget = [
      '          <a',
      '            v-else',
      '            href="/cookie"',
      '            class="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"',
      '          >',
      '            <Settings :size="16" />',
      "            {{ t('search.configureQQ') }}",
      '          </a>'
    ].join('\n');
    if (out.includes(routerCookieTarget)) {
      out = replaceOnce(out, routerCookieTarget, cookieLinkReplacement, 'SearchView.vue:cookie-routerlink');
    } else {
      out = replaceOnce(out, anchorCookieTarget, cookieLinkReplacement, 'SearchView.vue:cookie-anchor-routerlink');
    }
    return out;
  });

  // 11. composables/useRealtimeEvents.ts: disable SSE EventSource inside WebSpeak sandbox (uses polling)
  await editText('src/composables/useRealtimeEvents.ts', (src) => {
    let out = replaceOnce(
      src,
      "import { DEMO_MODE } from '../demoMode'",
      "import { DEMO_MODE } from '../demoMode'\nimport { isWebSpeakRuntime } from '../webspeak'",
      'useRealtimeEvents.ts:import-webspeak'
    );
    out = replaceOnce(
      out,
      'function canUseEventSource(): boolean {\n  if (DEMO_MODE) return false',
      'function canUseEventSource(): boolean {\n  if (DEMO_MODE || isWebSpeakRuntime()) return false',
      'useRealtimeEvents.ts:guard-webspeak'
    );
    return out;
  });

  // 12. views/LyricsView.vue: scope per-track lyric offset localStorage key
  await editText('src/views/LyricsView.vue', (src) => {
    let out = replaceOnce(
      src,
      "import { useI18n } from '../i18n'",
      "import { useI18n } from '../i18n'\nimport { scopedKey } from '../webspeak'",
      'LyricsView.vue:import-scopedKey'
    );
    out = replaceOnce(
      out,
      "const LYRIC_OFFSET_STORAGE_KEY = 'tsbot-lyric-offsets'",
      "const LYRIC_OFFSET_STORAGE_KEY = scopedKey('tsbot-lyric-offsets')",
      'LyricsView.vue:lyric-offset-key'
    );
    return out;
  });

  // 13. components/SplashOverlay.vue: scope sessionStorage key
  await editText('src/components/SplashOverlay.vue', (src) =>
    replaceOnce(
      src,
      "const STORAGE_KEY = 'tsbot-splash-shown'",
      "const STORAGE_KEY = 'community.webspeak-tsbot:tsbot-splash-shown'",
      'SplashOverlay.vue:storage-key'
    )
  );

  // 14. index.html: strip standalone PWA manifest link & service worker registration in WebSpeak plugin builds
  await stripStandalonePwaFromIndexHtml();
}

function bumpSemver(current, mode) {
  const m = String(current).match(/^(\d+)\.(\d+)\.(\d+)/);
  assert.ok(m, `Cannot bump non-semver version: ${current}`);
  let major = Number(m[1]);
  let minor = Number(m[2]);
  let patch = Number(m[3]);
  if (mode === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (mode === 'minor') {
    minor += 1;
    patch = 0;
  } else if (mode === 'patch') {
    patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

function encodeShieldsBadge(value) {
  return encodeURIComponent(String(value).replace(/-/g, '--').replace(/_/g, '__'));
}

async function updateProjectMetadata({ pluginVersion, upstreamMeta }) {
  const pkgPath = path.join(root, 'package.json');
  const manifestPath = path.join(root, 'manifest.json');
  const configPath = path.join(root, 'server', 'config.mjs');
  const readmePath = path.join(root, 'README.md');

  const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
  pkg.version = pluginVersion;
  pkg.description = `TSBot (NeteaseTSBot) ${upstreamMeta.version} WebUI and safe backend proxy packaged as a WebSpeak API v2 application`;
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.version = pluginVersion;
  manifest.description = manifest.description.replace(
    /NeteaseTSBot\)\s+[0-9A-Za-z._@+/-]+/,
    `NeteaseTSBot) ${upstreamMeta.version}`
  );
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  let cfgSrc = (await readFile(configPath, 'utf8')).replace(/\r\n/g, '\n');
  assert.match(cfgSrc, /export const PLUGIN_VERSION = '[^']+';/, 'Missing PLUGIN_VERSION in server/config.mjs');
  cfgSrc = cfgSrc.replace(/export const PLUGIN_VERSION = '[^']+';/, `export const PLUGIN_VERSION = '${pluginVersion}';`);
  await writeFile(configPath, cfgSrc, 'utf8');

  let readme = (await readFile(readmePath, 'utf8')).replace(/\r\n/g, '\n');
  readme = readme.replace(
    /NeteaseTSBot \(TSBot\) [0-9A-Za-z._@+/-]+ 控制台/,
    `NeteaseTSBot (TSBot) ${upstreamMeta.version} 控制台`
  );
  readme = readme.replace(
    /https:\/\/img\.shields\.io\/badge\/upstream-NeteaseTSBot_[^"&]+/g,
    `https://img.shields.io/badge/upstream-NeteaseTSBot_${encodeShieldsBadge(upstreamMeta.version)}-4f46e5?style=flat-square`
  );
  readme = readme.replace(
    /https:\/\/img\.shields\.io\/badge\/version-v[^"&]+/g,
    `https://img.shields.io/badge/version-v${encodeShieldsBadge(pluginVersion)}-16a34a?style=flat-square`
  );
  readme = readme.replace(
    /\[`yichen11818\/NeteaseTSBot`\]\(https:\/\/github\.com\/yichen11818\/NeteaseTSBot\)（\*\*[^*]+\*\*，提交 `[0-9a-f]+`）/,
    `[\`yichen11818/NeteaseTSBot\`](https://github.com/yichen11818/NeteaseTSBot)（**${upstreamMeta.version}**，提交 \`${upstreamMeta.commit}\`）`
  );
  await writeFile(readmePath, readme, 'utf8');
}

async function writeGithubOutputs(entries) {
  const outFile = process.env.GITHUB_OUTPUT;
  if (!outFile) return;
  const lines = Object.entries(entries).map(([k, v]) => `${k}=${String(v)}`);
  await appendFile(outFile, `${lines.join('\n')}\n`, 'utf8');
}

async function copyNormalizedTree(srcDir, dstDir, relFiles) {
  for (const rel of relFiles) {
    const target = path.join(dstDir, rel);
    await mkdir(path.dirname(target), { recursive: true });
    const buf = await readNormalizedBuffer(path.join(srcDir, rel), rel);
    await writeFile(target, buf);
  }
}

async function cleanWebuiPreservingNodeModules() {
  await mkdir(webuiDir, { recursive: true });
  const entries = await readdir(webuiDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue;
    await rm(path.join(webuiDir, entry.name), { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const currentVersion = pkg.version;

  let prevMeta = null;
  try {
    prevMeta = JSON.parse(await readFile(upstreamMetaPath, 'utf8'));
  } catch {
    prevMeta = null;
  }

  const resolved = opts.source
    ? await resolveLocalSource(opts.source, opts)
    : await resolveRemoteSource(opts);

  try {
    const upstreamFiles = await listIncludedFiles(resolved.webDir);
    assert.ok(upstreamFiles.length > 0, 'No upstream web/ files found to sync');
    const webContentHash = await computeWebContentHash(resolved.webDir, upstreamFiles);
    const upstreamMeta = {
      ...resolved.meta,
      webContentHash,
      syncedAt: new Date().toISOString()
    };

    const webChanged = !prevMeta || prevMeta.webContentHash !== webContentHash;

    const shouldSync = opts.force || webChanged;
    const effectiveBump = opts.bump || (shouldSync ? 'patch' : 'none');
    const nextVersion = opts.version || (shouldSync && effectiveBump !== 'none' ? bumpSemver(currentVersion, effectiveBump) : currentVersion);

    await writeGithubOutputs({
      changed: shouldSync ? 'true' : 'false',
      upstream_version: upstreamMeta.version,
      upstream_commit: upstreamMeta.commit,
      upstream_short_sha: upstreamMeta.commit.slice(0, 7),
      plugin_version: nextVersion,
      version_changed: nextVersion !== currentVersion ? 'true' : 'false'
    });

    if (opts.checkOnly || !shouldSync) {
      console.log(
        shouldSync
          ? `Upstream web/ changed: ${prevMeta?.version || 'none'} -> ${upstreamMeta.version} (${upstreamMeta.commit.slice(0, 7)})`
          : `Upstream web/ already up to date (${upstreamMeta.version} @ ${upstreamMeta.commit.slice(0, 7)}, hash ${webContentHash.slice(0, 12)}). No changes needed.`
      );
      return;
    }

    if (opts.dryRun) {
      console.log(`[dry-run] Would sync ${upstreamFiles.length} files from ${upstreamMeta.repo} (${upstreamMeta.version} @ ${upstreamMeta.commit.slice(0, 7)}) -> plugin v${nextVersion}`);
      return;
    }

    const upstreamHasHostRuntime = upstreamFiles.includes('src/hostRuntime.ts');

    // 1. Clean webui/ (preserving node_modules for fast local iteration) and copy normalized upstream web/
    await cleanWebuiPreservingNodeModules();
    await copyNormalizedTree(resolved.webDir, webuiDir, upstreamFiles);

    // 2. Apply WebSpeak-owned overlay files
    const overlayFiles = await listIncludedFiles(overlayDir);
    assert.ok(overlayFiles.length > 0, 'webui-overlay/ is empty');
    await copyNormalizedTree(overlayDir, webuiDir, overlayFiles);

    // 3. Apply WebSpeak transforms (zero source anchors when upstream provides src/hostRuntime.ts)
    await applyWebSpeakTransforms({ upstreamHasHostRuntime });

    // 4. Write upstream.json and synchronize package/manifest/config/README versions
    await writeFile(upstreamMetaPath, `${JSON.stringify(upstreamMeta, null, 2)}\n`, 'utf8');
    await updateProjectMetadata({ pluginVersion: nextVersion, upstreamMeta });

    console.log(
      `Synced ${upstreamFiles.length} upstream files + ${overlayFiles.length} overlay files from ${upstreamMeta.repo} (${upstreamMeta.version} @ ${upstreamMeta.commit.slice(0, 7)}) -> plugin v${nextVersion}`
    );
  } finally {
    await resolved.cleanup();
  }
}

main().catch((err) => {
  console.error(err?.stack || err?.message || String(err));
  process.exit(1);
});
