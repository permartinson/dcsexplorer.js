import { SoundReader, readFrameCount } from "../decoding/decodeSound.js";
import { OVERLAP, SAMPLES_PER_FRAME } from "../decoding/InverseTransform.js";
import { DcsExplorerError } from "../DcsExplorerError.js";
import type { RomContext } from "../rom/RomContext.js";
import { MixedTrack } from "./MixedTrack.js";
import { SoundBoard } from "./SoundBoard.js";
import type { SoundSource } from "./SoundBoard.js";

/** Ten minutes. Only stops tracks that go on forever without repeating in a simple way. */
const MAX_FRAMES = 78_125;

/** How many frames after the loop are played: one more, for `seam`, and one that fades out. */
const FRAMES_AFTER_LOOP = 2;

/** Plays a track on a sound board of its own until it is over, or has repeated once. */
export function mixTrack(
  number: number,
  ctx: RomContext,
  findTrack: SoundSource["findTrack"],
): MixedTrack | null {
  if (!findTrack(number)) return null;
  const { format } = ctx.catalog;
  const board = new SoundBoard({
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
  try {
    return play(board, number);
  } catch (error) {
    if (error instanceof DcsExplorerError && error.code === "damaged") return null;
    throw error;
  }
}

function play(board: SoundBoard, number: number): MixedTrack | null {
  const frames: Int16Array[] = [];
  board.start(number);
  let isDone = false;
  while (!isDone && frames.length < MAX_FRAMES) {
    board.run();
    const loop = board.completedLoop;
    if (loop) {
      for (let i = 0; i < FRAMES_AFTER_LOOP; i++) {
        if (i > 0) board.run();
        frames.push(board.play());
      }
      return finishLoop(number, frames, loop.startFrame);
    }
    isDone = board.isDone;
    // When it is done this is the frame where the last sound fades out
    frames.push(board.play());
  }
  return frames.length > 1
    ? new MixedTrack({ number, samples: join(frames), loop: undefined, isCut: !isDone })
    : null;
}

/**
 * The end of each frame is mixed into the start of the next. To have the right start of the loop
 * after its end, the loop begins after that overlap. A new level is heard one frame late, so the
 * first frame of the loop can be different the first time. Then it begins one frame later.
 */
function finishLoop(number: number, frames: readonly Int16Array[], startFrame: number): MixedTrack {
  const endFrame = frames.length - FRAMES_AFTER_LOOP;
  const seam = isSameAfterOverlap(frames[startFrame], frames[endFrame]) ? 0 : 1;
  const position = (frame: number) => (frame + seam) * SAMPLES_PER_FRAME + OVERLAP;
  const loop = { start: position(startFrame), end: position(endFrame) };
  const samples = join(frames.slice(0, endFrame + seam + 1));
  const fadeLength = samples.length - loop.end;
  for (let i = 0; i < fadeLength; i++) samples[loop.end + i] *= 1 - (i + 1) / fadeLength;
  return new MixedTrack({ number, samples, loop });
}

function isSameAfterOverlap(a: Int16Array, b: Int16Array): boolean {
  return a.every((sample, i) => i < OVERLAP || sample === b[i]);
}

function join(frames: readonly Int16Array[]): Int16Array {
  const samples = new Int16Array(frames.length * SAMPLES_PER_FRAME);
  frames.forEach((frame, i) => samples.set(frame, i * SAMPLES_PER_FRAME));
  return samples;
}
