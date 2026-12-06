import { readWaveCodes } from '../domain/wav-read.js';
import { parseMarksInput } from '../domain/marks.js';
import { repairProduct, CATEGORY } from '../domain/redaction.js';
import { limits } from '../domain/limits.js';

const COLORS = {
  [CATEGORY.KEEP]: '#5fd1a5',
  [CATEGORY.RESYNTH]: '#ffb454',
  [CATEGORY.BED]: '#7aa2ff',
};
const LABELS = {
  [CATEGORY.KEEP]: '原样保留',
  [CATEGORY.RESYNTH]: '剩余源声重合成',
  [CATEGORY.BED]: '底音替换',
};

function setStatus(ui, text, kind = '') {
  ui.redactStatus.textContent = text;
  ui.redactStatus.className = kind ? `status-${kind}` : '';
}

function drawStrip(canvas, report, categories) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#0e1a1c';
  ctx.fillRect(0, 0, width, height);
  const total = report ? report.targetFrames : (categories ? categories.length : 0);
  if (!total) return;
  const barH = height - 8;
  const y = 4;
  const paintRun = (start, end, category) => {
    const x0 = Math.floor(start / total * width);
    const x1 = Math.max(x0 + 1, Math.ceil(end / total * width));
    ctx.fillStyle = COLORS[category];
    ctx.fillRect(x0, y, x1 - x0, barH);
  };
  if (report) {
    for (const region of report.regions.keep) paintRun(region.start, region.end, CATEGORY.KEEP);
    for (const region of report.regions.resynth) paintRun(region.start, region.end, CATEGORY.RESYNTH);
    for (const region of report.regions.bed) paintRun(region.start, region.end, CATEGORY.BED);
  } else if (categories) {
    let runStart = 0;
    for (let f = 1; f <= categories.length; f++) {
      if (f === categories.length || categories[f] !== categories[runStart]) {
        paintRun(runStart, f, categories[runStart]);
        runStart = f;
      }
    }
  }
  ctx.strokeStyle = 'rgba(255,255,255,.25)';
  ctx.strokeRect(.5, y + .5, width - 1, barH - 1);
}

function renderRegionList(ui, report, precheck) {
  const list = ui.regionList;
  list.replaceChildren();
  const addItem = (text, className) => {
    const li = document.createElement('li');
    if (className) li.className = className;
    li.textContent = text;
    list.appendChild(li);
  };
  if (precheck && !precheck.ok) {
    addItem(`预检未通过 [${precheck.code}] ${precheck.message ?? ''}`, 'region-fail');
    for (const segment of precheck.segments ?? []) {
      addItem(`段 #${segment.id}：成品帧 ${segment.outputStart}–${segment.outputEnd}，长 ${segment.length}，接缝可行起点 ${segment.feasibleStarts}`, 'region-fail-detail');
    }
    return;
  }
  if (!report) {
    addItem('尚未生成：载入底音、填写标记区间后先“预检分配”或直接“生成消名成品”。', 'region-empty');
    return;
  }
  addItem(`共 ${report.targetFrames} 帧 @ ${report.rate} Hz（倍率 ${report.ratio}${report.bypass ? '，1 倍直拷' : ''}）；保留 ${report.categoryCounts.keep} / 重合成 ${report.categoryCounts.resynth} / 底音 ${report.categoryCounts.bed} 帧；接缝 SSE=${report.seamSse}；交付复核 ${report.verification.passed ? '通过' : '未通过'}。`, 'region-summary');
  const groups = [
    ['keep', report.regions.keep, 'keep'],
    ['resynth', report.regions.resynth, 'resynth'],
    ['bed', report.regions.bed, 'bed'],
  ];
  for (const [key, regions, category] of groups) {
    for (const region of regions) {
      const li = document.createElement('li');
      li.className = `region-item region-${key}`;
      const dot = document.createElement('i');
      dot.className = `dot dot-${key}`;
      li.appendChild(dot);
      const detail = key === 'bed'
        ? `${LABELS[CATEGORY.BED]} #${region.segmentId}：成品 ${region.startTc}–${region.endTc}（帧 ${region.start}–${region.end}）← 底音 ${region.bedStartTc}–${region.bedEndTc}（帧 ${region.bedStart}–${region.bedEnd}），接缝 SSE=${region.seamSse}`
        : `${LABELS[category]}：${region.startTc}–${region.endTc}（帧 ${region.start}–${region.end}，${region.length} 帧）`;
      li.appendChild(document.createTextNode(detail));
      list.appendChild(li);
    }
  }
}

