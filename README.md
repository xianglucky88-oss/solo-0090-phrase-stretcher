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

## 分段送录模式

分段送录让录音端边送音频素材，审听和收件端边拿到可持续交付的保音高成品。开工只需采样率、声道数和固定倍率，源 PCM 按顺序分段到达、同段声道一起提交，空段不推进，结束另行通知。

```sh
npm run stream-demo
```

`domain/streaming-stretch.js` 的 `createStreamingStretch({rate, channels, ratio})` 是工作台：`push(segment)` 收源段并在额度吃紧时返回 `pause`，`read(maxFrames)` 取连续成品 PCM16（已取走的帧不撤回、可从确认帧之后继续），`finish()` 定稿长度，`sourceAt(frame)` 点查来源。`domain/streaming-session.js` 提供录音端/接收端角色，`domain/wav-stream.js` 用同一接收流顺序拼出最终 WAV。内部原始样值与未交付成品各自不超过 6 个分析窗；结果不依赖切段、送料节奏或结束前是否试听，倍率 1 即收即出原码。原离线伸缩入口 `domain/stretch.js` 继续可用。
