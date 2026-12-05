import { loadAudio } from './file-input.js';
import { requestCommonStretch } from './run-common.js';
import { downloadResult } from './download.js';
import { updateTransport } from './transport.js';
import { commonStepFrames } from '../domain/common-stretch.js';

const els = {
  files: document.getElementById('commonFiles'),
  windows: document.getElementById('commonWindows'),
  run: document.getElementById('commonRun'),
  status: document.getElementById('commonStatus'),
  groups: document.getElementById('commonGroups'),
  startEditor: document.getElementById('commonStartEditor'),
  results: document.getElementById('commonResults'),
};

const state = {
  groups: [],
  result: null,
  job: null,
  revision: 0,
};

function setStatus(message, tone = 'info') {
  els.status.textContent = message;
  els.status.dataset.tone = tone;
}

function revokeObjectUrls(root) {
  root.querySelectorAll('audio[data-object-url]').forEach((audio) => {
    URL.revokeObjectURL(audio.dataset.objectUrl);
  });
}

function validWindowCount() {
  const value = Number(els.windows.value);
  return Number.isInteger(value) && value >= 2 && value <= 24 ? value : null;
}

function updateRunButton() {
  els.run.disabled = state.groups.length < 2 || validWindowCount() === null;
}

function renderGroupCards() {
  revokeObjectUrls(els.groups);
  els.groups.replaceChildren();
  if (state.groups.length === 0) {
    const hint = document.createElement('p');
    hint.className = 'common-empty';
    hint.textContent = '尚未载入组别。每组 WAV 必须是双声道：左声道为对缝参考，右声道为交件节目。';
    els.groups.append(hint);
    return;
  }

  state.groups.forEach((group, index) => {
    const card = document.createElement('article');
    card.className = 'common-group-card';

    const title = document.createElement('h3');
    title.textContent = `第 ${index + 1} 组 · ${group.name || `group-${index + 1}`}`;
    const meta = document.createElement('p');
    meta.textContent = `${group.rate} Hz · ${group.channels[0].length} 帧 · 双声道 PCM16`;

    const pair = document.createElement('div');
    pair.className = 'audition-pair';

    const referenceLabel = document.createElement('label');
    referenceLabel.className = 'audio-label';
    referenceLabel.append(document.createTextNode('左声道 · 对缝参考（不进入成品）'));
    const referenceAudio = document.createElement('audio');
    referenceAudio.controls = true;
    referenceAudio.preload = 'metadata';
    referenceLabel.append(referenceAudio);

    const programLabel = document.createElement('label');
    programLabel.className = 'audio-label';
    programLabel.append(document.createTextNode('右声道 · 交件节目'));
    const programAudio = document.createElement('audio');
    programAudio.controls = true;
    programAudio.preload = 'metadata';
    programLabel.append(programAudio);

    pair.append(referenceLabel, programLabel);
    card.append(title, meta, pair);
    els.groups.append(card);

    updateTransport(referenceAudio, { rate: group.rate, channels: [group.channels[0]] });
    updateTransport(programAudio, { rate: group.rate, channels: [group.channels[1]] });
  });
}

function renderStartEditor() {
  const oldValues = [...els.startEditor.querySelectorAll('input.common-start-input')]
    .map(input => input.value);
  els.startEditor.replaceChildren();

  const windowCount = validWindowCount();
  if (windowCount === null || state.groups.length === 0) return;

  const rate = state.groups[0].rate;
  const sourceFrames = state.groups[0].channels[0].length;
  let maxStart = null;
  try {
    const step = commonStepFrames(rate);
    maxStart = sourceFrames - step * 2;
  } catch {
    maxStart = null;
  }

  if (windowCount === 2) {
    const note = document.createElement('p');
    note.className = 'common-empty';
    note.textContent = '两个窗时只有首尾窗，起点固定为 0 和源尾贴齐位置，无需填写中间起点。';
    els.startEditor.append(note);
    return;
  }

  const heading = document.createElement('h3');
  heading.textContent = `为 ${windowCount - 2} 个内窗各给 1–9 个整数起点`;
  els.startEditor.append(heading);

  for (let layer = 0; layer < windowCount - 2; layer += 1) {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'start-row';
    const legend = document.createElement('legend');
    legend.textContent = `成品第 ${layer + 2} 个窗（内窗 ${layer + 1}）`;

    const label = document.createElement('label');
    label.className = 'start-input-label';
    label.textContent = maxStart === null
      ? '用逗号或空格分隔绝对源帧起点，起点从零算'
      : `用逗号或空格分隔绝对源帧起点，允许 0–${maxStart}；越界会拒绝`;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'common-start-input';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.placeholder = '例如 360,480';
    input.value = oldValues[layer] ?? '';
    input.setAttribute('aria-label', `第 ${layer + 1} 个内窗起点`);

    fieldset.append(legend, label, input);
    els.startEditor.append(fieldset);
  }
}

