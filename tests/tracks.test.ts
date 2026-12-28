import { describe, expect, test } from "vitest";
import { DCSExplorer } from "../src/DCSExplorer.js";
import {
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

function load(...tracks: (number[] | undefined)[]) {
  const { first, second } = makeRom(tracks);
  return DCSExplorer.load([first, second]);
}

function loadTrack(...instructions: number[][]) {
  const track = load(program(...instructions)).tracks.get(0);
  if (!track) throw new Error("The track is missing");
  const times = track.sounds.map(({ startFrame, frameCount }) => [startFrame, frameCount]);
  return { ...track, times, track };
}

describe("tracks", () => {
  test("tells an intro from the part that repeats", () => {
    const {
      times,
      loop: repeated,
      frameCount,
    } = loadTrack(
      play(SHORT_SOUND),
      loop(0).map((byte, i) => (i === 1 ? 50 : byte)),
      play(LONG_SOUND),
      play(SHORT_SOUND, { after: 100 }),
      endLoop({ after: 50 }),
      waitForever(),
    );
    expect(times).toEqual([
      [0, 50],
      [50, 100],
      [150, 50],
    ]);
    expect(repeated).toEqual({ startFrame: 50, endFrame: 200 });
    expect(frameCount).toBe(200);
  });

  test("repeats a last sound that never stops", () => {
    const { loop: repeated } = loadTrack(
      play(SHORT_SOUND),
      play(LONG_SOUND, { after: 50, repeats: 0 }),
      waitForever(),
    );
    expect(repeated).toEqual({ startFrame: 50, endFrame: 150 });
  });

  test("plays a loop with a number of passes that many times", () => {
    const { times, loop: repeated } = loadTrack(
      loop(2),
      loop(2),
      play(SHORT_SOUND),
      endLoop({ after: 50 }),
      endLoop(),
      end(),
    );
    expect(times.map(([start]) => start)).toEqual([0, 50, 100, 150]);
    expect(repeated).toBeUndefined();
  });

  test("ignores the end of a loop that never started", () => {
    const { times, loop: repeated } = loadTrack(
      play(SHORT_SOUND),
      endLoop({ after: 50 }),
      play(SHORT_SOUND),
      end({ after: 50 }),
    );
    expect(times.map(([start]) => start)).toEqual([0, 50]);
    expect(repeated).toBeUndefined();
  });

  test("cuts a sound when the next one starts on the channel, or the track ends", () => {
    const { times } = loadTrack(
      play(LONG_SOUND, { repeats: 3 }),
      play(LONG_SOUND, { after: 120, channel: 1 }),
      play(LONG_SOUND, { after: 10 }),
      end({ after: 30 }),
    );
    expect(times).toEqual([
      [0, 130],
      [120, 100],
      [130, 30],
    ]);
  });

  test("keeps the level of the channel", () => {
    const { sounds } = loadTrack(
      play(SHORT_SOUND),
      setLevel(90),
      lowerLevel(20),
      play(SHORT_SOUND, { after: 50 }),
      end(),
    );
    expect(sounds.map(({ level }) => level)).toEqual([100, 70]);
  });

  test("lists where other tracks start", () => {
    const { events } = loadTrack(startDeferred({ after: 5 }), startTrack(7, { after: 5 }), end());
    expect(events).toEqual([
      { startFrame: 5, type: "start-deferred", channel: 0 },
      { startFrame: 10, type: "start-track", track: 7 },
    ]);
  });

  test("skips numbers that aren't used", () => {
    const { tracks } = load(program(end()), undefined, [2, 0, 0, 0]);
    expect(tracks.numbers).toEqual([0, 2]);
    expect(tracks.count).toBe(2);
    expect(tracks.get(1)).toBeNull();
    expect(tracks.get(2)?.deferredTrack).toBe(0);
    expect(tracks.get(2)?.toText()).toContain("Asks for track 0000");
  });

  test("shows a track as text", () => {
    const { track } = loadTrack(
      play(SHORT_SOUND, { repeats: 2 }),
      play(LONG_SOUND, { after: 100, repeats: 0 }),
      waitForever(),
    );
    expect(track.toText()).toBe(
      [
        "Track 0000, channel 0",
        "Intro:",
        "   0.00  sound 100030  0.77 s, 2 times  (level 100, channel 0)",
        "Loop:",
        "   0.77  sound 100010  0.77 s, repeats until stopped  (level 100, channel 0)",
        "   1.54  back to 0.77",
        "",
      ].join("\n"),
    );
  });
});

describe("sounds", () => {
  const rom = load(
    program(setLevel(80), play(LONG_SOUND, { repeats: 0 }), waitForever()),
    program(play(LONG_SOUND), play(SHORT_SOUND, { after: 100 }), end({ after: 50 })),
  );

  test("tells where a sound is and which tracks play it", () => {
    expect(rom.sounds.count).toBe(2);
    expect(rom.sounds.info(0)).toEqual({
      address: LONG_SOUND,
      file: 1,
      offset: 0x10,
      size: 18,
      room: 16,
      largestRoom: 16,
      isEdited: false,
      frameCount: 100,
      duration: 0.768,
      level: 80,
      tracks: [0, 1],
      isLooped: true,
    });
    expect(rom.sounds.info(1)?.isLooped).toBe(false);
  });

  test("gives null for a damaged sound, but still tells where it is", () => {
    const { first, second } = makeRom([program(play(LONG_SOUND), end({ after: 100 }))]);
    second.fill(0x55, 0x10);
    const damaged = DCSExplorer.load([first, second]).sounds;
    expect(damaged.get(0)).toBeNull();
    expect(damaged.info(0)).toMatchObject({ offset: 0x10, size: undefined });
  });

  test("gives null for a sound that doesn't exist", () => {
    expect(rom.sounds.get(2)).toBeNull();
    expect(rom.sounds.info(-1)).toBeNull();
  });

  test("decodes a sound at its own level or another", () => {
    expect([...rom.sounds].map((sound) => sound?.level)).toEqual([80, 100]);
    expect(rom.sounds.get(0, { level: 127 })?.level).toBe(127);
  });

  test("marks the loop in a WAV file", () => {
    const sound = rom.sounds.get(0);
    const plain = sound?.toWav() ?? new Uint8Array();
    const looped = sound?.toWav({ loop: true }) ?? new Uint8Array();
    const view = new DataView(looped.buffer);
    expect(view.getUint32(4, true)).toBe(looped.length - 8);
    expect(new TextDecoder().decode(looped.subarray(plain.length, plain.length + 4))).toBe("smpl");
    expect(view.getUint32(plain.length + 8 + 36 + 12, true)).toBe(100 * 240 - 1);
  });
});
