# 原调伸缩台

编辑者导入 PCM，按目标时长局部寻找波形相似的接缝并重叠相加，通过源落点证据检查结果，再导出保音高 WAV。

## 本地启动

需要 Node.js 20 或更高版本及 npm。Linux 可运行，界面采用原生 JavaScript、HTML、CSS，运行不需要安装第三方 npm 包。

```sh
npm run build
npm start
```

浏览器打开 `http://127.0.0.1:8080`。用 `PORT=8081 npm start` 可更换端口。

## 操作

导入 WAV 或打开内置示例，设定时长倍率后生成交付版本。播放原录和交件波形附近的音频，通过交付帧滑杆查看对应的源窗，从页面下载 WAV。

## 业务演示

```sh
npm run demo
```

演示以小规模素材验证领域流程与错误处理。专用测试套件留待后续开发。更多规则和入口见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。

## 姓名区间消名与底音修复

在原伸缩台之上新增交件修复流程（`domain/redaction.js` 等模块，网页“姓名区间消名与底音修复”面板同样调用）：

1. 用工作台原有倍率 `ratio` 算出正常成品，并从合成窗证据重建每个成品帧实际叠入的源样帧与权重（与 `blend.js` 累加完全一致；1 倍直拷按 `输出帧=源帧、权重=1` 判定）。
2. 只要某个非零权重贡献落在录音师标记的原录样帧区间内，该成品帧即受影响（极轻混入也算）。未受影响帧逐码保留正常成品的 PCM16 码值与时码。
3. 受影响帧中，若未标记源帧的权重和非零且达到设定的原总权重比例 `keepWeightRatio`，只用这些源帧按原相对权重重合成两路；其余帧组成极大连续替换段。
4. 每个替换段从同一段双声道底音取一个连续区间（两路同帧起点），底音任一源帧全卷至多用一次；两侧实际相邻帧的两路 PCM16 码值差必须不超过 `seamLimit`。
5. 用精确分支限界（`domain/bed-assign.js`，并附暴力对照）在所有互不重叠的可行分配中最小化全部接缝码值差平方和，同代价取起点字典序最小。
6. 交付前独立复核同长、区间不重叠、接缝上限与 SSE；报告 `report.json` 与网页三色分区条/时码列表可区分“原样保留 / 剩余源声重合成 / 底音替换”。

预检严格区分两种不放行情形：`BED_NO_PLACEMENT`（底音无处可接，含底音短于段或所有起点接缝超限，CLI 退出码 3）与 `BED_OVERLAP_CONFLICT`（各段均可接但无法同时分到互不重叠底音，退出码 4）；失败时不写出成品 WAV。

命令行交件：

```sh
npm run redact -- path/to/job.json --precheck-only   # 仅预检
npm run redact:test                                  # 15 组自检（含暴力最优对照与两类失败）
npm run example                                      # 生成 examples/redaction 合成演示任务并出件
```

`job.json` 字段：`source`、`bed`（同采样率双声道 PCM16 WAV）、`marks`（`[[起帧,止帧), ...]`）或 `marksFile`、`ratio`（0.67–1.60）、`keepWeightRatio`（0–1）、`seamLimit`（非负整数码值差）、`output`、`report`；路径相对 job 文件目录。可直接参考 [examples/redaction/job.json](examples/redaction/job.json)。

核心 API：`repairProduct(input)` 返回 `{ ok, released, codes, audio, categories, segments, report, verification }`，预检用 `precheckRedaction(input)`；底层 `planRedaction` 同一套规划。浏览器端由 `ui/redact-panel.js` 驱动，成功后交付预听与“下载交付 WAV”即切换为这份同长 PCM16 成品。
