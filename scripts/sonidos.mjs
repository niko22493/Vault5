/**
 * Genera los sonidos de la tienda: `node scripts/sonidos.mjs`. Son propios, así que no arrastran la
 * licencia de nadie. Cada uno junta un cuerpo grave, un soplo de aire y una cola corta: sin melodía,
 * para que acompañen al mando y no suenen a juguete.
 */
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 48_000;
const OUT = join(import.meta.dirname, '../apps/ps5-store/src/assets');

/**
 * Tiempos en segundos. `attack` es lo que tarda en subir y `fade`, en caer a un tercio.
 *
 * - `tones`: notas que suenan a la vez y pueden resbalar de `from` a `to`.
 * - `air`: ruido filtrado alrededor de una frecuencia, que también puede resbalar.
 * - `tail`: cuánto queda flotando alrededor, de 0 a 1.
 *
 * `move` tiene que acabar antes de que se repita al mantener pulsado: un sonido no se pisa a sí mismo.
 */
const SOUNDS = {
  move: {
    seconds: 0.075,
    tail: 0,
    tones: [{ from: 430, to: 330, volume: 0.15, attack: 0.002, fade: 0.012 }],
    air: [{ from: 1900, to: 1500, volume: 0.1, attack: 0.001, fade: 0.006 }],
  },
  press: {
    seconds: 0.42,
    tail: 0.5,
    tones: [
      { from: 176, to: 164, volume: 0.16, attack: 0.004, fade: 0.05 },
      { from: 329, to: 329, volume: 0.11, attack: 0.012, fade: 0.085 },
      { from: 494, to: 494, volume: 0.05, attack: 0.02, fade: 0.1 },
    ],
    air: [{ from: 1500, to: 2600, volume: 0.07, attack: 0.008, fade: 0.03 }],
  },
  back: {
    seconds: 0.3,
    tail: 0.35,
    tones: [
      { from: 220, to: 147, volume: 0.18, attack: 0.004, fade: 0.045 },
      { from: 262, to: 247, volume: 0.09, attack: 0.008, fade: 0.06 },
    ],
    air: [{ from: 1700, to: 700, volume: 0.07, attack: 0.004, fade: 0.03 }],
  },
  // El de `press`, más ligero: con graves, al repetirse sonaría a tambor.
  page: {
    seconds: 0.34,
    tail: 0.5,
    tones: [
      { from: 329, to: 329, volume: 0.13, attack: 0.004, fade: 0.045 },
      { from: 494, to: 494, volume: 0.08, attack: 0.008, fade: 0.06 },
      { from: 659, to: 659, volume: 0.03, attack: 0.012, fade: 0.06 },
    ],
    air: [{ from: 2000, to: 2800, volume: 0.06, attack: 0.004, fade: 0.018 }],
  },
  blocked: {
    seconds: 0.16,
    tail: 0,
    tones: [{ from: 118, to: 74, volume: 0.34, attack: 0.003, fade: 0.03 }],
    air: [{ from: 420, to: 260, volume: 0.1, attack: 0.002, fade: 0.012 }],
  },
  // Los de los avisos llegan sin pulsar nada: entran despacio para no sobresaltar.
  notice: {
    seconds: 0.75,
    tail: 0.6,
    tones: [
      { from: 247, to: 247, volume: 0.1, attack: 0.02, fade: 0.11 },
      { from: 370, to: 370, volume: 0.1, attack: 0.035, fade: 0.16 },
      { from: 554, to: 554, volume: 0.04, attack: 0.05, fade: 0.18 },
    ],
    air: [{ from: 1400, to: 2600, volume: 0.05, attack: 0.03, fade: 0.05 }],
  },
  trouble: {
    seconds: 0.7,
    tail: 0.45,
    tones: [
      { from: 147, to: 139, volume: 0.2, attack: 0.012, fade: 0.12 },
      { from: 220, to: 208, volume: 0.11, attack: 0.02, fade: 0.14 },
      { from: 311, to: 294, volume: 0.05, attack: 0.03, fade: 0.14 },
    ],
    air: [{ from: 900, to: 500, volume: 0.06, attack: 0.015, fade: 0.05 }],
  },
};

/** Siempre el mismo ruido: así el fichero no cambia si no cambia el sonido. */
function noiseSource(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 31 - 1;
  };
}

const envelope = (time, { attack, fade }) =>
  // Medio coseno al subir: una rampa recta chasquea.
  (time < attack ? 0.5 - 0.5 * Math.cos((Math.PI * time) / attack) : 1) * Math.exp(-time / fade);

const glide = (time, { from, to, fade }) => to + (from - to) * Math.exp(-time / fade);

function addTone(samples, tone) {
  let phase = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const time = index / RATE;
    phase += (2 * Math.PI * glide(time, tone)) / RATE;
    samples[index] += tone.volume * envelope(time, tone) * Math.sin(phase);
  }
}

/** Filtro paso banda de dos polos, el de variables de estado. */
function addAir(samples, air, seed) {
  const noise = noiseSource(seed);
  let low = 0;
  let band = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const time = index / RATE;
    const tuning = 2 * Math.sin((Math.PI * glide(time, air)) / RATE);
    low += tuning * band;
    band += tuning * (noise() - low - 1.1 * band);
    samples[index] += air.volume * envelope(time, air) * band;
  }
}

/** Ecos muy juntos y cada vez más apagados: se oyen como espacio, no como repeticiones. */
function addTail(samples, amount, delays) {
  if (amount === 0) return samples;
  const wet = new Float64Array(samples.length);
  for (const milliseconds of delays) {
    const delay = Math.round((milliseconds / 1000) * RATE);
    const line = new Float64Array(samples.length);
    let soft = 0;
    for (let index = delay; index < samples.length; index += 1) {
      soft += 0.22 * (samples[index - delay] + 0.62 * line[index - delay] - soft);
      line[index] = soft;
      wet[index] += soft / delays.length;
    }
  }
  return samples.map((sample, index) => sample + amount * wet[index]);
}

/** Un lado. Cambian el ruido y los ecos, y por eso suena ancho. */
function render({ seconds, tail, tones, air }, side) {
  const samples = new Float64Array(Math.ceil(seconds * RATE));
  for (const tone of tones) addTone(samples, tone);
  for (const [index, item] of air.entries()) addAir(samples, item, 1 + index * 2 + side);
  const delays = side === 0 ? [11.3, 17.9, 23.7, 31.1] : [12.7, 16.1, 25.3, 29.9];
  const mixed = addTail(samples, tail, delays);
  // El final se lleva a cero para que no se corte.
  const end = Math.min(mixed.length, Math.round(0.02 * RATE));
  return mixed.map((sample, index) => sample * Math.min(1, (mixed.length - 1 - index) / end));
}

/** WAV de 16 bits en estéreo. */
function wav(left, right) {
  const data = Buffer.alloc(44 + left.length * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(left.length * 4, 40);
  const write = (sample, at) =>
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), at);
  for (let index = 0; index < left.length; index += 1) {
    write(left[index], 44 + index * 4);
    write(right[index], 46 + index * 4);
  }
  return data;
}

mkdirSync(OUT, { recursive: true });
for (const [name, sound] of Object.entries(SOUNDS)) {
  const file = wav(render(sound, 0), render(sound, 1));
  writeFileSync(join(OUT, `${name}.wav`), file);
  console.log(`${name}.wav: ${file.length} bytes`);
}
