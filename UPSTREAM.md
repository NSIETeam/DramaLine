# 上游来源与本地修改

DramaLine 由 NSIETeam 独立维护。2026-12-15 导入 [ArcReel 源码](https://github.com/ArcReel/ArcReel/tree/a0401be008bbc1a7ef309f69331330628ae1a5db)。

| 对照项 | 值 |
| --- | --- |
| 上游提交 | `a0401be008bbc1a7ef309f69331330628ae1a5db` |
| 本仓根提交 | `2f169d20cd4978681a1d281b5cdd02866f9690d2` |
| 两端 Git tree | `78f8259ad1b9bcfb2e73651164feaa60a2a7cb37` |

首个快照保留源文件字节、软链接、路径和执行权限。独立提交历史自该快照开始。运行 `git diff 2f169d20 --stat` 查看累计变更。初始化变更包括工作台默认名称、开发文档、自动化配置、任务计划和测试样本。原项目版本字段对应导入快照的发布系列。

## 来源署名

Powered by ArcReel — https://github.com/ArcReel/ArcReel

Copyright © 2026 Pollo3470 and ArcReel contributors. 查看 [AGPL-3.0](LICENSE)、[附加条款](NOTICE) 和 [第三方许可](LICENSES/)。关于页继续展示原项目链接。分发或部署修改版时，向使用者提供与实际构建版本相符的完整源代码入口，标明修改与日期。

## 更新流程

在临时检出中对比上次上游提交与目标提交，按模块提取补丁，逐条记录来源、冲突及回归结果。保留本地数据、品牌、任务约束与工作流。通过全套受影响检查后由维护者合并并更新本表。`.github/upstream/` 保存原项目发布、同步及排程配置的归档，启用前需改为本仓的目标与账户。原始上游说明可在根提交查阅。