export function initRedaction(ui, { getSource, getRatio, onProduct }) {
  let bed = null;
  let lastReport = null;

  ui.bedFile.addEventListener('change', async () => {
    const file = ui.bedFile.files[0];
    if (!file) return;
    ui.bedFile.value = '';
    if (file.size > limits.maxBytes) { setStatus(ui, '底音 WAV 超过 3 MB 限制', 'error'); return; }
    setStatus(ui, '读取底音…');
    try {
      bed = readWaveCodes(await file.arrayBuffer());
      setStatus(ui, `底音已载入：${bed.rate} Hz · ${bed.codes.length} 声道 · ${bed.codes[0].length} 帧`);
    } catch (error) { bed = null; setStatus(ui, error.message, 'error'); }
  });

  ui.marksFile?.addEventListener('change', async () => {
    const file = ui.marksFile.files[0];
    if (!file) return;
    ui.marksFile.value = '';
    try {
      const parsed = JSON.parse(await file.text());
      const intervals = parseMarksInput(parsed);
      ui.marksText.value = intervals.map(([start, end]) => `${start}-${end}`).join('\n');
      setStatus(ui, `已导入 ${intervals.length} 个标记区间`);
    } catch (error) { setStatus(ui, `标记文件读取失败：${error.message}`, 'error'); }
  });

  function collectInput() {
    if (!bed) throw new Error('请先载入录音师提供的同采样率双声道环境底音 WAV');
    const source = getSource();
    if (!source || !source.channels) throw new Error('请先导入或打开原录');
    const marks = parseMarksInput(ui.marksText.value);
    const keepWeightRatio = ui.keepRatio.valueAsNumber;
    const seamLimit = ui.seamLimit.valueAsNumber;
    if (!Number.isFinite(keepWeightRatio) || keepWeightRatio < 0 || keepWeightRatio > 1) {
      throw new Error('剩余权重比例须在 0–1 之间');
    }
    if (!Number.isInteger(seamLimit) || seamLimit < 0) throw new Error('接缝码值差上限须为非负整数');
    if (bed.rate !== source.rate) throw new Error(`底音 ${bed.rate} Hz 与原录 ${source.rate} Hz 采样率不一致`);
    return {
      source,
      bed: { rate: bed.rate, channels: bed.channels },
      bedCodes: bed.codes,
      ratio: getRatio(),
      marks,
      keepWeightRatio,
      seamLimit,
    };
  }

  async function run(precheckOnly) {
    let input;
    try { input = collectInput(); }
    catch (error) { setStatus(ui, error.message, 'error'); return; }
    setStatus(ui, precheckOnly ? '预检中：逐帧证据判定与底音分配…' : '生成中：重合成、接缝优化与 PCM16 编码…');
    await new Promise(resolve => setTimeout(resolve, 40));
    try {
      const result = repairProduct(input);
      if (!result.ok) {
        drawStrip(ui.regionStrip, null, result.categories ?? null);
        renderRegionList(ui, null, result.precheck);
        ui.reportDownload.disabled = true;
        setStatus(ui, `本次成品不予放行 [${result.code}]：${result.message}`, 'error');
        return;
      }
      lastReport = result.report;
      ui.reportDownload.disabled = false;
      drawStrip(ui.regionStrip, result.report, result.categories);
      renderRegionList(ui, result.report, null);
      const summary = `保留 ${result.categoryCounts.keep} · 重合成 ${result.categoryCounts.resynth} · 底音 ${result.categoryCounts.bed}；${result.segments.length} 段分配，接缝 SSE=${result.seamSse}，复核${result.verification.passed ? '通过' : '未通过'}`;
      if (precheckOnly) {
        setStatus(ui, `预检通过：${summary}；点击“生成消名成品”后试听与下载将使用该成品`, 'ok');
        return;
      }
      onProduct({
        audio: { rate: result.rate, channels: result.audio },
        grains: result.stretch.grains,
        redaction: { categories: result.categories, report: result.report },
      });
      setStatus(ui, `已生成同长 PCM16 成品（${result.targetFrames} 帧 @ ${result.rate} Hz）：${summary}`,
        result.verification.passed ? 'ok' : 'error');
    } catch (error) {
      setStatus(ui, error.message, 'error');
    }
  }

  ui.redactPrecheck.addEventListener('click', () => run(true));
  ui.redactRun.addEventListener('click', () => run(false));
  ui.reportDownload.addEventListener('click', () => {
    if (!lastReport) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(lastReport, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'redaction-report.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  ui.regionStrip.addEventListener('click', event => {
    const canvas = ui.regionStrip;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * canvas.width;
    const report = lastReport;
    const total = report ? report.targetFrames : null;
    if (!total) return;
    const frame = Math.min(total - 1, Math.max(0, Math.floor(x / canvas.width * total)));
    ui.frame.value = String(frame);
    ui.frame.dispatchEvent(new Event('input', { bubbles: true }));
  });

  drawStrip(ui.regionStrip, null, null);
  renderRegionList(ui, null, null);
}
