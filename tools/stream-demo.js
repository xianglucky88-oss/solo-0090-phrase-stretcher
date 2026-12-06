import assert from 'node:assert/strict';
import { createStreamingStretch } from '../domain/streaming-stretch.js';
import { createWavAssembler } from '../domain/wav-stream.js';
import { createRecorder, createReceiver } from '../domain/streaming-session.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretch } from '../domain/stretch.js';
import { limits } from '../domain/limits.js';

const RATE=8000;
const CH=2;
const RATIO=1.5;

// 验收源录：第 150、1070 帧左右声道码值分别为 16000、-8000，其余为零，帧号从零算。
function markedSource(length) {
  const channels=[new Int16Array(length),new Int16Array(length)];
  for (const frame of [150,1070]) if (frame<length) { channels[0][frame]=16000; channels[1][frame]=-8000; }
  return channels;
}
function engine(){return createStreamingStretch({rate:RATE,channels:CH,ratio:RATIO});}
function feedAll(workbench, source, from, count, chunkSize) {
  let cursor=from;
  const end=from+count;
  let pauses=0;
  while (cursor<end) {
    const size=Math.min(chunkSize===Infinity?end-cursor:chunkSize,end-cursor);
    const segment=source.map(part=>part.subarray(cursor,cursor+size));
    const result=workbench.push(segment);
    pauses+=result.pause?1:0;
    cursor+=result.accepted;
    if (result.accepted<size) drainAvailable(workbench,512); // 背压：取料释放额度后继续
  }
  return {cursor,pauses};
}
function feedBlocking(workbench, source, from, count, chunkSize, drain) {
  let cursor=from;
  const end=from+count;
  while (cursor<end) {
    const size=Math.min(chunkSize===Infinity?end-cursor:chunkSize,end-cursor);
    const segment=source.map(part=>part.subarray(cursor,cursor+size));
    const result=workbench.push(segment);
    cursor+=result.accepted;
    if (result.accepted<size) drain(); // 额度吃紧：接收端取料后工作台继续收
  }
  return cursor;
}
function drainAll(workbench, maxFrames=256) {
  const parts=[];
  let result;
  const start=workbench.deliveredFrames;
  do {
    result=workbench.read(maxFrames);
    if (result.frames>0) parts.push({at:result.total-result.frames,pcm:result.pcm});
  } while (!result.complete);
  const total=workbench.deliveredFrames;
  const pcm=new Int16Array(total*CH);
  for (const {at,pcm:part} of parts) pcm.set(part,at*CH);
  return {pcm,total,start};
}
// 只排空当前已经可交付的成品（未结束时 read 不会 complete），用于持续取料释放额度。
function drainAvailable(workbench, maxFrames=512) {
  let frames=0;
  while (true) {
    const result=workbench.read(maxFrames);
    if (result.frames===0) return frames;
    frames+=result.frames;
  }
}
// 接收端语义的持续取料：取走的 PCM 全部留存到收集器，返回交错 PCM 供逐码比对。
function drainInto(workbench, assembler, maxFrames=512) {
  while (true) {
    const result=workbench.read(maxFrames);
    if (result.frames===0) return;
    assembler.append(result.pcm);
  }
}
// 取一个收集器当前内容的交错 PCM 快照（跳过 44 字节 WAV 头）。
function assembledPcm(assembler) {
  return new Int16Array(assembler.snapshot().slice(44));
}
// 全程收集：把整个生命周期里已交付（含 prefixes 与本次 drain）的 PCM 按绝对帧位置拼成完整流。
function collectFull(workbench, prefixes=[], maxFrames=256) {
  const pieces=[];
  let result;
  do {
    result=workbench.read(maxFrames);
    if (result.frames>0) pieces.push({at:(result.total-result.frames)*CH,pcm:result.pcm});
  } while (!result.complete);
  const total=workbench.deliveredFrames;
  const pcm=new Int16Array(total*CH);
  let at=0;
  for (const prefix of prefixes) { pcm.set(prefix,at); at+=prefix.length; }
  for (const {at:place,pcm:piece} of pieces) pcm.set(piece,place);
  return {pcm,total};
}
// 把先前已读走的前缀与续送后 drain 的结果重组为完整成品流（模拟接收端始终持有已确认数据）。
function reassemble(workbench, prefixes, maxFrames=256) {
  return collectFull(workbench,prefixes,maxFrames).pcm;
}
function concatPcm(list){
  const length=list.reduce((n,part)=>n+part.length,0);
  const out=new Int16Array(length);
  let offset=0;
  for (const part of list) { out.set(part,offset); offset+=part.length; }
  return out;
}
// 把平面多声道源（每声道一个 Int16Array）编码为引擎交付用的交错 PCM。
function interleave(planar){
  const frames=planar[0].length;
  const out=new Int16Array(frames*planar.length);
  for (let f=0;f<frames;f++) for (let c=0;c<planar.length;c++) out[f*planar.length+c]=planar[c][f];
  return out;
}
function samePcm(a,b){assert.equal(a.length,b.length); for (let i=0;i<a.length;i++) assert.equal(a[i],b[i]);}
function snapshotEvidence(workbench, upTo) {
  const rows=[];
  for (let f=0;f<upTo;f++) rows.push(workbench.sourceAt(f).map(g=>[g.output,g.start,g.window,g.sourceFrame]));
  return rows;
}

