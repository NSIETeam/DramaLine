# 从剧本到连续短剧

当前工作台源自 [ArcReel 快照](UPSTREAM.md)。下列导演功能由 [任务索引](TASK_INDEX.md) 分阶段落地。对外接口与失效规则以 [CONTRACTS.md](CONTRACTS.md) 为准。

```mermaid
flowchart TD
  A[三集成稿] --> B[逐句证据、人物关系与剧情节拍]
  B --> C[画幅、风格、选角、定妆、场景、道具和声线]
  C --> D[全剧一次定角与美术确认]
  D --> E[单集分镜草案与节奏]
  E --> F[场景白模、演员走位、摄影机轨迹]
  F --> G[俯视检查、取景器和有声预演]
  G -->|修正镜头| E
  G --> H[确认本集分镜]
  H --> I[核实控制能力、试拍报价与预留]
  I --> J[试拍实片对照和本集放行]
  J --> K[批量制作、恢复和多候选审片]
  K --> L[对白、混音、导出、三集签收]
```

## 现有代码怎样接入

| 层 | 优先阅读的入口 | 扩展职责 |
| --- | --- | --- |
| 项目 | `lib/project/project_store.py` 的 `locked_project_snapshot`、`update_project` 和 `update_project_locked` | 共用现有锁，导演只持分区状态、版本与依据。锁内走不重入的操作。 |
| 成稿 | `lib/episode/episode_source_commands.py` 的 `cut_episodes`、`lib/script/script_writer.py` 的 `ScriptWriter` | 追溯原文、结构化提取、用户更正、分镜草案。 |
| 资产 | `lib/project/asset_operations.py` 的 `upsert_assets`、`lib/generation/asset_admission.py` | 正式素材与候选隔离，版本提升采用已有互斥和快照机制。 |
| 生成 | `lib/script/reference_video/`、`lib/generation/`、`lib/billing/` | 投影能力、准入、计费、队列、恢复和取回。 |
| 剪辑 | `lib/edit_timeline/`、`lib/final_cut/`、`server/services/presentation/` | 分镜预演使用独立草稿；单一交付时间表供 MP4、字幕、分轨和剪映消费。 |
| 应用 | `server/app.py` 的受保护路由、`server/routers/projects/projects.py` 的 `get_project` | BASE 注册一次。功能模块在 `server/services/director/` 中按注册键调度，规则在 `lib/director/`。 |
| 前端 | `StudioWorkbench.tsx`、`frontend/src/api/transport.ts` 的 `requestJson` | 共用导演侧栏与受控面板，按当前项目、集及对象加载。 |

## 代入灯铺这场戏

母图先给出东门和柜台，拆镜后将三个机位放入同一个房间。岚与白砚沿 X 轴站定，机位从南面推近。第一秒铜铃易手。下一镜若突然从北面拍，两人会在画面中交换位置。检查器将剪接点与两个机位一起标出来。导演可以将机位拖回原侧、插入正轴交代镜，也可以用一段看得见的过轴运镜并写下理由。

白模承担几何排演。角色身份、材质、表情和声音分别由已定资产与实片审查负责。纯几何检查在本地运行，昂贵的试拍从已批准分镜取样。是否减少返工由 [配对试验](TESTING.md) 记录。

## 合并顺序和返工边界

规则层可以按固定样例提前开发。服务依赖前置服务，面板依赖本功能服务和工作台外壳，跨层任务等上游交接完成后验收。共享写路径必须有明确先后关系。新增接口先在维护 PR 固定数据契约，再更新任务白名单与 GitHub 依赖。对已交付素材按引用重算，例行重启不得批量重新生成。
