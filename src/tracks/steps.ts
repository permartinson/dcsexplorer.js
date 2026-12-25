import { DcsExplorerError } from "../DcsExplorerError.js";
import type { SoundFormat } from "../decoding/format.js";
import { InstructionCode, operandSizes, toSigned } from "./instructions.js";
import type { Instruction } from "./instructions.js";

const MAX_FRAME = Number.MAX_SAFE_INTEGER;
const MAX_WAIT = 0xfffe;
const MAX_FADE = 0xffff;
const MAX_REPEAT_TIME = 0xffff;
const MAX_BYTE = 0xff;

interface At {
  /** When it happens, in frames of 7.68 ms from the start of the track, one time through loops. */
  frame: number;
}

/** Plays a sound. What was playing on the channel stops. */
export interface PlayStep extends At {
  type: "play";
  /** The index of the sound in `rom.sounds`. */
  sound: number;
  channel: number;
  /** How many times in a row. 0: until something stops it. */
  repeats: number;
}

/** Stops what plays on the channel. */
export interface StopStep extends At {
  type: "stop";
  channel: number;
}

/** Changes the level of a channel, at once or little by little. */
export interface LevelStep extends At {
  type: "set-level" | "raise-level" | "lower-level";
  channel: number;
  /** From -128 to 127: the new level for `set-level`, and otherwise how much it changes. */
  level: number;
  /** How many frames the change takes. Undefined: at once. */
  fade?: number;
}

export interface StartTrackStep extends At {
  type: "start-track";
  track: number;
}

/** If the game has asked for a deferred track on the channel, it starts here. */
export interface StartDeferredStep extends At {
  type: "start-deferred";
  channel: number;
}

/** Sends a number to the game program, for example to move something in time with the sound. */
export interface SignalStep extends At {
  type: "signal";
  value: number;
  /**
   * Only in Indiana Jones and Judge Dredd, which always have it: how many frames it takes until the
   * signal is sent again, over and over. 0: it is sent once. The value 0 sends nothing, and stops
   * the signal that repeats.
   */
  every?: number;
}

/** What comes after is played `passes` times, until `loop-end`. 0: until another track starts. */
export interface LoopStartStep extends At {
  type: "loop-start";
  passes: number;
}

export interface LoopEndStep extends At {
  type: "loop-end";
}

/**
 * The last step. `end` stops the sound on the track's channel. `wait-forever` doesn't, and its
 * frame has no meaning.
 */
export interface EndStep extends At {
  type: "end" | "wait-forever";
}

/** Something that few or no games use. */
export interface OtherStep extends At {
  type: "other";
  code: number;
  operands: number[];
}

export type TrackStep =
  | PlayStep
  | StopStep
  | LevelStep
  | StartTrackStep
  | StartDeferredStep
  | SignalStep
  | LoopStartStep
  | LoopEndStep
  | EndStep
  | OtherStep;

type LevelType = LevelStep["type"];

const levelCodes: Readonly<Record<LevelType, { atOnce: number; fading: number }>> = {
  "set-level": { atOnce: InstructionCode.setLevel, fading: InstructionCode.fadeToLevel },
  "raise-level": { atOnce: InstructionCode.raiseLevel, fading: InstructionCode.fadeUp },
  "lower-level": { atOnce: InstructionCode.lowerLevel, fading: InstructionCode.fadeDown },
};

/** The type of the step that each code for a level gives. */
const levelTypes: ReadonlyMap<number, LevelType> = new Map(
  (Object.keys(levelCodes) as LevelType[]).flatMap((type): [number, LevelType][] => [
    [levelCodes[type].atOnce, type],
    [levelCodes[type].fading, type],
  ]),
);

/** What the steps can refer to in the game. */
export interface KnownParts {
  readonly soundAddresses: readonly number[];
  readonly channelCount: number;
  readonly format: SoundFormat;
  hasTrack(number: number): boolean;
}

const pair = (number: number) => [number >> 8, number & 0xff];

export function toSteps(
  instructions: readonly Instruction[],
  soundIndex: (instruction: Instruction) => number,
): TrackStep[] {
  let frame = 0;
  return instructions.map((instruction): TrackStep => {
    if (instruction.wait === Infinity) return { frame, type: "wait-forever" };
    frame += instruction.wait;
    return { frame, ...describe(instruction, soundIndex) } as TrackStep;
  });
}

function describe(
  instruction: Instruction,
  soundIndex: (instruction: Instruction) => number,
): object {
  const { code, operands } = instruction;
  const [first, second] = operands;
  const levelType = levelTypes.get(code);
  if (levelType) {
    const isFading = code === levelCodes[levelType].fading;
    const fade = isFading ? { fade: (operands[2] << 8) | operands[3] } : {};
    return { type: levelType, channel: first, level: toSigned(second), ...fade };
  }
  switch (code) {
    case InstructionCode.end:
      return { type: "end" };
    case InstructionCode.play:
      return {
        type: "play",
        sound: soundIndex(instruction),
        channel: first,
        repeats: operands[4],
      };
    case InstructionCode.stop:
      return { type: "stop", channel: first };
    case InstructionCode.startTrack:
      return { type: "start-track", track: (first << 8) | second };
    case InstructionCode.startDeferred:
      return { type: "start-deferred", channel: first };
    case InstructionCode.signal:
      return {
        type: "signal",
        value: first,
        ...(operands.length > 1 && { every: (second << 8) | operands[2] }),
      };
    case InstructionCode.loopStart:
      return { type: "loop-start", passes: first };
    case InstructionCode.loopEnd:
      return { type: "loop-end" };
    default:
      return { type: "other", code, operands: [...operands] };
  }
}

