import { describe, expect, test } from "vitest";
import { DCSExplorer } from "../src/DCSExplorer.js";
import type { DcsExplorerErrorCode, EncodeOptions } from "../src/DCSExplorer.js";
import { encodeSound } from "../src/encoding/encodeSound.js";
import { toFrequencies } from "../src/encoding/frequencies.js";
import { end, LONG_SOUND, makeRom, OTHER_SOUND, play, program } from "./helpers/madeUpRom.js";
import { signalToNoise } from "./helpers/quality.js";

const SAMPLE_RATE = 31250;
const FRAME = 240;
const FRAMES = 100;
const LEVEL = 100;
const SILENT = 0;
const OTHER = 1;

/** A few tones that change slowly, and some noise that is the same every time. */
function makeSamples(length: number, seed = 1): Int16Array {
  let random = seed;
  return Int16Array.from({ length }, (_, i) => {
    const time = i / SAMPLE_RATE;
    random = (random * 16807) % 2147483647;
    const tones = [220, 660, 1500, 3100, 9000].map(
      (frequency, n) => Math.sin(2 * Math.PI * frequency * seed * time) / (n + 1),
    );
    const noise = random / 2147483647 - 0.5;
    const loudness = 2500 * (1 + 0.5 * Math.sin(12 * time));
    return loudness * (tones.reduce((sum, value) => sum + value, 0) + noise);
  });
}

const originalSamples = makeSamples(FRAMES * FRAME);
const original = encodeSound({
  samples: originalSamples,
  level: LEVEL,
  maxSize: 3001,
  settings: {},
})!;

function loadRom() {
  const track = program(play(LONG_SOUND), play(OTHER_SOUND, { after: 100 }), end({ after: 100 }));
  const { first, second } = makeRom([track], original.bytes);
  return DCSExplorer.load([first, second]);
}

const errorCode = (action: () => unknown): DcsExplorerErrorCode | undefined => {
  try {
    action();
  } catch (error) {
    return (error as { code: DcsExplorerErrorCode }).code;
  }
  return undefined;
};

describe("a new sound", () => {
  const samples = makeSamples(FRAMES * FRAME, 2);

  test("fills the room there is, and sounds like the samples", () => {
    const rom = loadRom();
    const { room } = rom.sounds.info(OTHER)!;
    expect(room).toBe(original.bytes.length - 2);
    const sound = rom.sounds.encode(OTHER, samples);
    expect(sound.size).toBeLessThanOrEqual(room!);
    expect(sound.size).toBeGreaterThan(room! * 0.98);
    expect(sound.samples).toHaveLength((FRAMES + 1) * FRAME);
    expect(signalToNoise(samples, sound.samples)).toBeGreaterThan(8);
    expect(sound.level).toBe(LEVEL);
    expect(rom.changedFiles).toEqual([]);
  });

  test("is better with more bytes, and never takes more than it is allowed to", () => {
    const { sounds } = loadRom();
    const qualities = [1000, 2000, 2900].map((maxSize) => {
      const sound = sounds.encode(OTHER, samples, { maxSize, highCut: 15625 });
      expect(sound.size).toBeLessThanOrEqual(maxSize);
      return signalToNoise(samples, sound.samples);
    });
    expect(qualities).toEqual([...qualities].sort((a, b) => a - b));
    expect(sounds.encode(OTHER, samples, { maxSize: 1e6 }).size).toBeLessThan(3000);
  });

  test("has less treble in less space, unless the options say something else", () => {
    const { sounds } = loadRom();
    const highCut = (options: EncodeOptions) => sounds.encode(OTHER, samples, options).highCut;
    expect(highCut({ maxSize: 1500 })).toBeLessThan(highCut({}));
    expect(highCut({ highCut: 4000 })).toBe(4000);
  });

  test("can have better quality in a part of it", () => {
    const { sounds } = loadRom();
    const start = 0.2;
    const part = { start: start * SAMPLE_RATE, end: 0.4 * SAMPLE_RATE };
    const rest = { start: 0.5 * SAMPLE_RATE };
    const even = sounds.encode(OTHER, samples, { highCut: 15625 }).samples;
    const uneven = sounds.encode(OTHER, samples, {
      highCut: 15625,
      sections: [{ start, end: 0.4, quality: 6 }],
    }).samples;
    expect(signalToNoise(samples, uneven, part)).toBeGreaterThan(
      signalToNoise(samples, even, part) + 2,
    );
    expect(signalToNoise(samples, uneven, rest)).toBeLessThan(signalToNoise(samples, even, rest));
  });

  test("can have better quality in some of the bands", () => {
    const { sounds } = loadRom();
    const lowBand = (sound: ArrayLike<number>) =>
      toFrequencies(sound, LEVEL).flatMap((frame) => [...frame.slice(1, 8)]);
    const wanted = lowBand(samples);
    const even = sounds.encode(OTHER, samples);
    const uneven = sounds.encode(OTHER, samples, { bandQuality: [12] });
    expect(signalToNoise(wanted, lowBand(uneven.samples))).toBeGreaterThan(
      signalToNoise(wanted, lowBand(even.samples)) + 4,
    );
    expect(uneven.size).toBeLessThanOrEqual(3001);
  });

  test("doesn't grow when it is exported and imported again", () => {
    const { sounds } = loadRom();
    const exported = sounds.get(OTHER)!.samples;
    expect(sounds.encode(OTHER, exported).samples).toHaveLength(exported.length);
  });

  test("doesn't jump between the highest and the lowest value when it is very loud", () => {
    const { sounds } = loadRom();
    const loud = Int16Array.from(samples, (sample) =>
      Math.max(-32768, Math.min(32767, sample * 6)),
    );
    const { samples: result } = sounds.encode(OTHER, loud);
    const jumps = loud.filter((sample, i) => Math.abs(sample - result[i]) > 32768);
    expect(jumps).toHaveLength(0);
  });

  test("can be silent", () => {
    const sound = loadRom().sounds.encode(OTHER, new Int16Array(FRAME));
    expect(sound.size).toBe(18);
    expect(sound.samples.every((sample) => sample === 0)).toBe(true);
  });

  test("isn't made when there is no room, or from things that aren't right", () => {
    const { sounds } = loadRom();
    const encode = (options: EncodeOptions, index = OTHER) =>
      errorCode(() => sounds.encode(index, samples, options));
    expect(encode({ maxSize: 17 })).toBe("no-room");
    expect(encode({}, SILENT)).toBe("no-room");
    expect(encode({}, 7)).toBe("damaged");
    expect(encode({ highCut: 0 })).toBe("invalid-sound");
    expect(encode({ highCut: NaN })).toBe("invalid-sound");
    expect(encode({ bandQuality: [NaN] })).toBe("invalid-sound");
    expect(encode({ sections: [{ start: 2, end: 1, quality: 3 }] })).toBe("invalid-sound");
    expect(errorCode(() => sounds.encode(OTHER, new Int16Array(0)))).toBe("invalid-sound");
  });
});

