<div align="center">

<img src="client/favicon.svg" width="64" height="64" alt="TSBot Music WebUI" />

<h1>TSBot Music WebUI · WebSpeak 插件</h1>

<p><strong>把 NeteaseTSBot (TSBot) v1.3.1-7-g38d39f0 控制台与全景播放页完整移植为 WebSpeak API v2 应用（<code>.wplugin</code>）</strong></p>

<p>
  <img src="https://img.shields.io/badge/plugin_id-community.webspeak--tsbot-2563eb?style=flat-square" alt="Plugin ID" />
  <img src="https://img.shields.io/badge/version-v1.1.1-16a34a?style=flat-square" alt="Plugin Version" />
  <img src="https://img.shields.io/badge/upstream-NeteaseTSBot_v1.3.1--7--g38d39f0-4f46e5?style=flat-square" alt="Upstream NeteaseTSBot" />
  <img src="https://img.shields.io/badge/WebSpeak-API_v2_(v0.3.0+)-0f766e?style=flat-square" alt="WebSpeak API v2" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License" />
  </a>
  <img src="https://img.shields.io/badge/Node-%E2%89%A522_(0_runtime_deps)-339933?style=flat-square" alt="Node 22+" />
</p>

</div>

---

## 界面预览 / Preview

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-player.png" alt="Fullscreen Player (AMLL Flow)" /><br />
      <sub><b>全景播放页（逐字流体 + 流光动态背景）</b></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-console.png" alt="Web Console Queue" /><br />
      <sub><b>Web 控制台队列与底栏播控</b></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-settings.png" alt="WebSpeak协同与权限设置页" /><br />
      <sub><b>WebSpeak 协同权限、输出音效与个人 Cookie</b></sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-guide.png" alt="Unconfigured Setup Guide" /><br />
      <sub><b>未配置引导页（每 3 秒自动检测生效）</b></sub>
    </td>
  </tr>
</table>

<details>
<summary>查看深色窄屏浮窗与房主模式预览</summary>

<div align="center">
  <br />
  <img src="docs/preview-narrow-dark.png" width="320" alt="Dark Narrow Panel in Host Mode" />
  <br />
  <sub><b>跟随 WebSpeak 宿主深色主题 · 房主控制横幅与响应式队列</b></sub>
</div>

</details>

## 功能特性

- **同步最新 TSBot WebUI（含 v1.3+ / v1.4 全量特性）**：支持 **网易云音乐、QQ 音乐、酷狗音乐、Jellyfin 媒体库、Bilibili 音频（含分 P / 合集 / 收藏夹 / 字幕）、yt-dlp 搜索解析、直链流与本地曲库**、一键分享链接识别、已存队列保存与加载、歌单广场、队列拖拽排序、IndexedDB 喜欢歌曲缓存、本地收藏与最近播放。
- **中英双语界面与宿主联动**：自动跟随 WebSpeak 宿主语言或公开配置 `locale`，并在顶栏提供一键中英切换，用户选择独立持久化在插件命名空间存储中。
- **全景播放页与「氛围工坊」**：支持 5 套布局（经典两栏 / 居中画板 / 逐字流体 AMLL / 黑胶唱机 / Hi-Fi 磁带机）、4 种动态背景（流光 / 晴空 / 极光 / 柔雾）、24 组原创预设、OKLab 封面自动取色及全中文参数调参。
- **16 套控制台主题与宿主自动同步**：内置 8 浅 8 深共 16 套 WCAG 对比度校验主题；首次进入未手动切换时自动跟随 WebSpeak 宿主日间/夜间模式，支持在界面内自由挑选并保存。
- **播控与输出音效**：支持四态播控循环、鼠标滚轮微调音量，以及与「氛围工坊」视觉统一的毛玻璃「输出音效」悬浮面板。
- **多房间权限与多服务器路由**：支持 `everyone` / `host`（房主自动交接、接管与移交） / `readonly` 三种播控策略，并支持按 TeamSpeak `target` 或 `scope.key` 路由到不同的 TSBot 后端。
- **开箱即用零外部运行依赖**：`server/` 仅使用 Node 22+ 内置模块实现；附带 [WebSpeak + TSBot 一体化 Docker Compose](deploy/docker-compose.integrated.yml) 快速起服方案；仓库内置 `webui-overlay/` 与自动上游同步 Action，持续跟随 `NeteaseTSBot` 最新前端构建。

## 上游归属与许可证

