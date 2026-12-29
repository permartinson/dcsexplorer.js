import { describe, expect, test } from "vitest";
import { DCSExplorer, DcsExplorerError } from "../src/DCSExplorer.js";
import {
  balance,
  end,
  endLoop,
  LONG_SOUND,
  loop,
  makeRom,
  play,
  program,
  startTrack,
} from "./helpers/madeUpRom.js";

const { first, second } = makeRom([program(play(LONG_SOUND), end({ after: 100 }))]);

const repeated = [...Array<number[]>(4).fill(loop(255)), ...Array<number[]>(4).fill(endLoop())];

/** The code of the error that `action` throws. */
function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof DcsExplorerError) return error.code;
    throw error;
  }
  return "no error";
}

const changed = (file: Uint8Array, position: number, ...bytes: number[]) => {
  const copy = file.slice();
  copy.set(bytes, position);
  return copy;
};

describe("load", () => {
  test("finds the files in any order and ignores the others", () => {
    const rom = DCSExplorer.load([new Uint8Array(0x80000), second, first]);
    expect(rom.files.map(({ chip, inputIndex }) => [chip, inputIndex])).toEqual([
      [2, 2],
      [3, 1],
    ]);
    expect(rom.files.every(({ checksum }) => checksum.isValid)).toBe(true);
    expect(rom.size).toBe(0x100000);
    expect(rom.game.name).toBe("Made Up Game");
  });

  test("accepts the same file twice", () => {
    expect(DCSExplorer.load([first, second, first, second]).files).toHaveLength(2);
  });

  test("loads a changed file, and tells that its checksum is wrong", () => {
    const rom = DCSExplorer.load([first, changed(second, 0x1000, 1)]);
    expect(rom.files.map(({ checksum }) => checksum.isValid)).toEqual([true, false]);
  });

  test("doesn't use the first file for another chip with the checksum 0", () => {
    // As U6 in No Fear and S4 in Congo
    const game = makeRom([program(play(LONG_SOUND), end({ after: 100 }))], [], "1994", true);
    const files = [game.first, game.second];
    const blank = new Uint8Array(0x80000);
    for (const input of [files, [...files, ...files], [blank, ...files]]) {
      const rom = DCSExplorer.load(input);
      expect(rom.files[1].checksum).toEqual({ stored: 0, calculated: 0, isValid: true });
      expect(input[rom.files[1].inputIndex!]).toEqual(game.second);
    }
    expect(codeOf(() => DCSExplorer.load([game.first]))).toBe("missing-file");
    const damaged = DCSExplorer.load([game.first, changed(game.second, 0x1000, 1)]);
    expect(damaged.files[1]).toMatchObject({ inputIndex: 1, checksum: { isValid: false } });
  });

  test.each(["U3 01/01/95", "SAV3_8 01/01/95", "S3av8 01/01/95", "S8AV3 01/01/95", "SAV2_8 01/01"])(
    "finds a changed file with the label %s",
    (label) => {
      const labelled = changed(second, 0, ...new TextEncoder().encode(label), 0xff);
      const rom = DCSExplorer.load([new Uint8Array(0x80000).fill(7), first, labelled]);
      expect(rom.files[1]).toMatchObject({ inputIndex: 2, checksum: { isValid: false } });
    },
  );

  test("doesn't take a file with the number of a chip that the game doesn't have", () => {
    for (const label of ["U4 01/01/95", "SAV4_8 01/01/95", "S4av8 01/01/95"]) {
      const other = changed(second, 0, ...new TextEncoder().encode(label));
      expect(codeOf(() => DCSExplorer.load([first, other]))).toBe("missing-file");
    }
  });

  test("copies the files", () => {
    const [ownFirst, ownSecond] = [first.slice(), second.slice()];
    const rom = DCSExplorer.load([ownFirst, ownSecond]);
    ownSecond.fill(0xff);
    expect(rom.sounds.get(0)?.samples.every((sample) => sample === 0)).toBe(true);
  });

  test("tells what is wrong with the files", () => {
    const otherVersion = balance(changed(first, 0x7000, 1));
    expect(codeOf(() => DCSExplorer.load([]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load([second]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load([new Uint8Array(3)]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load(first as unknown as Uint8Array[]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load([first]))).toBe("missing-file");
    expect(codeOf(() => DCSExplorer.load([first, otherVersion, second]))).toBe("several-games");
    expect(() => DCSExplorer.load([first])).toThrow(/missing: U3/);
  });

  test.each([
    ["plays a sound outside the files", program(play(0x700000), end())],
    ["has an instruction that doesn't exist", program([0, 0, 0x55])],
    ["has a type that doesn't exist", [9, 0]],
    ["never comes to an end", program(...repeated, end())],
  ])("reads the others when a track %s", (_, damaged) => {
    const good = program(play(LONG_SOUND), end({ after: 100 }));
    const starter = program(startTrack(1), end({ after: 9 }));
    const game = makeRom([good, damaged, starter]);
    game.first.fill(0xff, 0x7f000);
    const { tracks } = DCSExplorer.load([balance(game.first), game.second]);
    expect([...tracks].map(({ isDamaged }) => isDamaged)).toEqual([false, true, false]);
    expect(tracks.get(1)).toMatchObject({ sounds: [], frameCount: 0, isEdited: false });
    expect(tracks.get(1)?.toText()).toContain("Damaged");
    expect([tracks.steps(1), tracks.mix(1), tracks.mix(2)]).toEqual([null, null, null]);
    expect(codeOf(() => tracks.edit(1, tracks.steps(0)!))).toBe("invalid-track");
    expect(tracks.unusedNumbers).toEqual([]);

    expect(tracks.mix(0)?.duration).toBeCloseTo(101 * 0.00768);
    tracks.edit(0, [{ type: "end", frame: 5 }]);
    expect([...tracks].map(({ isDamaged }) => isDamaged)).toEqual([false, true, false]);
  });

  test("rejects a game where no track can be read, as one that plays a sound outside the files", () => {
    const rom = makeRom([program(play(0x700000), end())]);
    expect(codeOf(() => DCSExplorer.load([rom.first, rom.second]))).toBe("damaged");
  });

  test("rejects a track with an instruction or a type that doesn't exist", () => {
    for (const track of [program([0, 0, 0x55]), [9, 0]]) {
      const rom = makeRom([track]);
      expect(codeOf(() => DCSExplorer.load([rom.first, rom.second]))).toBe("damaged");
    }
  });
});
