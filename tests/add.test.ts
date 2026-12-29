import { describe, expect, test } from "vitest";
import { DCSExplorer, DcsExplorerError, EncodedSound } from "../src/DCSExplorer.js";
import type { Rom, TrackStep } from "../src/DCSExplorer.js";
import {
  balance,
  end,
  LONG_SOUND,
  makeRom,
  play,
  program,
  SHORT_SOUND,
  startTrack,
} from "./helpers/madeUpRom.js";
import { makeSamples } from "./helpers/makeSamples.js";

const FREE_SIZE = 20_000;
const FIRST_NEW = 0x1000000;

const tracks = [
  program(play(LONG_SOUND), end({ after: 100 })),
  undefined,
  program(play(SHORT_SOUND), startTrack(0, { after: 20 }), end({ after: 50 })),
  undefined,
];

const { first, second } = makeRom(tracks);
first.fill(0xff, first.length - FREE_SIZE);
const files = [balance(first), second];
const load = () => DCSExplorer.load(files);

/** The game as it is after the changes have been saved. */
function reload(rom: Rom): Rom {
  const saved = [...files];
  for (const { inputIndex, bytes } of rom.changedFiles) saved[inputIndex ?? saved.length] = bytes;
  return DCSExplorer.load(saved);
}

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof DcsExplorerError) return error.code;
    throw error;
  }
  return "nothing";
}

const samples = makeSamples(24_000);
const stepsFor = (sound: number, frameCount = 100): TrackStep[] => [
  { type: "set-level", frame: 0, channel: 1, level: 90 },
  { type: "play", frame: 0, sound, channel: 1, repeats: 1 },
  { type: "end", frame: frameCount },
];
const areValid = (rom: Rom) => rom.files.every(({ checksum }) => checksum.isValid);
const levelAndSamples = (rom: Rom, sound: number) => rom.sounds.get(sound)?.samples;

describe("a new sound", () => {
  test("comes after the others, and is there after the files are saved", () => {
    const rom = load();
    const before = rom.tracks.toText();
    const encoded = rom.sounds.encodeNew(samples, { level: 90, maxSize: 4000 });
    const sound = rom.sounds.add(encoded);
    expect([sound, rom.sounds.count]).toEqual([2, 3]);
    expect(rom.sounds.info(sound)).toMatchObject({
      address: FIRST_NEW,
      file: 0,
      size: encoded.size,
      room: encoded.size,
      isEdited: true,
      frameCount: 100,
      tracks: [],
    });
    expect(rom.tracks.toText()).toBe(before);

    const number = rom.tracks.add(stepsFor(sound), { channel: 1 });
    expect(number).toBe(1);
    expect(rom.tracks.numbers).toEqual([0, 1, 2]);
    expect(rom.tracks.unusedNumbers).toEqual([3]);
    expect(rom.tracks.get(1)).toMatchObject({ channel: 1, isEdited: true, frameCount: 100 });
    expect(rom.sounds.info(sound)).toMatchObject({ tracks: [1], level: 90 });
    expect(levelAndSamples(rom, sound)).toEqual(encoded.samples);

    const saved = reload(rom);
    expect(areValid(saved)).toBe(true);
    expect(saved.tracks.numbers).toEqual([0, 1, 2]);
    const played = saved.tracks.get(1)?.sounds[0].sound ?? -1;
    expect(levelAndSamples(saved, played)).toEqual(encoded.samples);
    expect(saved.tracks.mix(1)?.samples).toEqual(rom.tracks.mix(1)?.samples);
    expect(saved.tracks.mix(2)?.samples).toEqual(load().tracks.mix(2)?.samples);
  });

  test("can be replaced, also by a larger one", () => {
    const rom = load();
    const small = rom.sounds.encodeNew(samples, { level: 90, maxSize: 2500 });
    const [a, b] = [rom.sounds.add(small), rom.sounds.add(small)];
    rom.tracks.add([...stepsFor(a), { ...stepsFor(b)[1], frame: 100 } as TrackStep].map(late), {
      channel: 1,
    });
    const large = rom.sounds.encode(a, samples, { maxSize: 5000 });
    expect(large.size).toBeGreaterThan(small.size);
    rom.sounds.edit(a, large);
    expect(rom.sounds.get(a)?.samples).toEqual(large.samples);
    expect(rom.sounds.get(b)?.samples).toEqual(small.samples);
    const saved = reload(rom);
    expect(areValid(saved)).toBe(true);
    expect(saved.tracks.mix(1)?.samples).toEqual(rom.tracks.mix(1)?.samples);
  });

  test("gets as many bytes for each second as the others, unless there is less room", () => {
    const rom = load();
    // The sounds in the made-up game are 18 bytes, for 50 and 100 frames
    expect(rom.sounds.encodeNew(samples).size).toBeLessThanOrEqual(36);
    expect(rom.sounds.largestNewRoom).toBeGreaterThan(FREE_SIZE - 100);
    const all = rom.sounds.encodeNew(samples, { maxSize: 1_000_000 });
    expect(all.size).toBeLessThanOrEqual(rom.sounds.largestNewRoom);
    rom.sounds.add(rom.sounds.encodeNew(samples, { maxSize: 5000 }));
    expect(rom.sounds.largestNewRoom).toBeLessThan(FREE_SIZE - 2500);
  });

  test("leaves room for its track when it is as large as it can be", () => {
    const rom = load();
    const { largestNewRoom } = rom.sounds;
    const bytes = new Uint8Array(largestNewRoom);
    const add = (size: number) => {
      const data = { samples: new Int16Array(), address: 0, level: 90, highCut: 0 };
      return rom.sounds.add(new EncodedSound({ ...data, bytes: bytes.slice(0, size) }));
    };
    const sound = add(largestNewRoom);
    const steps: TrackStep[] = [
      { type: "lower-level", frame: 0, channel: 0, level: 20, fade: 10 },
      ...stepsFor(sound).slice(0, 2),
      { type: "raise-level", frame: 90, channel: 0, level: 20, fade: 10 },
      { type: "end", frame: 100 },
    ];
    rom.tracks.add(steps, { channel: 1 });
    expect(areValid(reload(rom))).toBe(true);
    expect(rom.sounds.largestNewRoom).toBe(0);
    const louder = Array<TrackStep>(10).fill(steps[1]);
    expect(() => rom.tracks.add([...louder, ...steps], { channel: 1 })).toThrow(/share/);

    rom.revert();
    const small = add(1000);
    expect(rom.sounds.largestNewRoom).toBe(largestNewRoom - 1002);
    expect(small).toBe(sound);
  });

  test("must be made for a game with the same format", () => {
    const other = makeRom(tracks, [], "1993");
    other.first.fill(0xff, other.first.length - FREE_SIZE);
    const from1993 = DCSExplorer.load([balance(other.first), other.second]);
    const sound = from1993.sounds.encodeNew(samples, { maxSize: 3000 });
    expect([sound.format, from1993.sounds.format]).toEqual(["1993", "1993"]);
    from1993.sounds.add(sound);

    const rom = load();
    expect(rom.sounds.format).toBe("1994");
    expect(codeOf(() => rom.sounds.add(sound))).toBe("invalid-sound");
    expect(codeOf(() => rom.sounds.edit(0, sound))).toBe("invalid-sound");
    expect(rom.changedFiles).toEqual([]);
    rom.sounds.add(new EncodedSound({ ...sound, format: undefined }));
    expect(rom.sounds.count).toBe(3);
  });

  test("must have samples, a level and room", () => {
    const rom = load();
    const encode = (options: object, wanted = samples) =>
      codeOf(() => rom.sounds.encodeNew(wanted, options));
    expect(encode({ level: 200, maxSize: 5000 })).toBe("invalid-sound");
    expect(encode({ maxSize: 5000 }, new Int16Array())).toBe("invalid-sound");
    const sound = rom.sounds.encodeNew(samples, { maxSize: 5000 });
    const full = DCSExplorer.load([makeRom(tracks).first, second]);
    expect(full.sounds.largestNewRoom).toBe(0);
    expect(codeOf(() => full.sounds.add(sound))).toBe("no-room");
    expect(full.sounds.count).toBe(2);
    expect(full.changedFiles).toEqual([]);
  });

  test("stays when others are put back, until everything is", () => {
    const rom = load();
    const sound = rom.sounds.add(rom.sounds.encodeNew(samples, { maxSize: 3000 }));
    const number = rom.tracks.add(stepsFor(sound), { channel: 1 });
    rom.tracks.edit(0, stepsFor(sound));
    rom.sounds.revert();
    rom.sounds.revert(sound);
    rom.tracks.revert();
    rom.tracks.revert(number);
    expect(rom.tracks.get(number)?.sounds[0].sound).toBe(sound);
    expect(rom.tracks.get(0)?.isEdited).toBe(false);
    rom.revert();
    expect([rom.sounds.count, rom.tracks.count, rom.changedFiles]).toEqual([2, 2, []]);
  });
});