describe("replacing a sound", () => {
  const samples = makeSamples(60 * FRAME, 3);

  test("changes that sound, and keeps the checksum", () => {
    const rom = loadRom();
    const sound = rom.sounds.encode(OTHER, samples, { maxSize: 1200 });
    rom.sounds.edit(OTHER, sound);
    expect(rom.sounds.get(OTHER)?.samples).toEqual(sound.samples);
    expect(rom.sounds.info(OTHER)).toMatchObject({
      isEdited: true,
      size: sound.size,
      room: original.bytes.length - 2,
      frameCount: 60,
    });
    expect(rom.sounds.info(SILENT)?.isEdited).toBe(false);
    expect(rom.changedFiles.map(({ chip, inputIndex }) => [chip, inputIndex])).toEqual([[3, 1]]);

    const { first } = makeRom(
      [program(play(LONG_SOUND), play(OTHER_SOUND, { after: 100 }), end({ after: 100 }))],
      original.bytes,
    );
    const saved = DCSExplorer.load([first, rom.changedFiles[0].bytes]);
    expect(saved.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    expect(saved.sounds.get(OTHER)?.samples).toEqual(sound.samples);
  });

  test("shows the new length in the tracks", () => {
    const { sounds, tracks } = loadRom();
    sounds.edit(OTHER, sounds.encode(OTHER, samples));
    expect(tracks.get(0)?.sounds[1].frameCount).toBe(60);
    sounds.revert(OTHER);
    expect(tracks.get(0)?.sounds[1].frameCount).toBe(FRAMES);
  });

  test("can be done again, and undone", () => {
    const rom = loadRom();
    const { sounds } = rom;
    const before = sounds.get(OTHER);
    sounds.edit(OTHER, sounds.encode(OTHER, samples, { maxSize: 900 }));
    const second = sounds.encode(OTHER, makeSamples(FRAMES * FRAME, 4));
    sounds.edit(OTHER, second);
    expect(sounds.get(OTHER)?.samples).toEqual(second.samples);
    sounds.revert(OTHER);
    expect(sounds.get(OTHER)).toEqual(before);
    expect(sounds.info(OTHER)?.isEdited).toBe(false);
    expect(rom.changedFiles).toEqual([]);

    sounds.edit(OTHER, second);
    sounds.revert();
    expect(sounds.get(OTHER)).toEqual(before);
    sounds.revert(SILENT);
    expect(rom.changedFiles).toEqual([]);
  });

  test("changes nothing if it doesn't fit", () => {
    const rom = loadRom();
    const sound = rom.sounds.encode(OTHER, samples);
    expect(errorCode(() => rom.sounds.edit(SILENT, sound))).toBe("no-room");
    expect(rom.changedFiles).toEqual([]);
  });
});
