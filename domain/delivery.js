// 接收预检与保峰交付的应用层编排：统一在整数 PCM16 码层面工作。
import { audioToCodes, codesToAudio, writeWaveFromCodes, readWaveCodes, PCM_MAX } from './int-pcm.js';
import { precheckDelivery } from './receiver-check.js';
import { normalizePlan, planDelivery } from './peak-delivery.js';

// 对内存中的音频做接收预检（先量化为将写入 WAV 的码）。
export function precheckAudio(audio, limit=PCM_MAX) {
  return precheckDelivery(audioToCodes(audio), limit);
}

// 对 WAV 字节做接收预检（接收端视角）。
export function precheckWavBuffer(buffer, limit=PCM_MAX) {
  const { rate, channels }=readWaveCodes(buffer);
  return { rate, ...precheckDelivery(channels, limit) };
}

// 保峰交付：可行时返回用最终整数码构建的试听音频与 WAV；不可行时保留原成品并列出冲突帧段。
export function deliverPeakSafe(audio, plan, limit=PCM_MAX) {
  const originals=audioToCodes(audio);
  const before=precheckDelivery(originals, limit);
  const result=planDelivery(originals, plan, limit);
  if (!result.feasible) {
    return {
      feasible:false,
      keptOriginal:true,
      frames:result.frames,
      conflictSpans:result.conflictSpans,
      precheck:before,
      normalized:result.normalized,
    };
  }
  const wav=writeWaveFromCodes(audio.rate, result.codes);
  // 用重新读回的码验收，确保试听与写入 WAV 的码完全一致。
  const readBack=readWaveCodes(wav);
  const acceptance=precheckDelivery(readBack.channels, limit);
  if (!acceptance.pass) throw new Error('交付 WAV 验收未通过');
  return {
    feasible:true,
    keptOriginal:false,
    frames:result.frames,
    totalCost:result.totalCost,
    gearByFrame:result.gearByFrame,
    codes:result.codes,
    audio:codesToAudio(audio.rate, readBack.channels),
    wav,
    precheck:before,
    acceptance,
    normalized:result.normalized,
  };
}

export { normalizePlan, planDelivery, precheckDelivery };
