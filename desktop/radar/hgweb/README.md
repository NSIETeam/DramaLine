# hgweb · 红果剧场内置后端（hongguo-web 服务端）

本目录是开源项目 **hongguo-web** 的服务端代码副本，供「红果研究台」的「红果剧场」页面在**本机**提供红果短剧的公开搜索、榜单、分集、播放（纯 JS 去 CENC）、下载与封面代理能力。

## 来源与许可（**请先读 [`NOTICE.md`](./NOTICE.md)**）

- 上游项目：<https://github.com/sunnysky123/hongguo-web>
- 版本：`hongguo-web 1.4.2`（`package.json` 原样保留）
- 上游整体许可：**MIT**，完整许可见 [`LICENSE`](./LICENSE)（上游版权声明保留，未改动）。
- **重要例外（GPL-3.0-only）**：本目录随包包含 GPL-3.0-only 来源的签名/取流代码，**不受 MIT 覆盖**：
  - `server/src/core/thl-sign.js`（vendor 便携签名器，源自 `never88gone/THLRedGuo`；文件头标注 GPL-3.0-only）
  - `server/src/core/pure-sign.js`（签名入口，转发 `thl-sign.js`；标注 GPL-3.0-only）
  - `server/src/service/app-source.js`（含移植自 `N3urda/hongguoTV` 的 GPL-3.0-only v5 取流/签名逻辑）
  - `server/src/service/playback-device.js`（ttEncrypt 注册协议移植自 `tsukiyo-zero/hongguoTV`，GPL-3.0-only）
  - GPL-3.0 全文：[`LICENSE-GPL-3.0.txt`](./LICENSE-GPL-3.0.txt)；来源、对应源码与再分发要求详见 [`NOTICE.md`](./NOTICE.md)。**对应源码即随包文件**（上述文件本身），原声明均保留。
- 评论列表对 GPL 的复用：研究台 `../theater.mjs` 在内存中 `Module._compile` 加载 `thl-sign.js`，仅复用其内部已有 `buildAccountRequest`，**未改算法/常量/磁盘文件**；但再分发时仍需遵守 GPL-3.0-only 与 MIT 的要求。
- 再分发前请务必按 `NOTICE.md` 核对 GPL-3.0-only 与 MIT 义务，并建议由法务/合规确认；**本目录不声称已获得法律意见**。
- 本目录只包含服务端 `server/`、根 `package.json`、`LICENSE`、`NOTICE.md`、`LICENSE-GPL-3.0.txt` 与这份说明；未包含上游的浏览器前端 `web/`、启动脚本 `scripts/`、截图与自检之外的示例文件。`server/src/selftest.js` 随 `server/` 一并保留，可执行 `--selftest`。

## 用途

「红果剧场」（`../theater.mjs` + `../ui-theater.js`）不直接引用本目录的可写路径，而是：

1. 首次启动时把本目录复制到研究台数据目录下的 `hgweb-app/`（见 `theater.mjs` 的 `ensureHgwebApp`），并写入 `.hgweb-bundle.json` 版本标记（`package.json` 版本 + 包修订号）；标记一致且核心文件存在时直接复用；复制时**排除**运行期文件 `server/config/apikeys.json`、`server/stream-cache/`、`server/download/`（防止开发机残留密钥/缓存被带入数据目录）；
2. 从该可写副本 spawn `server/src/main.js`（Node 用 `process.execPath`；临时空闲端口；`cwd=hgweb-app/`），以 `PORT`、`BIND_HOST=127.0.0.1`、`HG_OPEN_BROWSER=false`、`HONGGUO_DATA_DIR=<data>/hgweb-data`、`HONGGUO_DOWNLOAD_DIR=<data>/hgweb-downloads`、`HONGGUO_CONFIG=hgweb-app/server/config/config.json` 启动；
3. 经 `/api-key` 取本地链路密钥，代理 `/search`、`/rank`、`/episodes`、`/stream`、`/video_url`、`/img`、`/download/task` 等接口；
4. **权限收紧**：启动/取 key 后把 `<data>/hgweb-app/server/config/apikeys.json` 设为 `0600`（`keystore.js` 写入时也以 `0600` 创建并 chmod），`<data>/hgweb-app`、`server/config`、`hgweb-data`、`hgweb-downloads` 目录设为 `0700`；旧数据目录里已存在的 `apikeys.json` 在启动时同样收紧。只改可写数据副本，不触碰只读安装目录。

