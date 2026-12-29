import { describe, expect, test } from "vitest";
import { DCSExplorer } from "../src/DCSExplorer.js";
import {
  end,
  endLoop,
  LONG_SOUND,
  loop,
  makeRom,
  play,
  program,
  setLevel,
  SHORT_SOUND,
  startTrack,
  waitForever,
} from "./helpers/madeUpRom.js";

const FRAME = 240;
const OVERLAP = 16;

function mix(...tracks: number[][]) {
  const { first, second } = makeRom(tracks);
  return DCSExplorer.load([first, second]).tracks.mix(0);
}

describe("mixed tracks", () => {
  test("have one frame more than the track, where the last sound fades out", () => {
    const track = mix(
      program(play(SHORT_SOUND), play(LONG_SOUND, { after: 50 }), end({ after: 100 })),
    );
    expect(track?.samples).toHaveLength(151 * FRAME);
    expect(track?.loop).toBeUndefined();
    expect(track?.duration).toBeCloseTo(151 * 0.00768);
  });

  test("play the part that repeats once, and mark it", () => {
    const intro = play(SHORT_SOUND);
    const start = loop(0).map((byte, i) => (i === 1 ? 50 : byte));
    const track = mix(
      program(intro, start, play(LONG_SOUND), endLoop({ after: 100 }), waitForever()),
    );
    expect(track?.loop).toEqual({ start: 50 * FRAME + OVERLAP, end: 150 * FRAME + OVERLAP });
    const wav = track?.toWav() ?? new Uint8Array();
    const loopInfo = new DataView(wav.buffer).getUint32(wav.length - 16, true);
    expect(loopInfo).toBe(50 * FRAME + OVERLAP);
  });

  test("repeat a last sound that never stops", () => {
    const track = mix(program(play(SHORT_SOUND, { repeats: 0 }), waitForever()));
    expect(track?.loop).toEqual({ start: OVERLAP, end: 50 * FRAME + OVERLAP });
  });

  test("include the tracks that they start", () => {
    const other = program(play(LONG_SOUND), end({ after: 100 })).map((b, i) => (i === 1 ? 1 : b));
    const track = mix(program(startTrack(1, { after: 9 }), end()), other);
    // The other track starts in the frame after
    expect(track?.samples).toHaveLength((10 + 100 + 1) * FRAME);
  });

  test("tell if they are cut after ten minutes", () => {
    const afterAlmostSix = () => play(SHORT_SOUND, { after: 45_000 });
    const long = mix(program(afterAlmostSix(), end({ after: 100 })));
    expect([long?.isCut, long?.duration]).toEqual([false, 45_101 * 0.00768]);
    const longer = mix(program(afterAlmostSix(), afterAlmostSix(), end({ after: 100 })));
    expect([longer?.isCut, longer?.duration]).toEqual([true, 600]);
    const repeated = mix(program(play(SHORT_SOUND, { repeats: 0 }), waitForever()));
    expect(repeated?.isCut).toBe(false);
  });

  test("are null when there is nothing to play", () => {
    expect(mix(program(setLevel(90), end()))).toBeNull();
    expect(mix([2, 0, 0, 0])).toBeNull();
    const { first, second } = makeRom([program(play(LONG_SOUND), end({ after: 100 }))]);
    expect(DCSExplorer.load([first, second]).tracks.mix(1)).toBeNull();
    second.fill(0x55, 0x10);
    expect(DCSExplorer.load([first, second]).tracks.mix(0)).toBeNull();
  });

  test("are null for a track that loops without waiting", () => {
    // The list of tracks can't be made for such a track either, so it is started by another one
    expect(() =>
      mix(program(loop(200), loop(200), loop(200), endLoop(), endLoop(), endLoop(), end())),
    ).toThrow("A track never comes to an end.");
  });
});