- 本插件基于 [`yichen11818/NeteaseTSBot`](https://github.com/yichen11818/NeteaseTSBot)（**v1.3.1-7-g38d39f0**，提交 `38d39f0847f8e3434dc7df31991c8f5db877407e`）的前端工程进行最小化 WebSpeak API v2 适配打包。
- 仓库与插件包均采用 **MIT** 许可证，完整文本见 [LICENSE](LICENSE) 与包内 `client/LICENSE.txt`。

## 安全边界设计

为确保在 WebSpeak 多人共用同一应用源的前提下不泄漏后台或宿主机权限，插件后端执行严格的 fail-closed 过滤：

| 保护项 | 实现方式 |
| --- | --- |
| **管理面与账号接口隔离** | 明确拦截 `/admin/*`、`/auth/login`、`/auth/change-password`、`/auth/logout`、`/qqmusic/login/*`、`/external/*`、`/upload/media*` 及配置/资源写入路由（返回 `403`），管理员配置、共享平台登录与大文件上传统一保留在 TSBot 原后台，并在 `/features` 与 `/config/public` 中强制 `upload_media_enabled: false`。 |
| **白名单路由与控权校验** | 仅代理用户点歌、歌单、队列、歌词、播放状态与音频参数接口；写操作按 `controlPolicy`（`everyone` / `host` / `readonly`）鉴权。 |
| **敏感头与响应过滤** | 剥离浏览器 `cookie`、`authorization`、`origin`、`referer`、`x-webspeak-*` 与上游 `set-cookie`；不向前端或状态接口暴露 `baseUrl` 与 `apiToken`。 |
| **SSRF 防护封面代理** | `/api/webspeak/cover` 仅允许 HTTPS（或默认白名单 CDN 的 HTTP→HTTPS 升级），限制默认端口 80/443，校验证书域后缀并先通过 DNS 解析拦截所有回环、私网（RFC1918/CGNAT/ULA/Link-local）及保留 IP，禁止重定向并仅转发栅格图片（拒绝 SVG）。 |
| **浏览器存储命名空间** | 所有 `localStorage` / `sessionStorage` 键名均加 `community.webspeak-tsbot:` 前缀，避免与同独立源上的其他 WebSpeak 插件冲突；不持久化或记录临时 `serverUrl` 凭据。 |

## 后台配置说明

> 注意：WebSpeak 后台字段与 `activate()` 参数名字面方向相反：
> - 后台表单里的 **私密配置（`serverConfig`）** 加密存储后作为 `config` 传入后端 `activate({ config })`；
> - 后台表单里的 **公开配置（`config`）** 所有参与者可见，传入 `publicConfig` 及 `window.webspeak.config`。
> 完整示例见 [config.example.json](config.example.json)。

### 私密配置（`serverConfig`）

| 键名 | 类型 | 必填 | 默认值 / 取值范围 | 说明 |
| --- | --- | --- | --- | --- |
| `baseUrl` | `string` (HTTP/HTTPS URL) | 是（未配目标映射时） | 示例 `"http://127.0.0.1:8009"` | WebSpeak **后端容器/进程**可访问到的 TSBot FastAPI 地址（非用户浏览器地址）。未配置时前端保持引导页且后端不崩溃。 |
| `baseUrlByTarget` | `object` (`host:port -> URL`) | 否 | `{}` | 多 TS 服务器场景下按真实 TS `host:port`（大小写及 `#port` 自动归一化）映射到不同 TSBot 后端。 |
| `baseUrlByScope` | `object` (`scopeKey -> URL`) | 否 | `{}` | 按 WebSpeak `scope.key` 精确映射到对应 TSBot 实例（优先级高于 `baseUrlByTarget` 与 `baseUrl`）。 |
| `apiToken` | `string` | 否 | `""` | 可选 Bearer Token；仅当对应 TSBot 服务启用了前置代理/网关 Bearer 校验时填写（由 `Authorization: Bearer` 附加，不会下发给浏览器）。 |
| `requestTimeoutMs` | `integer` | 否 | `12000` (`1000..60000`) | 代理转发上游 TSBot API 的单次请求超时时间（毫秒）。 |
| `maxResponseBytes` | `integer` | 否 | `4194304` (`65536..16777216`) | 普通 API 响应最大字节数（默认 4 MiB）。 |
| `maxRequestBytes` | `integer` | 否 | `262144` (`4096..2097152`) | 请求体最大字节数（默认 256 KiB）。 |
| `maxCoverBytes` | `integer` | 否 | `2097152` (`65536..8388608`) | 封面与资源代理最大字节数（默认 2 MiB）。 |
| `coverAllowedHosts` | `string[]` | 否 | `[]`（使用内置 `music.126.net`, `hdslb.com`, `y.qq.com`, `gtimg.cn`, `kugou.com`, `ytimg.com`, `ggpht.com`） | 覆盖允许封面代理的域名后缀白名单。 |

### 公开配置（`config`）

| 键名 | 类型 | 必填 | 默认值 / 可选值 | 说明 |
| --- | --- | --- | --- | --- |
| `controlPolicy` | `string` | 否 | `"everyone"` (`everyone` \| `host` \| `readonly`) | `everyone` 允许所有人控制；`host` 仅房主可播控（支持离开自动顺延、空闲接管与移交）；`readonly` 仅可浏览与查看状态。 |
| `allowAudioFx` | `boolean` | 否 | `true` | 为 `false` 时禁止通过插件调整 `/voice/fx` 并锁定前端音效界面。 |
| `allowPersonalNetease` | `boolean` | 否 | `true` | 是否允许用户携带浏览器本地保存的个人网易云 Cookie 访问「我喜欢的」等个人接口。 |
| `coverProxyEnabled` | `boolean` | 否 | `true` | 是否通过 `/api/webspeak/cover` 代理音乐平台专辑封面（避免防盗链与跨域画布取色受限）。 |
| `webUiUrl` | `string` (HTTP/HTTPS URL) | 否 | `""` | 可选的 TSBot 独立管理控制台公开地址；配置后在插件「设置」页展示跳转入口。 |
| `rateLimitPerMinute` | `integer` | 否 | `240` (`30..1200`) | 每个参与者在当前作用域下每分钟允许的代理请求次数上限。 |
| `locale` | `string` | 否 | `"auto"` (`auto` \| `zh` \| `en`) | 引导页语言覆盖（默认为 `"auto"` 自动匹配 `webspeak` 上下文或浏览器语言）。 |

## 一体化 Docker 启动（WebSpeak + TSBot）

如果你需要把 **WebSpeak 客户端网关** 与 **TSBot 音乐机器人** 一键同步拉起，直接使用 [deploy/docker-compose.integrated.yml](deploy/docker-compose.integrated.yml) 并参照 [deploy/README.md](deploy/README.md) 与 [Caddyfile.example](deploy/Caddyfile.example) 完成环境变量与独立插件源反代配置即可：

```bash
cd deploy
cp tsbot.env.example tsbot.env   # 修改 TSBOT_COOKIE_KEY
docker compose -f docker-compose.integrated.yml --env-file tsbot.env up -d
# 如需一并启动网易云 API 服务：
docker compose -f docker-compose.integrated.yml --env-file tsbot.env --profile netease up -d
```

启动后在 WebSpeak `/admin/plugins` 安装 `community.webspeak-tsbot`（或手动上传 `packages/webspeak-tsbot.wplugin`），在后台私密配置中填写 `{"baseUrl": "http://127.0.0.1:8009"}` 即可启用。

## 本地构建与发布流程

环境要求：**Node.js ≥ 22**。插件后端与打包校验脚本零运行时依赖；仅修改 `webui/` 并重新编译前端时需要安装 `webui/` 的构建依赖：

```bash
# 从本地或 GitHub 上游同步最新 NeteaseTSBot/web 并应用 webui-overlay/
npm run sync:upstream -- --ref main --bump patch
# （或从本地仓库同步）npm run sync:upstream -- --source ../NeteaseTSBot --bump patch

# （仅改过 webui/ 时需要）编译前端产物并生成引导壳预加载资源路径
cd webui && npm ci && cd ..
npm run build:webui

# 打包 .wplugin、运行全部单测/集成测试并做源码逐字节与可复现校验
npm run verify
```

提交到官方目录的两步锁定提交流程：

```bash
git add -A
git commit -m "feat: release v1.0.0"
npm run metadata -- "$(git rev-parse HEAD)"
node scripts/check.mjs --require-metadata
git add plugin.json
git commit -m "build: pin plugin.json metadata"
git push origin main
```

## 验证范围与边界 / Verification Scope

- `npm run verify` 包含 11 项 Node 原生单元与集成测试及构建一致性校验（使用内存模拟 TSBot HTTP 服务、模拟 DNS 解析与本地 `activate()` 上下文，覆盖未配置引导、路由隔离、管理员禁写、`host/readonly/everyone` 权限与离开顺延、`dataDir` 房间持久化、`allowAudioFx`、SSRF 封面拦截、Cookie 剥离及可复现打包）。
- 浏览器联调在本地独立模拟 WebSpeak API v2 运行时（`http://127.0.0.1:4181`）下通过真实 Chromium 完成：覆盖未配置引导页、完整控制台队列、全屏 AMLL 双语歌词与切歌控制、`/settings` 协同页、以及窄屏（`420×740`）自动同步宿主深色主题（0 console 错误、0 横向溢出）。
- 上述测试均使用模拟上游与本地 API v2 宿主适配器，**不等同于**公网跨主机、真实 TeamSpeak 音频链路及完整 WebSpeak 生产网关下的端到端运行验收。
