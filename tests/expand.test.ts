import { describe, expect, test } from "vitest";
import { DCSExplorer, DcsExplorerError, EncodedSound } from "../src/DCSExplorer.js";
import type { Rom, TrackStep } from "../src/DCSExplorer.js";
import { encodeSound } from "../src/encoding/encodeSound.js";
import { findExpansions } from "../src/rom/expansion.js";
import { Spaces } from "../src/rom/Spaces.js";
import {
  balance,
  end,
  LONG_SOUND,
  makeRom,
  OTHER_SOUND,
  play,
  program,
  SHORT_SOUND,
} from "./helpers/madeUpRom.js";
import { makeSamples } from "./helpers/makeSamples.js";

const KB = 1024;
const LONG = 0;
const SHORT = 1;
const FILE_SIZE = 512 * KB;
const FREE_SIZE = 100;
/** The first free bytes are left alone, and two more keep the checksum of the file. */
const FREE_START = FILE_SIZE - FREE_SIZE + 16 + 2;

const tracks = [
  program(play(LONG_SOUND), play(SHORT_SOUND, { after: 120 }), end({ after: 50 })),
  program(play(SHORT_SOUND, { repeats: 2 }), end({ after: 120 })),
];

/** A game with a little unused space at the end of the first file, and none in the second. */
function makeFiles(freeSize = FREE_SIZE): Uint8Array[] {
  const { first, second } = makeRom(tracks);
  first.fill(0xff, FILE_SIZE - freeSize);
  return [balance(first), second];
}

const files = makeFiles();
const load = () => DCSExplorer.load(files);

/** The game as it is after the changes have been saved, also with the ROMs that were added. */
function save(rom: Rom, input: readonly Uint8Array[] = files): Uint8Array[] {
  const saved = [...input];
  for (const { inputIndex, bytes } of rom.changedFiles) saved[inputIndex ?? saved.length] = bytes;
  return saved;
}
const reload = (rom: Rom, input?: readonly Uint8Array[]) => DCSExplorer.load(save(rom, input));

/** A silent sound with some extra bytes. */
function silence(size: number, frameCount = 10): EncodedSound {
  const bytes = new Uint8Array(size).fill(0x7f);
  bytes.set([0, frameCount]);
  return new EncodedSound({
    bytes,
    samples: new Int16Array(),
    address: 0,
    level: 100,
    highCut: 0,
  });
}

const sizes = (rom: Rom) => rom.files.map(({ chip, size }) => [chip, size / KB]);
const areValid = (rom: Rom) => rom.files.every(({ checksum }) => checksum.isValid);
const changedChips = (rom: Rom) => rom.changedFiles.map(({ chip }) => chip);
const frameCounts = (rom: Rom) =>
  [...rom.tracks].map(({ sounds }) => sounds.map(({ frameCount }) => frameCount));

/** What the game plays, and the names of its sounds. */
const contents = (rom: Rom) => [
  rom.tracks.toText(),
  ...[...rom.sounds].map((sound) => [sound?.address, sound?.samples]),
];

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof DcsExplorerError) return error.code;
    throw error;
  }
  return "no error";
}

