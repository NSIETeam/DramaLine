# DramaLine v1 交接契约

本页规定待实现扩展的交接格式。当前已导入的 ArcReel 入口见 [ARCHITECTURE.md](ARCHITECTURE.md)。各模块示例在 [任务索引](TASK_INDEX.md) 对应的本地 Issue 第 4 节。示例里的 `input` 是领域函数输入，`expected` 是输出的必备子集。允许在明确标注的版本字段内扩展。各分区键使用任务英文前缀的小写形式。

## 服务端与工作台

`BASE-001` 在 `lib/director/contracts.py` 提供 `Command`、`SectionSnapshot` 和 `DirectorError`。JSON 使用 UTF-8、camelCase、有限数值，枚举缺失信息用 `unknown`，可空引用用 `null`。ID 为稳定字符串，序号仅用于展示。所有毫秒从镜内或时间线起点计，字段注明坐标系。计划终点允许等于持续时间，视频取帧限制在最后一个实际可解码时间戳内。

```json
{
  "schemaVersion": 1,
  "requestId": "01-demo-001",
  "expectedRevision": 0,
  "action": "apply",
  "episode": 1,
  "basis": {},
  "payload": {"activeEpisode": 1, "collapsed": false}
}
```

- `BASE-002` 提供 `GET /api/v1/projects/{project}/director/{section}` 和同路径 `POST`。GET 可选 `episode`、`subjectId`，首次读取返回 `{ "schemaVersion":1, "section":"base", "revision":0, "value":{}, "basis":{} }`。POST 输入上述命令，成功返回同型快照和 `requestId`，异步受理另附 `taskIds`。GET、列表和预览查询只读。POST 的 `preview` 返回候选差异，`apply` 应用当前草案。涉及生成、签收、重试和发布的动作使用下表显式名称。未知动作拒绝。
- 以已登录用户与服务端解析的项目为准。重复 URL 前缀、跨项目对象、目录穿越和客户端传来的账单结论均拒绝。沿用 `get_current_user`、项目存在性校验和已有资源接口。`requestJson` 已补齐 API 前缀。非成功返回 `{"detail":{"code":"revision_conflict","message":"版本已变化","section":"axis","currentRevision":4,"affectedIds":["E1S02"]}}`。沿用 401、403、404，过期或幂等冲突用 409，输入错误用 422，暂时不可用用 503。
- `server/services/director/registry.py` 发现同包中带 `SECTION` 及 `async handle(ctx, command)` 的模块。只扫描代码包，启动时缓存，重复键启动报错。URL 参数只查表。`ctx` 含 `manager`、`project`、`actor`、只读 `read(section)`、`commit(section, command, value)` 和已有请求级服务。GET 交给对应模块 `action=read`，无请求 ID 和期望版本。处理器返回快照。纯规则和子模块不注册。`cast.py` 由 CAST-010 总装，`axis.py` 由 AXIS-010 总装，AXIS-014 追加 materialize。
- `BASE-003` 提供 `DirectorPanelProps = { project:string, episode:number|null, subjectId?:string, onNavigate:(section:string, subjectId?:string)=>void }`。`api.ts` 提供 `readSection<T>(project,section,episode,signal?)` 和 `sendCommand<T>(project,section,command,signal?)`，均返回 `Promise<SectionSnapshot<T>>`。面板 `export const section`，默认导出 React 组件，按 `*.panel.tsx` 加载。使用现有 i18next 实例和组件内中英文资源，`i18n.ts` 统一注册局部命名空间。独立组件可直接用已有语言上下文。由侧栏监听类型化 `dramaline:open` 事件，detail 对应 props 中的项目、集号、section 和 subjectId，使资产页与检查器能进入同一上下文。

## 写入和失效

`project.json` 的 `director_v1` 由 `schemaVersion:1` 与 `sections` 构成，每个分区含 `revision`、`value`、`basis`、`receipts` 和历史快照引用。单调递增的版本以项目和分区为单位，分区内按集和对象索引。`read_section` 返回隔离快照。`commit_section` 仅通过 `ProjectStore.update_project` 回调重读并合并目标分区。缺失分区首次读取零写入，遇到更高版本拒绝降级。保留未知字段。回调内禁止重复获取项目锁或等待网络。仅在确有写入时发出变更事件。

1. 校验项目与对象，再用 `requestId` 查回执。摘要取规范化 JSON 的 SHA-256，键升序、紧凑分隔、UTF-8、禁用 NaN。保留原句和有意义的数组顺序。相同请求重放返回原结果，换内容复用 ID 返回 409。先核回执，再核期望修订及 `basis`。重复写用专用内部异常中止落盘，在锁外转换成原回执。
2. 对外部写操作，先保存意图、唯一去重键和费用预留，释放锁后调用既有队列。副作用应带同一任务键，成功后核对版本及供应商任务号。崩溃重启优先恢复已接单任务。无法确定是否接单时标 `unknown`，交给人工核账，保留预留。下载失败只重取。迟到旧结果只入历史。
3. `basis` 使用 `section/objectId` 到版本摘要的映射。读写时根据实际引用校验，每个镜头独立计算失效；审批与素材均保留旧版。改变原文、定角、造型、画幅、白模、镜头或控制通道时计算受影响对象列表。跨分区确认在一次项目写回调内核验关联摘要。文件提交使用既有事务及恢复机制。
4. 创作批准为 `cast` 全剧一次、每集 `boards` 一次和 `pilot` 一次。选图、试听、校准及撤销属于编辑。`batch` 是消费批准的动作。任一集试拍和批量前由服务端核对所需签收、空间证据与预算，入口包括恢复及局部重拍。预算另按项目、集、重拍三层检查，币种及整数最小单位贯穿报价、预留、实付与未知费用。