这样安装目录（如只读的 `/opt/radarapp/runtime`）无需可写：hongguo-web 的密钥文件 `server/config/apikeys.json` 落在可写副本 `hgweb-app/`，视频缓存 `stream-cache` 落在 `hgweb-data/stream-cache`，下载成品落在 `hgweb-downloads/<剧名>/第N集.mp4`。

## 本目录相对上游的本地最小改动

除以下最小安全加固/错误映射/文档外，上游 `hongguo-web 1.4.2` 的业务逻辑与原功能保持不变；所有改动均保留原许可声明（详见 [`NOTICE.md`](./NOTICE.md)）：

| 文件 | 改动 |
| --- | --- |
| `server/src/service/stream.js` | `cachePaths(vid, quality)` 对 `vid` 做纯数字校验（`/^\d{1,30}$/`）并校验解析结果仍在 `stream-cache` 内，阻断 `../`、绝对路径、分隔符导致的缓存路径穿越（CWE-22）；正常 vid 缓存文件名不变 |
| `server/src/server.js` | `/stream` 直接调用时兜底校验 `vid`/`series_id` 为纯数字（非法 400）；`/video_url` 在只有 BVC2 片源时返回 `200 + codec=bytevc2 + playable=false + detail`（不再误报 404「无直链」）；上游取流失败（空响应/限流/熔断等）返回 `502 + detail`，确实无直链时保留 `404`；`urlInfo()` 记录非 BVC2 异常原因 |
| `server/src/core/keystore.js` | `apikeys.json` 以 `0600` 写入并 chmod；`config` 目录尽量收紧为 `0700` |
| `server/src/service/download.js` | `GET/POST /download/task` 快照增量补充 `files:[{index,size}]`（已成功落盘分集），供调用方显示真实文件名；原字段不变 |
| `server/src/service/app-source.js` | 播放取流每次注册一个全新匿名设备身份（`getPlaybackDevice({fresh:true})`），空响应时换新身份重试一次；修复同一身份复用后被上游判空导致「第一集能播、第二集起播不了」 |

## `/video_url` 的现状与使用约定（重要）

- 路由与参数名本身正确：`GET /video_url?vid=<19位数字>`，`theater.mjs` 透传为 `GET /api/theater/video_url?vid=`。
- **上游行为不稳定**：上游播放取流接口可能按匿名设备身份/出口限流返回 `HTTP 200 + 空响应`（见 `server/src/service/upstream-guard.js` 注释），连续空响应还会触发本服务熔断冷却（30s 起、退避至最多 5 分钟）。此时 `urlInfo()` 取不到直链，`/video_url` 如实返回错误（上游确实无直链时 `404「无直链」`；上游取流失败时 `502 + detail`，如「上游播放接口连续…已暂停请求…」）。实测同一集在全新进程/身份下可返回 `200（codec=bytevc1/HEVC、1080p、playable=true）`，连续请求后同一进程变为 `404/502`；新进程/冷却后可能恢复 200。**根因是上游取流不稳定，不是路由/参数错误；上游也不提供稳定、可依赖的匿名直链。**
- 因此约定：**当前上游不提供稳定匿名直链，`/video_url` 仅作可选预检、失败静默回退**。研究台 UI 在选集后调用一次 `/api/theater/video_url?vid=`（超时/失败静默回退，不阻塞播放）：
  - 返回 `playable=false` 或 `codec=bytevc2` 时，在播放器区域提示「本集仅提供 ByteVC2（H.266/VVC）片源，浏览器无法直接解码；请点『下载本集』后使用本地播放器」，不设置 `<video>.src`；
  - 返回 `codec`/`definition` 时在 `#tgNowMeta` 标注（如 `HEVC 1080p`），取不到则不编造；
  - 返回 404/502/超时则静默继续用 `/api/theater/stream?vid=` 播放；播放失败时优先展示接口 `detail`/BVC2 文案，否则给出 HEVC/BVC2 兼容性提示与「下载本集」引导。