describe("a sound that is larger than the old one", () => {
  test("moves to free space, and keeps its address as a name", () => {
    const rom = load();
    expect(rom.sounds.info(SHORT)).toMatchObject({ room: 16, largestRoom: 78 });
    rom.sounds.edit(SHORT, silence(40));
    expect(rom.sounds.info(SHORT)).toMatchObject({
      address: SHORT_SOUND,
      file: 0,
      offset: FREE_START,
      frameCount: 10,
      room: 16,
      largestRoom: 78,
    });
    expect(rom.sounds.get(SHORT)?.samples).toHaveLength(11 * 240);
    expect(rom.sounds.info(LONG)?.largestRoom).toBe(78 - 42);
    expect(frameCounts(rom)).toEqual([[100, 10], [20]]);
    expect(rom.tracks.mix(1)?.samples).toHaveLength(121 * 240);
    expect(changedChips(rom)).toEqual([2]);

    const saved = reload(rom);
    expect(areValid(saved)).toBe(true);
    // The moved sound now has a lower address than the other one
    expect(frameCounts(saved)).toEqual(frameCounts(rom));
    expect(saved.sounds.info(0)).toMatchObject({ address: FREE_START, frameCount: 10 });
  });

  test("is only made when it is asked for", () => {
    const { sounds } = DCSExplorer.load(makeFiles(20 * KB));
    const samples = makeSamples(50 * 240);
    expect(codeOf(() => sounds.encode(SHORT, samples))).toBe("no-room");
    const sound = sounds.encode(SHORT, samples, { maxSize: 3000 });
    expect(sound.size).toBeGreaterThan(2500);
    expect(sound.size).toBeLessThanOrEqual(3000);
    sounds.edit(SHORT, sound);
    expect(sounds.get(SHORT)?.samples).toEqual(sound.samples);
  });

  test("leaves its old place to other sounds", () => {
    const track = program(
      play(LONG_SOUND),
      play(SHORT_SOUND, { after: 100 }),
      play(OTHER_SOUND, { after: 100 }),
      end({ after: 50 }),
    );
    const large = encodeSound({
      samples: makeSamples(100 * 240),
      level: 100,
      maxSize: 3000,
      settings: {},
      format: "1994",
    })!;
    const { first, second } = makeRom([track], large.bytes);
    first.fill(0xff, FILE_SIZE - large.bytes.length - 100);
    const rom = DCSExplorer.load([balance(first), second]);
    const other = 2;
    const { room = 0 } = rom.sounds.info(other)!;
    rom.sounds.edit(other, silence(room + 60));
    expect(rom.sounds.info(SHORT)?.largestRoom).toBe(room);
    rom.sounds.edit(SHORT, silence(room, 9));
    expect(rom.sounds.info(SHORT)).toMatchObject({ file: 1, offset: 0x1000 });
    expect(rom.sounds.info(LONG)?.frameCount).toBe(100);
    // The short one has to move again
    rom.sounds.revert(other);
    expect(rom.sounds.info(other)).toMatchObject({ file: 1, offset: 0x1000, isEdited: false });
    expect(rom.sounds.info(SHORT)).toMatchObject({ file: 0, frameCount: 9 });
    expect(areValid(rom)).toBe(true);
    rom.sounds.revert();
    expect(rom.changedFiles).toEqual([]);
  });

  test("changes nothing if there isn't room", () => {
    const rom = load();
    rom.sounds.edit(SHORT, silence(40));
    const before = rom.changedFiles;
    expect(codeOf(() => rom.sounds.edit(LONG, silence(37)))).toBe("no-room");
    expect(codeOf(() => rom.sounds.edit(SHORT, silence(79)))).toBe("no-room");
    expect(rom.changedFiles).toEqual(before);
    expect(codeOf(() => rom.sounds.edit(LONG, silence(36)))).toBe("no error");
    expect(areValid(reload(rom))).toBe(true);
  });

  test("goes back to its old place when it gets smaller again", () => {
    const rom = load();
    rom.sounds.edit(SHORT, silence(40));
    rom.sounds.edit(SHORT, silence(16));
    expect(rom.sounds.info(SHORT)).toMatchObject({ file: 1, offset: SHORT_SOUND & 0xfffff });
    expect(changedChips(rom)).toEqual([3]);
  });

  test("can be used together with changed tracks", () => {
    const rom = load();
    rom.sounds.edit(SHORT, silence(40));
    const [step, ...rest] = rom.tracks.steps(1)!;
    const level: TrackStep = { frame: 0, type: "set-level", channel: 0, level: 80 };
    rom.tracks.edit(1, [level, step, { ...step, frame: 60 }, ...rest]);
    expect(rom.tracks.steps(1)?.[1]).toMatchObject({ type: "play", sound: SHORT });
    const saved = reload(rom);
    expect(areValid(saved)).toBe(true);
    expect(frameCounts(saved)).toEqual([
      [100, 10],
      [20, 20],
    ]);
    rom.tracks.revert();
    expect(frameCounts(rom)).toEqual([[100, 10], [20]]);
    rom.sounds.revert();
    expect(rom.changedFiles).toEqual([]);
  });
});

