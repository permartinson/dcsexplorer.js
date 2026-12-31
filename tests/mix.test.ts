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
    const loops = [...Array<number[]>(3).fill(loop(200)), ...Array<number[]>(3).fill(endLoop())];
    expect(mix(program(...loops, end()), program(play(LONG_SOUND), end()))).toBeNull();
  });
});

describe("chunks of mixed tracks", () => {
  const load = (...tracks: number[][]) => {
    const { first, second } = makeRom(tracks);
    return { second, load: () => DCSExplorer.load([first, second]).tracks };
  };
  const long = program(play(LONG_SOUND, { after: 50 }), end({ after: 100 }));

  test.each([
    ["ends", long],
    ["repeats", program(loop(0), play(SHORT_SOUND), endLoop({ after: 100 }), waitForever())],
    ["has a new level", program(loop(0), setLevel(90), play(LONG_SOUND), endLoop({ after: 70 }))],
  ])("are the same samples as from mix() when the track %s", (_, track) => {
    const tracks = load(track).load();
    const chunks = [...tracks.mixChunks(0)];
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.slice(0, -1).every(({ length }) => length === 32 * FRAME)).toBe(true);
    expect(chunks.flatMap((chunk) => [...chunk])).toEqual([...(tracks.mix(0)?.samples ?? [])]);
  });

  test("can be from other steps", () => {
    const tracks = load(long).load();
    const steps = tracks.steps(0)!.map((step) => ({ ...step, frame: step.frame + 9 }));
    const length = (chunks: Iterable<Int16Array>) => [...chunks].flatMap((c) => [...c]).length;
    expect(length(tracks.mixChunks(0, steps))).toBe(length(tracks.mixChunks(0)) + 9 * FRAME);
  });

  test("are none when there is nothing to play, and an error when it is damaged", () => {
    expect([...load(program(end())).load().mixChunks(0)]).toEqual([]);
    expect([...load(long).load().mixChunks(5)]).toEqual([]);
    const damaged = load(long);
    damaged.second.fill(0x55, 0x10);
    const chunks = damaged.load().mixChunks(0);
    expect(() => [...chunks]).toThrow(expect.objectContaining({ code: "damaged" }));
  });
});
