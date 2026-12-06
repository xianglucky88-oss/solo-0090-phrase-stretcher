# 原调伸缩台产品规格

编辑者导入 PCM，按目标时长局部寻找波形相似的接缝并重叠相加，通过源落点证据检查结果，再导出保音高 WAV。

## 操作和规则

导入 WAV 或打开内置示例，设定时长倍率后生成交付版本。播放原录和交件波形附近的音频，通过交付帧滑杆查看对应的源窗，从页面下载 WAV。

支持 8–48 kHz、0.12–12 秒、最多 3,000,000 字节的单声道或立体声 PCM16 WAV。时长倍率为 0.67–1.60，目标帧数为原帧数乘倍率后四舍五入。邻窗用波形相似度对齐，双声道共享接缝位移，1 倍走样本旁路。界面处理由 Worker 执行。

## 姓名区间消名与底音修复

交件仍为工作台原定倍率对应的同长 PCM16：先跑原伸缩流程得到正常成品与合成窗证据，再逐成品帧按实际叠入的源样帧和权重处置（`domain/frame-evidence.js` 精确重建 `addGrain` 落点；1 倍旁路按恒等权重 1）。

- 标记区间是原录样帧半开区间 `[start,end)`（`domain/marks.js`）。任一非零权重贡献命中标记帧，该成品帧即受影响；直拷段同标准。
- 未受影响帧使用正常成品的 PCM16 码值与原帧时码，不重算。
- 受影响帧若未标记贡献权重和 `W_allow>0` 且 `W_allow/W_total >= keepWeightRatio`，只用允许项按原相对权重 `Σw·x / Σw` 重合成两路并量化。
- 其余帧的极大连续段为底音替换段；每段取底音一段连续区间，双声道同帧起点；底音帧在整卷中至多使用一次（区间两两不重叠）。
- 每个替换段两侧存在的相邻帧上，两路 PCM16 码值差均不得超过 `seamLimit`；候选代价为全部接缝码值差平方和。
- `domain/bed-assign.js` 用 MRV 分支限界求精确全局最优（同代价取段序起点字典序最小），`bruteForceAssign` 供测试对照。
- 预检失败码严格区分 `BED_NO_PLACEMENT`（底音短于段或无满足上限的起点，CLI 3）与 `BED_OVERLAP_CONFLICT`（各段有候选但无法互不重叠分配，CLI 4）；失败不出成品。
- `tools/redact.js <job.json> [--precheck-only]` 为命令行入口；`tools/redact-selftest.js`（`npm test`）覆盖语义、公式、优化对照与两类失败；`tools/make-redaction-example.js` 生成 `examples/redaction/` 演示任务。网页面板 `ui/redact-panel.js` 提供载入底音、标记、参数、预检、三色分区条、时码清单与报告下载，生成后交付预听/下载切换为修复成品。

| 流程 | 正常结果 | 边界行为 | 模块 |
| --- | --- | --- | --- |
| 解码 PCM16 | 恢复声道、采样率和样本长度 | 拒绝截断块和不支持的音频格式 | `domain/riff.js`、`domain/wav-format.js`、`domain/wav-read.js` |
| 目标时长合成 | 输出精确目标帧数，保持共同声道位移 | 倍率越界时返回错误 | `domain/settings.js`、`domain/schedule.js`、`domain/stretch.js`、`domain/blend.js` |
| 波形对齐 | 伸缩后基频仍接近 250 Hz，双轨相位关系保留 | 空候选或静音时走稳定的计划位移 | `domain/correlation.js`、`domain/search.js`、`domain/matrix.js` |
| 接缝定位 | 列出实际参与合成的源窗和源帧 | 越过窗末端的样点不属于该窗 | `domain/mapping.js`、`domain/blend.js`、`ui/timeline.js`、`domain/frame-level.js` |
| 消名判定 | 每帧给出保留/重合成/底音类别与权重证据 | 极轻非零权重命中标记也算受影响；1 倍直拷同标准 | `domain/frame-evidence.js`、`domain/marks.js`、`domain/redaction.js` |
| 底音分配 | 接缝上限内取 SSE 最小的互不重叠整卷分配 | 区分无处可接与区间冲突，失败不放行 | `domain/bed-assign.js`、`domain/redaction.js`、`tools/redact.js` |
| WAV 交付 | 以 PCM16 交付并保留声道和帧数 | 输出量化时限制样本幅度 | `domain/wav-write.js`、`domain/pcm.js`、`domain/wav-read.js` |

## 运行结构

`index.html` 加载 `ui/app.js`。`domain/` 处理领域规则、状态及数值计算。`ui/` 处理交互、呈现及本地文件输入输出。Node.js 构建检查 JavaScript 模块并将网页复制到 `dist/`，静态服务提供这些文件。业务演示调用与页面相同的领域实现；消名修复的命令行入口与网页面板也调用同一套 `domain/redaction.js` 规划实现。