describe("the start of a moved sound", () => {
  const place = (start: number, oldAddress: number) =>
    new Spaces([{ file: 0, start, end: 0x3000 }]).take({ size: 100, oldAddress })?.offset;

  test("isn't divided between two pages", () => {
    expect(place(0x1fee, 0)).toBe(0x1fee);
    expect(place(0x1ff0, 0)).toBe(0x2000);
    expect(place(0x1ffe, 0)).toBe(0x2000);
    expect(place(0x1ff4, 1)).toBe(0x2001);
    expect(new Spaces([{ file: 0, start: 0x1ffa, end: 0x2100 }]).largest(0)).toBe(0x100);
  });

  test("is even or odd as before", () => {
    expect([place(0x1001, 0), place(0x1001, 1), place(0x1000, 1)]).toEqual([
      0x1002, 0x1001, 0x1001,
    ]);
  });
});

describe("larger and more sound ROMs", () => {
  test("tells which sizes there are, and which of them games had", () => {
    const [half, full] = [512 * KB, 1024 * KB];
    expect(load().expansions).toEqual([
      { chip: 2, size: half, sizes: [full], factorySizes: [] },
      { chip: 3, size: half, sizes: [full], factorySizes: [] },
      { chip: 4, size: 0, sizes: [half, full], factorySizes: [half] },
    ]);
    const board = (chipShift: number, ...fileSizes: number[]) => {
      const entries = fileSizes.map((size) => ({ size, checksum: 0 }));
      const rest = { offset: 0, trackListPointer: 0, trackCount: 0, format: "1994" as const };
      return findExpansions({ chipShift, entries, ...rest });
    };
    expect(board(20, ...Array<number>(8).fill(half)).map(({ size }) => size)).not.toContain(0);
    // The later boards have fewer places for larger ROMs
    expect(board(21, half, full, full, full)).toEqual([
      { chip: 2, size: half, sizes: [full], factorySizes: [full] },
      { chip: 6, size: 0, sizes: [half, full], factorySizes: [half, full] },
    ]);
    expect(board(21, ...Array<number>(6).fill(full))).toEqual([]);
  });

  test.each([
    [2, 1024],
    [3, 1024],
    [4, 512],
    [4, 1024],
  ])("chip %i with %i kB leaves everything as it was, also in the saved files", (chip, size) => {
    const rom = load();
    const before = contents(rom);
    rom.expand(chip, size * KB);
    expect(sizes(rom)).toContainEqual([chip, size]);
    expect(rom.size).toBe(rom.files.reduce((sum, file) => sum + file.size, 0));
    expect(contents(rom)).toEqual(before);
    expect(areValid(rom)).toBe(true);
    // The first file has the list of all files
    expect(changedChips(rom)).toEqual([...new Set([2, chip])]);

    const saved = reload(rom);
    expect(sizes(saved)).toEqual(sizes(rom));
    expect(areValid(saved)).toBe(true);
    expect(contents(saved)).toEqual(before);
    expect(saved.expansions).toEqual(rom.expansions);
  });

  test("a new ROM has a name, and is found by it if it is damaged", () => {
    const rom = load();
    rom.expand(4, 512 * KB);
    expect(rom.files[2].inputIndex).toBeUndefined();
    const saved = save(rom);
    expect(new TextDecoder().decode(saved[2].subarray(0, 14))).toBe("U4 dcsexplorer");
    saved[2][0x10000] ^= 1;
    expect(DCSExplorer.load(saved).files[2].checksum.isValid).toBe(false);
  });

  test("ROMs can be added until all places are used", () => {
    const rom = load();
    for (let chip = 4; chip <= 9; chip++) rom.expand(chip, 512 * KB);
    expect(rom.expansions.every(({ size }) => size > 0)).toBe(true);
    expect(codeOf(() => rom.expand(10, 512 * KB))).toBe("invalid-size");
    expect(reload(rom).files).toHaveLength(8);
    expect(areValid(reload(rom))).toBe(true);
  });

  test("gives room for sounds and tracks, and keeps the changes from before", () => {
    const rom = load();
    rom.sounds.edit(SHORT, silence(40));
    const before = contents(rom);
    rom.expand(4, 512 * KB);
    expect(contents(rom)).toEqual(before);
    expect(rom.sounds.info(LONG)?.largestRoom).toBe(512 * KB - 16 - 2 - 2 - 2);
    rom.sounds.edit(LONG, silence(200_000, 77));
    expect(rom.sounds.info(LONG)).toMatchObject({ file: 2, frameCount: 77 });

    const steps = rom.tracks.steps(1)!;
    const extra = Array.from({ length: 30 }, (): TrackStep => {
      return { frame: 0, type: "set-level", channel: 0, level: 80 };
    });
    rom.tracks.edit(1, [...extra, ...steps]);
    expect(changedChips(rom)).toEqual([2, 4]);
    const saved = reload(rom);
    expect(areValid(saved)).toBe(true);
    expect(saved.tracks.steps(1)).toHaveLength(extra.length + steps.length);
    expect(frameCounts(saved)).toEqual([[77, 10], [20]]);
    // The larger file is used before one that would otherwise be as it was
    rom.expand(2, 1024 * KB);
    expect(rom.sounds.info(LONG)?.file).toBe(0);
    expect(areValid(reload(rom))).toBe(true);
  });

  test("a saved game can be made even larger", () => {
    const first = load();
    first.expand(4, 512 * KB);
    const saved = save(first);
    const second = DCSExplorer.load(saved);
    second.expand(4, 1024 * KB);
    second.expand(5, 512 * KB);
    const again = reload(second, saved);
    expect(sizes(again)).toEqual([
      [2, 512],
      [3, 512],
      [4, 1024],
      [5, 512],
    ]);
    expect(areValid(again)).toBe(true);
    expect(contents(again)).toEqual(contents(load()));
  });

  test("revert() puts back everything, also when it was changed before and after", () => {
    const rom = load();
    const before = contents(rom);
    rom.sounds.edit(SHORT, silence(40));
    rom.expand(4, 512 * KB);
    rom.expand(2, 1024 * KB);
    rom.sounds.edit(LONG, silence(5000));
    rom.tracks.edit(0, rom.tracks.steps(0)!.slice(1));
    rom.updateChecksums();
    rom.revert();
    expect(rom.changedFiles).toEqual([]);
    expect(rom.files).toEqual(load().files);
    expect(rom.expansions).toEqual(load().expansions);
    expect(contents(rom)).toEqual(before);
    rom.expand(4, 512 * KB);
    expect(areValid(reload(rom))).toBe(true);
  });

  test("throws and changes nothing if it can't be done", () => {
    const rom = load();
    expect(codeOf(() => rom.expand(3, 512 * KB))).toBe("invalid-size");
    expect(codeOf(() => rom.expand(4, 256 * KB))).toBe("invalid-size");
    expect(codeOf(() => rom.expand(5, 512 * KB))).toBe("invalid-size");
    const { first, second } = makeRom(tracks);
    const full = DCSExplorer.load([first, second]);
    expect(codeOf(() => full.expand(4, 512 * KB))).toBe("no-room");
    expect([...rom.changedFiles, ...full.changedFiles]).toEqual([]);
    // A larger first file has room for the change itself
    full.expand(2, 1024 * KB);
    full.expand(4, 512 * KB);
    expect(areValid(full)).toBe(true);
  });
});

