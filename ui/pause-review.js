// 停顿复查工作台交互：门槛输入、停顿列表、帧点查、圈选/勾选、校听场分配与定位试听。
// 所有分析都调用 domain/pause-review.js；本模块不修改 session.result（重设门槛或圈选不改成品）。
import { reviewPauses, planReviewSession, inspectProductFrame } from '../domain/pause-review.js';
import { drawPauseMap } from './pause-map.js';

let regionSeq = 0;

export function createPauseReview(ui, { getSession } = {}) {
  const state = {
    session: null,
    sourceRef: null,
    review: null,
    regions: [], // { id, label, start, end, origin } 半开区间
    plan: null,
    probeFrame: 0,
    debounceTimer: null,
    segmentCleanup: null,
    queue: null,
    queueIndex: 0,
  };

  const status = (text) => { if (ui.pauseStatus) ui.pauseStatus.textContent = text; };

  function readOptions() {
    const quietCeiling = Number(ui.quietCeiling.value);
    const minPauseFrames = Number(ui.minPause.value);
    const maxSkipFrames = Number(ui.maxSkip.value);
    if (!Number.isFinite(quietCeiling) || quietCeiling < 0 || quietCeiling > 32767) {
      throw new Error('安静码值上限须为 0–32767');
    }
    if (!Number.isInteger(minPauseFrames) || minPauseFrames < 1) throw new Error('最短停顿须为不少于 1 的帧');
    if (!Number.isInteger(maxSkipFrames) || maxSkipFrames < 0) throw new Error('最多跨帧须为不少于 0 的整数');
    return { quietCeiling, minPauseFrames, maxSkipFrames };
  }

  function handleSession(session) {
    state.session = session;
    stopQueue();
    const sourceRef = session?.audio ?? null;
    if (sourceRef !== state.sourceRef) {
      state.sourceRef = sourceRef;
      state.regions = [];
      state.plan = null;
      state.probeFrame = 0;
    }
    if (session?.result) {
      runReview({ quiet: true });
    } else {
      state.review = null;
      state.plan = null;
      renderPauseList();
      renderProbe();
      renderSession();
      drawMap();
      status('导入并计算交付版本后，可在此复查停顿');
    }
  }

  function runReview({ quiet = false } = {}) {
    const session = getSession ? getSession() : state.session;
    if (!session?.result) { status('请先在上方计算交付版本'); return null; }
    let options;
    try { options = readOptions(); } catch (error) { status(error.message); return null; }
    try {
      state.review = reviewPauses({ source: session.audio, result: session.result, ...options });
      state.probeFrame = Math.min(state.probeFrame || 0, state.review.outputFrames - 1);
      renderPauseList();
      syncProbeControls();
      renderProbe();
      replan({ quiet: true });
      drawMap();
      const flagged = state.review.flaggedFrames.length;
      status(`复查完成：${state.review.pauses.length} 个达到最短长度的停顿；${flagged} 个安静成品帧混入超线源声`);
      return state.review;
    } catch (error) {
      status(error.message);
      return null;
    }
  }

  function setProbe(frame) {
    if (!state.review) return;
    state.probeFrame = Math.max(0, Math.min(state.review.outputFrames - 1, Math.trunc(Number(frame) || 0)));
    syncProbeControls();
    renderProbe();
    drawMap();
  }

  function syncProbeControls() {
    if (!state.review) return;
    ui.probeRange.max = String(state.review.outputFrames - 1);
    ui.probeRange.value = String(state.probeFrame);
    ui.probeFrame.value = String(state.probeFrame);
  }

  function renderProbe() {
    if (!ui.probeInfo) return;
    ui.probeInfo.replaceChildren();
    if (!state.review) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = '生成成品后，可在这里逐帧点查成品码值与实际混入的源声。';
      ui.probeInfo.appendChild(p);
      return;
    }
    const probe = inspectProductFrame(state.review, state.probeFrame);
    const head = document.createElement('p');
    head.className = 'probe-head';
    head.textContent = `交付第 ${probe.frame} 帧 · PCM16 码值 左 ${probe.outputCodes[0]} / 右 ${probe.outputCodes[1]} · ${probe.outputQuiet ? '成品安静' : '成品超线'}`;
    ui.probeInfo.appendChild(head);

    if (probe.overLineContributions.length) {
      const warn = document.createElement('p');
      warn.className = 'probe-warn';
      const sources = probe.overLineContributions.map((c) => c.source).join('、');
      warn.textContent = `混入 ${probe.overLineContributions.length} 处超线源声（原录第 ${sources} 帧）：该成品帧虽为安静码值，也不能纳入安静见证。`;
      ui.probeInfo.appendChild(warn);
    } else if (probe.outputQuiet) {
      const ok = document.createElement('p');
      ok.className = 'probe-ok';
      ok.textContent = probe.hasQuietSourcePair ? '该帧至少能配到一个实际混入的安静源帧。' : '该帧没有可用的安静源帧配对。';
      ui.probeInfo.appendChild(ok);
    }

    const list = document.createElement('ul');
    list.className = 'contrib-list';
    for (const contribution of probe.contributions) {
      const li = document.createElement('li');
      const line = document.createElement('div');
      line.className = `contrib-line${contribution.overLine ? ' is-over' : ''}`;
      line.textContent = `合成窗 #${contribution.grainIndex + 1}（成品起 ${contribution.grainOutput} / 源起 ${contribution.grainStart} / 窗内偏移 ${contribution.offset} / 权 ${contribution.weight.toFixed(3)}）→ 混入原录第 ${contribution.source} 帧 · PCM 左 ${contribution.sourceCodes[0]} / 右 ${contribution.sourceCodes[1]}${contribution.overLine ? ' · 超线' : ' · 安静'}`;
      li.appendChild(line);
      const actions = document.createElement('span');
      actions.className = 'inline-actions';
      const locate = document.createElement('button');
      locate.type = 'button';
      locate.textContent = `定位源 ${contribution.source}`;
      locate.addEventListener('click', () => locateFrame(ui.sourceAudio, contribution.source, state.review.rate));
      const hear = document.createElement('button');
      hear.type = 'button';
      hear.textContent = '试听';
      hear.addEventListener('click', () => playSegment(ui.sourceAudio, contribution.source, contribution.source + 1, state.review.rate));
      actions.append(locate, hear);
      li.appendChild(actions);
      list.appendChild(li);
    }
    ui.probeInfo.appendChild(list);
  }

  function renderPauseList() {
    if (!ui.pauseList) return;
    ui.pauseList.replaceChildren();
    if (!state.review) return;
    if (!state.review.pauses.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '当前门槛下没有达到最短长度的安静段（录音头尾也计入）。';
      ui.pauseList.appendChild(empty);
      return;
    }
    for (const pause of state.review.pauses) {
      const card = document.createElement('article');
      card.className = 'pause-card';
      card.dataset.pauseIndex = String(pause.index);

      const head = document.createElement('div');
      head.className = 'pause-head';
      const checkLabel = document.createElement('label');
      checkLabel.className = 'whole-check';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.wholePause = String(pause.index);
      checkbox.checked = state.regions.some((r) => r.origin?.kind === 'whole' && r.origin.start === pause.start && r.origin.end === pause.end);
      checkbox.addEventListener('change', () => toggleWholePause(pause, checkbox.checked));
      checkLabel.append(checkbox, document.createTextNode(` 勾选整段加入校听场`));
      const range = document.createElement('span');
      range.className = 'pause-range';
      range.textContent = `停顿 #${pause.index + 1} · 成品第 ${pause.start}–${pause.end - 1} 帧 · ${pause.frames} 帧`;
      head.append(checkLabel, range);
      card.appendChild(head);

      const witnessLine = document.createElement('p');
      witnessLine.className = 'pause-witness';
      if (pause.witness) {
        const w = pause.witness;
        const jumpText = w.jumps.length
          ? `；跳接 ${w.jumps.length} 处、共跨 ${w.skipCost} 帧（最早关节在成品第 ${w.jumps[0].atProduct} 帧）`
          : '；无跳接';
        witnessLine.textContent = `最长可证 ${w.length} 帧：成品第 ${w.productStart}–${w.productEnd - 1} 帧 → 原录第 ${w.sourceStart}–${w.sourceEnd} 帧${jumpText}。`;
      } else {
        witnessLine.textContent = '该停顿内找不到任何“每帧配到实际混入安静源帧”的连续见证。';
      }
      card.appendChild(witnessLine);

      if (pause.contaminated.length) {
        const flagRow = document.createElement('div');
        flagRow.className = 'flag-row';
        const caption = document.createElement('span');
        caption.className = 'flag-caption';
        caption.textContent = `成品安静但混入超线源声（${pause.contaminated.length} 帧）：`;
        flagRow.appendChild(caption);
        for (const item of pause.contaminated) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'flag-chip';
          chip.textContent = `第 ${item.frame} 帧 · ${item.overLineCount} 处`;
          chip.addEventListener('click', () => setProbe(item.frame));
          flagRow.appendChild(chip);
        }
        card.appendChild(flagRow);
      }

      const circleRow = document.createElement('div');
      circleRow.className = 'circle-row';
      const caption = document.createElement('span');
      caption.textContent = '在本段内圈选（帧号含两端）：';
      const startInput = document.createElement('input');
      startInput.type = 'number';
      startInput.className = 'circle-start';
      startInput.min = String(pause.start);
      startInput.max = String(pause.end - 1);
      startInput.value = String(pause.start);
      startInput.setAttribute('aria-label', `停顿 ${pause.index + 1} 圈选起帧`);
      const dash = document.createElement('span');
      dash.textContent = '–';
      const endInput = document.createElement('input');
      endInput.type = 'number';
      endInput.className = 'circle-end';
      endInput.min = String(pause.start);
      endInput.max = String(pause.end - 1);
      endInput.value = String(pause.end - 1);
      endInput.setAttribute('aria-label', `停顿 ${pause.index + 1} 圈选止帧`);
      const addButton = document.createElement('button');
      addButton.type = 'button';
      addButton.textContent = '圈一段加入';
      addButton.addEventListener('click', () => addCircle(pause, startInput, endInput));
      const probeButton = document.createElement('button');
      probeButton.type = 'button';
      probeButton.className = 'ghost';
      probeButton.textContent = '点查段首';
      probeButton.addEventListener('click', () => setProbe(pause.start));
      circleRow.append(caption, startInput, dash, endInput, addButton, probeButton);
      card.appendChild(circleRow);

      ui.pauseList.appendChild(card);
    }
  }

  function toggleWholePause(pause, checked) {
    const id = `whole-pause-${pause.index}-${pause.start}-${pause.end}`;
    if (checked) {
      if (!state.regions.some((r) => r.id === id)) {
        state.regions.push({
          id,
          label: `停顿 #${pause.index + 1} 整段（成品 ${pause.start}–${pause.end - 1}）`,
          start: pause.start,
          end: pause.end,
          origin: { kind: 'whole', pauseIndex: pause.index, start: pause.start, end: pause.end },
        });
      }
    } else {
      state.regions = state.regions.filter((r) => r.id !== id);
    }
    replan();
    renderPauseList();
    renderSession();
    drawMap();
  }

  function addCircle(pause, startInput, endInput) {
    const startFrame = Number(startInput.value);
    const endFrame = Number(endInput.value);
    if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) || startFrame > endFrame) {
      status('圈选帧号无效：起帧须不晚于止帧');
      return;
    }
    if (startFrame < pause.start || endFrame >= pause.end) {
      status(`圈选须落在该停顿内（成品第 ${pause.start}–${pause.end - 1} 帧，含两端）`);
      return;
    }
    const id = `circle-${++regionSeq}-${startFrame}-${endFrame}`;
    state.regions.push({
      id,
      label: `圈选 成品第 ${startFrame}${startFrame === endFrame ? '' : `–${endFrame}`} 帧`,
      start: startFrame,
      end: endFrame + 1,
      origin: { kind: 'circle', pauseIndex: pause.index },
    });
    replan();
    renderSession();
    drawMap();
    status(`已加入圈选区：成品第 ${startFrame}–${endFrame} 帧；整场共 ${state.plan?.regions.length ?? 0} 个选区`);
  }

  function removeRegion(id) {
    state.regions = state.regions.filter((r) => r.id !== id);
    replan();
    renderPauseList();
    renderSession();
    drawMap();
  }

  function replan({ quiet = false } = {}) {
    if (!state.review) { state.plan = null; return; }
    if (!state.regions.length) { state.plan = null; return; }
    try {
      state.plan = planReviewSession(state.review, state.regions);
    } catch (error) {
      state.plan = null;
      if (!quiet) status(error.message);
    }
  }

  function renderSession() {
    if (!ui.sessionList) return;
    ui.sessionList.replaceChildren();
    if (ui.playSessionAll) ui.playSessionAll.disabled = !state.plan?.regions.some((r) => r.witness);
    if (!state.regions.length) {
      ui.sessionSummary.textContent = '尚未选择选区：勾选停顿整段，或在停顿里圈一段加入。';
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = '校听场按成品时序排列；每个圈选区至多分配一个见证，源帧全程只作证一次。';
      ui.sessionList.appendChild(li);
      return;
    }
    if (!state.plan) {
      ui.sessionSummary.textContent = '选区无效，未能安排。';
      return;
    }
    ui.sessionSummary.textContent = `整场证实 ${state.plan.totalProven}/${state.plan.totalRegionFrames} 帧 · 实际使用源帧 ${state.plan.usedSourceFrames.length} 个`
      + (state.plan.sharedSourceFrames.length ? ` · 共用候选源帧 ${state.plan.sharedSourceFrames.slice(0, 6).map((s) => s.source).join('、')}${state.plan.sharedSourceFrames.length > 6 ? '…' : ''}` : '');

    for (const item of state.plan.regions) {
      const li = document.createElement('li');
      li.className = `session-item status-${item.status}`;
      li.dataset.regionId = item.id;

      const top = document.createElement('div');
      top.className = 'session-top';
      const title = document.createElement('strong');
      title.textContent = item.label;
      const badge = document.createElement('span');
      badge.className = `badge badge-${item.status}`;
      badge.textContent = { assigned: '已分配见证', partial: '仅证一段', 'no-evidence': '单段缺证据', contention: '争用原录' }[item.status];
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ghost remove-region';
      remove.textContent = '移除';
      remove.addEventListener('click', () => removeRegion(item.id));
      top.append(title, badge, remove);
      li.appendChild(top);

      const rangeLine = document.createElement('p');
      rangeLine.className = 'session-range';
      rangeLine.textContent = `所选成品区段：第 ${item.start}–${item.end - 1} 帧（${item.regionFrames} 帧），可随时脱离见证直接听成品。`;
      li.appendChild(rangeLine);

      if (item.witness) {
        const w = item.witness;
        const witnessLine = document.createElement('p');
        witnessLine.className = 'session-witness';
        witnessLine.textContent = `分配见证 ${w.length}/${item.regionFrames} 帧：成品第 ${w.productStart}–${w.productEnd - 1} 帧 → 实际源录第 ${w.sourceStart}–${w.sourceEnd} 帧`
          + (w.skipCost ? `（跨 ${w.skipCost} 帧）` : '') + '。';
        li.appendChild(witnessLine);
        if (item.status === 'partial') {
          const partial = document.createElement('p');
          partial.className = 'session-note';
          partial.textContent = `区内 ${item.regionFrames - w.length} 帧留在见证之外（见证必须是连续成品帧链）。`;
          li.appendChild(partial);
        }
        li.appendChild(actionRow([
          ['定位成品段', () => locateFrame(ui.outputAudio, item.start, state.review.rate)],
          ['试听成品段', () => playSegment(ui.outputAudio, item.start, item.end, state.review.rate)],
          ['定位源证段', () => locateFrame(ui.sourceAudio, w.sourceStart, state.review.rate)],
          ['试听源证段', () => playSegment(ui.sourceAudio, w.sourceStart, w.sourceEnd + 1, state.review.rate)],
        ]));
      } else {
        const reason = document.createElement('p');
        reason.className = item.status === 'contention' ? 'session-contention' : 'session-missing';
        reason.textContent = item.reason || '未分配见证。';
        li.appendChild(reason);
        if (item.status === 'contention') {
          const detail = document.createElement('p');
          detail.className = 'session-note';
          detail.textContent = `该区单独复查可证 ${item.standaloneLength} 帧`
            + (item.standaloneSource ? `（原录第 ${item.standaloneSource.start}–${item.standaloneSource.end} 帧）` : '')
            + (item.contentionSources.length ? `；与其他选区争用的源帧：${item.contentionSources.join('、')}` : '') + '。';
          li.appendChild(detail);
        }
        li.appendChild(actionRow([
          ['定位成品段', () => locateFrame(ui.outputAudio, item.start, state.review.rate)],
          ['试听所选成品', () => playSegment(ui.outputAudio, item.start, item.end, state.review.rate)],
        ]));
      }
      ui.sessionList.appendChild(li);
    }
  }

  function actionRow(actions) {
    const row = document.createElement('div');
    row.className = 'action-row';
    for (const [text, handler] of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', handler);
      row.appendChild(button);
    }
    return row;
  }

  function drawMap() {
    if (!ui.pauseMap || !state.review) return;
    drawPauseMap(ui.pauseMap, {
      review: state.review,
      plan: state.plan,
      probeFrame: state.probeFrame,
    });
  }

  function cancelSegment() {
    if (state.segmentCleanup) { state.segmentCleanup(); state.segmentCleanup = null; }
  }

  function locateFrame(audioElement, frame, rate) {
    if (!audioElement || !state.review) return;
    stopQueue();
    cancelSegment();
    audioElement.pause();
    const target = Math.max(0, frame / rate);
    const seek = () => { try { audioElement.currentTime = target; } catch { /* 元数据未就绪时忽略 */ } };
    if (audioElement.readyState >= 1) seek();
    else audioElement.addEventListener('loadedmetadata', seek, { once: true });
  }

  function playSegment(audioElement, startFrame, endFrame, rate, onDone) {
    if (!audioElement || !state.review) { onDone?.(); return; }
    stopQueueOnly();
    cancelSegment();
    const start = Math.max(0, startFrame / rate);
    const exactEnd = Math.max(start + 1 / rate, endFrame / rate);
    // 单帧/极短选区本身不足 1ms，听不见；补足至少 0.25 秒上下文用于校听，定位仍落在精确帧。
    const end = Math.max(exactEnd, start + 0.25);
    audioElement.pause();
    const begin = () => {
      try { audioElement.currentTime = start; } catch { /* ignore */ }
      const cleanup = () => audioElement.removeEventListener('timeupdate', check);
      function check() {
        if (audioElement.currentTime >= end - 0.002) {
          cleanup();
          state.segmentCleanup = null;
          audioElement.pause();
          onDone?.();
        }
      }
      audioElement.addEventListener('timeupdate', check);
      state.segmentCleanup = () => { cleanup(); state.segmentCleanup = null; };
      audioElement.play().catch(() => { cleanup(); onDone?.(); });
    };
    if (audioElement.readyState >= 1) begin();
    else audioElement.addEventListener('loadedmetadata', begin, { once: true });
  }

  function playSessionAll() {
    if (!state.plan) return;
    const queue = state.plan.regions.filter((r) => r.witness);
    if (!queue.length) { status('当前没有已分配见证的选区可校听'); return; }
    state.queue = queue;
    state.queueIndex = 0;
    status(`整场源声校听：按成品时序依次播放 ${queue.length} 段实际分配的源录`);
    playQueueNext();
  }

  function playQueueNext() {
    if (!state.queue) return;
    if (state.queueIndex >= state.queue.length) { stopQueue(); status('整场源声校听完成'); return; }
    const item = state.queue[state.queueIndex];
    const w = item.witness;
    ui.sessionSummary.dataset.playing = item.id;
    playSegment(ui.sourceAudio, w.sourceStart, w.sourceEnd + 1, state.review.rate, () => {
      state.queueIndex += 1;
      playQueueNext();
    });
  }

  function stopQueueOnly() { state.queue = null; state.queueIndex = 0; }
  function stopQueue() { stopQueueOnly(); cancelSegment(); try { ui.sourceAudio?.pause(); ui.outputAudio?.pause(); } catch { /* ignore */ } }

  function bind() {
    ui.pauseForm?.addEventListener('submit', (event) => { event.preventDefault(); runReview(); });
    for (const input of [ui.quietCeiling, ui.minPause, ui.maxSkip]) {
      input?.addEventListener('input', () => {
        clearTimeout(state.debounceTimer);
        state.debounceTimer = setTimeout(() => runReview({ quiet: true }), 250);
      });
    }
    ui.probeRange?.addEventListener('input', () => setProbe(Number(ui.probeRange.value)));
    ui.probeFrame?.addEventListener('change', () => setProbe(Number(ui.probeFrame.value)));
    ui.planSession?.addEventListener('click', () => { replan(); renderSession(); drawMap(); status('已按当前圈选/勾选安排整场校听'); });
    ui.playSessionAll?.addEventListener('click', playSessionAll);
    ui.stopSession?.addEventListener('click', () => { stopQueue(); status('已停止校听'); });
    ui.pauseMap?.addEventListener('click', (event) => {
      if (!state.review) return;
      const rect = ui.pauseMap.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width * ui.pauseMap.width;
      const frame = Math.round(x / ui.pauseMap.width * (state.review.outputFrames - 1));
      setProbe(frame);
    });
    renderPauseList();
    renderProbe();
    renderSession();
  }

  return {
    bind,
    handleSession,
    runReview,
    setProbe,
    addRegion: (region) => { state.regions.push(region); replan(); renderSession(); drawMap(); },
    getPlan: () => state.plan,
    getState: () => ({
      hasReview: !!state.review,
      regionCount: state.regions.length,
      plan: state.plan,
      options: state.review ? {
        quietCeiling: state.review.quietCeiling,
        minPauseFrames: state.review.minPauseFrames,
        maxSkipFrames: state.review.maxSkipFrames,
      } : null,
    }),
  };
}