const checks={
  // 8 kHz、1.5 倍：960 源帧时至少 539 成品帧可试听；两种送法同结果，总长 1632，第 203 帧含第 150 源帧。
  acceptance() {
    const source=markedSource(1088);
    const one=engine();
    const r1=one.push(source.map(part=>part.subarray(0,960)));
    assert.equal(r1.accepted,960);
    const avail960=one.availableFrames;
    assert(avail960>=539,`960 源帧仅 ${avail960} 成品帧`);
    const prefixOne=one.read(one.availableFrames).pcm;
    const evidenceOne=snapshotEvidence(one,prefixOne.length/CH);

    const six=engine();
    for (let i=0;i<6;i++) {
      const result=six.push(source.map(part=>part.subarray(i*160,(i+1)*160)));
      assert.equal(result.accepted,160);
    }
    assert.equal(six.receivedFrames,960);
    assert(six.availableFrames>=539);
    const prefixSix=six.read(six.availableFrames).pcm;
    samePcm(prefixOne,prefixSix);
    assert.deepEqual(snapshotEvidence(six,prefixSix.length/CH),evidenceOne);

    one.push(source.map(part=>part.subarray(960,1088)));
    six.push(source.map(part=>part.subarray(960,1088)));
    const t1=one.finish().target, t2=six.finish().target;
    assert.equal(t1,1632); assert.equal(t2,1632);
    const full1=reassemble(one,[prefixOne]);
    const full2=reassemble(six,[prefixSix]);
    assert.equal(full1.length,1632*CH); assert.equal(full2.length,1632*CH);
    samePcm(full1,full2);
    // 已确认前缀保持原码：续送后前一段成品逐码不变。
    samePcm(full1.subarray(0,prefixOne.length),prefixOne);
    // 第 203 帧含第 150 源帧，且左右码值带该源帧的符号。
    const hits=one.sourceAt(203);
    assert(hits.some(g=>g.sourceFrame===150));
    assert(full1[203*CH]>0);
    assert(full1[203*CH+1]<0);
    return {availableAt960:avail960,target:1632,hits:hits.map(g=>g.sourceFrame)};
  },
  // 每确认 320 源帧，累计可交付量下限增加 480 成品帧（已交付计入），直至素材长度上限。
  bounds() {
    const workbench=engine();
    const maxSource=RATE*limits.maxSeconds;
    const source=markedSource(maxSource);
    // 首批 960 源帧。
    let cursor=0;
    const take=size=>{
      const result=workbench.push(source.map(part=>part.subarray(cursor,cursor+size)));
      assert.equal(result.accepted,size);
      cursor+=size;
    };
    take(960);
    assert(workbench.availableFrames>=539,`960 源帧仅 ${workbench.availableFrames} 成品帧`);
    const points=[workbench.availableFrames];
    let last=workbench.availableFrames;
    while (cursor+320<=maxSource) {
      drainAvailable(workbench,512);
      take(320);
      const available=workbench.availableFrames;
      assert(available-last>=480,`源帧 ${cursor} 处增量仅 ${available-last}`);
      assert(workbench.retainedSourceFrames()<=workbench.retainLimit);
      assert(workbench.pendingOutputFrames()<=workbench.retainLimit);
      points.push(available);
      last=available;
    }
    workbench.finish();
    const final=drainAll(workbench);
    assert.equal(final.total,Math.round(maxSource*RATIO));
    return {steps:points.length,first:points[0],last:points.at(-1),final:final.total};
  },
  // 六窗留存上限与背压：暂停收件到额度吃紧，恢复后无断音、重帧或回读，已确认素材不丢弃。
  backpressure() {
    const totalSource=4800;
    const workbench=engine();
    const assembler=createWavAssembler({rate:RATE,channels:CH});
    const receiver=createReceiver(workbench,assembler);
    const recorder=createRecorder(CH);
    const source=markedSource(totalSource);
    recorder.record(source.map(part=>part.subarray(0,900)));
    const first=recorder.send(workbench);
    assert.equal(first.accepted,900);
    assert.equal(recorder.pendingFrames,0); // 已接收源段立刻可覆写，录音端不留存
    receiver.pause();
    recorder.record(source.map(part=>part.subarray(900)));
    let sawPause=false;
    // 暂停接收端持续送料，直到工作台明确要求暂停（accepted=0）。
    while (recorder.pendingFrames>0) {
      const result=recorder.send(workbench,64);
      if (result.pause) sawPause=true;
      assert(workbench.retainedSourceFrames()<=workbench.retainLimit);
      assert(workbench.pendingOutputFrames()<=workbench.retainLimit);
      if (result.accepted===0) break;
    }
    assert(sawPause,'额度吃紧时工作台须明确告知暂停');
    const held=workbench.receivedFrames;
    assert(held<totalSource,'背压应在送完之前触发');
    // 暂停期间确认的素材仍在工作台，恢复后可送完，且帧号连续、无回读。
    receiver.resume();
    let nextFrame=workbench.deliveredFrames;
    while (recorder.pendingFrames>0) {
      let result=recorder.send(workbench,64);
      let guard=0;
      while (result.accepted===0 && guard++<1000) {   // 额度未释放：继续取料直到能再收
        const batch=receiver.pull(256);
        if (batch.frames>0) {
          assert.equal(workbench.deliveredFrames-batch.frames,nextFrame);
          nextFrame=workbench.deliveredFrames;
        }
        result=recorder.send(workbench,64);
      }
      assert(result.accepted>0);
      const batch=receiver.pull(128);
      if (batch.frames>0) {
        assert.equal(workbench.deliveredFrames-batch.frames,nextFrame);
        nextFrame=workbench.deliveredFrames;
      }
      assert(workbench.retainedSourceFrames()<=workbench.retainLimit);
      assert(workbench.pendingOutputFrames()<=workbench.retainLimit);
    }
    assert.equal(workbench.receivedFrames,totalSource);
    workbench.finish();
    receiver.drain({maxFrames:128});
    assert.equal(receiver.confirmedFrames,Math.round(totalSource*RATIO));
    const decoded=readWave(assembler.finish());
    assert.equal(decoded.channels[0].length,Math.round(totalSource*RATIO));
    return {frames:receiver.confirmedFrames,sawPause,held};
  },
  // 补零至 4800 帧：两种送件节奏、中途暂停，最终均 7200 帧，前缀一致，无断音重帧。
  extension() {
    // 参考流：大块送料 + 背压取料，全部取走 PCM 由收集器留存。
    const reference=engine();
    const aRef=createWavAssembler({rate:RATE,channels:CH});
    feedBlocking(reference,markedSource(4800),0,4800,Infinity,()=>drainInto(reference,aRef,512));
    reference.finish();
    drainInto(reference,aRef,256);
    assert.equal(aRef.frames,7200);
    const pcmRef=assembledPcm(aRef);

    const run=(chunkSize,pauseOnce)=>{
      const workbench=engine();
      const assembler=createWavAssembler({rate:RATE,channels:CH});
      const receiver=createReceiver(workbench,assembler);
      let cursor=0;
      while (cursor<4800) {
        const size=Math.min(chunkSize,4800-cursor);
        const result=workbench.push(markedSource(4800).map(part=>part.subarray(cursor,cursor+size)));
        cursor+=result.accepted;
        if (pauseOnce && cursor>=2400 && receiver.paused===false) receiver.pause();
        if (result.pause) {
          // 额度吃紧：若接收端处于暂停则先恢复，再取料释放额度，已确认素材不会被丢弃。
          receiver.resume();
          receiver.drain({maxFrames:192});
          if (pauseOnce && cursor<4800) receiver.pause();
        } else if (!receiver.paused) {
          receiver.drain({maxFrames:192});
        }
      }
      receiver.resume();
      workbench.finish();
      let expected=0;
      const done=receiver.drain({maxFrames:177,onBatch:({total})=>{assert(total>expected); expected=total;}});
      assert(done.complete);
      const wav=assembler.finish();
      const decoded=readWave(wav);
      assert.equal(decoded.channels[0].length,7200);
      assert(assembler.frames===7200);
      return assembler;
    };
    const a=run(160,false);
    const b=run(37,true);
    // 两种节奏的完整 PCM 逐码一致，且与参考流逐码一致。
    const pcmA=assembledPcm(a);
    const pcmB=assembledPcm(b);
    samePcm(pcmA,pcmB);
    samePcm(pcmRef,pcmA);
    assert.equal(pcmA.length,7200*CH);
    return {frames:7200,pcmBytes:pcmA.length};
  },
  // 原速即收即出原码，点查来源即源帧本身，空段不推进。
  bypass() {
    const workbench=createStreamingStretch({rate:RATE,channels:CH,ratio:1});
    const source=markedSource(1088);
    const empty=workbench.push([new Int16Array(0),new Int16Array(0)]);
    assert.deepEqual(empty,{accepted:0,pause:false,total:0});
    workbench.push(source.map(part=>part.subarray(0,300)));
    assert.equal(workbench.availableFrames,300);
    const first=workbench.read(300);
    samePcm(first.pcm,interleave(source.map(part=>part.subarray(0,300))));
    feedAll(workbench,source,300,788,127);
    workbench.finish();
    const full=collectFull(workbench,[first.pcm]);
    assert.equal(workbench.targetFrames,1088);
    samePcm(full.pcm,interleave(source));
    for (const f of [0,150,1070,1087]) assert.equal(workbench.sourceAt(f)[0].sourceFrame,f);
    return {frames:1088};
  },
  // 结果不依赖切段、取料节奏或结束前是否试听。
  determinism() {
    const source=markedSource(3000);
    const makeAssembler=()=>createWavAssembler({rate:RATE,channels:CH});
    // silent：不主动试听，仅在工作台背压时被动取料，取走即由接收端留存。
    const silent=engine();
    const aSilent=makeAssembler();
    feedBlocking(silent,source,0,3000,Infinity,()=>drainInto(silent,aSilent,512));
    silent.finish();
    drainInto(silent,aSilent,256);
    const pcmSilent=assembledPcm(aSilent);

    // eager：每次送料都取走。
    const eager=engine();
    const aEager=makeAssembler();
    for (let i=0;i<3000;i+=160) {
      const size=Math.min(160,3000-i);
      eager.push(source.map(part=>part.subarray(i,i+size)));
      drainInto(eager,aEager,128);
    }
    eager.finish();
    drainInto(eager,aEager,256);
    const pcmEager=assembledPcm(aEager);

    // lazy：960 处试听一次，之后仅背压时取料。
    const lazy=engine();
    const aLazy=makeAssembler();
    feedAll(lazy,source,0,960,64);
    const preview=lazy.read(400);
    assert(preview.frames===400);
    aLazy.append(preview.pcm);
    feedBlocking(lazy,source,960,2040,333,()=>drainInto(lazy,aLazy,512));
    lazy.finish();
    drainInto(lazy,aLazy,256);
    const pcmLazy=assembledPcm(aLazy);

    samePcm(pcmSilent,pcmEager);
    samePcm(pcmSilent,pcmLazy);
    assert.equal(pcmSilent.length,Math.round(3000*RATIO)*CH);
    for (const f of [0,203,539,1000,Math.round(3000*RATIO)-1]) {
      const a=silent.sourceAt(f).map(g=>g.sourceFrame);
      assert.deepEqual(eager.sourceAt(f).map(g=>g.sourceFrame),a);
      assert.deepEqual(lazy.sourceAt(f).map(g=>g.sourceFrame),a);
    }
    return {frames:pcmSilent.length/CH};
  },
  // 首尾对应原录首尾，单声道同样成立。
  endpoints() {
    const mono=createStreamingStretch({rate:RATE,channels:1,ratio:RATIO});
    const source=new Int16Array(2000);
    source[0]=100; source[1999]=-100;
    feedAll(mono,[source],0,2000,128);
    mono.finish();
    const out=drainAll(mono);
    assert(mono.grains[0].start===0 && mono.grains[0].output===0);
    const tail=mono.grains.at(-1);
    assert.equal(tail.start+tail.window,2000);
    assert.equal(tail.output+tail.window,out.total);
    assert(mono.sourceAt(0).some(g=>g.sourceFrame===0));
    assert(mono.sourceAt(out.total-1).some(g=>g.sourceFrame===1999));
    return {frames:out.total,head:out.pcm[0],tail:out.pcm.at(-1)};
  },
  // 原离线伸缩入口继续可用，1 倍仍走样本旁路。
  offline() {
    const audio=readWave(writeWave({rate:16000,channels:[new Float32Array(5000),new Float32Array(5000)]}));
    const item=stretch(audio,1.35);
    assert.equal(item.audio.channels[0].length,Math.round(5000*1.35));
    const bypass=stretch(audio,1);
    assert.deepEqual(bypass.audio,audio);
    assert.throws(()=>stretch(audio,0.5));
    return {frames:item.audio.channels[0].length};
  },
  // 规格与非法输入。
  validation() {
    assert.throws(()=>createStreamingStretch({rate:7000,channels:1,ratio:1}));
    assert.throws(()=>createStreamingStretch({rate:RATE,channels:3,ratio:1}));
    assert.throws(()=>createStreamingStretch({rate:RATE,channels:1,ratio:2}));
    const workbench=engine();
    assert.throws(()=>workbench.push([new Float32Array(8),new Float32Array(8)]));
    assert.throws(()=>workbench.push([new Int16Array(8)]));
    assert.throws(()=>workbench.push([new Int16Array(8),new Int16Array(7)]));
    return '非法规格与残段被拒绝';
  },
};

const name=process.argv[2];
if (name&&!Object.hasOwn(checks,name)) throw new Error('没有该验收项');
for (const [id,check] of Object.entries(checks)) if (!name||name===id) console.log(id,JSON.stringify(check()));
