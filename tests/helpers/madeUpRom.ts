/** A small made-up game, so that most tests also run without ROM files. */
import type { SoundFormat } from "../../src/decoding/format.js";
import { calculateChecksum } from "../../src/rom/RomFile.js";

const FILE_SIZE = 0x80000;
const CATALOG = 0x4000;
const TRACK_LIST = 0x5000;
const TRACKS = 0x5800;
const SECOND_FILE = 0x100000;
const CODE_1993 = [0x38, 0, 0x26, 0xff, 0x3c, 0x10, 0x05, 0xff, 0x0c, 0, 0xc0, 0xff];
const EARLY_CODE = [0x47, 0xff, 0xf2, 0xff, 0x47, 0xc9, 0x46, 0xff];
const NO_TRACK = [0xff, 0xff, 0xff];

/** Two sounds in the second file, 100 and 50 frames long. They are silent, so they take 18 bytes. */
export const LONG_SOUND = SECOND_FILE + 0x10;
export const SHORT_SOUND = SECOND_FILE + 0x30;

const pointer = (address: number) => [address >> 16, (address >> 8) & 0xff, address & 0xff];
const silentSound = (frameCount: number) => [0, frameCount, ...Array<number>(16).fill(0x7f)];

export interface MadeUpRom {
  readonly first: Uint8Array;
  readonly second: Uint8Array;
}

/** A place in the second file with room for a sound that isn't silent. */
export const OTHER_SOUND = SECOND_FILE + 0x1000;

/**
 * `tracks` has the bytes of each track, starting with its type and channel. `otherSound` has the
 * bytes of the sound at `OTHER_SOUND`. The games from 1993 are known by their program code.
 * With `isSecondZero` the checksum of the second file is 0, like that of the first.
 */
export function makeRom(
  tracks: readonly (readonly number[] | undefined)[],
  otherSound: ArrayLike<number> = [],
  format: SoundFormat = "1994",
  isSecondZero = false,
): MadeUpRom {
  const second = new Uint8Array(FILE_SIZE);
  second.set(new TextEncoder().encode("U3 01/01/95"));
  second.set(silentSound(100), LONG_SOUND - SECOND_FILE);
  second.set(silentSound(50), SHORT_SOUND - SECOND_FILE);
  second.set(otherSound, OTHER_SOUND - SECOND_FILE);
  if (isSecondZero) balance(second);

  const first = new Uint8Array(FILE_SIZE);
  first.set(new TextEncoder().encode("Made Up Game"), 4);
  if (format !== "1994") first.set(CODE_1993, 0x14c8);
  if (format === "1993-early") first.set(EARLY_CODE, 0x2900);
  const sum = calculateChecksum(second);
  first.set([0, 0x80, 0, 0, 0, 0, 0, 0x80, 1, 0, sum >> 8, sum & 0xff], CATALOG);
  first.set([...pointer(TRACK_LIST), 0, 0, 0, 0, tracks.length], CATALOG + 0x40);
  let position = TRACKS;
  tracks.forEach((track, number) => {
    first.set(track ? pointer(position) : NO_TRACK, TRACK_LIST + number * 3);
    first.set(track ?? [], position);
    position += track?.length ?? 0;
  });
  return { first: balance(first), second };
}

/** Makes the checksum 0, as in the first file of a real game. */
export function balance(file: Uint8Array): Uint8Array {
  file.fill(0, FILE_SIZE - 2);
  const sum = calculateChecksum(file);
  file.set([-(sum >> 8) & 0xff, -(sum & 0xff) & 0xff], FILE_SIZE - 2);
  return file;
}

const FOREVER = 0xffff;
const wait = (frames: number) => [frames >> 8, frames & 0xff];

/** The bytes of a track on channel 0. */
export const program = (...instructions: number[][]) => [1, 0, ...instructions.flat()];

export const play = (address: number, { after = 0, repeats = 1, channel = 0 } = {}) => [
  ...wait(after),
  1,
  channel,
  ...pointer(address),
  repeats,
];
export const setLevel = (level: number) => [0, 0, 7, 0, level];
export const lowerLevel = (by: number) => [0, 0, 9, 0, by];
export const startTrack = (track: number, { after = 0 } = {}) => [...wait(after), 3, 0, track];
export const startDeferred = ({ after = 0 } = {}) => [...wait(after), 5, 0];
export const loop = (passes: number) => [0, 0, 0x0e, passes];
export const endLoop = ({ after = 0 } = {}) => [...wait(after), 0x0f];
export const end = ({ after = 0 } = {}) => [...wait(after), 0];
export const waitForever = () => [...wait(FOREVER), 0];
