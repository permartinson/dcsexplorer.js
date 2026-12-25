/** Damaged files must give a DcsExplorerError or null, never another error or a loop without end. */
import { describe, expect, test } from "vitest";
import { DCSExplorer, DcsExplorerError } from "../src/DCSExplorer.js";
import {
  endLoop,
  LONG_SOUND,
  loop,
  makeRom,
  play,
  program,
  SHORT_SOUND,
  waitForever,
} from "./helpers/madeUpRom.js";

const ROUNDS = 300;

/** Numbers that look random but are the same every time. */
function* randomNumbers(seed: number): Generator<number, never> {
  for (let value = seed; ;) {
    value = (Math.imul(value, 1103515245) + 12345) & 0x7fffffff;
    yield value >> 8;
  }
}

function readEverything(files: Uint8Array[]): string {
  try {
    const rom = DCSExplorer.load(files);
    for (let i = 0; i < rom.sounds.count; i++) rom.sounds.info(i);
    for (const sound of rom.sounds) sound?.toWav();
    for (const track of rom.tracks) track.toText();
    return "read";
  } catch (error) {
    if (error instanceof DcsExplorerError) return error.code;
    throw error;
  }
}

describe("damaged ROMs", () => {
  test("with random bytes in the catalog, the tracks and the sounds", () => {
    const { first, second } = makeRom([
      program(play(SHORT_SOUND), loop(0), play(LONG_SOUND), endLoop({ after: 100 }), waitForever()),
      program(loop(3), play(SHORT_SOUND, { repeats: 2 }), endLoop({ after: 9 }), waitForever()),
    ]);
    const random = randomNumbers(1);
    const areas = [
      { file: 0, start: 0x4000, size: 0x48 },
      { file: 0, start: 0x5000, size: 6 },
      { file: 0, start: 0x5800, size: 60 },
      { file: 1, start: 0x10, size: 60 },
    ];
    const outcomes = new Set<string>();
    for (let round = 0; round < ROUNDS; round++) {
      const files = [first.slice(), second.slice()];
      const { file, start, size } = areas[round % areas.length];
      files[file][start + (random.next().value % size)] = random.next().value & 0xff;
      outcomes.add(readEverything(files));
    }
    expect(outcomes).toContain("read");
    expect(outcomes).toContain("damaged");
  });

  test("with a loop that takes no time", () => {
    const { first, second } = makeRom([program(loop(0), endLoop(), waitForever())]);
    expect(readEverything([first, second])).toBe("read");
  });

  test("with so many loops inside each other that the track would take years", () => {
    const loops = Array.from({ length: 4 }, () => loop(255));
    const ends = Array.from({ length: 4 }, () => endLoop());
    const { first, second } = makeRom([program(...loops, ...ends, waitForever())]);
    expect(readEverything([first, second])).toBe("damaged");
  });
});
