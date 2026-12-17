# DramaLine 任务索引

总规格 [#1](https://github.com/NSIETeam/DramaLine/issues/1) · [本地正文](docs/dramaline/issues/DL.md) · [交接方式](DEVELOPMENT.md) · [共享契约](CONTRACTS.md) · [测试与签收](TESTING.md) · [机器清单](docs/dramaline/tasks.json)

7 个里程碑，36 项功能，164 条执行任务，243 条直接依赖。点击编号在 GitHub 认领，点击任务 ID 查看本地正文。批次是最早可开工的拓扑层级。前置 PR 合并后即可开工，其他无关任务可以继续并行。[查看当前可认领项](https://github.com/NSIETeam/DramaLine/issues?q=is%3Aissue+is%3Aopen+label%3Aready-for-agent+no%3Aassignee)。

## 首批分工

建议先给不同执行者以下五条互不重叠的任务。每个模型单独开分支、工作目录和 PR。

- [#32](https://github.com/NSIETeam/DramaLine/issues/32) [BASE-001](docs/dramaline/issues/BASE-001.md)　修订契约和隔离存储 · 独立工作台的导演扩展入口与基线验证
- [#36](https://github.com/NSIETeam/DramaLine/issues/36) [SCRIPT-001](docs/dramaline/issues/SCRIPT-001.md)　业务规则与验证 · 导入成稿、自动分集与逐句追溯
- [#63](https://github.com/NSIETeam/DramaLine/issues/63) [CAST-008](docs/dramaline/issues/CAST-008.md)　画廊组件 · 主要角色海选、单候选重试与正式定角
- [#96](https://github.com/NSIETeam/DramaLine/issues/96) [AXIS-001](docs/dramaline/issues/AXIS-001.md)　米制场景白模与版本契约 · 分镜后自动搭建场景白模、规划走位与运镜轴线并检查连续性
- [#128](https://github.com/NSIETeam/DramaLine/issues/128) [COST-001](docs/dramaline/issues/COST-001.md)　业务规则与验证 · 落实项目、单集和重拍的估价、预留及额度控制

首批共有 30 条无前置任务。规则和独立组件使用固定输入，服务接线等待前置交付。

## M1 · 基础工程与剧本理解

### F01　独立工作台的导演扩展入口与基线验证 [#2](https://github.com/NSIETeam/DramaLine/issues/2)

[功能正文](docs/dramaline/issues/F01.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [BASE-001](docs/dramaline/issues/BASE-001.md) | [#32](https://github.com/NSIETeam/DramaLine/issues/32) | 修订契约和隔离存储 | 可并行起步 |
| 2 | [BASE-002](docs/dramaline/issues/BASE-002.md) | [#33](https://github.com/NSIETeam/DramaLine/issues/33) | 受保护的服务端入口 | BASE-001 |
| 3 | [BASE-003](docs/dramaline/issues/BASE-003.md) | [#34](https://github.com/NSIETeam/DramaLine/issues/34) | 工作台侧栏与类型化传输 | BASE-002 |
| 4 | [BASE-004](docs/dramaline/issues/BASE-004.md) | [#35](https://github.com/NSIETeam/DramaLine/issues/35) | 空白与旧库实机验收 | BASE-003 |

### F02　导入成稿、自动分集与逐句追溯 [#3](https://github.com/NSIETeam/DramaLine/issues/3)

[功能正文](docs/dramaline/issues/F02.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [SCRIPT-001](docs/dramaline/issues/SCRIPT-001.md) | [#36](https://github.com/NSIETeam/DramaLine/issues/36) | 业务规则与验证 | 可并行起步 |
| 3 | [SCRIPT-002](docs/dramaline/issues/SCRIPT-002.md) | [#37](https://github.com/NSIETeam/DramaLine/issues/37) | 服务接入与修订保存 | SCRIPT-001, BASE-002 |
| 4 | [SCRIPT-003](docs/dramaline/issues/SCRIPT-003.md) | [#38](https://github.com/NSIETeam/DramaLine/issues/38) | 工作台交互 | SCRIPT-002, BASE-003 |
| 5 | [SCRIPT-004](docs/dramaline/issues/SCRIPT-004.md) | [#39](https://github.com/NSIETeam/DramaLine/issues/39) | 跨层回归与交接 | SCRIPT-003, BASE-004 |

### F03　抽取人物关系、地点与世界设定并保留证据 [#4](https://github.com/NSIETeam/DramaLine/issues/4)

[功能正文](docs/dramaline/issues/F03.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [STORY-001](docs/dramaline/issues/STORY-001.md) | [#40](https://github.com/NSIETeam/DramaLine/issues/40) | 业务规则与验证 | 可并行起步 |
| 4 | [STORY-002](docs/dramaline/issues/STORY-002.md) | [#41](https://github.com/NSIETeam/DramaLine/issues/41) | 服务接入与修订保存 | STORY-001, SCRIPT-002 |
| 5 | [STORY-003](docs/dramaline/issues/STORY-003.md) | [#42](https://github.com/NSIETeam/DramaLine/issues/42) | 工作台交互 | STORY-002, BASE-003 |
| 6 | [STORY-004](docs/dramaline/issues/STORY-004.md) | [#43](https://github.com/NSIETeam/DramaLine/issues/43) | 跨层回归与交接 | STORY-003, SCRIPT-004 |

### F04　按场次标记冲突、情绪变化与信息揭示点 [#5](https://github.com/NSIETeam/DramaLine/issues/5)

[功能正文](docs/dramaline/issues/F04.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [BEAT-001](docs/dramaline/issues/BEAT-001.md) | [#44](https://github.com/NSIETeam/DramaLine/issues/44) | 业务规则与验证 | 可并行起步 |
| 5 | [BEAT-002](docs/dramaline/issues/BEAT-002.md) | [#45](https://github.com/NSIETeam/DramaLine/issues/45) | 服务接入与修订保存 | BEAT-001, STORY-002 |
| 6 | [BEAT-003](docs/dramaline/issues/BEAT-003.md) | [#46](https://github.com/NSIETeam/DramaLine/issues/46) | 工作台交互 | BEAT-002, BASE-003 |
| 7 | [BEAT-004](docs/dramaline/issues/BEAT-004.md) | [#47](https://github.com/NSIETeam/DramaLine/issues/47) | 跨层回归与交接 | BEAT-003, STORY-004 |

### F05　全剧定角与逐集分镜、试拍审批和恢复 [#6](https://github.com/NSIETeam/DramaLine/issues/6)

[功能正文](docs/dramaline/issues/F05.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [GATE-001](docs/dramaline/issues/GATE-001.md) | [#48](https://github.com/NSIETeam/DramaLine/issues/48) | 业务规则与验证 | 可并行起步 |
| 3 | [GATE-002](docs/dramaline/issues/GATE-002.md) | [#49](https://github.com/NSIETeam/DramaLine/issues/49) | 服务接入与修订保存 | GATE-001, BASE-002 |
| 4 | [GATE-003](docs/dramaline/issues/GATE-003.md) | [#50](https://github.com/NSIETeam/DramaLine/issues/50) | 工作台交互 | GATE-002, BASE-003 |
| 5 | [GATE-004](docs/dramaline/issues/GATE-004.md) | [#51](https://github.com/NSIETeam/DramaLine/issues/51) | 跨层回归与交接 | GATE-003, BASE-004 |

## M2 · 美术与虚拟演员

### F06　生成三维国漫画风样张并锁定全剧美术设定 [#7](https://github.com/NSIETeam/DramaLine/issues/7)

[功能正文](docs/dramaline/issues/F06.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [STYLE-001](docs/dramaline/issues/STYLE-001.md) | [#52](https://github.com/NSIETeam/DramaLine/issues/52) | 业务规则与验证 | 可并行起步 |
| 5 | [STYLE-002](docs/dramaline/issues/STYLE-002.md) | [#53](https://github.com/NSIETeam/DramaLine/issues/53) | 服务接入与修订保存 | STYLE-001, STORY-002, GATE-002, FRAME-002, COST-002 |
| 6 | [STYLE-003](docs/dramaline/issues/STYLE-003.md) | [#54](https://github.com/NSIETeam/DramaLine/issues/54) | 工作台交互 | STYLE-002, BASE-003 |
| 7 | [STYLE-004](docs/dramaline/issues/STYLE-004.md) | [#55](https://github.com/NSIETeam/DramaLine/issues/55) | 跨层回归与交接 | STYLE-003, STORY-004, GATE-004, FRAME-004, COST-004 |

### F07　主要角色海选、单候选重试与正式定角 [#8](https://github.com/NSIETeam/DramaLine/issues/8)

[功能正文](docs/dramaline/issues/F07.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 2 | [CAST-001](docs/dramaline/issues/CAST-001.md) | [#56](https://github.com/NSIETeam/DramaLine/issues/56) | 来源与角色映射 | STORY-001 |
| 3 | [CAST-002](docs/dramaline/issues/CAST-002.md) | [#57](https://github.com/NSIETeam/DramaLine/issues/57) | 候选契约和持久化 | BASE-002, CAST-001 |
| 3 | [CAST-003](docs/dramaline/issues/CAST-003.md) | [#58](https://github.com/NSIETeam/DramaLine/issues/58) | 请求构造 | CAST-001, STYLE-001 |
| 6 | [CAST-004](docs/dramaline/issues/CAST-004.md) | [#59](https://github.com/NSIETeam/DramaLine/issues/59) | 生成入队 | CAST-002, CAST-003, STYLE-002 |
| 4 | [CAST-005](docs/dramaline/issues/CAST-005.md) | [#60](https://github.com/NSIETeam/DramaLine/issues/60) | 列表查询 | CAST-002 |
| 7 | [CAST-006](docs/dramaline/issues/CAST-006.md) | [#61](https://github.com/NSIETeam/DramaLine/issues/61) | 单项重试 | CAST-004, CAST-005 |
| 7 | [CAST-007](docs/dramaline/issues/CAST-007.md) | [#62](https://github.com/NSIETeam/DramaLine/issues/62) | 定角提交 | CAST-005, CAST-004 |
| 1 | [CAST-008](docs/dramaline/issues/CAST-008.md) | [#63](https://github.com/NSIETeam/DramaLine/issues/63) | 画廊组件 | 可并行起步 |
| 2 | [CAST-009](docs/dramaline/issues/CAST-009.md) | [#64](https://github.com/NSIETeam/DramaLine/issues/64) | 双图比较 | CAST-008 |
| 8 | [CAST-010](docs/dramaline/issues/CAST-010.md) | [#65](https://github.com/NSIETeam/DramaLine/issues/65) | 候选页接线 | CAST-006, CAST-007, CAST-009, BASE-003 |
| 9 | [CAST-011](docs/dramaline/issues/CAST-011.md) | [#66](https://github.com/NSIETeam/DramaLine/issues/66) | 定角影响确认 | CAST-010 |
| 10 | [CAST-012](docs/dramaline/issues/CAST-012.md) | [#67](https://github.com/NSIETeam/DramaLine/issues/67) | 完整联调 | CAST-011, STYLE-004 |

### F08　制作多视角定妆图、近景与基础情绪参考 [#9](https://github.com/NSIETeam/DramaLine/issues/9)

[功能正文](docs/dramaline/issues/F08.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [LOOK-001](docs/dramaline/issues/LOOK-001.md) | [#68](https://github.com/NSIETeam/DramaLine/issues/68) | 业务规则与验证 | 可并行起步 |
| 9 | [LOOK-002](docs/dramaline/issues/LOOK-002.md) | [#69](https://github.com/NSIETeam/DramaLine/issues/69) | 服务接入与修订保存 | LOOK-001, CAST-010 |
| 10 | [LOOK-003](docs/dramaline/issues/LOOK-003.md) | [#70](https://github.com/NSIETeam/DramaLine/issues/70) | 工作台交互 | LOOK-002 |
| 11 | [LOOK-004](docs/dramaline/issues/LOOK-004.md) | [#71](https://github.com/NSIETeam/DramaLine/issues/71) | 跨层回归与交接 | LOOK-003, CAST-012 |

### F09　按集和镜头范围切换角色造型与年龄状态 [#10](https://github.com/NSIETeam/DramaLine/issues/10)

[功能正文](docs/dramaline/issues/F09.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [WARD-001](docs/dramaline/issues/WARD-001.md) | [#72](https://github.com/NSIETeam/DramaLine/issues/72) | 业务规则与验证 | 可并行起步 |
| 10 | [WARD-002](docs/dramaline/issues/WARD-002.md) | [#73](https://github.com/NSIETeam/DramaLine/issues/73) | 服务接入与修订保存 | WARD-001, LOOK-002 |
| 11 | [WARD-003](docs/dramaline/issues/WARD-003.md) | [#74](https://github.com/NSIETeam/DramaLine/issues/74) | 工作台交互 | WARD-002 |
| 12 | [WARD-004](docs/dramaline/issues/WARD-004.md) | [#75](https://github.com/NSIETeam/DramaLine/issues/75) | 跨层回归与交接 | WARD-003, LOOK-004 |

### F10　从场次生成场景母图与稳定的多机位布局 [#11](https://github.com/NSIETeam/DramaLine/issues/11)

[功能正文](docs/dramaline/issues/F10.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [SET-001](docs/dramaline/issues/SET-001.md) | [#76](https://github.com/NSIETeam/DramaLine/issues/76) | 业务规则与验证 | 可并行起步 |
| 6 | [SET-002](docs/dramaline/issues/SET-002.md) | [#77](https://github.com/NSIETeam/DramaLine/issues/77) | 服务接入与修订保存 | SET-001, STYLE-002 |
| 7 | [SET-003](docs/dramaline/issues/SET-003.md) | [#78](https://github.com/NSIETeam/DramaLine/issues/78) | 工作台交互 | SET-002, BASE-003 |
| 8 | [SET-004](docs/dramaline/issues/SET-004.md) | [#79](https://github.com/NSIETeam/DramaLine/issues/79) | 跨层回归与交接 | SET-003, STYLE-004 |

### F11　追踪道具持有、位置及损坏状态的连续变化 [#12](https://github.com/NSIETeam/DramaLine/issues/12)

[功能正文](docs/dramaline/issues/F11.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [PROP-001](docs/dramaline/issues/PROP-001.md) | [#80](https://github.com/NSIETeam/DramaLine/issues/80) | 业务规则与验证 | 可并行起步 |
| 7 | [PROP-002](docs/dramaline/issues/PROP-002.md) | [#81](https://github.com/NSIETeam/DramaLine/issues/81) | 服务接入与修订保存 | PROP-001, SET-002 |
| 8 | [PROP-003](docs/dramaline/issues/PROP-003.md) | [#82](https://github.com/NSIETeam/DramaLine/issues/82) | 工作台交互 | PROP-002, BASE-003 |
| 9 | [PROP-004](docs/dramaline/issues/PROP-004.md) | [#83](https://github.com/NSIETeam/DramaLine/issues/83) | 跨层回归与交接 | PROP-003, SET-004 |

### F12　角色试音、画外发声归属与跨集声线锁定 [#13](https://github.com/NSIETeam/DramaLine/issues/13)

[功能正文](docs/dramaline/issues/F12.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [VOICE-001](docs/dramaline/issues/VOICE-001.md) | [#84](https://github.com/NSIETeam/DramaLine/issues/84) | 业务规则与验证 | 可并行起步 |
| 9 | [VOICE-002](docs/dramaline/issues/VOICE-002.md) | [#85](https://github.com/NSIETeam/DramaLine/issues/85) | 服务接入与修订保存 | VOICE-001, CAST-010 |
| 10 | [VOICE-003](docs/dramaline/issues/VOICE-003.md) | [#86](https://github.com/NSIETeam/DramaLine/issues/86) | 工作台交互 | VOICE-002 |
| 11 | [VOICE-004](docs/dramaline/issues/VOICE-004.md) | [#87](https://github.com/NSIETeam/DramaLine/issues/87) | 跨层回归与交接 | VOICE-003, CAST-012 |

## M3 · 导演与分镜

### F13　生成带叙事动机、轴线和表演提示的导演分镜 [#14](https://github.com/NSIETeam/DramaLine/issues/14)

[功能正文](docs/dramaline/issues/F13.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [SHOT-001](docs/dramaline/issues/SHOT-001.md) | [#88](https://github.com/NSIETeam/DramaLine/issues/88) | 业务规则与验证 | 可并行起步 |
| 10 | [SHOT-002](docs/dramaline/issues/SHOT-002.md) | [#89](https://github.com/NSIETeam/DramaLine/issues/89) | 服务接入与修订保存 | SHOT-001, BEAT-002, LOOK-002 |
| 11 | [SHOT-003](docs/dramaline/issues/SHOT-003.md) | [#90](https://github.com/NSIETeam/DramaLine/issues/90) | 工作台交互 | SHOT-002 |
| 12 | [SHOT-004](docs/dramaline/issues/SHOT-004.md) | [#91](https://github.com/NSIETeam/DramaLine/issues/91) | 跨层回归与交接 | SHOT-003, BEAT-004, LOOK-004 |

### F14　生成前选择 9:16 或 16:9 并核对重构图范围 [#15](https://github.com/NSIETeam/DramaLine/issues/15)

[功能正文](docs/dramaline/issues/F14.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [FRAME-001](docs/dramaline/issues/FRAME-001.md) | [#92](https://github.com/NSIETeam/DramaLine/issues/92) | 业务规则与验证 | 可并行起步 |
| 3 | [FRAME-002](docs/dramaline/issues/FRAME-002.md) | [#93](https://github.com/NSIETeam/DramaLine/issues/93) | 服务接入与修订保存 | FRAME-001, BASE-002 |
| 4 | [FRAME-003](docs/dramaline/issues/FRAME-003.md) | [#94](https://github.com/NSIETeam/DramaLine/issues/94) | 工作台交互 | FRAME-002, BASE-003 |
| 5 | [FRAME-004](docs/dramaline/issues/FRAME-004.md) | [#95](https://github.com/NSIETeam/DramaLine/issues/95) | 跨层回归与交接 | FRAME-003, BASE-004 |

### F15　分镜后自动搭建场景白模、规划走位与运镜轴线并检查连续性 [#16](https://github.com/NSIETeam/DramaLine/issues/16)

[功能正文](docs/dramaline/issues/F15.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [AXIS-001](docs/dramaline/issues/AXIS-001.md) | [#96](https://github.com/NSIETeam/DramaLine/issues/96) | 米制场景白模与版本契约 | 可并行起步 |
| 2 | [AXIS-002](docs/dramaline/issues/AXIS-002.md) | [#97](https://github.com/NSIETeam/DramaLine/issues/97) | 从分镜草案和场景锚点自动搭景 | AXIS-001, SET-001, SHOT-001 |
| 2 | [AXIS-003](docs/dramaline/issues/AXIS-003.md) | [#98](https://github.com/NSIETeam/DramaLine/issues/98) | 演员走位、视线与道具交接 | AXIS-001, PROP-001 |
| 2 | [AXIS-004](docs/dramaline/issues/AXIS-004.md) | [#99](https://github.com/NSIETeam/DramaLine/issues/99) | 推拉摇移和跟拍轨迹 | AXIS-001, SHOT-001 |
| 3 | [AXIS-005](docs/dramaline/issues/AXIS-005.md) | [#100](https://github.com/NSIETeam/DramaLine/issues/100) | 双画幅透视投影与取景安全区 | AXIS-004, FRAME-001 |
| 3 | [AXIS-006](docs/dramaline/issues/AXIS-006.md) | [#101](https://github.com/NSIETeam/DramaLine/issues/101) | 关系轴、运动轴和越轴判定 | AXIS-003, AXIS-004 |
| 4 | [AXIS-007](docs/dramaline/issues/AXIS-007.md) | [#102](https://github.com/NSIETeam/DramaLine/issues/102) | 穿墙、遮挡和视线冲突检测 | AXIS-003, AXIS-005 |
| 5 | [AXIS-008](docs/dramaline/issues/AXIS-008.md) | [#103](https://github.com/NSIETeam/DramaLine/issues/103) | 相邻镜连续性与有意越轴 | AXIS-006, AXIS-007 |
| 6 | [AXIS-009](docs/dramaline/issues/AXIS-009.md) | [#104](https://github.com/NSIETeam/DramaLine/issues/104) | 生成预演关键帧和控制包 | AXIS-008 |
| 11 | [AXIS-010](docs/dramaline/issues/AXIS-010.md) | [#105](https://github.com/NSIETeam/DramaLine/issues/105) | 自动排演服务与局部失效 | AXIS-002, AXIS-009, SHOT-002, PROP-002 |
| 4 | [AXIS-011](docs/dramaline/issues/AXIS-011.md) | [#106](https://github.com/NSIETeam/DramaLine/issues/106) | 俯视平面与拖拽校正 | AXIS-002, AXIS-003, BASE-003 |
| 7 | [AXIS-012](docs/dramaline/issues/AXIS-012.md) | [#107](https://github.com/NSIETeam/DramaLine/issues/107) | 取景器与运镜时间轴 | AXIS-009, BASE-003 |
| 12 | [AXIS-013](docs/dramaline/issues/AXIS-013.md) | [#108](https://github.com/NSIETeam/DramaLine/issues/108) | 分镜检查器接线和撤销 | AXIS-010, AXIS-011, AXIS-012 |
| 12 | [AXIS-014](docs/dramaline/issues/AXIS-014.md) | [#109](https://github.com/NSIETeam/DramaLine/issues/109) | 离线生成深度与姿态参考文件 | AXIS-010 |
| 13 | [AXIS-015](docs/dramaline/issues/AXIS-015.md) | [#110](https://github.com/NSIETeam/DramaLine/issues/110) | 灯铺双人递铃空间回归 | AXIS-013, AXIS-014 |
| 14 | [AXIS-016](docs/dramaline/issues/AXIS-016.md) | [#111](https://github.com/NSIETeam/DramaLine/issues/111) | 白模预演对照实验与指标 | AXIS-015 |

### F16　依台词实长和模型时长档规划单镜节奏 [#17](https://github.com/NSIETeam/DramaLine/issues/17)

[功能正文](docs/dramaline/issues/F16.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [PACE-001](docs/dramaline/issues/PACE-001.md) | [#112](https://github.com/NSIETeam/DramaLine/issues/112) | 业务规则与验证 | 可并行起步 |
| 11 | [PACE-002](docs/dramaline/issues/PACE-002.md) | [#113](https://github.com/NSIETeam/DramaLine/issues/113) | 服务接入与修订保存 | PACE-001, VOICE-002, SHOT-002 |
| 12 | [PACE-003](docs/dramaline/issues/PACE-003.md) | [#114](https://github.com/NSIETeam/DramaLine/issues/114) | 工作台交互 | PACE-002 |
| 13 | [PACE-004](docs/dramaline/issues/PACE-004.md) | [#115](https://github.com/NSIETeam/DramaLine/issues/115) | 跨层回归与交接 | PACE-003, VOICE-004, SHOT-004 |

### F17　编辑分镜、局部修订与有声预演的导演确认 [#18](https://github.com/NSIETeam/DramaLine/issues/18)

[功能正文](docs/dramaline/issues/F17.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [BOARD-001](docs/dramaline/issues/BOARD-001.md) | [#116](https://github.com/NSIETeam/DramaLine/issues/116) | 业务规则与验证 | 可并行起步 |
| 13 | [BOARD-002](docs/dramaline/issues/BOARD-002.md) | [#117](https://github.com/NSIETeam/DramaLine/issues/117) | 服务接入与修订保存 | BOARD-001, WARD-002, AXIS-014, PACE-002 |
| 14 | [BOARD-003](docs/dramaline/issues/BOARD-003.md) | [#118](https://github.com/NSIETeam/DramaLine/issues/118) | 工作台交互 | BOARD-002 |
| 15 | [BOARD-004](docs/dramaline/issues/BOARD-004.md) | [#119](https://github.com/NSIETeam/DramaLine/issues/119) | 跨层回归与交接 | BOARD-003, WARD-004, AXIS-016, PACE-004 |

## M4 · 试拍与视频生产

### F18　按配置解析候选模型能力与兼容原因 [#19](https://github.com/NSIETeam/DramaLine/issues/19)

[功能正文](docs/dramaline/issues/F18.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [MODEL-001](docs/dramaline/issues/MODEL-001.md) | [#120](https://github.com/NSIETeam/DramaLine/issues/120) | 业务规则与验证 | 可并行起步 |
| 3 | [MODEL-002](docs/dramaline/issues/MODEL-002.md) | [#121](https://github.com/NSIETeam/DramaLine/issues/121) | 服务接入与修订保存 | MODEL-001, BASE-002 |
| 4 | [MODEL-003](docs/dramaline/issues/MODEL-003.md) | [#122](https://github.com/NSIETeam/DramaLine/issues/122) | 工作台交互 | MODEL-002, BASE-003 |
| 5 | [MODEL-004](docs/dramaline/issues/MODEL-004.md) | [#123](https://github.com/NSIETeam/DramaLine/issues/123) | 跨层回归与交接 | MODEL-003, BASE-004 |

### F19　评估镜头难度并给出可解释的候选生产计划 [#20](https://github.com/NSIETeam/DramaLine/issues/20)

[功能正文](docs/dramaline/issues/F19.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [ROUTE-001](docs/dramaline/issues/ROUTE-001.md) | [#124](https://github.com/NSIETeam/DramaLine/issues/124) | 业务规则与验证 | 可并行起步 |
| 13 | [ROUTE-002](docs/dramaline/issues/ROUTE-002.md) | [#125](https://github.com/NSIETeam/DramaLine/issues/125) | 服务接入与修订保存 | ROUTE-001, AXIS-014 |
| 14 | [ROUTE-003](docs/dramaline/issues/ROUTE-003.md) | [#126](https://github.com/NSIETeam/DramaLine/issues/126) | 工作台交互 | ROUTE-002 |
| 15 | [ROUTE-004](docs/dramaline/issues/ROUTE-004.md) | [#127](https://github.com/NSIETeam/DramaLine/issues/127) | 跨层回归与交接 | ROUTE-003, SHOT-004, AXIS-016 |

### F20　落实项目、单集和重拍的估价、预留及额度控制 [#21](https://github.com/NSIETeam/DramaLine/issues/21)

[功能正文](docs/dramaline/issues/F20.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [COST-001](docs/dramaline/issues/COST-001.md) | [#128](https://github.com/NSIETeam/DramaLine/issues/128) | 业务规则与验证 | 可并行起步 |
| 4 | [COST-002](docs/dramaline/issues/COST-002.md) | [#129](https://github.com/NSIETeam/DramaLine/issues/129) | 服务接入与修订保存 | COST-001, MODEL-002 |
| 5 | [COST-003](docs/dramaline/issues/COST-003.md) | [#130](https://github.com/NSIETeam/DramaLine/issues/130) | 工作台交互 | COST-002, BASE-003 |
| 6 | [COST-004](docs/dramaline/issues/COST-004.md) | [#131](https://github.com/NSIETeam/DramaLine/issues/131) | 跨层回归与交接 | COST-003, MODEL-004 |

### F21　每集自动选试拍镜并由导演确认批量放行 [#22](https://github.com/NSIETeam/DramaLine/issues/22)

[功能正文](docs/dramaline/issues/F21.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [PILOT-001](docs/dramaline/issues/PILOT-001.md) | [#132](https://github.com/NSIETeam/DramaLine/issues/132) | 业务规则与验证 | 可并行起步 |
| 14 | [PILOT-002](docs/dramaline/issues/PILOT-002.md) | [#133](https://github.com/NSIETeam/DramaLine/issues/133) | 服务接入与修订保存 | PILOT-001, BOARD-002, ROUTE-002 |
| 15 | [PILOT-003](docs/dramaline/issues/PILOT-003.md) | [#134](https://github.com/NSIETeam/DramaLine/issues/134) | 工作台交互 | PILOT-002 |
| 16 | [PILOT-004](docs/dramaline/issues/PILOT-004.md) | [#135](https://github.com/NSIETeam/DramaLine/issues/135) | 跨层回归与交接 | PILOT-003, BOARD-004, ROUTE-004 |

### F22　批量制作与断线恢复中的重复付费保护 [#23](https://github.com/NSIETeam/DramaLine/issues/23)

[功能正文](docs/dramaline/issues/F22.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [RESUME-001](docs/dramaline/issues/RESUME-001.md) | [#136](https://github.com/NSIETeam/DramaLine/issues/136) | 业务规则与验证 | 可并行起步 |
| 15 | [RESUME-002](docs/dramaline/issues/RESUME-002.md) | [#137](https://github.com/NSIETeam/DramaLine/issues/137) | 服务接入与修订保存 | RESUME-001, PILOT-002 |
| 16 | [RESUME-003](docs/dramaline/issues/RESUME-003.md) | [#138](https://github.com/NSIETeam/DramaLine/issues/138) | 工作台交互 | RESUME-002 |
| 17 | [RESUME-004](docs/dramaline/issues/RESUME-004.md) | [#139](https://github.com/NSIETeam/DramaLine/issues/139) | 跨层回归与交接 | RESUME-003, PILOT-004 |

### F23　多候选审片、单镜重拍与历史选片回退 [#24](https://github.com/NSIETeam/DramaLine/issues/24)

[功能正文](docs/dramaline/issues/F23.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [TAKE-001](docs/dramaline/issues/TAKE-001.md) | [#140](https://github.com/NSIETeam/DramaLine/issues/140) | 业务规则与验证 | 可并行起步 |
| 16 | [TAKE-002](docs/dramaline/issues/TAKE-002.md) | [#141](https://github.com/NSIETeam/DramaLine/issues/141) | 服务接入与修订保存 | TAKE-001, RESUME-002 |
| 17 | [TAKE-003](docs/dramaline/issues/TAKE-003.md) | [#142](https://github.com/NSIETeam/DramaLine/issues/142) | 工作台交互 | TAKE-002 |
| 18 | [TAKE-004](docs/dramaline/issues/TAKE-004.md) | [#143](https://github.com/NSIETeam/DramaLine/issues/143) | 跨层回归与交接 | TAKE-003, RESUME-004 |

## M5 · 审片与声音

### F24　视觉审片定位穿帮、身份变化和动作缺失 [#25](https://github.com/NSIETeam/DramaLine/issues/25)

[功能正文](docs/dramaline/issues/F24.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [VISION-001](docs/dramaline/issues/VISION-001.md) | [#144](https://github.com/NSIETeam/DramaLine/issues/144) | 业务规则与验证 | 可并行起步 |
| 17 | [VISION-002](docs/dramaline/issues/VISION-002.md) | [#145](https://github.com/NSIETeam/DramaLine/issues/145) | 服务接入与修订保存 | VISION-001, TAKE-002 |
| 18 | [VISION-003](docs/dramaline/issues/VISION-003.md) | [#146](https://github.com/NSIETeam/DramaLine/issues/146) | 工作台交互 | VISION-002 |
| 19 | [VISION-004](docs/dramaline/issues/VISION-004.md) | [#147](https://github.com/NSIETeam/DramaLine/issues/147) | 跨层回归与交接 | VISION-003, TAKE-004 |

### F25　按剧情表演和技术质量推荐同镜候选 [#26](https://github.com/NSIETeam/DramaLine/issues/26)

[功能正文](docs/dramaline/issues/F25.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [RANK-001](docs/dramaline/issues/RANK-001.md) | [#148](https://github.com/NSIETeam/DramaLine/issues/148) | 业务规则与验证 | 可并行起步 |
| 18 | [RANK-002](docs/dramaline/issues/RANK-002.md) | [#149](https://github.com/NSIETeam/DramaLine/issues/149) | 服务接入与修订保存 | RANK-001, VISION-002 |
| 19 | [RANK-003](docs/dramaline/issues/RANK-003.md) | [#150](https://github.com/NSIETeam/DramaLine/issues/150) | 工作台交互 | RANK-002 |
| 20 | [RANK-004](docs/dramaline/issues/RANK-004.md) | [#151](https://github.com/NSIETeam/DramaLine/issues/151) | 跨层回归与交接 | RANK-003, VISION-004 |

### F26　按问题类型控制局部修复、重拍次数和费用 [#27](https://github.com/NSIETeam/DramaLine/issues/27)

[功能正文](docs/dramaline/issues/F26.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [REPAIR-001](docs/dramaline/issues/REPAIR-001.md) | [#152](https://github.com/NSIETeam/DramaLine/issues/152) | 业务规则与验证 | 可并行起步 |
| 19 | [REPAIR-002](docs/dramaline/issues/REPAIR-002.md) | [#153](https://github.com/NSIETeam/DramaLine/issues/153) | 服务接入与修订保存 | REPAIR-001, RANK-002 |
| 20 | [REPAIR-003](docs/dramaline/issues/REPAIR-003.md) | [#154](https://github.com/NSIETeam/DramaLine/issues/154) | 工作台交互 | REPAIR-002 |
| 21 | [REPAIR-004](docs/dramaline/issues/REPAIR-004.md) | [#155](https://github.com/NSIETeam/DramaLine/issues/155) | 跨层回归与交接 | REPAIR-003, RANK-004 |

### F27　对白听写、角色归属与声画同步复核 [#28](https://github.com/NSIETeam/DramaLine/issues/28)

[功能正文](docs/dramaline/issues/F27.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [DIALOG-001](docs/dramaline/issues/DIALOG-001.md) | [#156](https://github.com/NSIETeam/DramaLine/issues/156) | 业务规则与验证 | 可并行起步 |
| 16 | [DIALOG-002](docs/dramaline/issues/DIALOG-002.md) | [#157](https://github.com/NSIETeam/DramaLine/issues/157) | 服务接入与修订保存 | DIALOG-001, RESUME-002 |
| 17 | [DIALOG-003](docs/dramaline/issues/DIALOG-003.md) | [#158](https://github.com/NSIETeam/DramaLine/issues/158) | 工作台交互 | DIALOG-002 |
| 18 | [DIALOG-004](docs/dramaline/issues/DIALOG-004.md) | [#159](https://github.com/NSIETeam/DramaLine/issues/159) | 跨层回归与交接 | DIALOG-003, RESUME-004 |

### F28　保留背景声、局部替换对白与分轨导出 [#29](https://github.com/NSIETeam/DramaLine/issues/29)

[功能正文](docs/dramaline/issues/F28.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [MIX-001](docs/dramaline/issues/MIX-001.md) | [#160](https://github.com/NSIETeam/DramaLine/issues/160) | 业务规则与验证 | 可并行起步 |
| 17 | [MIX-002](docs/dramaline/issues/MIX-002.md) | [#161](https://github.com/NSIETeam/DramaLine/issues/161) | 服务接入与修订保存 | MIX-001, DIALOG-002 |
| 18 | [MIX-003](docs/dramaline/issues/MIX-003.md) | [#162](https://github.com/NSIETeam/DramaLine/issues/162) | 工作台交互 | MIX-002 |
| 19 | [MIX-004](docs/dramaline/issues/MIX-004.md) | [#163](https://github.com/NSIETeam/DramaLine/issues/163) | 跨层回归与交接 | MIX-003, DIALOG-004 |

## M6 · 三集连续交付

### F29　三集连续性复核与逐集 MP4、字幕和剪映交付 [#30](https://github.com/NSIETeam/DramaLine/issues/30)

[功能正文](docs/dramaline/issues/F29.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [EXPORT-001](docs/dramaline/issues/EXPORT-001.md) | [#164](https://github.com/NSIETeam/DramaLine/issues/164) | 业务规则与验证 | 可并行起步 |
| 20 | [EXPORT-002](docs/dramaline/issues/EXPORT-002.md) | [#165](https://github.com/NSIETeam/DramaLine/issues/165) | 服务接入与修订保存 | EXPORT-001, REPAIR-002, MIX-002 |
| 21 | [EXPORT-003](docs/dramaline/issues/EXPORT-003.md) | [#166](https://github.com/NSIETeam/DramaLine/issues/166) | 工作台交互 | EXPORT-002 |
| 22 | [EXPORT-004](docs/dramaline/issues/EXPORT-004.md) | [#167](https://github.com/NSIETeam/DramaLine/issues/167) | 跨层回归与交接 | EXPORT-003, REPAIR-004, MIX-004 |

### F30　原创《灯河》三集真实制作与导演验收 [#31](https://github.com/NSIETeam/DramaLine/issues/31)

[功能正文](docs/dramaline/issues/F30.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [BENCH-001](docs/dramaline/issues/BENCH-001.md) | [#168](https://github.com/NSIETeam/DramaLine/issues/168) | 指标计算与分母校验 | 可并行起步 |
| 21 | [BENCH-002](docs/dramaline/issues/BENCH-002.md) | [#169](https://github.com/NSIETeam/DramaLine/issues/169) | 脱敏报告与缺项判定 | BENCH-001, EXPORT-002, AXIS-016 |
| 22 | [BENCH-003](docs/dramaline/issues/BENCH-003.md) | [#170](https://github.com/NSIETeam/DramaLine/issues/170) | 导演签收面板 | BENCH-002 |
| 23 | [BENCH-004](docs/dramaline/issues/BENCH-004.md) | [#171](https://github.com/NSIETeam/DramaLine/issues/171) | 三集双画幅实拍与交接 | BENCH-003, EXPORT-004 |

## M7 · 剧本创作与市场洞察

### F31　剧本写作台：分集分场编辑、导入与版本 [#202](https://github.com/NSIETeam/DramaLine/issues/202)

[功能正文](docs/dramaline/issues/F31.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [WRT-001](docs/dramaline/issues/WRT-001.md) | [#208](https://github.com/NSIETeam/DramaLine/issues/208) | 写作台领域模型与导入解析 | 可并行起步 |
| 2 | [WRT-002](docs/dramaline/issues/WRT-002.md) | [#209](https://github.com/NSIETeam/DramaLine/issues/209) | 服务接入与修订保存 | WRT-001 |
| 3 | [WRT-003](docs/dramaline/issues/WRT-003.md) | [#210](https://github.com/NSIETeam/DramaLine/issues/210) | 写作台交互 | WRT-002 |
| 4 | [WRT-004](docs/dramaline/issues/WRT-004.md) | [#211](https://github.com/NSIETeam/DramaLine/issues/211) | 导出回读与跨层回归 | WRT-003 |

### F32　常见改动的批量编辑与安全预览 [#203](https://github.com/NSIETeam/DramaLine/issues/203)

[功能正文](docs/dramaline/issues/F32.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [EDIT-001](docs/dramaline/issues/EDIT-001.md) | [#212](https://github.com/NSIETeam/DramaLine/issues/212) | 批量编辑规则与预览差异 | 可并行起步 |
| 3 | [EDIT-002](docs/dramaline/issues/EDIT-002.md) | [#213](https://github.com/NSIETeam/DramaLine/issues/213) | 批量编辑服务接入与回执 | EDIT-001, WRT-002 |
| 4 | [EDIT-003](docs/dramaline/issues/EDIT-003.md) | [#214](https://github.com/NSIETeam/DramaLine/issues/214) | 改动预览面板 | EDIT-002 |
| 5 | [EDIT-004](docs/dramaline/issues/EDIT-004.md) | [#215](https://github.com/NSIETeam/DramaLine/issues/215) | 批量编辑回归与交接 | EDIT-003 |

### F33　底线检查、分级提醒与交付回读 [#204](https://github.com/NSIETeam/DramaLine/issues/204)

[功能正文](docs/dramaline/issues/F33.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [CHK-001](docs/dramaline/issues/CHK-001.md) | [#216](https://github.com/NSIETeam/DramaLine/issues/216) | 分级检查规则 | 可并行起步 |
| 3 | [CHK-002](docs/dramaline/issues/CHK-002.md) | [#217](https://github.com/NSIETeam/DramaLine/issues/217) | 检查快照与导出包 | CHK-001, WRT-002 |
| 4 | [CHK-003](docs/dramaline/issues/CHK-003.md) | [#218](https://github.com/NSIETeam/DramaLine/issues/218) | 检查面板 | CHK-002 |
| 5 | [CHK-004](docs/dramaline/issues/CHK-004.md) | [#219](https://github.com/NSIETeam/DramaLine/issues/219) | 交付回读对账 | CHK-003 |

### F34　爆款学习库与单集转写·弹幕分析 [#205](https://github.com/NSIETeam/DramaLine/issues/205)

[功能正文](docs/dramaline/issues/F34.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [STUDY-001](docs/dramaline/issues/STUDY-001.md) | [#220](https://github.com/NSIETeam/DramaLine/issues/220) | 语料索引与对齐模型 | 可并行起步 |
| 2 | [STUDY-002](docs/dramaline/issues/STUDY-002.md) | [#221](https://github.com/NSIETeam/DramaLine/issues/221) | 转写授权与分析编排 | STUDY-001 |
| 3 | [STUDY-003](docs/dramaline/issues/STUDY-003.md) | [#222](https://github.com/NSIETeam/DramaLine/issues/222) | 参考侧栏与分析报告 | STUDY-002 |
| 4 | [STUDY-004](docs/dramaline/issues/STUDY-004.md) | [#223](https://github.com/NSIETeam/DramaLine/issues/223) | 分析回归与工具封装 | STUDY-003 |

### F35　市场榜单快照采集与题材标签库 [#206](https://github.com/NSIETeam/DramaLine/issues/206)

[功能正文](docs/dramaline/issues/F35.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 1 | [MKT-001](docs/dramaline/issues/MKT-001.md) | [#224](https://github.com/NSIETeam/DramaLine/issues/224) | 快照 schema 与标签库 | 可并行起步 |
| 2 | [MKT-002](docs/dramaline/issues/MKT-002.md) | [#225](https://github.com/NSIETeam/DramaLine/issues/225) | 一手采集与快照存储 | MKT-001 |
| 3 | [MKT-003](docs/dramaline/issues/MKT-003.md) | [#226](https://github.com/NSIETeam/DramaLine/issues/226) | 市场页与映射向导 | MKT-002 |
| 4 | [MKT-004](docs/dramaline/issues/MKT-004.md) | [#227](https://github.com/NSIETeam/DramaLine/issues/227) | 采集回归与交接 | MKT-003 |

### F36　题材趋势画像与 7/28 天预测回测 [#207](https://github.com/NSIETeam/DramaLine/issues/207)

[功能正文](docs/dramaline/issues/F36.md)

| 批次 | 任务 | GitHub | 交付 | 直接前置 |
| --- | --- | --- | --- | --- |
| 2 | [TRD-001](docs/dramaline/issues/TRD-001.md) | [#228](https://github.com/NSIETeam/DramaLine/issues/228) | 剧级信号与预测规则 | MKT-001 |
| 3 | [TRD-002](docs/dramaline/issues/TRD-002.md) | [#229](https://github.com/NSIETeam/DramaLine/issues/229) | 预测回测与上升预警单 | TRD-001, MKT-002 |
| 4 | [TRD-003](docs/dramaline/issues/TRD-003.md) | [#230](https://github.com/NSIETeam/DramaLine/issues/230) | 上升榜与预警单视图 | TRD-002 |
| 5 | [TRD-004](docs/dramaline/issues/TRD-004.md) | [#231](https://github.com/NSIETeam/DramaLine/issues/231) | 预测回归与人工复核 | TRD-003 |
