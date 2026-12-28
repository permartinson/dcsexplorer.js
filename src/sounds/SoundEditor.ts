import { DcsExplorerError } from "../DcsExplorerError.js";
import { SAMPLES_PER_FRAME } from "../decoding/InverseTransform.js";
import { readFrameCount } from "../decoding/decodeSound.js";
import { encodeSound } from "../encoding/encodeSound.js";
import { BAND_COUNT } from "../decoding/bands.js";
import { framesFor, HIGHEST_FREQUENCY } from "../encoding/frequencies.js";
import type { RomChanges } from "../rom/RomChanges.js";
import type { RomContext } from "../rom/RomContext.js";
import { EncodedSound } from "./EncodedSound.js";
import type { EncodeOptions } from "./EncodedSound.js";

const LONGEST_SOUND = 0xffff;

/** The sound to replace. */
export interface SoundPlace {
  readonly address: number;
  readonly level: number;
}

/** Changes the sounds in the ROM. The methods are described in `Sounds`. */
export class SoundEditor {
  constructor(
    private readonly ctx: RomContext,
    private readonly changes: RomChanges,
  ) {}

  public encode(
    place: SoundPlace,
    samples: Int16Array,
    { maxSize, ...settings }: EncodeOptions,
  ): EncodedSound {
    const { address, level } = place;
    checkSettings({ maxSize, ...settings });
    const wanted = this.withoutFadeOut(address, samples);
    if (wanted.length === 0 || framesFor(wanted.length) > LONGEST_SOUND) {
      throw new DcsExplorerError("invalid-sound", "The sound is empty or too long.");
    }
    // It only gets larger than the old one when it is asked to, because it has to move then
    const size =
      maxSize === undefined
        ? this.changes.roomAt(address)
        : Math.min(maxSize, this.changes.largestRoomFor(address));
    const { format } = this.ctx.catalog;
    const startsAtOdd = address % 2 === 1;
    const request = { samples: wanted, level, maxSize: size, settings, format, startsAtOdd };
    const result = encodeSound(request);
    if (!result) {
      throw new DcsExplorerError("no-room", `The sound can't be made as small as ${size} bytes.`);
    }
    return new EncodedSound({ ...result, address, level });
  }

  public edit({ address }: SoundPlace, { bytes }: EncodedSound): void {
    this.changes.replaceSound(address, bytes);
  }

  /** `DcsSound` has a frame after the end, where the sound fades out. It isn't encoded. */
  private withoutFadeOut(address: number, samples: Int16Array): Int16Array {
    const now = this.ctx.locateSound(address);
    const frameCounts = [
      readFrameCount(this.ctx.data[now.file], now.offset),
      this.changes.loadedFrameCount(address),
    ];
    const isExported = frameCounts.some(
      (count) => samples.length === (count + 1) * SAMPLES_PER_FRAME,
    );
    const end = samples.length - SAMPLES_PER_FRAME;
    const fadeOut = samples.subarray(end + SAMPLES_PER_FRAME / 2);
    return isExported && fadeOut.every((sample) => sample === 0)
      ? samples.subarray(0, end)
      : samples;
  }
}

function checkSettings({ maxSize, highCut, bandQuality = [], sections = [] }: EncodeOptions): void {
  const isValid =
    (maxSize === undefined || maxSize >= 0) &&
    (highCut === undefined || (highCut > 0 && highCut <= HIGHEST_FREQUENCY)) &&
    bandQuality.length <= BAND_COUNT &&
    bandQuality.every(Number.isFinite) &&
    sections.every(
      ({ start, end, quality }) => start >= 0 && end > start && Number.isFinite(quality),
    );
  if (!isValid) {
    throw new DcsExplorerError(
      "invalid-sound",
      "Some of the settings for the sound can't be used.",
    );
  }
}