function parseStartLists() {
  const windowCount = validWindowCount();
  if (windowCount === null) throw new Error('窗数须为 2–24 的整数');
  const inputs = [...els.startEditor.querySelectorAll('input.common-start-input')];
  if (inputs.length !== windowCount - 2) {
    throw new Error('起点栏数量与窗数不一致，请重新载入或修改窗数');
  }
  return inputs.map((input, layer) => {
    const tokens = input.value.split(/[\s,，、;；]+/).map(token => token.trim()).filter(Boolean);
    if (tokens.length < 1 || tokens.length > 9) {
      throw new Error(`第 ${layer + 1} 个内窗必须填写 1–9 个起点`);
    }
    return tokens.map((token) => {
      if (!/^[+-]?\d+$/.test(token)) {
        throw new Error(`第 ${layer + 1} 个内窗起点必须是整数：${token}`);
      }
      return Number(token);
    });
  });
}

function outputFileName(groupName, index) {
  const base = String(groupName || `group-${index + 1}`)
    .replace(/\.wav$/i, '')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .slice(0, 80);
  return `${base || `group-${index + 1}`}.common-mono.wav`;
}

function renderResult(result) {
  revokeObjectUrls(els.results);
  els.results.replaceChildren();

  const summary = document.createElement('article');
  summary.className = 'common-result-summary';
  const title = document.createElement('h3');
  title.textContent = `共同路径：${result.starts.join(' → ')}`;
  const meta = document.createElement('p');
  meta.textContent = `${result.windowCount} 个窗 · 成品 ${result.frames} 帧 · ${result.rate} Hz · 全片成绩 ${result.score.toFixed(6)}（所有组、所有接缝的六位舍入最低点积）`;
  summary.append(title, meta);

  const table = document.createElement('table');
  table.className = 'seam-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const text of ['接缝', '源起点', '各组参考点积（六位小数）']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = text;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  result.seams.forEach((seam) => {
    const row = document.createElement('tr');
    const indexCell = document.createElement('td');
    indexCell.textContent = `${seam.index + 1}`;
    const startCell = document.createElement('td');
    startCell.textContent = `${seam.previousStart} → ${seam.nextStart}`;
    const scoresCell = document.createElement('td');
    scoresCell.textContent = seam.groups
      .map(score => `${score.name}: ${score.available ? score.rounded.toFixed(6) : '无能量，不可用'}`)
      .join('；');
    row.append(indexCell, startCell, scoresCell);
    tbody.append(row);
  });
  table.append(thead, tbody);
  summary.append(table);
  els.results.append(summary);

  const cards = document.createElement('div');
  cards.className = 'common-output-grid';
  result.outputs.forEach((output, index) => {
    const card = document.createElement('article');
    card.className = 'common-output-card';

    const heading = document.createElement('h3');
    heading.textContent = `${output.name} · 单声道交件`;
    const info = document.createElement('p');
    info.textContent = `${output.audio.rate} Hz · ${output.audio.channels[0].length} 帧 · 仅含右声道节目`;

    const audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    updateTransport(audio, output.audio);

    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'common-download';
    download.dataset.commonDownload = String(index);
    download.textContent = `下载 ${outputFileName(state.groups[index]?.name ?? output.name, index)}`;

    const details = document.createElement('details');
    const detailsSummary = document.createElement('summary');
    detailsSummary.textContent = '查看本组各接缝未舍入点积';
    const list = document.createElement('ul');
    output.seamScores.forEach((score, seamIndex) => {
      const item = document.createElement('li');
      item.textContent = `接缝 ${seamIndex + 1}：${score.available ? score.rho.toPrecision(12) : '不可用'}`;
      list.append(item);
    });
    details.append(detailsSummary, list);

    card.append(heading, info, audio, download, details);
    cards.append(card);
  });
  els.results.append(cards);
}

