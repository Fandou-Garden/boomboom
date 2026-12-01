# Rust/WASM 弹道搜索优化 — 2026-12-01

## 已执行的范围

使用 [rust-anything](https://github.com/erkamyaman/rust-anything) 5.1.0 的 profile → bridge → record → port → diff → bench → gate 流程，把静态站点版电脑对手的完整角度/力度搜索迁到 Rust/WASM。保留 JS 权威引擎、回合状态、随机数序列和最终轨迹计算。画面分辨率、素材和特效未因本轮优化降低。

这解决一个已测量的计算热点，**不代表找到了 iPhone 整场卡顿的最大瓶颈，也不能换算成整场帧率提升**。这一搜索原本已在 Worker 中；本轮减少其 CPU 时间和等待时间。联网服务端的 AI、玩家力度推荐、Canvas 绘制和 DOM 更新不在这次迁移范围内。

## 选择依据与实测

最初对真实地图上的 12 次引擎 AI 搜索和玩家推荐进行采样：AI 搜索约占该合成工作负载耗时的 72%，单次约 37–49ms，采样热点集中在逐步弹道模拟。这个比例只描述搜索工作负载，不是整场 CPU 占比。

最终浏览器对照使用相同地形和参数，预热 4 次，再交替执行 JS/WASM 各 20 次，包含桥接与最终 JS 轨迹计算：

| 指标 | 原 JS | Rust/WASM |
|---|---:|---:|
| 平均搜索耗时 | 45.10ms | 15.30ms |
| p50 | 46.20ms | 15.10ms |
| p95 | 50.50ms | 20.50ms |
| 平均加速比 | — | 2.95× |

本机 Chrome headless；此前两轮约为 2.79×、2.82×，存在运行环境波动。最后一轮初始化 8.6ms、地形编码 3.2ms，这两项不在热搜索平均值中；首轮搜索或地形更新后需额外承担编码成本。WASM 二进制 115,658 字节，额外浏览器桥接 JS 8,106 字节。原始数据见 `RUST_SEARCH_BENCHMARK.json`。

rust-anything 自带 bench 对包含正常返回和错误输入的 321 条录制案例测得约 3.18×；因为混合了错误路径，不把这一数字当作游戏速度。

## 接入与失败处理

- `dist/js/search-worker.js`：Worker 就绪后后台加载 WASM，不阻塞进入战场；下载/编译完成前使用原 JS。模块缺失、加载失败或求解抛错时回退 JS。
- `dist/js/search-wasm.js`：一次调用完成一轮搜索；地形编码缓存到下一次挖坑、重置或换图。用原 JS 对最终选择重算一次完整轨迹，保留原有返回接口。
- `rust/ballistic-search/src/port.rs`：复制现有整数截断积分、碰撞子步和搜索次序；不跨边界传递 RNG，不修改命中/伤害规则。
- `dist/js/recommendation-client.js`：仅推荐用途的联网 Worker 不加载这份 AI WASM。
- `dist/wasm/search/`：预构建浏览器产物；`scripts/build-static.sh` 将其纳入静态压缩包。`scripts/build-search-wasm.sh` 可重新编译。

## 已完成验证

- rust-anything gate：321/321 录制案例一致，无浮点容差、无已知差异、无丢弃案例；包括 99 个实际地图/边界输入及 222 个非法输入。
- `npm run test:search`：额外 96 个固定种子案例，覆盖小数坐标、坡度、风、正反方向、角度边界、挖坑和失活目标；比较发布 WASM 与原引擎的完整结果。
- `npm run test:browser:search`：12 张地图共 48 个完整返回结果一致；实际 Worker 的 WASM、显式 JS、WASM 文件缺失回退三条路径一致，分别验证挖坑、重置和换图后的地形与结果。
- 同一浏览器测试还以 844×390、DPR 2 的触屏视口进入实际游戏：玩家开炮 → 电脑 WASM 搜索并开炮 → 回到玩家回合通过。
- `npm run test:engine`：60/60 通过；新增搜索测试 2/2 通过。
- `tests/browser_mobile.cjs`：横竖屏、触控、暂停与全屏提示回归通过。
- 静态 ZIP 中包含 Worker、加载器及 WASM；旧 Go WASM 不随包引入。

工具记录的导入源码覆盖率为 142/320 行（44%），不是完整引擎覆盖；未覆盖部分含未迁移的 RNG/地形方法。工具对 WASM 不支持 held-out fuzz，因此另外保留上述独立案例。仍未在用户的 iPhone Safari 真机上测量帧率、功耗和热降频。

## 复现与后续优化

使用 Rust 1.97.0、wasm-bindgen-cli 0.2.130 和锁定的 Cargo 依赖；具体构建与录制命令见 `rust/ballistic-search/README.md`。`npm run test:browser:search` 使用本机 Chrome，可通过 `CHROME_PATH` 指定其他安装路径。移动端旧脚本在 macOS 运行时同样需要设置该变量。

原 JS 搜索保留作兜底和行为基线。物理常量、地图规则或搜索策略更改后，应同步 Rust 实现、重建发布文件并重新对照，不可只修改一侧。

下一步应在实际 iPhone Safari 的帧时间线上区分 Canvas 绘制/合成、图片解码、主线程长任务与推荐排队，再对排名最高的部分优化。只有实际计算热点适合继续迁入 Rust；把 DOM 或 Canvas 调用换成 Rust 语法不会自动消除绘制成本。