describe("updateChecksums", () => {
  const withErrors = (...positions: [file: number, position: number][]) => {
    const damaged = files.map((file) => file.slice());
    for (const [file, position] of positions) damaged[file][position] ^= 1;
    return damaged;
  };
  const valid = (rom: Rom) => rom.files.map(({ checksum }) => checksum.isValid);

  test("does nothing with files that are right", () => {
    const rom = load();
    rom.updateChecksums();
    expect(rom.changedFiles).toEqual([]);
  });

  test("makes a wrong checksum right in the first file, and only when it is asked to", () => {
    const input = withErrors([1, 0x9000]);
    const rom = DCSExplorer.load(input);
    rom.sounds.edit(SHORT, silence(16));
    rom.expand(3, 1024 * KB);
    expect(valid(rom)).toEqual([true, false]);
    rom.updateChecksums();
    expect(valid(rom)).toEqual([true, true]);
    rom.sounds.edit(SHORT, silence(3000));
    expect(valid(reload(rom, input))).toEqual([true, true]);
    rom.revert();
    expect(valid(rom)).toEqual([true, false]);
    rom.updateChecksums();
    expect(changedChips(rom)).toEqual([2]);
  });

  test("also makes that of the first file right", () => {
    const rom = DCSExplorer.load(withErrors([0, 0x7001], [1, 0x9000]));
    expect(valid(rom)).toEqual([false, false]);
    rom.updateChecksums();
    expect(valid(rom)).toEqual([true, true]);
    expect(changedChips(rom)).toEqual([2]);
  });
});
