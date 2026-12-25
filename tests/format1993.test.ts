/** The formats of Star Trek: The Next Generation, and of Indiana Jones and Judge Dredd before it. */
import { crc32 } from "node:zlib";
import { describe, expect, test } from "vitest";
import { DCSExplorer, DcsExplorerError } from "../src/DCSExplorer.js";
import type { SignalStep, TrackStep } from "../src/DCSExplorer.js";
import type { SoundFormat } from "../src/decoding/format.js";
import {
  balance,
  end,
  LONG_SOUND,
  makeRom,
  OTHER_SOUND,
  play,
  program,
  setLevel,
} from "./helpers/madeUpRom.js";

const FRAMES = 30;
const BYTES_PER_FRAME = 500;

/** Bytes that look random but are the same every time. Any bytes are samples, except for type 1. */
function noise(length: number, seed: number): number[] {
  let value = seed;
  return Array.from({ length }, () => {
    value = (Math.imul(value, 1103515245) + 12345) & 0x7fffffff;
    return (value >> 8) & 0xff;
  });
}

const header = (...bytes: number[]) => [...bytes, ...Array<number>(16 - bytes.length).fill(0x7f)];
const noisySound = (head: number[], seed: number) => [
  0,
  FRAMES,
  ...head,
  ...noise(FRAMES * BYTES_PER_FRAME, seed),
];

function loadSound(format: SoundFormat, sound: number[]) {
  const together = program(
    setLevel(90),
    play(OTHER_SOUND, { repeats: 2 }),
    play(OTHER_SOUND, { after: 7, channel: 1 }),
    end({ after: 80 }),
  );
  const { first, second } = makeRom([together], sound, format);
  return DCSExplorer.load([first, second]);
}

const fingerprint = (samples: Int16Array) =>
  crc32(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)).toString(16);

/** With unused space at the end of the first file. */
const load = (format: SoundFormat, ...tracks: number[][]) => {
  const { first, second } = makeRom(tracks, [], format);
  first.fill(0xff, 0x7f000);
  return DCSExplorer.load([balance(first), second]);
};

const codeOf = (action: () => unknown) => {
  try {
    action();
  } catch (error) {
    if (error instanceof DcsExplorerError) return error.code;
    throw error;
  }
  return "no error";
};

/** Two bands: one with 2 bits for each of its 15 samples, and one that repeats the last of them. */
function type1Sound(): number[] {
  const twoBits = (isFirst: boolean) => (isFirst ? "01011" : "1");
  const switchCoding = "01000";
  const samples = noise(FRAMES * 30, 4).map((byte) => byte & 1);
  const frames = Array.from({ length: FRAMES }, (_, frame) => {
    const own = samples.slice(frame * 30, (frame + 1) * 30).join("");
    return twoBits(frame === 0) + own + switchCoding;
  });
  const bits = frames.join("").padEnd(FRAMES * 40, "0");
  const bytes = (bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2));
  return [0, FRAMES, ...header(0xa8, 0x68), ...bytes];
}

describe("the formats from 1993", () => {
  // The fingerprints are of what the original DCSExplorer plays for the same files
  test.each<[string, SoundFormat, number[], string]>([
    ["type 0", "1993", noisySound(header(20, 24, 0x5c, 0x5c, 0x60), 3), "c1d1a53d"],
    ["type 0 in the first games", "1993-early", noisySound(header(20, 24, 0x5c), 3), "3a062e8"],
    ["type 1", "1993", type1Sound(), "67469a0c"],
    ["pairs, first code", "1993-early", noisySound([0x92], 5), "ff53b467"],
    ["pairs, second code", "1993-early", noisySound([0xb2], 6), "c3260a2d"],
    ["pairs, third code", "1993-early", noisySound([0xce], 7), "47ad11f"],
    ["pairs, fourth code", "1993-early", noisySound([0xf2], 8), "6502f80c"],
  ])("plays %s as the original", (_, format, sound, expected) => {
    const track = loadSound(format, sound).tracks.mix(0)!;
    expect(track.samples.some((sample) => sample !== 0)).toBe(true);
    expect(fingerprint(track.samples)).toBe(expected);
  });

  test("rejects a sound with too many bands", () => {
    const rom = loadSound("1993-early", noisySound([0x93], 5));
    expect(rom.sounds.get(0)).toBeNull();
    expect(rom.sounds.info(0)?.size).toBeUndefined();
  });

  test("can't replace sounds", () => {
    for (const format of ["1993", "1993-early"] as const) {
      const rom = load(format, program(play(LONG_SOUND), end({ after: 100 })));
      const other = load("1994", program(play(LONG_SOUND), end({ after: 100 })));
      expect([rom.sounds.canEncode, other.sounds.canEncode]).toEqual([false, true]);
      const sound = other.sounds.get(0)!;
      expect(codeOf(() => rom.sounds.encode(0, sound.samples))).toBe("unsupported-format");
      expect(codeOf(() => rom.sounds.edit(0, sound as never))).toBe("unsupported-format");
      expect(rom.changedFiles).toEqual([]);
    }
  });

  test("changes tracks", () => {
    const rom = load("1993", program([0, 0, 6], [0, 0, 4, 9], play(LONG_SOUND), end({ after: 9 })));
    const steps = rom.tracks.steps(0)!;
    expect(steps.slice(0, 2)).toEqual([
      { frame: 0, type: "other", code: 6, operands: [] },
      { frame: 0, type: "signal", value: 9 },
    ]);
    rom.tracks.edit(0, [...steps.slice(0, -1), { frame: 20, type: "end" }]);
    expect(rom.tracks.get(0)?.frameCount).toBe(20);
    expect(rom.changedFiles.map(({ chip }) => chip)).toEqual([2]);
    const signal: SignalStep = { frame: 0, type: "signal", value: 1, every: 5 };
    expect(codeOf(() => rom.tracks.edit(0, [signal, ...steps]))).toBe("invalid-track");
  });

  test("has signals that repeat in the first games", () => {
    const signals = [
      [0, 0, 4, 9, 1, 2],
      [0, 3, 4, 0, 0, 0],
    ];
    const rom = load("1993-early", program(...signals, play(LONG_SOUND), end({ after: 9 })));
    const steps = rom.tracks.steps(0)!;
    expect(steps.slice(0, 2)).toEqual([
      { frame: 0, type: "signal", value: 9, every: 0x102 },
      { frame: 3, type: "signal", value: 0, every: 0 },
    ]);
    rom.tracks.edit(0, steps);
    expect(rom.changedFiles).toEqual([]);
    const added: TrackStep[] = [{ frame: 1, type: "signal", value: 7 }, ...steps];
    rom.tracks.edit(0, added);
    expect(rom.tracks.steps(0)?.[1]).toEqual({ frame: 1, type: "signal", value: 7, every: 0 });
  });

  test("doesn't have the instructions that came in 1994", () => {
    const track = program([0, 0, 0x10, 0, 0], play(LONG_SOUND), end());
    expect(load("1994", track).tracks.count).toBe(1);
    expect(codeOf(() => load("1993", track))).toBe("damaged");
  });
});
