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
| 分段送录 | 源 PCM 按顺序分段提交，边送边产出对任何后续录音都成立的连续成品 PCM16 与点查来源，结束才定稿长度 | 空段不推进；额度吃紧明确要求暂停且不丢弃已确认素材；接收端可从确认帧之后继续 | `domain/streaming-stretch.js`、`domain/streaming-session.js`、`domain/wav-stream.js` |

## 分段送录模式

开工只知道采样率、声道数和固定倍率，源 PCM 按到达顺序分段提交（同一段所有声道一起，段可大小不一，空段不推进，结束另行通知）。`createStreamingStretch` 在 `domain/streaming-stretch.js` 中维护工作台：

- **因果窗位**：内部合成窗输出位置固定为 `k*hop`，计划源点 `round(output/ratio)`，与最终长度无关；仅当已收源能覆盖该窗完整相似度搜索域（`nominal+radius+window`）时才落窗，因此已可取的连续成品对任何合法后续录音都成立，结果不随切段、取料节奏或结束前是否试听而变。结束时追加固定在原录首尾之间的尾窗，目标帧数为最终源帧数乘倍率后四舍五入；倍率 1 走 PCM16 原码旁路。
- **留存上限**：内部留存的原始样值与已生成但未交付的成品样值各自不超过 6 个分析窗（`6*window`）。额度吃紧时 `push` 只收下可留存部分并返回 `pause`，已确认素材不会被丢弃，接收端取料释放额度后即可送完。
- **不可撤回**：已经交给接收端的帧不会被修改或撤回；未结束时 `safe` 不越出按当前源推算的暂定尾窗位置，保证未来尾窗不会回写已交付帧。未确定的成品留待续送。
- **接收流与 WAV**：`read` 返回从确认帧之后继续的连续交错 PCM16，`sourceAt` 给出逐帧点查来源；`createWavAssembler` 用同一接收流顺序拼出最终 WAV，结束时才确定文件长度，不要求重收已确认音频。`createRecorder`/`createReceiver`（`domain/streaming-session.js`）封装录音端（只留未被接收的原码，已接收源段可立即覆写）与接收端（可暂停、续传）角色。
- 验收：`npm run stream-demo` 覆盖 8 kHz、1.5 倍的 539/480 帧节拍、两种送法同得 1632 与 7200 帧、背压暂停恢复、六窗留存、确定性与点查来源。原离线 `stretch` 入口继续可用。
