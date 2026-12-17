# hgweb · 红果剧场内置后端（hongguo-web 服务端）

本目录是开源项目 **hongguo-web** 的服务端代码副本，供「红果研究台」的「红果剧场」页面在**本机**提供红果短剧的公开搜索、榜单、分集、播放（纯 JS 去 CENC）、下载与封面代理能力。

## 来源与许可

- 上游项目：<https://github.com/sunnysky123/hongguo-web>
- 版本：`hongguo-web 1.4.2`（`package.json` 原样保留）
- 许可：**MIT**，完整许可见 [`LICENSE`](./LICENSE)（上游版权声明保留，未改动）
- 本目录只包含服务端 `server/`、根 `package.json`、`LICENSE` 与这份说明；未包含上游的浏览器前端 `web/`、启动脚本 `scripts/`、截图与自检之外的示例文件。`server/src/selftest.js` 随 `server/` 一并保留，可执行 `--selftest`。

## 用途

「红果剧场」（`../theater.mjs` + `../ui-theater.js`）不直接引用本目录的可写路径，而是：

1. 首次启动时把本目录复制到研究台数据目录下的 `hgweb-app/`（见 `theater.mjs` 的 `ensureHgwebApp`），并写入 `.hgweb-bundle.json` 版本标记（`package.json` 版本 + 包修订号）；标记一致且核心文件存在时直接复用；
2. 从该可写副本 spawn `server/src/main.js`（Node 用 `process.execPath`；临时空闲端口；`cwd=hgweb-app/`），以 `PORT`、`BIND_HOST=127.0.0.1`、`HG_OPEN_BROWSER=false`、`HONGGUO_DATA_DIR=<data>/hgweb-data`、`HONGGUO_DOWNLOAD_DIR=<data>/hgweb-downloads`、`HONGGUO_CONFIG=hgweb-app/server/config/config.json` 启动；
3. 经 `/api-key` 取本地链路密钥，代理 `/search`、`/rank`、`/episodes`、`/stream`、`/video_url`、`/img`、`/download/task` 等接口。

这样安装目录（如只读的 `/opt/radarapp/runtime`）无需可写：hongguo-web 的密钥文件 `server/config/apikeys.json` 落在可写副本 `hgweb-app/`，视频缓存 `stream-cache` 落在 `hgweb-data/stream-cache`，下载成品落在 `hgweb-downloads/<剧名>/第N集.mp4`。

## 直接运行（调试用）

```sh
cd hgweb
PORT=8123 BIND_HOST=127.0.0.1 HG_OPEN_BROWSER=false \
HONGGUO_DATA_DIR=/tmp/hgweb-data HONGGUO_DOWNLOAD_DIR=/tmp/hgweb-dl \
node server/src/main.js
```

常用接口（除 `/api-key`、`/health` 外需 `x-api-key` 头或 `?api_key=`）：

- `GET /api-key` → `{api_key}`
- `GET /health`
- `GET /search?q=&limit=12`
- `GET /rank?board=hot|recommend|new&limit=30`
- `GET /episodes?series_id=`
- `GET /stream?vid=`（支持 Range；`/stream?series_id=&ep=` 亦可）
- `GET /video_url?vid=`
- `GET /img?url=`（封面白名单代理）
- `POST /download/task` `{series_id,start,end}`、`GET /download/task?id=`（下载落盘 `$HONGGUO_DOWNLOAD_DIR/<剧名>/第N集.mp4`）

环境变量：`PORT`、`BIND_HOST`、`HG_OPEN_BROWSER`、`HONGGUO_DATA_DIR`、`HONGGUO_DOWNLOAD_DIR`，其余见 `server/config/config.json` 与 `server/src/util/config.js`。

## 「红果剧场」用到的上游接口与对应代理路由（`../theater.mjs`）

| 研究台路由（`/api/theater/...`） | 上游 hgweb 接口 | 说明 |
| --- | --- | --- |
| `GET search?q=` | `GET /search?q=&limit=12` | 归一化为 `{items:[{id,title,description,episodes,cover,heat}]}` |
| `GET rank?board=hot\|recommend\|new` | `GET /rank?board=&limit=30` | 同一条目形状 + `rank` |
| `GET episodes?series_id=` | `GET /episodes?series_id=` | 剔除 `celebrities` 等，只留元信息与分集核心字段 |
| `GET stream?vid=` / `?series_id=&ep=` | `GET /stream` | 透传 Range 与 206/200、`content-range`/`content-type`，流式 pipe；客户端中断会收掉上游请求 |
| `GET video_url?vid=` | `GET /video_url?vid=` | 透传直链与 `playable`/`codec` |
| `GET img?u=` | `GET /img?url=` | 封面白名单由 hgweb 校验 |
| `POST download` / `GET task?id=` | `POST /download/task` / `GET /download/task?id=` | 任务快照归一化为 `running\|done\|error` |
| `GET danmaku?series_id=&episode_id=` | openhongguo `listDanmaku`（不是 hgweb） | 本集 `episode_id` 即 hgweb 分集的 `vid`；最多 4 页/约 360 条，缓存 10 分钟 |
| `POST parse` / `GET job?id=` | 组合 download task + 分集 + 弹幕 + 本机 `extract.mjs` | 后台任务；每集生成 Markdown + SRT 存入共享剧本库 `report` |

注意：`parse` 的 `job.error` 是中文短句（如「本机识别环境未配置」「下载失败」），详细原因在 `job.steps[].detail`。弹幕的 `partial` 表示样本不完整（接口只下发精选样本，且服务端 `total` 通常大于可采集条数）。

## 说明与边界

- 该项目通过红果公开接口匿名访问，签名、解密、下载均在本机进程内完成；仅供研究学习，请遵守平台条款与版权要求，不要用于商业用途或传播受版权保护的内容。
- 上游接口、字段与风控可能变化，相关适配与维护由上游项目负责；本目录未改动其源码逻辑。
- 「红果剧场」的剧本解析（`../extract.mjs`）只对本机已下载的公开视频做语音转写，产出的是**本机转写稿**，不是原始拍摄剧本。
