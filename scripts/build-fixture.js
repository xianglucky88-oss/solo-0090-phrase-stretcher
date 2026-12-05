import { readWave } from '../domain/wav-read.js';
import { writeWave } from '../domain/wav-write.js';
import { stretch } from '../domain/stretch.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

// Build the review fixture: one narration phrase, two delivered speeds.
const base = sampleAudio();
