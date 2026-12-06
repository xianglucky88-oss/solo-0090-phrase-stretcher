// UI 接线冒烟测试：用最小 DOM 桩验证按钮事件、状态文案与下载使能。
import assert from 'node:assert/strict';
import { wireDelivery, defaultPlan } from '../../ui/delivery.js';

function makeElement(id) {
  const handlers={};
  return {
    id, value:'', textContent:'', disabled:false,
    _children:[],
    replaceChildren(...nodes){ this._children=nodes; },
    append(node){ this._children.push(node); },
    click(){ handlers.click?.(); },
    set onclick(fn){ handlers.click=fn; },
    get onclick(){ return handlers.click; },
  };
}
const ids=['precheck','peakDeliver','downloadSafe','planText','deliveryStatus','conflictList'];
const ui=Object.fromEntries(ids.map(id=>[id,makeElement(id)]));
// Blob/URL 桩（保留原生 URL 构造器，仅覆盖对象 URL 方法）
const nativeURL=globalThis.URL;
globalThis.URL=class extends nativeURL {
  static createObjectURL(){ return 'blob:stub'; }
  static revokeObjectURL(){}
};
globalThis.Blob=class{ constructor(parts){ this.parts=parts; } };
globalThis.document={ createElement:tag=>({ tag, textContent:'' }) };
globalThis.Worker=class{
  constructor(url){ this.url=url; }
  postMessage(data){ this.lastData=data; }
  terminate(){ this.terminated=true; }
  set onmessage(fn){ this._onmessage=fn; }
  get onmessage(){ return this._onmessage; }
  set onerror(fn){ this._onerror=fn; }
};
const captured=[];
const session={ audio:{ rate:8000, channels:[new Float32Array(1200), new Float32Array(1200)] } };

// 拦截 Worker 创建，注入模拟响应
const realWorker=globalThis.Worker;
globalThis.Worker=class extends realWorker {
  postMessage(data){
    captured.push(data);
    queueMicrotask(()=>{
      if (data.action==='precheck') {
        this._onmessage({ data:{ precheck:{ pass:true, frames:1200, limit:32767, violationCount:0, violations:[], peakByChannel:[100,90] } } });
      } else if (data.action==='deliver') {
        this._onmessage({ data:{ outcome:{ feasible:true, keptOriginal:false, frames:1200, totalCost:12345,
          gearByFrame:[1,1,0], audio:{rate:8000,channels:[]}, wav:new ArrayBuffer(10),
          acceptance:{ pass:true, peakByChannel:[30000,20000] } } } });
      }
    });
  }
};

wireDelivery(ui, session);
ui.downloadSafe.disabled=true; // 对应真实 HTML 的初始 disabled 属性
assert(JSON.parse(ui.planText.value).segments[0].end===7);
assert.equal(ui.downloadSafe.disabled, true);

ui.precheck.click();
await new Promise(r=>setTimeout(r,0));
assert(ui.deliveryStatus.textContent.includes('预检通过'));

ui.peakDeliver.click();
await new Promise(r=>setTimeout(r,0));
assert(ui.deliveryStatus.textContent.includes('保峰交付通过'));
assert.equal(ui.downloadSafe.disabled, false);

// 不可行分支
globalThis.Worker=class extends realWorker {
  postMessage(){ queueMicrotask(()=>this._onmessage({ data:{ outcome:{ feasible:false, keptOriginal:true, frames:1200,
    conflictSpans:[{start:2,end:4}], precheck:{pass:false,violationCount:3} } } })); }
};
wireDelivery(ui, session);
ui.peakDeliver.click();
await new Promise(r=>setTimeout(r,0));
assert(ui.deliveryStatus.textContent.includes('保留原成品'));
assert(ui.conflictList._children[0].textContent.includes('第 2–4 帧区间'));
assert.equal(ui.downloadSafe.disabled, true);

// 非法 JSON
ui.planText.value='{bad';
ui.peakDeliver.click();
assert(ui.deliveryStatus.textContent.includes('合法 JSON'));

assert(defaultPlan(4).includes('"end": 3'));
console.log('UI 接线冒烟测试通过');
