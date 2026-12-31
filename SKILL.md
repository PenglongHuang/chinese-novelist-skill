---
name: chinese-novelist
description: |
  当用户要求写小说、创作故事、分章节写作、连续剧情、长篇小说，或需要续写/校验未完成的小说项目时使用。支持悬疑/言情/奇幻/科幻/历史等全题材中文创作。
metadata:
  trigger: 创作中文小说、分章节故事、长篇小说创作
  source: 基于小说创作最佳实践设计
---

# Chinese Novelist: 中文小说创作助手

## 三大黄金法则

1. **展示而非讲述** - 用动作和对话表现，不要直接陈述
2. **冲突驱动剧情** - 每章必须有冲突或转折
3. **悬念承上启下** - 每章结尾必须留下钩子

## 特性说明

- **中断续写**：自动检测未完成项目，从断点继续创作
- **自动校验**：创作完成后自动检查字数和质量，不合格自动修复
- **人工校补**：书房只读，校补台可写——划词改写、首次整篇备份、逐条台账、随时回滚
- **并行写作**（可选）：支持子Agent并行写作，通过 `02-写作计划.json` 协调状态

## 核心流程

进入每个阶段时，先阅读对应的流程文档以获取详细执行指令。

### 只读书房入口

书房在创作流程中自动启动（见第三阶段），无需用户提出。当用户主动要求查看已有小说或打开书房时，同样直接启动，不进入创作问答：

- 启动：`node "{skillBaseDir}/scripts/visual/workbench.mjs" --workspace "<作品集合目录>" --detach`（需 Node ≥16，免安装）。必须带 `--detach`：前台进程会阻塞 Agent 的 shell 直到超时。`--workspace` 可省，默认当前目录下的 `.chinese-novelist/`；禁止扫描磁盘寻找作品。后台默认端口 5112，已运行会自动复用并打印地址，发给用户即可，不要重复启动。
- 红线：页面绝对只读，唯一可写是用户在「设置」里保存工作区偏好；需要停止时只终止本次启动的进程，不按名称杀所有 Node。
- 页面随文件变化自动更新（SSE），不要轮询；深链接先从 `/api/projects` 取作品 ID，不要用书名猜。

### 校补台（唯一可写入口）

书房只读，正文的任何改动都走校补台：用户在页面上划选词句 → 右键或浮出按钮「校补」 → 段下输入框改写 → 替换生效。写完后书房会自动刷新。

- 启动：`node "{skillBaseDir}/scripts/patchwork/server.mjs" --project "<小说项目目录>"`（默认端口 5113，只监听 127.0.0.1）。`--project` 可省，默认取当前工作目录；同一项目已在运行就复用，不要重复启动。
- 三条硬约束（改脚本前想清楚，别破坏）：**每章只在第一次校补前整篇备份一次**原文，之后改多少次都不再新增；每次替换留一条台账，可单条回滚、撤销最近一次；整篇恢复前另存 `_恢复前/` 保护快照，且不计入备份。
- 产物位置：备份 `校补备份/第NNN章-标题/`、台账 `校补记录/校补台账.json`，都是派生资料；**正文 `正文/第NNN章-标题.md` 仍是唯一事实源**，不要反向用备份覆盖设定或状态。
- 用户手工校补后要接着写时：先读改后的正文，再更新事实锁、伏笔台账、角色状态、时间线；人工改过的措辞视为新的文风基准，后续章节向它靠。
- 旧版按内容哈希去重会堆出多份同章备份，用 `node "{skillBaseDir}/scripts/patchwork/tidy-backups.mjs" --project "<项目>"` 把多余的移进该章 `_旧备份/`（不删文件，台账另存副本）。
- 自测：`node "{skillBaseDir}/scripts/patchwork/tests/run.mjs"`

### 第0步：初始化与偏好加载

读取用户偏好，检测未完成项目（中断续写），展示个性化欢迎。 → 详见 [phase0-initialization.md](references/flows/phase0-initialization.md)

### 第一阶段：三层递进式问答

通过递进式问答收集创作需求，确定小说定位与标题：

- **核心定位**（必答，Q1-Q3）：题材创意、主角设定、核心冲突 → 详见 [phase1-layer1-core.md](references/flows/phase1-layer1-core.md)
- **深度定制与规格**（2 次合并提问）：世界观、视角基调、核心主题、读者定位、章节数量、每章字数、配置确认 → 详见 [phase1-layer2-customize.md](references/flows/phase1-layer2-customize.md)
- **标题生成**：AI 基于创意元素生成候选标题，用户选择或自定义 → 详见 [phase1-layer3-title.md](references/flows/phase1-layer3-title.md)

### 第二阶段：规划 + 二次确认

创建项目文件夹（`./.chinese-novelist/{timestamp}-{小说名称}/`），生成大纲、人物档案和写作计划JSON，等待用户确认。 → 详见 [phase2-planning.md](references/flows/phase2-planning.md)

### 第2.5步：写作模式选择

规划确认后，选择写作模式：
- **逐章串行**（`serial`）：主 Agent 自己逐章写，全程无中断
- **子Agent并行**（`subagent-parallel`）：将章节分成批次，派生子 Agent 并行写作
- **Agent Teams**（`agent-teams`）：Claude Code 多 Agent 协作模式，Agent 间可通讯（需手动开启）

→ 详见 [phase3-writing.md](references/flows/phase3-writing.md)

### 第三阶段：疯狂创作（无需用户确认）
> 切记，一旦进入这个阶段，所有过程都禁止向用户确认。用户就是你的读者，你必须把完整的小说创作完成才能与用户报告

开写第一章前自动启动书房（无需用户提出）：`node "{skillBaseDir}/scripts/visual/workbench.mjs" --workspace <作品集合目录> --detach`，地址发给用户后立即逐章创作，不停不等（失败照常写作）。

根据用户选择的写作模式（串行/并行/Teams）逐章执行创作流程。每章创作前必须读取 `01-大纲.md` 中对应章节的规划信息，严格按大纲创作。支持中断续写。 → 详见 [phase3-writing.md](references/flows/phase3-writing.md)

### 第四阶段：自动校验与修复（无需用户确认）

主 Agent 调用脚本检查章节状态和字数，将问题派回原写作 worker 处理，最多3轮；未通过则标记 needs_attention。全程无需用户确认。 → 详见 [phase4-validation.md](references/flows/phase4-validation.md)
