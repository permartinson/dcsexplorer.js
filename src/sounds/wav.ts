const RIFF_HEADER_SIZE = 12;
const CHUNK_HEADER_SIZE = 8;
const BYTES_PER_SAMPLE = 2;
const PCM = 1;
const MIDDLE_C = 60;
const NANOSECONDS = 1_000_000_000;

export interface SampleRange {
  readonly start: number;
  readonly end: number;
}

export interface WavContent {
  readonly samples: Int16Array;
  readonly sampleRate: number;
  /** The samples that programs should repeat, from `start` up to but not including `end`. */
  readonly loop?: SampleRange;
}

/** Makes a WAV file: mono, 16 bits. */
export function writeWav({ samples, sampleRate, loop }: WavContent): Uint8Array {
  const bytesPerSecond = sampleRate * BYTES_PER_SAMPLE;
  const format = [
    ...uint16(PCM, 1),
    ...uint32(sampleRate, bytesPerSecond),
    ...uint16(BYTES_PER_SAMPLE, 8 * BYTES_PER_SAMPLE),
  ];
  const data = new Uint8Array(samples.length * BYTES_PER_SAMPLE);
  const view = new DataView(data.buffer);
  samples.forEach((sample, i) => view.setInt16(i * BYTES_PER_SAMPLE, sample, true));

  const chunks = [chunk("fmt ", format), chunk("data", data)];
  if (loop) chunks.push(chunk("smpl", loopInfo(sampleRate, loop)));
  const size = chunks.reduce((sum, { length }) => sum + length, 0);
  const riffSize = RIFF_HEADER_SIZE - CHUNK_HEADER_SIZE + size;
  return join([ascii("RIFF"), uint32(riffSize), ascii("WAVE"), ...chunks]);
}

/** The `smpl` chunk, with one loop that never ends. Its end is the last sample in the loop. */
function loopInfo(sampleRate: number, { start, end }: SampleRange): number[] {
  const samplePeriod = Math.round(NANOSECONDS / sampleRate);
  const header = uint32(0, 0, samplePeriod, MIDDLE_C, 0, 0, 0, 1, 0);
  const loop = uint32(0, 0, start, end - 1, 0, 0);
  return [...header, ...loop];
}

function chunk(name: string, content: ArrayLike<number>): Uint8Array {
  return join([ascii(name), uint32(content.length), content]);
}

const ascii = (text: string) => [...text].map((character) => character.charCodeAt(0));

const uint16 = (...values: number[]) =>
  values.flatMap((value) => [value & 0xff, (value >> 8) & 0xff]);

const uint32 = (...values: number[]) =>
  values.flatMap((value) => uint16(value & 0xffff, value >>> 16));

function join(parts: readonly ArrayLike<number>[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let position = 0;
  for (const part of parts) {
    joined.set(part, position);
    position += part.length;
  }
  return joined;
}
