#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { readWave } from '../domain/wav-read.js';
import { writeWave } from '../domain/wav-write.js';
import {
  stretchCommon,
  CommonStretchError,
  CommonPathError,
} from '../domain/common-stretch.js';

const usage = `共同伸缩入口

用法:
  node tools/common-stretch.js -i group-1.wav -i group-2.wav \\
    --windows 3 --starts 360,480 --outdir out/common

选项:
  -i, --input <path>       一组双声道 PCM16 WAV；可重复 2–4 次
  -w, --windows <n>        成品窗数，2–24
  -s, --starts <list>      一个内窗的候选起点，逗号或空格分隔；
                           多个内窗时重复本参数，顺序按成品窗顺序
      --candidates <json>  直接提供 JSON，例如 '[[360,480]]'
  -o, --outdir <path>      输出目录，默认 out/common-stretch
  -h, --help               显示帮助

也可以把 WAV 路径作为位置参数传入。没有完整路径时不会写出任何交件文件。
`;

function parseInteger(value, name) {
  const number = Number(value);
  if (!Number.isInteger(number)) throw new CommonStretchError(`${name} 必须是整数`);
  return number;
}

function parseStartList(text, layerIndex) {
  return text.split(/[\s,，、;；]+/).map(token => token.trim()).filter(Boolean).map((token) => {
    if (!/^[+-]?\d+$/.test(token)) {
      throw new CommonStretchError(`第 ${layerIndex + 1} 个内窗起点必须是整数：${token}`);
    }
    return Number(token);
  });
}

async function readGroup(path, index) {
  const bytes = await readFile(path);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const audio = readWave(buffer);
  return { name: `${index + 1}-${path.split(/[\\/]/).pop()}`, ...audio };
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      input: { type: 'string', multiple: true, short: 'i' },
      windows: { type: 'string', short: 'w' },
      starts: { type: 'string', multiple: true, short: 's' },
      candidates: { type: 'string' },
      outdir: { type: 'string', short: 'o' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });

  if (values.help) {
    console.log(usage);
    return;
  }

  const inputPaths = [...(values.input ?? []), ...positionals];
  if (inputPaths.length < 2 || inputPaths.length > 4) {
    throw new CommonStretchError('请通过 -i 或位置参数提供 2–4 个 WAV 路径');
  }

  const windowCount = parseInteger(values.windows ?? '3', '窗数');
  let innerStarts;
  if (values.candidates !== undefined) {
    try {
      innerStarts = JSON.parse(values.candidates);
    } catch {
      throw new CommonStretchError('--candidates 必须是二维整数数组 JSON');
    }
  } else {
    innerStarts = (values.starts ?? []).map((text, index) => parseStartList(text, index));
  }

  const groups = [];
  for (let index = 0; index < inputPaths.length; index += 1) {
    groups.push(await readGroup(resolve(inputPaths[index]), index));
  }

  // 先完成全部选路与合成；只有成功后才创建/写入输出，避免部分交件。
  const result = stretchCommon({ groups, windowCount, innerStarts });
  const outDir = resolve(process.cwd(), values.outdir ?? 'out/common-stretch');
  await mkdir(outDir, { recursive: true });

  const written = [];
  for (const output of result.outputs) {
    const fileName = `group-${output.groupIndex + 1}.mono.wav`;
    const targetPath = resolve(outDir, fileName);
    await writeFile(targetPath, Buffer.from(writeWave(output.audio)));
    written.push(targetPath);
  }

  console.log(`已选择源起点：${result.starts.join(' → ')}`);
  console.log(`全片成绩：${result.score.toFixed(6)}`);
  result.seams.forEach((seam) => {
    console.log(
      `接缝 ${seam.index + 1} ${seam.previousStart}→${seam.nextStart}: `
      + seam.groups.map(score => `${score.name}=${score.rounded?.toFixed(6)}`).join('，'),
    );
  });
  for (const path of written) console.log(`已写出 ${path}`);
}

main().catch((error) => {
  if (error instanceof CommonPathError) {
    console.error(`未生成交件：${error.message}`);
    process.exitCode = 2;
  } else if (error instanceof CommonStretchError) {
    console.error(`输入无效：${error.message}`);
    process.exitCode = 1;
  } else {
    console.error(error);
    process.exitCode = 1;
  }
});
