import { createTransform } from "../decoding/decodeSound.js";
import type { SoundReader } from "../decoding/decodeSound.js";
import type { SoundFormat } from "../decoding/format.js";
import { FRAME_BUFFER_SIZE } from "../decoding/InverseTransform.js";
import { mixGains, multiplierForLevel } from "../decoding/level.js";

export const CHANNEL_COUNT = 8;

/** Levels are kept in steps of 1/64, so that a fade can move a little for each frame. */
const LEVEL_STEPS = 64;
const MAX_LEVEL = 8191;

interface Fade {
  level: number;
  target: number;
  change: number;
  framesLeft: number;
}

interface PlayingSound {
  readonly open: () => SoundReader;
  /** The channel of the track that plays it. */
  readonly source: number;
  readonly frameCount: number;
  passesDone: number;
  /** Infinity: until something stops it. */
  repeatsLeft: number;
  framesLeft: number;
  reader: SoundReader;
}

export type LevelChange = "set" | "raise" | "lower";

/** A new sound. `repeats` 0: until something stops it. */
export interface NewSound {
  readonly open: () => SoundReader;
  readonly source: number;
  readonly frameCount: number;
  readonly repeats: number;
}

/** A sound that is playing. `position` is the frame that comes next. */
export interface SoundState {
  readonly source: number;
  readonly frameCount: number;
  readonly passesDone: number;
  readonly position: number;
  readonly isEndless: boolean;
}

const noFade = (): Fade => ({ level: 0, target: 0, change: 0, framesLeft: 0 });

const limit = (level: number) => Math.max(-MAX_LEVEL, Math.min(MAX_LEVEL, level));

/**
 * The part of the sound board that plays sounds: eight channels that are added together before the
 * inverse transform, with the same rounding as in the board. Every channel has a level from each
 * of the others, since a track can turn down what other tracks play. The levels are added.
 */
export class Mixer {
  private readonly sounds: (PlayingSound | undefined)[] = Array.from({ length: CHANNEL_COUNT });
  /** `fades[channel][source]`: what the track on the channel `source` has set for `channel`. */
  private readonly fades: Fade[][] = Array.from({ length: CHANNEL_COUNT }, () =>
    Array.from({ length: CHANNEL_COUNT }, noFade),
  );
  /** The channel of the track that last played something on each channel. */
  private readonly sources: (number | undefined)[] = Array.from({ length: CHANNEL_COUNT });
  private multipliers: readonly number[];
  private readonly transform;

  constructor(private readonly format: SoundFormat) {
    this.multipliers = Array<number>(CHANNEL_COUNT).fill(multiplierForLevel(0, format));
    this.transform = createTransform(format);
  }

  /** The sounds that are playing. */
  public get playing(): SoundState[] {
    return this.sounds.flatMap((sound) => {
      if (!sound) return [];
      const { source, frameCount, passesDone, framesLeft, repeatsLeft } = sound;
      const position = frameCount - framesLeft;
      return [{ source, frameCount, passesDone, position, isEndless: repeatsLeft === Infinity }];
    });
  }

  public isPlaying(channel: number): boolean {
    return this.sounds[channel] !== undefined;
  }

  public play(channel: number, { open, source, frameCount, repeats }: NewSound): void {
    this.stop(channel);
    if (frameCount === 0) return;
    this.sounds[channel] = {
      open,
      source,
      frameCount,
      passesDone: 0,
      repeatsLeft: repeats || Infinity,
      framesLeft: frameCount,
      reader: open(),
    };
    const oldSource = this.sources[channel];
    if (oldSource !== undefined && oldSource !== source) {
      this.fades[channel][oldSource] = noFade();
    }
    this.sources[channel] = source;
  }

  public stop(channel: number): void {
    this.sounds[channel] = undefined;
  }

  /** Removes everything that the track on the channel has done to the levels. */
  public resetLevels(source: number): void {
    for (const fades of this.fades) {
      fades[source] = noFade();
    }
  }

  /** `value` is from -128 to 127, and `frames` is how long the change takes. */
  public changeLevel(
    source: number,
    channel: number,
    kind: LevelChange,
    value: number,
    frames: number,
  ): void {
    const fade = this.fades[channel][source];
    const step = value * LEVEL_STEPS;
    const wanted = { set: step, raise: fade.level + step, lower: fade.level - step }[kind];
    fade.framesLeft = frames;
    fade.target = limit(wanted);
    if (frames === 0) fade.level = fade.target;
    else fade.change = Math.trunc((wanted - fade.level) / frames);
  }

  /** The next 240 samples. New levels are heard from the frame after. */
  public nextFrame(): Int16Array {
    const playing = this.sounds.flatMap((sound, channel) => (sound ? [{ sound, channel }] : []));
    const { multipliers, shift } = mixGains(
      playing.map(({ channel }) => this.multipliers[channel]),
    );
    const mix = new Int16Array(FRAME_BUFFER_SIZE);
    playing.forEach(({ sound, channel }, i) => {
      sound.reader.addFrame(mix, multipliers[i]);
      this.advance(sound, channel);
    });
    this.updateLevels();
    return this.transform.transform(mix, shift);
  }

  private advance(sound: PlayingSound, channel: number): void {
    sound.framesLeft--;
    if (sound.framesLeft > 0) return;
    sound.passesDone++;
    sound.repeatsLeft--;
    if (sound.repeatsLeft === 0) {
      this.stop(channel);
      this.sources[channel] = undefined;
      return;
    }
    sound.framesLeft = sound.frameCount;
    sound.reader = sound.open();
  }

  private updateLevels(): void {
    this.multipliers = this.fades.map((fades) => {
      let sum = 0;
      for (const fade of fades) {
        if (fade.framesLeft === 1) fade.level = fade.target;
        else if (fade.framesLeft > 1) fade.level = limit(fade.level + fade.change);
        if (fade.framesLeft > 0) fade.framesLeft--;
        sum += fade.level;
      }
      return multiplierForLevel(Math.floor(limit(sum) / LEVEL_STEPS), this.format);
    });
  }
}