## 分区动作与交接数据

每个分区支持 `read`。下表是写入或专用查询的补充约定。`preview`、`list` 和 `impact` 无外部副作用。上游的生成任务、素材、原始剧本与时间线各自持有原件，导演分区保存稳定 ID、版本引用和可解释的差异。提取与生成通过实例已配置的模型完成，使用结构化结果校验，在证据不足时保留原句供编辑。

| 分区 | 动作 | 要交出的数据 |
| --- | --- | --- |
| base | apply | activeEpisode、collapsed |
| script | preview、apply | sourceId、episode、lineId、speakerId、text、原文 SHA-256 与分集边界 |
| story / beat | extract、apply | entityId、别名证据、三元组 / beatId、sceneId、sourceLines、情绪和可见事实 |
| gate | approve、revoke | stage、episode 或 null、actor、time、basis、reason |
| style | generate、apply | styleRevision、材质、主光、色板、prompt、sampleId |
| cast | create、list、retry、impact、select | characterId、styleRevision、candidates、selectedCandidateId。候选 id、characterId、imageUrl?、status、errorMessage?。两个可空值始终有键。status 取 queued、generating、completed、failed。 |
| look / ward | generate、apply / preview、apply | 母版、九视图槽及版本 / roleId、lookId、episode、镜号范围 |
| set / prop | generate、apply / preview、apply | locationId、variant、anchorId、空间证据 / itemId、shotId、timeMs、owner、location、lastHolder、状态 |
| voice | audition、apply | roleId、voiceId、sampleId、provider、来源与发声模式 |
| shot / frame | draft、apply / preview、apply | shotId、sceneId、beatId、sourceLines、intent、speakerId、startPose、endPose、cameraIntent / aspectRatio 和制作版本 |
| axis | draft、edit、preview、waive、revoke、materialize | 下节的场景母版、走位、相机、逐帧预期、告警与控制包 |
| pace / board | preview、apply / preview、apply、restore、approve | 镜长和口播依据 / 有序镜号、剪接点、预演及签收摘要 |
| model / route | preview、apply | 提供商、模型版本、控制能力 / 难度分、候选数、实际输入与降级原因 |
| cost | preview、reserve、release、settle | 币种、预算、在途、已结算、call_id 和供应商回执 |
| pilot / resume | preview、submit、approve / submit、recover、retry | 试拍镜集合及放行依据 / batchId、taskId、provider_job_id、attempt、状态 |
| take / vision / rank | select、restore / inspect、apply / preview、apply | 选择版本 / 实帧证据、类别与时间 / 四项评分、排除原因、推荐 ID |
| repair / dialog / mix | preview、submit / inspect、apply / preview、render | 修复尝试键 / 对白差异与人工结论 / stems、混音版本及采样范围 |
| export / bench | preview、publish、retry / preview、apply、sign | 分集 MP4、SRT、原片、WAV 与剪映清单 / 真实账单、样本来源、指标和签收证据 |

## 白模和运镜

[灯铺固定样本](docs/dramaline/fixtures/space.json) 约定右手系 X 东、Y 上、Z 南，长度用米。世界原点在地面。角色 position 是脚点，盒体 center 是中心，size 是完整长宽高。母版含门窗开口、分段墙、家具和灯。角色和手持物按镜覆盖。二维母图的 anchor 只作为方向与比例线索，自动推断值标 `estimated`，手工值标 `calibrated`，改动带证据。室外场景用地面和地标。空间预演由 `shot` 草案完成事件触发，再由 `board` 消费。无法推断的对象以可编辑建议或未决项显示。

- `layoutId + revision` 指向母版。`blocking` 按角色 ID 存放按 timeMs 递增的 position、height、gazeTargetId，事件保存交接前后状态。每镜 camera 用 timeMs、eye、target、verticalFovDeg 表示。分段线性插值。动作切换采用左闭右开区间。预演可以显示计划终点。输入错误返回对象与时间，禁止把零向量归一化。
- 人物关系轴按固定的 A、B 顺序计算 XZ 有符号垂距 `(dx*(cz-az)-dz*(cx-ax))/hypot(dx,dz)`。运动轴沿主体移动，摄影机轨迹取 eye 曲线。硬切比较相邻有效机位侧。镜内检查所有分段内的过零点，避免漏掉同侧起止的两次过轴。相切、近轴和无法确定要区分。正轴过渡、重定场与有意连续过轴需可追溯。豁免含 shotIds、basis、reason，输入变化重新核对。
- `controlPack` 含 `basis`、`aspectRatio`、`frames[]`、`cameraPath`、`compositionText` 与 `manifest`。每帧包括 timeMs、projected[]、visibility、pose、depthRange。归一化左上角为 (0,0)，深度以相机前向米数计。16 位深度用 0 保留无效区，1…65535 在线性近远界内编码。用途 `preview`、`depth`、`pose`、`cameraPath` 与正式 `identity` 引用分别存放。
- `MODEL` 返回 `referenceImage`、`firstLast`、`depth`、`pose`、`cameraPath` 各自的 `supported | unsupported | unknown` 和独立限制。只向明确支持的通道发对应控制文件。普通生图先使用已审核身份和构图提示，必要时另报价生成美术关键帧再图生视频。其他情况退到文字构图和人工对照。把降级原因、费用和实际入参写入试拍依据。原始灰模只在预演中显示。
