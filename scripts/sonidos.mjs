/**
 * Genera los sonidos de la tienda: `node scripts/sonidos.mjs`. Son propios, así que no arrastran la
 * licencia de nadie. Cada uno suma unos pocos tonos que se apagan enseguida.
 */
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 48_000;
const OUT = join(import.meta.dirname, '../apps/ps5-store/src/assets');

/**
 * `from` y `to` son la frecuencia al empezar y al acabar; `start` y `fade`, segundos: cuándo entra y lo
 * que tarda en caer a un tercio.
 */
const SOUNDS = {
  move: [{ from: 1250, to: 1150, volume: 0.1, fade: 0.009 }],
  press: [
    { from: 660, to: 660, volume: 0.13, fade: 0.04 },
    { from: 990, to: 990, volume: 0.12, fade: 0.06, start: 0.035 },
  ],
  back: [
    { from: 740, to: 740, volume: 0.11, fade: 0.04 },
    { from: 494, to: 494, volume: 0.12, fade: 0.06, start: 0.035 },
  ],
  page: [{ from: 420, to: 780, volume: 0.13, fade: 0.045 }],
  blocked: [{ from: 150, to: 95, volume: 0.3, fade: 0.035 }],
};
/** Subida breve: sin ella, cada sonido empezaría con un chasquido. */
const ATTACK = 0.003;

function render(tones) {
  const seconds = Math.max(...tones.map(({ start = 0, fade }) => start + fade * 6));
  const samples = new Float64Array(Math.ceil(seconds * RATE));
  for (const { from, to, volume, fade, start = 0 } of tones) {
    let phase = 0;
    const first = Math.round(start * RATE);
    for (let index = first; index < samples.length; index += 1) {
      const time = (index - first) / RATE;
      phase += (2 * Math.PI * (to + (from - to) * Math.exp(-time / fade))) / RATE;
      const envelope = Math.min(1, time / ATTACK) * Math.exp(-time / fade);
      // Un poco de segundo armónico para que no suene a pitido.
      samples[index] += volume * envelope * (Math.sin(phase) + 0.25 * Math.sin(phase * 2));
    }
  }
  return samples;
}

/** WAV de 16 bits y un canal. */
function wav(samples) {
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, index) => {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), 44 + index * 2);
  });
  return data;
}

mkdirSync(OUT, { recursive: true });
for (const [name, tones] of Object.entries(SOUNDS)) {
  const file = wav(render(tones));
  writeFileSync(join(OUT, `${name}.wav`), file);
  console.log(`${name}.wav: ${file.length} bytes`);
}
