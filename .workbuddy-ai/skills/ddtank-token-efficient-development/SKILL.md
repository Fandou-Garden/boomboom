---
name: ddtank-token-efficient-development
description: 在 boomboom 纯 JS 游戏项目中以省 token 但不牺牲验证的方式开发：先读索引再搜索、限定范围搜索与局部读取、命令输出用 RTK 显式压缩、脚本批量处理素材、失败只读必要上下文。Use for any code search, read, command output, test run or asset conversion in this project.
---

# 省 Token 开发规范（boomboom）

配套 Skill：`ddtank-flash-to-js-migration`。本 Skill 管「怎么读、怎么搜、怎么跑命令」，
不替代代码验证。目标是把上下文用在当前功能上，而不是省掉必要检查。

## 环境事实（已实测，见 `docs/TOKEN_EFFICIENT_INDEX.md`）

- 当前 Agent：WorkBuddy AI（Claw 通道，Craft/Agent mode），无 PreToolUse 命令自动改写。
- RTK：v1.2.1，`/Users/123jiaru/.local/bin/rtk`（已在 PATH）；项目 wrapper `bin/rtk`。
- 追踪库：`/Users/123jiaru/.local/share/rtk/history.db`（由
  `~/Library/Application Support/rtk/config.toml` 的 `[tracking] database_path` 指向）。
- 缺失：`rg`、`pnpm`、`ffdec`、`jpexs`。可用：`node`、`npm`、`git`、`java`、`go`、
  `cargo`、`python3`、`jq`、`curl`。
- 项目索引：`docs/MIGRATION_INDEX.md`（资源 / 原版入口 / JS 对应）、
  `docs/TOKEN_EFFICIENT_INDEX.md`（符号位置）、`docs/CODE_LAYOUT.md`（架构）。

## 强制规则

1. **优先使用当前 Agent 的符号查找、精准搜索和局部读取能力**；禁止无原因读取整个大型文件。
   使用 Grep（限定目录 + 文件类型 + 关键词）、Glob、Read 的 `offset`/`limit`，
   需要定义/引用时用 LSP。特别注意不要整读 `参考FPS_game.html`(1.4MB)、
   `docs/PROGRESS.md`(66KB)、`README-ZH.md`(45KB)、`SOURCE_MANIFEST.sha256`。
2. **先读取资源索引和代码索引，再搜索仓库**：先 `docs/MIGRATION_INDEX.md` +
   `docs/TOKEN_EFFICIENT_INDEX.md`，命中已确认结论就直接用，不再搜。
3. **搜索必须限定目录、文件类型和关键词**，例如
   `Grep("resolveHitDamage", path="dist/js/engine", glob="*.js")`；
   禁止全仓库无边界 `rg .` / 全量遍历 `node_modules` 或 `dist/assets`。
4. **命令输出优先通过 RTK 压缩**（本 Agent 需显式调用，不会自动改写）：
   ```
   bin/rtk git status
   bin/rtk git diff
   bin/rtk ls dist/js/engine
   bin/rtk grep "blastHit" dist/js/engine -g '*.js'
   bin/rtk npm run test:engine
   bin/rtk tsc --noEmit -p server-node/tsconfig.json
   ```
   不要 alias / 包装 `git`、`npm`、`pnpm`、shell 内建或测试脚本；原命令必须原样可用。
5. **批量素材转换使用脚本执行**，不把资源内容读进上下文：在 `scripts/` 写脚本
   （python3 / node），脚本内部遍历、转换、写盘，只打印统计与失败清单。
6. **每轮只加载当前功能直接相关的代码**：先列本轮涉及文件（3–8 个），
   按需局部读取；跨模块只读接口 / 导出符号，不整篇加载。
7. **已确认的文件位置、类名和资源对应关系写入项目索引**：追加到
   `docs/TOKEN_EFFICIENT_INDEX.md` 第 2 节或 `docs/MIGRATION_INDEX.md` 第 3 节，
   一行一条，附精确路径。
8. **禁止反复分析没有变化的文件**：同一轮内不重复读同一区段；
   文件 mtime / git 状态未变且已有结论时直接引用索引。
9. **测试失败时只读取相关错误和必要上下文**：先拿失败名、断言、堆栈定位，
   再局部读对应测试与被测函数；不要重跑全量日志、不要整读测试报告。
10. **如果 RTK 不适合某个操作，可以使用普通工具，但必须控制输出范围**：
    例如二进制、需要完整 JSON、需要精确 diff 上下文、需要交互输入时，
    用普通工具 + `head` / 定向读取 / 重定向到 `/tmp`；不得放任全量输出。
11. **不允许为了节省 Token 而省略必要的代码验证、运行测试或错误检查**：
    每次修改后必须跑 `npm run test:engine`、`npm run typecheck:server`
    与对应的浏览器 / 服务端测试；压缩结果出现失败必须回看原始输出。
12. **原始完整输出必须仍然可以按需查看**，避免压缩输出掩盖关键错误：
    `rtk bypass <cmd>`、直接执行原命令、或把原命令 stdout/stderr 重定向到
    `/tmp/*.log` 再局部读取。压缩只用于已成功的批量输出。

## 标准一轮流程

1. 读两个索引 → 写出本轮范围（一句话）与涉及文件清单。
2. 定向搜索 / 局部读取 → 若索引已有结论，跳过搜索。
3. 修改代码（只改范围内文件）。
4. `bin/rtk git diff` 检查改动范围 → 运行引擎 / 类型 / 浏览器验证。
5. 失败：只读错误与必要上下文 → 修复 → 重跑；必要时 `rtk bypass` 看原始输出。
6. 成功：把新确认结论追加到索引，记录验证命令与结果。

## 反例（禁止）

- 为「了解项目」一次性读 `docs/PROGRESS.md` 全文或整个 `dist/assets` 列表。
- 全仓库 `grep -r "" .` 或对 `node_modules` 做无边界搜索。
- 把 `npm test` 的完整日志反复贴进上下文，只为了找一条失败断言。
- 因为 `rtk` 输出短就跳过 `git diff` 的逐块审阅，或跳过浏览器截图检查。
- 给 `git` / `npm` 起别名或改写测试脚本来「自动压缩」。
