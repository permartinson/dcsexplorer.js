import type { SoundReader } from "../decoding/decodeSound.js";
import type { SoundFormat } from "../decoding/format.js";
import { DcsExplorerError } from "../DcsExplorerError.js";
import { InstructionCode, toAddress, toSigned } from "../tracks/instructions.js";
import type { Instruction } from "../tracks/instructions.js";
import type { FrameRange } from "../tracks/playTrack.js";
import { CHANNEL_COUNT, Mixer } from "./Mixer.js";
import type { LevelChange } from "./Mixer.js";

/** More than any real track needs in one frame. Stops a damaged track that loops without waiting. */
const MAX_STEPS = 100_000;

/** What the sound board needs from the ROM. */
export interface SoundSource {
  readonly format: SoundFormat;
  /** The channel and the instructions of a track, or undefined if it doesn't play by itself. */
  findTrack(number: number): { channel: number; instructions: readonly Instruction[] } | undefined;
  readFrameCount(address: number): number;
  openSound(address: number): SoundReader;
}

interface OpenLoop {
  readonly position: number;
  startFrame: number;
  passesLeft: number;
}

interface RunningTrack {
  readonly instructions: readonly Instruction[];
  position: number;
  /** Frames since the last instruction. */
  waited: number;
  readonly loops: OpenLoop[];
  /** The last whole pass through a part that repeats forever. */
  lastPass?: FrameRange;
}

const levelChanges: Partial<Record<number, LevelChange>> = {
  [InstructionCode.setLevel]: "set",
  [InstructionCode.raiseLevel]: "raise",
  [InstructionCode.lowerLevel]: "lower",
  [InstructionCode.fadeToLevel]: "set",
  [InstructionCode.fadeUp]: "raise",
  [InstructionCode.fadeDown]: "lower",
};

/** Runs tracks frame by frame like the program in the sound board, and plays their sounds. */
export class SoundBoard {
  private readonly mixer: Mixer;
  private readonly tracks: (RunningTrack | undefined)[] = Array.from({ length: CHANNEL_COUNT });
  private queue: number[] = [];
  private frame = 0;
  private stepsLeft = 0;

  constructor(private readonly source: SoundSource) {
    this.mixer = new Mixer(source.format);
  }

  /** Starts a track in the next frame. */
  public start(number: number): void {
    this.queue.push(number);
  }

  /** True when nothing is playing and nothing more will happen. */
  public get isDone(): boolean {
    const isIdle = this.queue.length === 0 && this.activeTracks.length === 0;
    return isIdle && this.mixer.playing.length === 0;
  }

  /**
   * The part that repeats, when a pass has just ended and nothing else is left than what repeats
   * forever. With several such parts it is the longest.
   */
  public get completedLoop(): FrameRange | undefined {
    if (this.queue.length > 0) return undefined;
    // The sounds of a track that repeats are a part of its loop
    const sounds = this.mixer.playing.filter(({ source }) => !this.tracks[source]?.lastPass);
    const passes = [
      ...this.activeTracks.map(({ lastPass }) => lastPass),
      ...sounds.map(({ isEndless, passesDone, position, frameCount }) => {
        const endFrame = this.frame - position;
        const isWhole = isEndless && passesDone > 0;
        return isWhole ? { startFrame: endFrame - frameCount, endFrame } : undefined;
      }),
    ];
    const complete = passes.filter((pass) => pass !== undefined);
    if (complete.length < passes.length) return undefined;
    const length = ({ startFrame, endFrame }: FrameRange) => endFrame - startFrame;
    const [longest] = complete.sort((a, b) => length(b) - length(a));
    return longest?.endFrame === this.frame ? longest : undefined;
  }

  /** Runs the tracks up to the next frame. Call `play()` after it. */
  public run(): void {
    this.stepsLeft = MAX_STEPS;
    const queue = this.queue;
    this.queue = [];
    queue.forEach((number) => this.load(number));
    for (let channel = 0; channel < CHANNEL_COUNT; channel++) this.runTrack(channel);
  }

  /** Plays the frame: 240 samples. */
  public play(): Int16Array {
    const samples = this.mixer.nextFrame();
    this.frame++;
    for (const track of this.tracks) if (track) track.waited++;
    return samples;
  }

  /** The tracks that will do something more. */
  private get activeTracks(): RunningTrack[] {
    return this.tracks.filter(
      (track) => track !== undefined && track.instructions[track.position].wait !== Infinity,
    ) as RunningTrack[];
  }

  private load(number: number): void {
    const track = this.source.findTrack(number);
    if (!track) return;
    const { channel, instructions } = track;
    this.tracks[channel] = { instructions, position: 0, waited: 0, loops: [] };
    this.mixer.stop(channel);
    this.mixer.resetLevels(channel);
  }

  private runTrack(channel: number): void {
    for (;;) {
      const track = this.tracks[channel];
      const instruction = track?.instructions[track.position];
      if (!track || !instruction || track.waited !== instruction.wait) return;
      if (this.stepsLeft-- === 0) {
        throw new DcsExplorerError("damaged", "A track never comes to an end.");
      }
      track.waited = 0;
      track.position++;
      this.runInstruction(channel, track, instruction);
    }
  }

  private runInstruction(channel: number, track: RunningTrack, instruction: Instruction): void {
    const { code, operands } = instruction;
    switch (code) {
      case InstructionCode.end:
        this.tracks[channel] = undefined;
        this.mixer.stop(channel);
        this.mixer.resetLevels(channel);
        break;
      case InstructionCode.play:
        this.playSound(channel, operands);
        break;
      case InstructionCode.stop:
        this.stopChannel(operands[0]);
        break;
      case InstructionCode.startTrack:
        this.start((operands[0] << 8) | operands[1]);
        break;
      case InstructionCode.loopStart:
        track.loops.push({
          position: track.position,
          startFrame: this.frame,
          passesLeft: operands[0] || Infinity,
        });
        break;
      case InstructionCode.loopEnd:
        this.endLoop(track);
        break;
      default: {
        const change = levelChanges[code];
        if (!change) return;
        const frames = operands.length > 2 ? (operands[2] << 8) | operands[3] : 0;
        const target = checkChannel(operands[0]);
        this.mixer.changeLevel(channel, target, change, toSigned(operands[1]), frames);
      }
    }
  }

  private playSound(source: number, operands: readonly number[]): void {
    const channel = checkChannel(operands[0]);
    const address = toAddress(operands.slice(1, 4));
    const frameCount = this.source.readFrameCount(address);
    const open = () => this.source.openSound(address);
    this.mixer.play(channel, { open, source, frameCount, repeats: operands[4] });
  }

  private stopChannel(operand: number): void {
    const channel = checkChannel(operand);
    if (this.mixer.isPlaying(channel)) {
      this.mixer.stop(channel);
      this.mixer.resetLevels(channel);
    }
    this.tracks[channel] = undefined;
  }

  private endLoop(track: RunningTrack): void {
    const loop: OpenLoop | undefined = track.loops[track.loops.length - 1];
    if (loop === undefined) return;
    if (loop.passesLeft === Infinity) {
      track.lastPass = { startFrame: loop.startFrame, endFrame: this.frame };
      loop.startFrame = this.frame;
    } else if (--loop.passesLeft === 0) {
      track.loops.pop();
      return;
    }
    track.position = loop.position;
  }
}

function checkChannel(channel: number): number {
  if (channel < CHANNEL_COUNT) return channel;
  throw new DcsExplorerError("damaged", "A track uses a channel that doesn't exist.");
}
