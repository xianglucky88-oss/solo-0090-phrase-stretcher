# 原调伸缩台产品规格

编辑者导入 PCM，按目标时长局部寻找波形相似的接缝并重叠相加，通过源落点证据检查结果，再导出保音高 WAV。

## 操作和规则

导入 WAV 或打开内置示例，设定时长倍率后生成交付版本。播放原录和交件波形附近的音频，通过交付帧滑杆查看对应的源窗，从页面下载 WAV。

支持 8–48 kHz、0.12–12 秒、最多 3,000,000 字节的单声道或立体声 PCM16 WAV。时长倍率为 0.67–1.60，目标帧数为原帧数乘倍率后四舍五入。邻窗用波形相似度对齐，双声道共享接缝位移，1 倍走样本旁路。界面处理由 Worker 执行。

## 运行结构

`index.html` 加载 `ui/app.js`。`domain/` 处理领域规则、状态及数值计算。`ui/` 处理交互、呈现及本地文件输入输出。Node.js 构建检查 JavaScript 模块并将网页复制到 `dist/`，静态服务提供这些文件。业务演示调用与页面相同的领域实现。

| 流程 | 正常结果 | 边界行为 | 模块 |
| --- | --- | --- | --- |
| 解码 PCM16 | 恢复声道、采样率和样本长度 | 拒绝截断块和不支持的音频格式 | `domain/riff.js`、`domain/wav-format.js`、`domain/wav-read.js` |
| 目标时长合成 | 输出精确目标帧数，保持共同声道位移 | 倍率越界时返回错误 | `domain/settings.js`、`domain/schedule.js`、`domain/stretch.js`、`domain/blend.js` |
| 波形对齐 | 伸缩后基频仍接近 250 Hz，双轨相位关系保留 | 空候选或静音时走稳定的计划位移 | `domain/correlation.js`、`domain/search.js`、`domain/matrix.js` |
| 接缝定位 | 列出实际参与合成的源窗和源帧 | 越过窗末端的样点不属于该窗 | `domain/mapping.js`、`domain/blend.js`、`ui/timeline.js`、`domain/frame-level.js` |
| WAV 交付 | 以 PCM16 交付并保留声道和帧数 | 输出量化时限制样本幅度 | `domain/wav-write.js`、`domain/pcm.js`、`domain/wav-read.js` |
| 停顿复查 | 按 PCM16 码值与三门槛扫描成品安静段，依据实际合成窗求最长可回原录见证，标注混入超线源声的帧，并把多个圈选区全局安排成按成品时序的源声校听场 | 门槛非法或缺少成品时返回错误；重设门槛或圈选不改动成品 | `domain/pause-review.js`、`ui/pause-review.js`、`ui/pause-map.js`、`tools/pause-acceptance.js` |
