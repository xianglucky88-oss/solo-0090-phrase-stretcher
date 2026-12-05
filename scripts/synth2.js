import { sampleAudio } from '../domain/sample.js';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { archiveDelivery, createRevisionTicket, findCommonPlan, renderRevision } from '../domain/revision.js';
const original=readWave(writeWave(sampleAudio()));
const aA=archiveDelivery({label:'A',ratio:1.35,original,delivered:{audio:{rate:16000,channels:[new Float32Array(1000)]},grains:[{output:0,nominal:0,start:0,score:null,window:1000}]}});
console.log('archive A frames',aA.frames);