function stopJob() {
  state.job?.cancel();
  state.job = null;
}

els.files.addEventListener('change', async () => {
  const files = [...(els.files.files ?? [])];
  els.files.value = '';
  const token = ++state.revision;
  stopJob();
  state.result = null;
  revokeObjectUrls(els.results);
  els.results.replaceChildren();

  if (files.length < 2 || files.length > 4) {
    state.groups = [];
    renderGroupCards();
    renderStartEditor();
    updateRunButton();
    setStatus('共同入口一次需要 2–4 个 WAV 文件。', 'error');
    return;
  }

  setStatus('正在读取并校验各组 WAV…');
  try {
    const groups = [];
    for (const file of files) groups.push({ name: file.name, ...await loadAudio(file) });
    if (token !== state.revision) return;

    if (groups.some(group => group.channels.length !== 2)) {
      state.groups = groups;
      renderGroupCards();
      renderStartEditor();
      updateRunButton();
      setStatus('每组都必须是双声道 WAV：左声道对缝参考，右声道交件节目。', 'error');
      return;
    }
    const rate = groups[0].rate;
    const frames = groups[0].channels[0].length;
    if (groups.some(group => group.rate !== rate || group.channels[0].length !== frames)) {
      state.groups = groups;
      renderGroupCards();
      renderStartEditor();
      updateRunButton();
      setStatus('所有 WAV 的采样率和帧数必须相同。', 'error');
      return;
    }

    state.groups = groups;
    if (!validWindowCount()) els.windows.value = '3';
    renderGroupCards();
    renderStartEditor();
    updateRunButton();
    const innerCount = validWindowCount() - 2;
    setStatus(`已载入 ${groups.length} 组（${rate} Hz / ${frames} 帧）。请填写 ${innerCount} 个内窗的候选起点。`);
  } catch (error) {
    if (token !== state.revision) return;
    state.groups = [];
    renderGroupCards();
    renderStartEditor();
    updateRunButton();
    setStatus(error.message || 'WAV 读取失败。', 'error');
  }
});

els.windows.addEventListener('input', () => {
  renderStartEditor();
  updateRunButton();
});

els.run.addEventListener('click', async () => {
  const token = ++state.revision;
  stopJob();
  let innerStarts;
  try {
    innerStarts = parseStartLists();
  } catch (error) {
    setStatus(error.message, 'error');
    return;
  }
  if (state.groups.length < 2 || state.groups.length > 4) {
    setStatus('请先载入 2–4 组同规格双声道 WAV。', 'error');
    return;
  }

  els.run.disabled = true;
  setStatus('正在按所有组的参考声道计算接缝与瓶颈成绩…');
  try {
    const request = {
      groups: state.groups,
      windowCount: validWindowCount(),
      innerStarts,
    };
    state.job = requestCommonStretch(request);
    const result = await state.job.result;
    if (token !== state.revision) return;
    state.result = result;
    renderResult(result);
    setStatus(`完成：选择起点 ${result.starts.join('、')}；全片成绩 ${result.score.toFixed(6)}；已生成 ${result.outputs.length} 个独立单声道 WAV。`);
  } catch (error) {
    if (token !== state.revision) return;
    setStatus(`${error.message}；未形成完整路径，页面保留上次成品，不输出部分交件。`, 'error');
  } finally {
    if (token === state.revision) {
      state.job = null;
      updateRunButton();
    }
  }
});

els.results.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-common-download]');
  if (!button || !state.result) return;
  const index = Number(button.dataset.commonDownload);
  const output = state.result.outputs[index];
  if (!output) return;
  downloadResult(output.audio, outputFileName(state.groups[index]?.name ?? output.name, index));
});

renderGroupCards();
renderStartEditor();
updateRunButton();