/** The end of the track, later than the second sound. */
function late(step: TrackStep): TrackStep {
  return step.type === "end" ? { ...step, frame: 200 } : step;
}

describe("a new track", () => {
  test("can have a number of its own choice, and start itself or be started", () => {
    const rom = load();
    const steps: TrackStep[] = [...stepsFor(0), { type: "start-track", frame: 100, track: 3 }];
    // The end has to be last
    steps.push(...steps.splice(2, 1));
    expect(rom.tracks.add(steps, { channel: 1, number: 3 })).toBe(3);
    rom.tracks.edit(0, [
      { type: "start-track", frame: 0, track: 3 },
      { type: "end", frame: 1 },
    ]);
    expect(reload(rom).tracks.toText()).toBe(rom.tracks.toText());
  });

  test("can be changed, also to a shorter one", () => {
    const rom = load();
    const number = rom.tracks.add(stepsFor(0), { channel: 1 });
    rom.tracks.edit(number, stepsFor(1).slice(1));
    expect(rom.tracks.get(number)?.sounds.map(({ sound }) => sound)).toEqual([1]);
    expect(reload(rom).tracks.toText()).toBe(rom.tracks.toText());
  });

  test("can't have a number, a channel or steps that aren't possible", () => {
    const rom = load();
    const add = (options: { channel: number; number?: number }, steps = stepsFor(0)) =>
      codeOf(() => rom.tracks.add(steps, options));
    expect(add({ channel: 1, number: 0 })).toBe("invalid-track");
    expect(add({ channel: 1, number: 4 })).toBe("invalid-track");
    expect(add({ channel: 8 })).toBe("invalid-track");
    expect(add({ channel: 1 }, stepsFor(5))).toBe("invalid-track");
    expect([add({ channel: 1 }), add({ channel: 1 }), add({ channel: 1 })]).toEqual([
      "nothing",
      "nothing",
      "no-room",
    ]);
  });
});

test("a track that moved can get its old place back", () => {
  const rom = load();
  const { address } = rom.tracks.get(0) ?? {};
  rom.tracks.edit(0, stepsFor(1));
  expect(rom.tracks.get(0)?.address).not.toBe(address);
  rom.tracks.edit(0, [{ type: "end", frame: 5 }]);
  expect(rom.tracks.get(0)?.address).toBe(address);
  expect(reload(rom).tracks.toText()).toBe(rom.tracks.toText());
});
