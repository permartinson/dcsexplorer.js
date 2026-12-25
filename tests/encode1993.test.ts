/** New sounds in the formats from 1993. What the games play was checked in an emulator. */
import { describe, expect, test } from "vitest";
import { DCSExplorer } from "../src/DCSExplorer.js";
import type { SoundFormat } from "../src/decoding/format.js";
import { encodeSound } from "../src/encoding/encodeSound.js";
import type { EncodingSettings } from "../src/encoding/encodeSound.js";
import { end, LONG_SOUND, makeRom, OTHER_SOUND, play, program } from "./helpers/madeUpRom.js";
import { makeSamples } from "./helpers/makeSamples.js";
import { signalToNoise } from "./helpers/quality.js";

const FRAME = 240;
const FRAMES = 60;
const LEVEL = 100;
const OTHER = 1;
const HEADER = { start: 2, end: 18 };

interface Kind {
  readonly format: SoundFormat;
  readonly startsAtOdd: boolean;
}

const kinds: [string, Kind][] = [
  ["Star Trek: The Next Generation", { format: "1993", startsAtOdd: false }],
  ["the first games", { format: "1993-early", startsAtOdd: false }],
  ["the first games at an odd address", { format: "1993-early", startsAtOdd: true }],
];

const samples = makeSamples(FRAMES * FRAME, 2);
const encode = (kind: Kind, maxSize: number, settings: EncodingSettings = {}, input = samples) =>
  encodeSound({ samples: input, level: LEVEL, maxSize, settings, ...kind });

describe.each(kinds)("a new sound in %s", (_, kind) => {
  test("fills the room there is, and is better with more", () => {
    const [small, large] = [1000, 3000].map((size) => encode(kind, size, { highCut: 15625 })!);
    expect(small.bytes.length).toBeLessThanOrEqual(1000);
    expect(small.bytes.length).toBeGreaterThan(900);
    expect(large.bytes.length).toBeLessThanOrEqual(3000);
    const quality = signalToNoise(samples, small.samples);
    expect(quality).toBeGreaterThan(3);
    expect(signalToNoise(samples, large.samples)).toBeGreaterThan(quality + 3);
  });

  test("follows the settings", () => {
    const even = encode(kind, 1500)!.samples;
    const uneven = encode(kind, 1500, { sections: [{ start: 0, end: 0.2, quality: 12 }] })!.samples;
    const part = { end: 0.2 * 31250 };
    expect(signalToNoise(samples, uneven, part)).toBeGreaterThan(
      signalToNoise(samples, even, part) + 2,
    );
    expect(encode(kind, 1000)!.highCut).toBeLessThan(encode(kind, 3000)!.highCut);
  });

  test("can be silent, very loud and very small", () => {
    const silence = encode(kind, 100, {}, new Int16Array(FRAMES * FRAME))!;
    expect(silence.samples.every((sample) => sample === 0)).toBe(true);
    const loud = samples.map((_, i) => 30000 * Math.sin(i * 0.02));
    const { samples: result } = encode(kind, 2000, {}, loud)!;
    expect(loud.every((sample, i) => Math.abs(sample - result[i]) < 32768)).toBe(true);
    expect(encode(kind, 3)).toBeUndefined();
  });
});

describe("the way a new sound is stored", () => {
  test("ends the header as the games do, since the first ones don't know other endings", () => {
    for (const [, kind] of kinds.slice(0, 2)) {
      const header = [...encode(kind, 1500)!.bytes.slice(HEADER.start, HEADER.end)];
      const last = header.filter((byte) => (byte & 0x7f) === 0x7f);
      expect(last.length).toBeGreaterThan(0);
      expect(new Set(last)).toEqual(new Set([0xff]));
    }
  });

  test("has packed frames that start at an even address", () => {
    const isPairs = (kind: Kind) => (encode(kind, 1500)!.bytes[HEADER.start] & 0x80) !== 0;
    expect(isPairs(kinds[1][1])).toBe(false);
    expect(isPairs(kinds[2][1])).toBe(true);
  });

  test("is used by the ROM", () => {
    for (const [, { format, startsAtOdd }] of kinds) {
      const place = OTHER_SOUND + (startsAtOdd ? 1 : 0);
      const old = encode({ format, startsAtOdd }, 3001, {}, makeSamples(FRAMES * FRAME))!.bytes;
      const track = program(play(LONG_SOUND), play(place, { after: 100 }), end({ after: 60 }));
      const { first, second } = makeRom([track], startsAtOdd ? [0, ...old] : old, format);
      const rom = DCSExplorer.load([first, second]);
      const sound = rom.sounds.encode(OTHER, samples);
      expect(signalToNoise(samples, sound.samples)).toBeGreaterThan(8);
      rom.sounds.edit(OTHER, sound);
      const [{ bytes, chip }] = rom.changedFiles;
      expect(chip).toBe(3);
      const saved = DCSExplorer.load([first, bytes]);
      expect(saved.sounds.get(OTHER)?.samples).toEqual(sound.samples);
      expect(saved.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    }
  });
});
