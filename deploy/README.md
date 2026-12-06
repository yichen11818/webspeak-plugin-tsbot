# WebSpeak + TSBot 一体化 Docker 启动指南

本目录提供一套基于官方预构建镜像的一键联动编排，把 **WebSpeak 客户端网关**、**TSBot 音乐机器人（`voice-service` / `backend` / `web`）** 与可选 **NeteaseCloudMusicApi** 放在同一个 Compose 文件里启动。

## 端口与网络规划

| 服务 | 默认端口 | 用途说明 |
| --- | --- | --- |
| `webspeak` (`host` 网络) | `3040` / `3041` / `3042` + WebRTC UDP | 主站界面、语音网关与独立源插件运行时 |
| `backend` | `127.0.0.1:8009` | TSBot FastAPI 后端，仅绑定回环供 `webspeak` 插件代理与 `tsbot-web` 访问 |
| `tsbot-web` | `8080` | TSBot 独立管理后台（配置 TS 服务器、会员 Cookie、头像等） |
| `netease-api`（可选） | `127.0.0.1:3000` | `--profile netease` 启动网易云转发服务；容器内通过 `http://netease-api:3000/` 访问 |

## 1. 准备环境变量

```bash
cd deploy
cp tsbot.env.example tsbot.env
```

编辑 `deploy/tsbot.env`，把 `TSBOT_COOKIE_KEY` 替换为 `openssl rand -hex 32` 生成的随机密钥。

## 2. 启动全部服务

```bash
# 不含网易云转发（仅用 QQ 音乐 / B 站，或已有外部 NeteaseCloudMusicApi）
docker compose -f docker-compose.integrated.yml --env-file tsbot.env up -d

# 如需一并启动网易云 API 容器：
docker compose -f docker-compose.integrated.yml --env-file tsbot.env --profile netease up -d
```

> 若公网域名通过 HTTPS 访问 WebSpeak，请提前配置独立插件源（如 `https://apps.example.com`，参考 `Caddyfile.example`）并写入 `tsbot.env` 中的 `WEBSPEAK_PLUGIN_PUBLIC_ORIGIN`，或在 WebSpeak 管理后台「插件管理 → 应用运行时」保存。

## 3. 初始化 TSBot 机器人

1. 打开 TSBot 独立控制台 `http://<服务器IP>:8080`。
2. 从 `deploy/logs/initial-admin-password.txt` 读取初始管理员密码，登录并修改密码。
3. 按向导配置 TSBot 要加入的 TeamSpeak 3/6 地址与频道、音质及平台 Cookie；若使用 `--profile netease`，网易云 API 地址填写 `http://netease-api:3000/`。

## 4. 在 WebSpeak 中安装并启用插件

1. 打开 WebSpeak 管理台 `/admin/plugins`。
2. 从官方插件商店安装 **`TSBot Music WebUI` (`community.webspeak-tsbot`)**，或手动上传仓库 `packages/webspeak-tsbot.wplugin`。
3. 审核代码与配置作用域后，在「高级配置 → 私密配置（`serverConfig`）」填写：
   ```json
   {
     "baseUrl": "http://127.0.0.1:8009"
   }
   ```
4. 勾选信任并启用，加入语音房间后即可从插件入口直接打开 TSBot 音乐控制台与全景播放页。