- 播放流本身（`/stream`）仍走缓存/实时解密：只有 BVC2 时返回 `415 + code BVC2_ONLY + detail`；其余失败返回 `502 + detail`。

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
| `GET video_url?vid=` | `GET /video_url?vid=` | 可选预检：透传直链与 `playable`/`codec`/`definition`/`detail`；BVC2-only 返回 200+`playable=false`；上游取流失败 502+`detail`，确实无直链 404「无直链」；失败时 UI 静默回退到 `/stream` |
| `GET img?u=` | `GET /img?url=` | 封面白名单由 hgweb 校验（`IMG_HOSTS`） |
| `POST download` / `GET task?id=` | `POST /download/task` / `GET /download/task?id=` | 任务快照归一化为 `running\|done\|error`，含 `files:[{index,size}]`；`id` 须匹配 `/^[A-Za-z0-9_-]{1,64}$/` |
| `GET danmaku?series_id=&episode_id=` | openhongguo `listDanmaku`（不是 hgweb） | 本集 `episode_id` 即 hgweb 分集的 `vid`；最多 4 页/约 360 条，缓存 10 分钟 |
| `GET comments?series_id=&episode_id=&page=` | 红果公开匿名评论接口（不是 hgweb 路由；签名复用 `thl-sign.js`） | 剧集/作品条目级评论（与分集弹幕是两套数据）；最多 2 页 / 100 条，缓存 10 分钟；`episode_id` 仅作上下文回显；`page` 仅 1–2 |
| `POST parse` / `GET job?id=` | 组合 download task + 分集 + 弹幕 + 本机 `extract.mjs` | 后台任务；每集生成 Markdown + SRT 存入共享剧本库 `report` |

**ID 白名单（研究台侧，代理到 hgweb 之前）**：`vid`、`series_id`、`episode_id` 必须匹配 `/^\d{8,30}$/`；`ep` 必须为 1–4 位数字；`page` 仅 1–2；下载任务 `id` 必须匹配 `/^[A-Za-z0-9_-]{1,64}$/`。不合法直接返回中文 400（如「分集编号无效」「剧集编号无效」「任务编号无效」），**不会触达 hgweb 或读取文件**；`img?u=` 保留既有协议/域名白名单代理。hgweb 侧另有 `cachePaths`/`handleStream` 的数字校验兜底。

注意：`parse` 的 `job.error` 是中文短句（如「本机识别环境未配置」「下载失败」），详细原因在 `job.steps[].detail`。弹幕的 `partial` 表示样本不完整（接口只下发精选样本，且服务端 `total` 通常大于可采集条数）。

## 说明与边界

- 该项目通过红果公开接口匿名访问，签名、解密、下载均在本机进程内完成；仅供研究学习，请遵守平台条款与版权要求，不要用于商业用途或传播受版权保护的内容。
- 上游接口、字段与风控可能变化，相关适配与维护由上游项目负责；本目录除上文「本地最小改动」与许可/说明文档外，未改动上游业务逻辑。上游 `/video_url` 直链不稳定的原因与使用约定见上节。
- 本目录包含 GPL-3.0-only 来源文件（见 [`NOTICE.md`](./NOTICE.md)），再分发前请按 GPL-3.0-only 与 MIT 要求核对并咨询法务；本目录不声称已获法律意见。
- 「红果剧场」的剧本解析（`../extract.mjs`）只对本机已下载的公开视频做语音转写，产出的是**本机转写稿**，不是原始拍摄剧本。
