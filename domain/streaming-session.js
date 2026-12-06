// 分段送录的两端角色：
// 录音端只保留尚未被工作台接收的原码，已接收的源段立刻可覆写，工作台不要求回读；
// 接收端可暂停，并只从自己确认的那一帧之后继续取料，最终 WAV 由同一接收流顺序拼出。
export function createRecorder(channels) {
  let pending=Array.from({length:channels},()=>new Int16Array(0));
  return {
    get pendingFrames(){return pending[0].length;},
    // 追加一段原码（每声道一个 Int16Array），同段所有声道一起。
    record(segment) {
      if (!Array.isArray(segment) || segment.length!==channels) throw new Error('源段声道数与录音端不一致');
      const size=segment[0].length;
      if (!segment.every(part=>part instanceof Int16Array && part.length===size)) throw new Error('源段须为等长 Int16Array');
      pending=pending.map((part,c)=>{
        const next=new Int16Array(part.length+size);
        next.set(part);
        next.set(segment[c],part.length);
        return next;
      });
    },
    // 交给工作台；被接收的部分立刻从录音端丢弃（可被覆写），未接收部分原样保留。
    send(workbench,maxFrames=Infinity) {
      const size=Math.min(pending[0].length,maxFrames);
      if (size===0) return {accepted:0,pause:false,total:workbench.receivedFrames};
      const segment=pending.map(part=>part.subarray(0,size));
      const result=workbench.push(segment);
      const accepted=result.accepted;
      pending=pending.map(part=>part.subarray(accepted).slice());
      return result;
    },
  };
}

export function createReceiver(workbench, assembler) {
  let paused=false;
  let confirmed=0;
  return {
    get confirmedFrames(){return confirmed;},
    get paused(){return paused;},
    pause(){paused=true;},
    resume(){paused=false;},
    // 取料一次；暂停时不取。已确认前缀不会被重收，WAV 数据区顺序追加。
    pull(maxFrames=256) {
      if (paused) return {frames:0,pcm:new Int16Array(0),total:confirmed,complete:false};
      const result=workbench.read(maxFrames);
      if (result.frames>0) {
        assembler.append(result.pcm);
        confirmed=result.total;
      }
      return result;
    },
    // 从自己确认的那一帧之后继续，直到结束或工作台暂无新成品。
    drain({maxFrames=256, onBatch=null}={}) {
      let batches=0;
      while (!paused) {
        const result=this.pull(maxFrames);
        if (result.frames>0 && onBatch) onBatch(result);
        if (result.frames===0) break;
        batches++;
        if (result.complete) return {batches,complete:true};
      }
      return {batches,complete:false};
    },
  };
}
