import { describe, expect, test } from "vitest";
import { DCSExplorer, DcsExplorerError } from "../src/DCSExplorer.js";
import { balance, end, LONG_SOUND, makeRom, play, program } from "./helpers/madeUpRom.js";

const { first, second } = makeRom([program(play(LONG_SOUND), end({ after: 100 }))]);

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

  test("tells what is wrong with the files", () => {
    const otherVersion = balance(changed(first, 0x7000, 1));
    const from1993 = changed(first, 0x1500, 0x38, 0x00, 0x26, 0x3c, 0x10, 0x05, 0x0c, 0x00, 0xc0);
    expect(codeOf(() => DCSExplorer.load([]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load([second]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load([new Uint8Array(3)]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load(first as unknown as Uint8Array[]))).toBe("not-a-dcs-rom");
    expect(codeOf(() => DCSExplorer.load([first]))).toBe("missing-file");
    expect(codeOf(() => DCSExplorer.load([first, otherVersion, second]))).toBe("several-games");
    expect(codeOf(() => DCSExplorer.load([balance(from1993), second]))).toBe("unsupported-format");
    expect(() => DCSExplorer.load([first])).toThrow(/missing: U3/);
  });
});
