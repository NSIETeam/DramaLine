# hgweb 第三方来源与许可说明（NOTICE）

本目录是「红果研究台」随包内置的 **hongguo-web 1.4.2** 服务端代码副本及其本地最小改动。
上游项目：<https://github.com/sunnysky123/hongguo-web>（`package.json` 版本 `1.4.2` 原样保留）。

本说明用于如实标注本目录中**不同许可**的代码来源；它不构成法律意见，也不表示已经取得法律意见。**再分发本目录或其打包物前，请按下列许可要求自行核对，并建议交由法务/合规确认。**

## 1. MIT 部分

- 上游 `hongguo-web 1.4.2` 整体以 **MIT** 发布，版权声明见 [`LICENSE`](./LICENSE)（`Copyright (c) 2026 sunnysky123`，原样保留、未改动）。
- 本目录中**除第 2 节列出的文件外**的其余代码，按上游 MIT 许可提供；本项目的本地改动（见第 3 节）同样按 MIT 许可提供，并保留上游版权声明。
- MIT 要求：再分发时保留版权声明与许可声明（即本目录的 `LICENSE`）。

## 2. GPL-3.0-only 来源的文件

下列文件在文件头/注释中明确标注为 **GPL-3.0-only**，或包含源自 GPL-3.0-only 实现的移植代码；它们是本目录中的独立许可区域，**不受 MIT 许可覆盖**：

| 文件 | 来源与说明（以文件内原有声明为准） |
| --- | --- |
| `server/src/core/thl-sign.js` | vendor 便携签名器（`x-gorgon / x-khronos / x-ladon / x-argus / x-helios / x-medusa`）；源自 `never88gone/THLRedGuo` 的 `hongguo.js`（官方数据源，2026-11-19 更新）中 `THL_PORTABLE_APP_BEGIN` 便携签名 IIFE。文件头标注 **GPL-3.0-only**，并注明签名与 spade 算法来自 `jackotom/hongguo-drama`、`N3urda/hongguoTV`、`woshishiq1/drpys` 等实现。 |
| `server/src/core/pure-sign.js` | 签名入口；文件头明确说明签名由 `core/thl-sign.js`（vendor 便携签名器，**GPL-3.0-only**）产出，本文件仅保留转发与分支判定。 |
| `server/src/service/app-source.js` | 播放取流（App 直链）；其中 v5 播放取流/签名逻辑移植自 `N3urda/hongguoTV`（`SIGNING_V5.md` / `MobilePlayback.kt` / `Signer.kt`，**GPL-3.0-only**），文件内已注明。 |
| `server/src/service/playback-device.js` | 匿名播放设备注册；ttEncrypt 注册协议移植自 `tsukiyo-zero/hongguoTV` 的 `DeviceRegister.kt`（**GPL-3.0-only**），文件内已注明。 |

- **GPL-3.0 许可全文**随本目录提供：[`LICENSE-GPL-3.0.txt`](./LICENSE-GPL-3.0.txt)（GNU GPL v3, 29 June 2007）。
- **对应源码即随包文件**：上述文件的完整源码就是本目录中的对应文件（含本目录内的本地最小改动）；本包随附源码，未以单独二进制形式隐藏这些 GPL 代码。若再次分发本目录或其打包物（含桌面安装包、在线运行时、压缩包等），请随附本目录（至少上述 GPL 文件、`NOTICE.md`、`LICENSE`、`LICENSE-GPL-3.0.txt`），并遵守 GPL-3.0-only 的源码提供、声明保留与许可文本附带等要求；同时遵守 MIT 的版权与许可声明保留要求。
- 上述 GPL 文件的原有许可声明、来源注释均**原样保留**；本项目未删除或改写这些声明。

## 3. 本项目对上游的最小本地改动

上游 `hongguo-web 1.4.2` 的服务端业务逻辑尽量保持原样；为整合进「红果研究台」并修复安全/可播性问题，仅做以下改动（均保留原功能与许可声明）：

1. `server/src/service/stream.js`：`cachePaths(vid, quality)` 对 `vid` 做纯数字校验（`/^\d{1,30}$/`）并校验解析后的路径仍在 `stream-cache` 目录内，防止 `../`、绝对路径或路径分隔符造成的缓存路径穿越；正常 vid 的缓存文件名不变。
2. `server/src/server.js`：
   - `/stream` 在直接调用时也对 `vid` / `series_id` 做纯数字兜底校验，非法返回 400；
   - `/video_url`：仅有 BVC2 片源时返回 `200 + playable=false + codec=bytevc2 + detail`（不再把 BVC2 误报成 404「无直链」）；上游取流失败（空响应/限流/熔断等）返回 `502 + detail`，上游确实没有直链时保留 `404`「无直链」；
   - `urlInfo()` 在非 BVC2 异常时记录 `error` 供上述区分使用。
3. `server/src/core/keystore.js`：`save()` 将 `apikeys.json` 以 `0600` 写入（并在写入后 `chmod 0600`），`config` 目录尽量收紧为 `0700`。
4. `server/src/service/download.js`：任务快照增量补充 `files: [{index,size}]`（已成功落盘的分集），供调用方展示真实文件名；原有字段不变。
5. 许可/说明文档：新增 `NOTICE.md`、`LICENSE-GPL-3.0.txt`，并更新 `README.md`。
6. `server/src/service/app-source.js`：播放取流不再复用进程级匿名设备身份，每次取流注册全新身份；空响应时换新身份重试一次（原身份被判空会导致后续分集全部取不到流）。

## 4. 「红果剧场」评论列表对 `thl-sign.js` 的复用

- 研究台 `theater.mjs` 的评论列表功能（`GET /api/theater/comments`）在**内存中**通过 `Module._compile` 加载本目录的 `server/src/core/thl-sign.js`，只把它内部已存在的 `buildAccountRequest` 挂回导出对象后调用；**未修改算法、常量、字符串表或磁盘上的 vendor 文件**（`theater.test.mjs` 有“vendor 文件保持原样”的断言）。
- 该复用不改变 `thl-sign.js` 的 GPL-3.0-only 属性；评论功能因此依赖该 GPL 文件，再分发时需一并遵守 GPL-3.0-only 与 MIT 要求。若后续希望移除该依赖，需要替换评论签名实现或停用评论功能。
- 评论接口仅以匿名方式读取红果公开评论列表（`reading.snssdk.com` 固定路径、POST、无账号凭证），不写入平台数据。

## 5. 其他说明

- 上游项目及其依赖的第三方实现（`never88gone/THLRedGuo`、`N3urda/hongguoTV`、`tsukiyo-zero/hongguoTV`、`jackotom/hongguo-drama`、`woshishiq1/drpys` 等）的版权归各自作者所有；本目录只按文件内已有声明如实转述来源，未另行取得授权。
- 本项目与上述上游作者无隶属或背书关系；本目录仅供研究学习，请遵守平台条款与版权要求，不要用于商业用途或传播受版权保护的内容。
- 如对再分发范围或许可义务有疑问，请先咨询法务/合规人员；在确认前，建议不要对外公开分发含本目录的产物，或考虑移除非 MIT 文件/功能后再分发。
