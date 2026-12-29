import { describe, expect, test } from "vitest";
import { DCSExplorer } from "../src/DCSExplorer.js";
import type { DcsExplorerErrorCode, PlayStep, Rom, TrackStep } from "../src/DCSExplorer.js";
import {
  balance,
  end,
  endLoop,
  LONG_SOUND,
  loop,
  lowerLevel,
  makeRom,
  play,
  program,
  setLevel,
  SHORT_SOUND,
  startDeferred,
  startTrack,
  waitForever,
} from "./helpers/madeUpRom.js";

const LONG = 0;
const SHORT = 1;
const FREE_START = 0x7f000;
const FILE_SIZE = 0x80000;

const twoSounds = program(
  setLevel(90),
  play(LONG_SOUND),
  play(SHORT_SOUND, { after: 120 }),
  end({ after: 50 }),
);
const music = program(play(SHORT_SOUND, { repeats: 0 }), waitForever());
const deferred = [2, 0, 0, 1];

/** A game with unused space at the end of the first file. */
function makeFiles(tracks: readonly number[][], freeSize = FILE_SIZE - FREE_START) {
  const { first, second } = makeRom(tracks);
  first.fill(0xff, FILE_SIZE - freeSize);
  return [balance(first), second];
}

const load = (...tracks: number[][]) => DCSExplorer.load(makeFiles(tracks));

function reload(rom: Rom, files: readonly Uint8Array[]): Rom {
  const changed = rom.changedFiles;
  return DCSExplorer.load(
    files.map((file, i) => changed.find(({ inputIndex }) => inputIndex === i)?.bytes ?? file),
  );
}

const errorCode = (action: () => unknown): DcsExplorerErrorCode | undefined => {
  try {
    action();
  } catch (error) {
    return (error as { code: DcsExplorerErrorCode }).code;
  }
  return undefined;
};

const extraSteps = (count: number): TrackStep[] =>
  Array.from({ length: count }, () => ({ frame: 0, type: "set-level", channel: 0, level: 80 }));

describe("the steps of a track", () => {
  test("have times from the start of the track", () => {
    expect(load(twoSounds, music).tracks.steps(0)).toEqual([
      { frame: 0, type: "set-level", channel: 0, level: 90 },
      { frame: 0, type: "play", sound: LONG, channel: 0, repeats: 1 },
      { frame: 120, type: "play", sound: SHORT, channel: 0, repeats: 1 },
      { frame: 170, type: "end" },
    ]);
    expect(load(twoSounds, music).tracks.steps(1)).toEqual([
      { frame: 0, type: "play", sound: SHORT, channel: 0, repeats: 0 },
      { frame: 0, type: "wait-forever" },
    ]);
  });

  test("give the same track back, whatever it does", () => {
    const everything = program(
      loop(3),
      play(LONG_SOUND, { channel: 7 }),
      lowerLevel(5),
      [0, 9, 8, 1, 0xf0],
      [0, 0, 0x0a, 1, 60, 1, 0],
      [0, 0, 0x0b, 1, 5, 0, 1],
      [0, 0, 0x0c, 1, 5, 0, 0],
      [0, 3, 4, 200],
      startDeferred(),
      startTrack(1),
      [0, 0, 0x10, 1, 2],
      [0, 0, 2, 7],
      endLoop({ after: 0xfffe }),
      end(),
    );
    const { tracks, ...rest } = load(everything, music);
    const steps = tracks.steps(0)!;
    expect(steps.map(({ type }) => type)).toEqual([
      "loop-start",
      "play",
      "lower-level",
      "raise-level",
      "set-level",
      "raise-level",
      "lower-level",
      "signal",
      "start-deferred",
      "start-track",
      "other",
      "stop",
      "loop-end",
      "end",
    ]);
    expect(steps[3]).toEqual({ frame: 9, type: "raise-level", channel: 1, level: -16 });
    expect(steps[4]).toEqual({ frame: 9, type: "set-level", channel: 1, level: 60, fade: 256 });
    tracks.edit(0, steps);
    expect(tracks.get(0)?.isEdited).toBe(false);
    expect(rest.changedFiles ?? []).toEqual([]);
  });

  test("are null for a track that has none", () => {
    const { tracks } = load(deferred, music);
    expect(tracks.steps(0)).toBeNull();
    expect(tracks.steps(9)).toBeNull();
    expect(errorCode(() => tracks.edit(0, [{ frame: 0, type: "end" }]))).toBe("invalid-track");
    expect(errorCode(() => tracks.edit(9, [{ frame: 0, type: "end" }]))).toBe("invalid-track");
  });
});

