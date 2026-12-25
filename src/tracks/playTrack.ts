import { DcsExplorerError } from "../DcsExplorerError.js";
import { DEFAULT_LEVEL } from "../decoding/level.js";
import { InstructionCode, toAddress, toSigned } from "./instructions.js";
import type { Instruction } from "./instructions.js";

/** More than any real track needs. Stops a damaged track that would go on for ages. */
const MAX_STEPS = 100_000;

/** A sound as it is played at one place in a track. Times are in frames of 7.68 ms. */
export interface PlayedSound {
  readonly address: number;
  readonly channel: number;
  readonly level: number;
  /** How many times the sound is played in a row. 0: until something stops it. */
  readonly repeats: number;
  readonly startFrame: number;
  /** How long it sounds. If it is played until something stops it and nothing does: once. */
  frameCount: number;
}

/** A place where the track starts another one. */
export interface TrackEvent {
  readonly startFrame: number;
  /**
   * `start-track`: starts the track with the number `track`. `start-deferred`: if the game has
   * asked for a deferred track on the channel, it starts here, in time with the music.
   */
  readonly type: "start-track" | "start-deferred";
  readonly track?: number;
  readonly channel?: number;
}

export interface FrameRange {
  readonly startFrame: number;
  readonly endFrame: number;
}

export interface Playback {
  readonly sounds: readonly PlayedSound[];
  readonly events: readonly TrackEvent[];
  /** The part that is repeated until something else stops the track. */
  readonly loop: FrameRange | undefined;
  readonly frameCount: number;
}

interface OpenLoop {
  readonly start: number;
  readonly startFrame: number;
  passesLeft: number;
}

/** Follows a track from its start, one time through the part that is repeated forever. */
class TrackPlayer {
  private readonly sounds: PlayedSound[] = [];
  private readonly events: TrackEvent[] = [];
  private readonly levels = new Map<number, number>();
  private readonly playing = new Map<number, PlayedSound>();
  private readonly openLoops: OpenLoop[] = [];
  private loop: FrameRange | undefined;
  private frame = 0;

  constructor(
    private readonly instructions: readonly Instruction[],
    private readonly ownChannel: number,
    private readonly frameCountOf: (address: number) => number,
  ) {}

  public play(): Playback {
    let next: number | undefined = 0;
    for (let steps = 0; next !== undefined; steps++) {
      if (steps > MAX_STEPS) {
        throw new DcsExplorerError("damaged", "A track never comes to an end.");
      }
      next = this.step(next);
    }
    const { sounds, events } = this;
    const loop = this.loop ?? this.loopOfLastSound();
    const ends = sounds.map(({ startFrame, frameCount }) => startFrame + frameCount);
    return { sounds, events, loop, frameCount: loop?.endFrame ?? Math.max(this.frame, ...ends) };
  }

  /** Runs one instruction. Returns the position of the next, or undefined at the end. */
  private step(position: number): number | undefined {
    const instruction = this.instructions[position];
    if (instruction === undefined || instruction.wait === Infinity) return undefined;
    this.frame += instruction.wait;
    switch (instruction.code) {
      case InstructionCode.end:
        this.stopChannel(this.ownChannel);
        return undefined;
      case InstructionCode.loopStart:
        this.openLoops.push({
          start: position + 1,
          startFrame: this.frame,
          passesLeft: instruction.operands[0] || Infinity,
        });
        return position + 1;
      case InstructionCode.loopEnd:
        return this.endLoop(position);
      case InstructionCode.stop:
        this.stopChannel(instruction.operands[0]);
        return instruction.operands[0] === this.ownChannel ? undefined : position + 1;
      default:
        this.run(instruction);
        return position + 1;
    }
  }

  private endLoop(position: number): number | undefined {
    const loop: OpenLoop | undefined = this.openLoops[this.openLoops.length - 1];
    // A track in Junk Yard ends a loop that never started. The sound board ignores that.
    if (loop === undefined) return position + 1;
    if (loop.passesLeft === Infinity) {
      this.loop = { startFrame: loop.startFrame, endFrame: this.frame };
      this.playing.forEach((_, channel) => this.stopChannel(channel));
      return undefined;
    }
    loop.passesLeft--;
    if (loop.passesLeft > 0) return loop.start;
    this.openLoops.pop();
    return position + 1;
  }

  private run({ code, operands }: Instruction) {
    const [channel] = operands;
    switch (code) {
      case InstructionCode.play:
        this.playSound(channel, toAddress(operands.slice(1, 4)), operands[4]);
        break;
      case InstructionCode.startTrack:
        this.events.push({
          startFrame: this.frame,
          type: "start-track",
          track: (operands[0] << 8) | operands[1],
        });
        break;
      case InstructionCode.startDeferred:
        this.events.push({ startFrame: this.frame, type: "start-deferred", channel });
        break;
      default:
        this.changeLevel(code, channel, toSigned(operands[1] ?? 0));
    }
  }

  private playSound(channel: number, address: number, repeats: number) {
    this.stopChannel(channel);
    const sound = {
      address,
      channel,
      level: this.levels.get(channel) ?? DEFAULT_LEVEL,
      repeats,
      startFrame: this.frame,
      frameCount: this.frameCountOf(address) * (repeats || 1),
    };
    this.sounds.push(sound);
    this.playing.set(channel, sound);
  }

  /** Ends the sound that is playing on the channel, or lets it go on until now. */
  private stopChannel(channel: number) {
    const sound = this.playing.get(channel);
    if (sound === undefined) return;
    const played = this.frame - sound.startFrame;
    sound.frameCount = sound.repeats === 0 ? played : Math.min(sound.frameCount, played);
    this.playing.delete(channel);
  }

  /** Fades count as if they were done at once. */
  private changeLevel(code: number, channel: number, value: number) {
    const level = this.levels.get(channel) ?? DEFAULT_LEVEL;
    const limit = (changed: number) => Math.max(-128, Math.min(127, changed));
    switch (code) {
      case InstructionCode.setLevel:
      case InstructionCode.fadeToLevel:
        this.levels.set(channel, value);
        break;
      case InstructionCode.raiseLevel:
      case InstructionCode.fadeUp:
        this.levels.set(channel, limit(level + value));
        break;
      case InstructionCode.lowerLevel:
      case InstructionCode.fadeDown:
        this.levels.set(channel, limit(level - value));
        break;
    }
  }

  /** A track can also end by waiting forever while a sound repeats. */
  private loopOfLastSound(): FrameRange | undefined {
    const sound = [...this.playing.values()].find(({ repeats }) => repeats === 0);
    return sound && { startFrame: sound.startFrame, endFrame: sound.startFrame + sound.frameCount };
  }
}

export function playTrack(
  instructions: readonly Instruction[],
  ownChannel: number,
  frameCountOf: (address: number) => number,
): Playback {
  return new TrackPlayer(instructions, ownChannel, frameCountOf).play();
}
