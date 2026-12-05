import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { writeWave } from '../domain/wav-write.js';
import { readWave } from '../domain/wav-read.js';
import { stretchCommon } from '../domain/common-stretch.js';

function readMonoPcm16Header(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    rate: view.getUint32(24, true),
    channels: view.getUint16(22, true),
    bits: view.getUint16(34, true),
    frames: (bytes.length - 44) / 2,
  };
}

const root = new URL('../', import.meta.url);
const outputDirectory = new URL('out/common-demo/', root);
await mkdir(outputDirectory, { recursive: true });

const rate = 8000;
const sourceFrames = 960;
const expectedFrame240 = [1082, 1176];

function makeGroup(name, pulses) {
  const reference = new Float32Array(sourceFrames);
  for (const [frame, level] of pulses) reference[frame] = level / 32768;
  // 两条交件节目声道的所有帧均为 PCM16 样点 1000。
  const program = new Float32Array(sourceFrames).fill(1000 / 32768);
  return { name, rate, channels: [reference, program] };
}

const groups = [
  makeGroup('近讲组', [
    [160, 1000], [280, 1000], [360, 1000], [480, 1000], [640, 1000],
  ]),
  makeGroup('环境组', [
    [160, 1000], [280, 2000], [360, 1000], [480, 2000], [640, 1000],
  ]),
];

const inputPaths = [];
for (let index = 0; index < groups.length; index += 1) {
  const path = new URL(`input-group-${index + 1}.wav`, outputDirectory);
  await writeFile(path, Buffer.from(writeWave(groups[index])));
  inputPaths.push(path);
}

const loadedGroups = [];
for (const path of inputPaths) {
  const bytes = await readFile(path);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  loadedGroups.push(readWave(buffer));
}

const result = stretchCommon({
  groups: loadedGroups,
  windowCount: 3,
  innerStarts: [[360, 480]],
});

assert.deepEqual(result.starts, [0, 480, 640], '必须选择 0、480、640');
assert.equal(result.frames, 640, '成品必须为 640 帧');
assert.equal(result.score, 0.447214, '全片成绩应为第二组第一条接缝的 1/sqrt(5) 六位舍入');

for (const [seamIndex, seam] of result.seams.entries()) {
  console.log(`接缝 ${seamIndex + 1} 源起点 ${seam.previousStart}→${seam.nextStart}`);
  for (const score of seam.groups) {
    console.log(`  ${score.name}: ${score.rounded?.toFixed(6)}（未舍入 ${score.rho?.toPrecision(17)}）`);
  }
}

for (let index = 0; index < result.outputs.length; index += 1) {
  const output = result.outputs[index];
  assert.equal(output.audio.rate, rate);
  assert.equal(output.audio.channels.length, 1, '每组必须导出独立单声道 WAV');
  assert.equal(output.audio.channels[0].length, 640);

  const wav = writeWave(output.audio);
  const path = new URL(`delivery-group-${index + 1}.wav`, outputDirectory);
  await writeFile(path, Buffer.from(wav));

  const bytes = await readFile(path);
  assert.equal(bytes.readInt16LE(44 + 2 * 240), expectedFrame240[index],
    `第 ${index + 1} 个 WAV 第 240 帧应为 ${expectedFrame240[index]}`);
  for (let frame = 480; frame < 640; frame += 1) {
    assert.equal(bytes.readInt16LE(44 + 2 * frame), 1000, `末段第 ${frame} 帧应保持 1000`);
  }

  const header = readMonoPcm16Header(bytes);
  assert.equal(header.rate, 8000);
  assert.equal(header.channels, 1);
  assert.equal(header.bits, 16);
  assert.equal(header.frames, 640);
  console.log(`已写出 ${path.pathname}；第 240 帧=${bytes.readInt16LE(44 + 2 * 240)}，末段保持 1000`);
}

console.log(`共同伸缩示例通过，产物目录：${fileURLToPath(outputDirectory)}`);
