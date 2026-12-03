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
