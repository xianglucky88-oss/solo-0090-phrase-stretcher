import { repairRecording } from '../domain/corrections.js';
import { drawWave } from './waveform.js';
import { updateTransport } from './transport.js';

const STATE_LABELS = { repairable: '可补录', undetermined: '见证成立但缺口无法确定', conflict: '见证矛盾' };

function readNumber(input, name) {
  const value = input.valueAsNumber;
  if (!Number.isFinite(value)) throw new Error(`请填写${name}`);
  return value;
}

function splitLines(text) {
  return String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

function readMarks(text) {
  const lines = splitLines(text);
  if (lines.length < 2) throw new Error('请在“对拍标记”里写至少两行：原录时刻 备份时刻（秒）');
  return lines.map((line, index) => {
    const parts = line.split(/[\s,，;；]+/).filter(Boolean);
    if (parts.length !== 2) throw new Error(`对拍标记第 ${index + 1} 行须为两个时刻`);
    const original = Number(parts[0]), backup = Number(parts[1]);
    if (!Number.isFinite(original) || !Number.isFinite(backup)) throw new Error(`对拍标记第 ${index + 1} 行不是数字`);
    return { original, backup };
  });
}

function readGaps(text) {
  const lines = splitLines(text);
  if (!lines.length) throw new Error('请在“原录缺口”里至少写一行：声道 起始帧 结束帧');
  return lines.map((line, index) => {
    const parts = line.split(/[\s,，;；]+/).filter(Boolean);
    if (parts.length !== 3) throw new Error(`缺口第 ${index + 1} 行须为三列：声道 起始帧 结束帧`);
    const values = parts.map(Number);
    if (!values.every(Number.isFinite)) throw new Error(`缺口第 ${index + 1} 行不是数字`);
    return { channel: values[0] - 1, start: values[1], end: values[2] };
  });
}

function gapLine(side, gap, backupRate) {
  const frames = gap.end - gap.start + 1;
  const backup = gap.backupStart === null
    ? '无备份对应区间'
    : `备份区间第 ${Math.floor(gap.backupStart)}–${Math.floor(gap.backupEnd ?? gap.backupStart)} 帧（${(gap.backupStart / backupRate).toFixed(3)}–${((gap.backupEnd ?? gap.backupStart) / backupRate).toFixed(3)} 秒）`;
  const step = gap.state === 'repairable'
    ? ` · 边界样值差 ${gap.entryStep === null ? '—' : gap.entryStep.toFixed(3)} / ${gap.exitStep === null ? '—' : gap.exitStep.toFixed(3)}`
    : '';
  return `声道 ${side.channel + 1} 第 ${gap.start}–${gap.end} 帧（${frames} 帧）· ${STATE_LABELS[gap.state] ?? gap.state} · ${backup}${step}`;
}

function segmentLine(side, segment, backupRate) {
  return `声道 ${side.channel + 1} 原录第 ${segment.start}–${segment.end} 帧 · ${segment.frames} 帧 · 备份第 ${Math.floor(segment.backupStart)}–${Math.floor(segment.backupEnd)} 帧（${(segment.backupStart / backupRate).toFixed(3)}–${(segment.backupEnd / backupRate).toFixed(3)} 秒）`;
}

function boundsLine(side) {
  if (!side.bounds) return `声道 ${side.channel + 1}：没有可用共同比例`;
  return `声道 ${side.channel + 1} 共同比例：备份甲 ${side.bounds.alpha[0].toFixed(3)}–${side.bounds.alpha[1].toFixed(3)} · 备份乙 ${side.bounds.beta[0].toFixed(3)}–${side.bounds.beta[1].toFixed(3)}`;
}

function overlaysFor(result, frame, audio) {
  const overlays = [];
  for (const side of result.sides) {
    for (const segment of side.segments) overlays.push({ start: segment.start, end: segment.end, channel: side.channel, color: 'rgba(165,239,219,.13)' });
    for (const gap of side.gaps) {
      overlays.push({ start: gap.start, end: gap.end, channel: side.channel, color: gap.state === 'repairable' ? 'rgba(255,194,128,.28)' : 'rgba(255,110,110,.26)' });
    }
  }
  void audio;
  if (Number.isFinite(frame)) overlays.push({ start: frame, end: frame, cursor: true, color: 'rgba(240,255,140,.45)' });
  return overlays;
}

function backupWindowText(result) {
  const span = result.span;
  if (!Number.isFinite(span.backupStart) || !Number.isFinite(span.backupEnd)) return '备份对应区间无可核对的样点';
  return `对拍核对所用备份区间：第 ${Math.floor(span.backupStart)}–${Math.floor(span.backupEnd)} 帧（备份时码 ${(span.backupStart / result.backupRate).toFixed(3)}–${(span.backupEnd / result.backupRate).toFixed(3)} 秒）`;
}

function fill(listNode, items, decorate) {
  listNode.replaceChildren(...items.map(({ text, state }) => {
    const li = document.createElement('li');
    li.textContent = text;
    if (state) li.className = state;
    decorate?.(li);
    return li;
  }));
}

export { overlaysFor, backupWindowText };

export function createCorrector(ui, state) {
  function render(result, status) {
    const audio = result?.audio ?? null;
    drawWave(ui.sourceWave, state.audio, '#a5efdb', result ? overlaysFor(result, state.frame) : []);
    drawWave(ui.repairWave, audio, '#ffc280', result ? overlaysFor(result, state.frame) : []);
    updateTransport(ui.repairAudio, audio);
    ui.repairAudio.disabled = !audio;
    ui.repairDownload.disabled = !audio;
    if (result) {
      fill(ui.marks, result.sides.map(side => ({ text: boundsLine(side) })));
      ui.backupRange.textContent = backupWindowText(result);
      fill(ui.repairGaps, result.sides.flatMap(side => side.gaps.map(gap => ({ text: gapLine(side, gap, result.backupRate), state: gap.state }))));
      const segments = result.sides.flatMap(side => side.segments.map(segment => ({ text: segmentLine(side, segment, result.backupRate) })));
      fill(ui.witnessSegments, segments.length ? segments : [{ text: '没有两端都完好的见证段' }]);
    } else {
      fill(ui.marks, []);
      ui.backupRange.textContent = '';
      fill(ui.repairGaps, []);
      fill(ui.witnessSegments, []);
    }
    if (status !== undefined) { ui.repairStatus.textContent = status; return; }
    if (audio) {
      const patched = result.sides.reduce((sum, side) => sum + side.gaps.filter(gap => gap.state === 'repairable').length, 0);
      const kept = result.sides.reduce((sum, side) => sum + side.gaps.filter(gap => gap.state !== 'repairable').length, 0);
      const worst = Math.max(0, ...result.sides.map(side => side.maxError ?? 0));
      const pending = result.sides.filter(side => side.state !== 'repairable').map(side => `声道 ${side.channel + 1}`);
      ui.repairStatus.textContent = `已补 ${patched} 处缺口${kept ? `，保留 ${kept} 处缺口（${pending.join('、')}）` : ''} · 对拍范围 ${result.span.start.toFixed(3)}–${result.span.end.toFixed(3)} 秒 · 交件误差内最大偏差 ${worst.toFixed(4)}`;
      return;
    }
    const states = result.sides.map(side => `声道 ${side.channel + 1} ${STATE_LABELS[side.state] ?? side.state}`);
    ui.repairStatus.textContent = `未改动原录（${states.join('；')}）。见证矛盾表示见证帧互相抵触；见证成立但缺口无法确定表示见证可用而缺口里的独立成分或边界约束让修补不可确定，两者不可混同。`;
  }

  function apply() {
    try {
      if (!state.backup) throw new Error('请先载入双路备份');
      const result = repairRecording(state.audio, state.backup, {
        marks: readMarks(ui.markList.value),
        gaps: readGaps(ui.gapList.value),
        witnessTolerance: readNumber(ui.witnessTolerance, '见证误差范围'),
        deliveryTolerance: readNumber(ui.deliveryTolerance, '交件误差'),
        maxStep: readNumber(ui.maxStep, '最大相邻样值差'),
      });
      render(result);
      return result;
    } catch (error) {
      ui.repairStatus.textContent = error.message;
      return null;
    }
  }

  function clear() {
    render(null, '');
  }

  return { apply, render, clear };
}

export function createBackupDemo() {
  const rate = 16000, frames = Math.round(rate * 2.4);
  const tone = time => .5 * Math.sin(2 * Math.PI * 220 * time) + .2 * Math.sin(2 * Math.PI * 440 * time);
  const tint = time => .25 * Math.sin(2 * Math.PI * 132 * time);
  const drift = 1.001;
  const original = { rate, channels: [new Float32Array(frames), new Float32Array(frames)] };
  const backup = { rate, channels: [new Float32Array(frames), new Float32Array(frames)] };
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / rate;
    const voice = tone(time);
    original.channels[0][frame] = voice;
    original.channels[1][frame] = -.7 * voice;
    const shifted = time * drift;
    backup.channels[0][frame] = .6 * tone(shifted) + .1 * tint(shifted);
    backup.channels[1][frame] = .5 * tone(shifted) - .1 * tint(shifted);
  }
  for (let frame = 8000; frame < 8600; frame++) {
    original.channels[0][frame] = 0;
    original.channels[1][frame] = 0;
  }
  const markLines = [];
  for (let index = 0; index <= 4; index++) {
    const at = index * .6;
    markLines.push(`${at.toFixed(6)} ${(at / drift).toFixed(6)}`);
  }
  return { original, backup, markerText: markLines.join('\n'), gapText: '1 8000 8599\n2 8000 8599' };
}
