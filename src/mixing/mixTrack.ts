import { SoundReader, readFrameCount } from "../decoding/decodeSound.js";
import { OVERLAP, SAMPLES_PER_FRAME } from "../decoding/InverseTransform.js";
import { DcsExplorerError } from "../DcsExplorerError.js";
import type { RomContext } from "../rom/RomContext.js";
import type { SampleRange } from "../sounds/wav.js";
import { MixedTrack } from "./MixedTrack.js";
import { SoundBoard } from "./SoundBoard.js";
import type { SoundSource } from "./SoundBoard.js";

/** Ten minutes. Only stops tracks that go on forever without repeating in a simple way. */
const MAX_FRAMES = 78_125;

/** About a quarter of a second. */
const FRAMES_PER_CHUNK = 32;

interface MixEnd {
  readonly loop: SampleRange | undefined;
  readonly isCut: boolean;
}

/** Plays a track on a sound board of its own until it is over, or has repeated once. */
export function mixTrack(
  number: number,
  ctx: RomContext,
  findTrack: SoundSource["findTrack"],
): MixedTrack | null {
  try {
    const frames: Int16Array[] = [];
    const playing = play(number, ctx, findTrack);
    let next = playing.next();
    for (; !next.done; next = playing.next()) frames.push(next.value);
    return frames.length > 0
      ? new MixedTrack({ number, samples: join(frames), ...next.value })
      : null;
  } catch (error) {
    if (error instanceof DcsExplorerError && error.code === "damaged") return null;
    throw error;
  }
}

/** The same samples a little at a time. They are made when they are asked for. */
export function* mixTrackChunks(
  number: number,
  ctx: RomContext,
  findTrack: SoundSource["findTrack"],
): Generator<Int16Array, void, undefined> {
  let frames: Int16Array[] = [];
  for (const frame of play(number, ctx, findTrack)) {
    frames.push(frame);
    if (frames.length < FRAMES_PER_CHUNK) continue;
    yield join(frames);
    frames = [];
  }
  if (frames.length > 0) yield join(frames);
}

function createBoard(ctx: RomContext, findTrack: SoundSource["findTrack"]): SoundBoard {
  const { format } = ctx.catalog;
  return new SoundBoard({
    format,
    findTrack,
    readFrameCount: (address) => {
      const { file, offset } = ctx.locateSound(address);
      return readFrameCount(ctx.data[file], offset);
    },
    openSound: (address) => {
      const { file, offset } = ctx.locateSound(address);
      return new SoundReader(ctx.data[file], offset, format);
    },
  });
}

/** Gives the frames of the track one by one, or none if it plays nothing. */
function* play(
  number: number,
  ctx: RomContext,
  findTrack: SoundSource["findTrack"],
): Generator<Int16Array, MixEnd, undefined> {
  if (!findTrack(number)) return { loop: undefined, isCut: false };
  const board = createBoard(ctx, findTrack);
  const fingerprints: number[] = [];
  board.start(number);
  let first: Int16Array | undefined;
  let isDone = false;
  while (!isDone && fingerprints.length < MAX_FRAMES) {
    board.run();
    const loop = board.completedLoop;
    if (loop) {
      if (first) yield first;
      const endFrame = fingerprints.length;
      return yield* finishLoop(board, endFrame, fingerprints[loop.startFrame], loop.startFrame);
    }
    isDone = board.isDone;
    // When it is done this is the frame where the last sound fades out
    const frame = board.play();
    fingerprints.push(fingerprint(frame));
    // A track with a single frame plays nothing, so the first waits for the second
    if (fingerprints.length === 1) {
      first = frame;
      continue;
    }
    if (first) yield first;
    first = undefined;
    yield frame;
  }
  return { loop: undefined, isCut: !isDone };
}

/**
 * The end of each frame is mixed into the start of the next. To have the right start of the loop
 * after its end, the loop begins after that overlap. A new level is heard one frame late, so the
 * first frame of the loop can be different the first time. Then it begins one frame later. After
 * the loop comes the rest of the frame, which fades out.
 */
function* finishLoop(
  board: SoundBoard,
  endFrame: number,
  firstFingerprint: number,
  startFrame: number,
): Generator<Int16Array, MixEnd, undefined> {
  let last = board.play();
  const seam = fingerprint(last) === firstFingerprint ? 0 : 1;
  if (seam === 1) {
    yield last;
    board.run();
    last = board.play();
  }
  const fadeLength = SAMPLES_PER_FRAME - OVERLAP;
  for (let i = 0; i < fadeLength; i++) last[OVERLAP + i] *= 1 - (i + 1) / fadeLength;
  yield last;
  const position = (frame: number) => (frame + seam) * SAMPLES_PER_FRAME + OVERLAP;
  return { loop: { start: position(startFrame), end: position(endFrame) }, isCut: false };
}

/**
 * A number that is the same for frames that are the same after the overlap (32-bit FNV-1a). With it
 * the frames don't have to be kept until the end of the loop.
 */
function fingerprint(frame: Int16Array): number {
  let hash = 0x811c9dc5;
  for (let i = OVERLAP; i < frame.length; i++) hash = Math.imul(hash ^ frame[i], 0x01000193);
  return hash;
}

function join(frames: readonly Int16Array[]): Int16Array {
  const samples = new Int16Array(frames.length * SAMPLES_PER_FRAME);
  frames.forEach((frame, i) => samples.set(frame, i * SAMPLES_PER_FRAME));
  return samples;
}