/**
 * The instructions for the steps, in the order of their frames. Steps on the same frame stay in the
 * order they have, and `wait-forever` is always last. Throws if the sound board couldn't run them.
 */
export function toInstructions(steps: readonly TrackStep[], known: KnownParts): Instruction[] {
  if (!Array.isArray(steps) || steps.length === 0) throw invalid("There are no steps.");
  steps.forEach(({ frame }) => check(frame, 0, MAX_FRAME, "frame"));
  const order = ({ type, frame }: TrackStep) => (type === "wait-forever" ? MAX_FRAME : frame);
  const sorted = [...(steps as readonly TrackStep[])].sort((a, b) => order(a) - order(b));
  const isLast = ({ type }: TrackStep) => type === "end" || type === "wait-forever";
  if (sorted.findIndex(isLast) !== sorted.length - 1) {
    throw invalid("A track must have one end, and nothing after it.");
  }
  checkLoops(sorted);
  let frame = 0;
  return sorted.map((step) => {
    const wait = step.frame - frame;
    frame = step.frame;
    if (step.type === "wait-forever") return { wait: Infinity, code: 0, operands: [] };
    if (wait > MAX_WAIT) throw invalid("There is too much time between two steps.");
    const [code, ...operands] = toBytes(step, known);
    return { wait, code, operands };
  });
}

/** Without a pause, a loop that goes on forever would stop the whole sound board. */
function checkLoops(steps: readonly TrackStep[]): void {
  const open: LoopStartStep[] = [];
  for (const step of steps) {
    if (step.type === "loop-start") open.push(step);
    if (step.type !== "loop-end") continue;
    const start = open.pop();
    if (start?.passes === 0 && start.frame === step.frame) {
      throw invalid("A part that repeats forever can't be empty.");
    }
  }
}

/** The steps that are nothing but a code. */
const plainCodes: Partial<Record<string, number>> = {
  "loop-end": InstructionCode.loopEnd,
  end: InstructionCode.end,
  "wait-forever": InstructionCode.end,
};

function toBytes(step: TrackStep, known: KnownParts): number[] {
  const channelOf = ({ channel }: { readonly channel: number }) =>
    check(channel, 0, known.channelCount - 1, "channel");
  switch (step.type) {
    case "play": {
      const address = known.soundAddresses[step.sound];
      if (address === undefined) throw invalid("There is no sound with that index.");
      const repeats = check(step.repeats, 0, MAX_BYTE, "repeats");
      return [
        InstructionCode.play,
        channelOf(step),
        address >> 16,
        ...pair(address & 0xffff),
        repeats,
      ];
    }
    case "stop":
      return [InstructionCode.stop, channelOf(step)];
    case "start-deferred":
      return [InstructionCode.startDeferred, channelOf(step)];
    case "start-track":
      if (!known.hasTrack(step.track)) throw invalid("There is no track with that number.");
      return [InstructionCode.startTrack, ...pair(step.track)];
    case "signal":
      return signalBytes(step, known.format);
    case "loop-start":
      return [InstructionCode.loopStart, check(step.passes, 0, MAX_BYTE, "passes")];
    case "set-level":
    case "raise-level":
    case "lower-level":
      return levelBytes(step, channelOf(step));
    case "other":
      return otherBytes(step, known.format);
    default: {
      const code = plainCodes[(step as TrackStep).type];
      if (code === undefined) throw invalid("There is a step of a type that doesn't exist.");
      return [code];
    }
  }
}

function levelBytes({ type, level, fade }: LevelStep, channel: number): number[] {
  const code = levelCodes[type][fade === undefined ? "atOnce" : "fading"];
  const value = check(level, -128, 127, "level") & 0xff;
  return [
    code,
    channel,
    value,
    ...(fade === undefined ? [] : pair(check(fade, 0, MAX_FADE, "fade"))),
  ];
}

function signalBytes({ value, every }: SignalStep, format: SoundFormat): number[] {
  const bytes = [InstructionCode.signal, check(value, 0, MAX_BYTE, "value")];
  if (format === "1993-early") {
    return [...bytes, ...pair(check(every ?? 0, 0, MAX_REPEAT_TIME, "every"))];
  }
  if (every !== undefined) throw invalid("The game can't repeat signals.");
  return bytes;
}

function otherBytes({ code, operands }: OtherStep, format: SoundFormat): number[] {
  const isKnown = Object.values(InstructionCode).some((known) => known === code);
  if (isKnown || operands.length !== operandSizes[format][code]) {
    throw invalid("There is a step with a code that can't be used.");
  }
  return [code, ...operands.map((operand) => check(operand, 0, MAX_BYTE, "operands"))];
}

function check(value: number, min: number, max: number, name: string): number {
  if (Number.isInteger(value) && value >= min && value <= max) return value;
  throw invalid(`A step has a ${name} that can't be used.`);
}

const invalid = (message: string) => new DcsExplorerError("invalid-track", message);