describe("a changed track", () => {
  const files = makeFiles([twoSounds, music]);

  function change(rom: Rom) {
    const steps = rom.tracks.steps(0)!;
    steps[2].frame += 26;
    (steps[2] as PlayStep).sound = LONG;
    steps[3].frame = 400;
    return steps;
  }

  test("is in the saved file, with the right checksum, and nothing else has changed", () => {
    const rom = DCSExplorer.load(files);
    const steps = change(rom);
    rom.tracks.edit(0, steps);
    expect(rom.tracks.get(0)).toMatchObject({ isEdited: true, frameCount: 400 });
    expect(rom.changedFiles.map(({ chip }) => chip)).toEqual([2]);
    const saved = reload(rom, files);
    expect(saved.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    expect(saved.tracks.steps(0)!.map(({ frame }) => frame)).toEqual([0, 0, 146, 400]);
    expect(saved.tracks.get(0)?.address).toBe(DCSExplorer.load(files).tracks.get(0)?.address);
    expect(saved.tracks.get(1)?.toText()).toBe(rom.tracks.get(1)?.toText());
  });

  test("can be tried out first", () => {
    const rom = DCSExplorer.load(files);
    const steps = change(rom);
    expect(rom.tracks.get(0, steps)?.frameCount).toBe(400);
    expect(rom.tracks.mix(0, steps)?.samples).toHaveLength(401 * 240);
    expect(rom.tracks.mix(0)?.samples).toHaveLength(171 * 240);
    expect(rom.tracks.get(0)?.frameCount).toBe(170);
    expect(rom.changedFiles).toEqual([]);
  });

  test("can be put back", () => {
    const rom = DCSExplorer.load(files);
    rom.tracks.edit(0, change(rom));
    rom.tracks.edit(1, [...extraSteps(5), ...rom.tracks.steps(1)!]);
    rom.tracks.revert(0);
    expect([...rom.tracks].map(({ isEdited }) => isEdited)).toEqual([false, true]);
    rom.tracks.revert();
    expect(rom.changedFiles).toEqual([]);
    expect(rom.tracks.toText()).toBe(DCSExplorer.load(files).tracks.toText());
  });

  test("changes what the sounds say about their tracks, but not their order", () => {
    const rom = DCSExplorer.load(files);
    expect(rom.sounds.info(SHORT)?.tracks).toEqual([0, 1]);
    rom.tracks.edit(0, change(rom));
    expect(rom.sounds.info(SHORT)?.tracks).toEqual([1]);
    expect(rom.sounds.count).toBe(2);
  });

  test("can have its steps in any order", () => {
    const rom = DCSExplorer.load(files);
    rom.tracks.edit(0, change(rom).reverse());
    expect(rom.tracks.steps(0)?.map(({ frame }) => frame)).toEqual([0, 0, 146, 400]);
    // Those with the same frame keep the order they were given in
    expect(rom.tracks.steps(0)?.[0].type).toBe("play");
  });

  test("can still start a track that doesn't exist, if it did when the ROM was loaded", () => {
    // As 000F in NBA Fastbreak
    const files = makeFiles([program(startTrack(9), end({ after: 10 })), twoSounds]);
    const rom = DCSExplorer.load(files);
    const steps = rom.tracks.steps(0)!;
    rom.tracks.edit(0, steps);
    expect(rom.tracks.get(0)?.isEdited).toBe(false);
    rom.tracks.edit(0, [steps[0], { type: "end", frame: 5 }]);
    expect(reload(rom, files).tracks.steps(0)).toEqual(rom.tracks.steps(0));
    expect(errorCode(() => rom.tracks.edit(1, steps))).toBe("invalid-track");
    rom.tracks.edit(0, [{ type: "end", frame: 5 }]);
    rom.tracks.edit(0, steps);
    expect(rom.changedFiles).toEqual([]);
  });

  test("waits forever after everything else, whatever its frame is", () => {
    const rom = DCSExplorer.load(files);
    const [sound, wait] = rom.tracks.steps(1)!;
    rom.tracks.edit(1, [wait, { ...sound, frame: 30 }]);
    expect(rom.tracks.steps(1)).toEqual([
      { ...sound, frame: 30 },
      { frame: 30, type: "wait-forever" },
    ]);
  });

  test("moves to free space when it is longer, and can be changed again after it is saved", () => {
    const rom = DCSExplorer.load(files);
    rom.tracks.edit(0, [...extraSteps(3), ...rom.tracks.steps(0)!]);
    expect(rom.tracks.get(0)?.address).toBeGreaterThanOrEqual(FREE_START);
    const saved = reload(rom, files);
    expect(saved.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    expect(saved.tracks.steps(0)).toHaveLength(7);
    saved.tracks.edit(1, [...extraSteps(3), ...saved.tracks.steps(1)!]);
    const again = DCSExplorer.load([saved.changedFiles[0].bytes, files[1]]);
    expect(again.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    expect([...again.tracks].map((track) => track.toText())).toEqual(
      [...saved.tracks].map((track) => track.toText()),
    );
  });

  test("moves when another track uses the same bytes", () => {
    const [first, second] = makeFiles([twoSounds, music]);
    const trackList = 0x5000;
    first.copyWithin(trackList + 3, trackList, trackList + 3);
    const shared = [balance(first), second];
    const rom = DCSExplorer.load(shared);
    const before = rom.tracks.get(1)!.toText();
    rom.tracks.edit(0, change(rom));
    const saved = reload(rom, shared);
    expect(saved.tracks.get(0)?.frameCount).toBe(400);
    expect(saved.tracks.get(1)?.toText()).toBe(before);
  });

  test("changes nothing when there is no room", () => {
    const small = DCSExplorer.load(makeFiles([twoSounds, music], 60));
    small.tracks.edit(0, change(small));
    const before = small.changedFiles;
    const long = [...extraSteps(10), ...small.tracks.steps(1)!];
    expect(errorCode(() => small.tracks.edit(1, long))).toBe("no-room");
    expect(small.changedFiles).toEqual(before);
    expect(small.tracks.get(1)?.isEdited).toBe(false);
  });

  test("never moves to where a sound may be", () => {
    const soundAt = FREE_START - 0x1000;
    const [first, second] = makeFiles([program(play(soundAt), end({ after: 9 })), twoSounds]);
    // Where a damaged sound ends isn't known
    first.fill(0x55, soundAt, FREE_START);
    const rom = DCSExplorer.load([balance(first), second]);
    const longer = [...extraSteps(3), ...rom.tracks.steps(1)!];
    expect(errorCode(() => rom.tracks.edit(1, longer))).toBe("no-room");
  });
});

describe("steps that can't be used", () => {
  const finish: TrackStep = { frame: 100, type: "end" };
  const sound: TrackStep = { frame: 0, type: "play", sound: 0, channel: 0, repeats: 1 };
  const cases: [string, TrackStep[]][] = [
    ["no steps", []],
    ["no end", [sound]],
    ["something after the end", [sound, finish, { ...finish, frame: 200 }]],
    ["a sound that doesn't exist", [{ ...sound, sound: 2 }, finish]],
    ["a channel that doesn't exist", [{ ...sound, channel: 8 }, finish]],
    ["too many repeats", [{ ...sound, repeats: 256 }, finish]],
    ["a time before the start", [{ ...sound, frame: -1 }, finish]],
    ["a time between two frames", [{ ...sound, frame: 0.5 }, finish]],
    ["too long a pause", [sound, { ...finish, frame: 0xffff }]],
    ["a level that is too high", [{ frame: 0, type: "set-level", channel: 0, level: 128 }, finish]],
    ["a track that doesn't exist", [{ frame: 0, type: "start-track", track: 5 }, finish]],
    ["a type that doesn't exist", [{ frame: 0, type: "sing" } as unknown as TrackStep, finish]],
    [
      "a known code as an unknown one",
      [{ frame: 0, type: "other", code: 2, operands: [0] }, finish],
    ],
    [
      "a part that repeats forever without any time",
      [{ frame: 5, type: "loop-start", passes: 0 }, { frame: 5, type: "loop-end" }, finish],
    ],
    [
      "parts that repeat too many times",
      [
        ...Array.from({ length: 3 }, (): TrackStep => ({
          frame: 0,
          type: "loop-start",
          passes: 200,
        })),
        ...Array.from({ length: 3 }, (): TrackStep => ({ frame: 0, type: "loop-end" })),
        finish,
      ],
    ],
  ];

  test.each(cases)("%s", (_, steps) => {
    const rom = load(twoSounds);
    expect(errorCode(() => rom.tracks.edit(0, steps))).toBe("invalid-track");
    expect(errorCode(() => rom.tracks.get(0, steps))).toBe("invalid-track");
    expect(rom.changedFiles).toEqual([]);
  });
});
