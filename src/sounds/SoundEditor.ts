import { DcsExplorerError } from "../DcsExplorerError.js";
import { SAMPLES_PER_FRAME } from "../decoding/InverseTransform.js";
import { readFrameCount } from "../decoding/decodeSound.js";
import { encodeSound } from "../encoding/encodeSound.js";
import { BAND_COUNT } from "../decoding/bands.js";
import { framesFor, HIGHEST_FREQUENCY } from "../encoding/frequencies.js";
import type { RomContext } from "../rom/RomContext.js";
import { EncodedSound } from "./EncodedSound.js";
import type { EncodeOptions } from "./EncodedSound.js";

/** Two bytes after each new sound keep the checksum of the file as it was. */
const CHECKSUM_SIZE = 2;
const LONGEST_SOUND = 0xffff;

/** The place of a sound in the ROM. */
export interface SoundPlace {
  readonly address: number;
  readonly level: number;
  /** How many bytes the sound that is there now takes. */
  readonly size: number;
}

interface Edit {
  readonly file: number;
  readonly offset: number;
  readonly original: Uint8Array;
}

/** Changes the sounds in the ROM. The methods are described in `Sounds`. */
export class SoundEditor {
  private readonly edits = new Map<number, Edit>();

  constructor(private readonly ctx: RomContext) {}

  public get addresses(): ReadonlySet<number> {
    return new Set(this.edits.keys());
  }

  /** The indices of the files that aren't as they were when they were loaded. */
  public get changedFiles(): ReadonlySet<number> {
    const isChanged = ({ file, offset, original }: Edit) =>
      original.some((byte, i) => byte !== this.ctx.data[file][offset + i]);
    return new Set([...this.edits.values()].filter(isChanged).map(({ file }) => file));
  }

  public roomAt({ address, size }: Pick<SoundPlace, "address" | "size">): number {
    return Math.max(0, (this.edits.get(address)?.original.length ?? size) - CHECKSUM_SIZE);
  }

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
    const room = this.roomAt(place);
    const size = Math.min(maxSize ?? room, room);
    const { format } = this.ctx.catalog;
    const startsAtOdd = address % 2 === 1;
    const request = { samples: wanted, level, maxSize: size, settings, format, startsAtOdd };
    const result = encodeSound(request);
    if (!result) {
      throw new DcsExplorerError("no-room", `The sound can't be made as small as ${size} bytes.`);
    }
    return new EncodedSound({ ...result, address, level });
  }

  public edit(place: SoundPlace, { bytes }: EncodedSound): void {
    const { address, size } = place;
    const room = this.roomAt(place);
    if (bytes.length > room) {
      throw new DcsExplorerError(
        "no-room",
        `The sound takes ${bytes.length} bytes, and there is room for ${room}.`,
      );
    }
    const { file, offset } = this.ctx.locate(address);
    const data = this.ctx.data[file];
    const edit = this.edits.get(address) ?? {
      file,
      offset,
      original: data.slice(offset, offset + size),
    };
    const replacement = new Uint8Array(edit.original.length);
    replacement.set(bytes);
    balance(replacement, edit.original);
    data.set(replacement, offset);
    this.edits.set(address, edit);
  }

  /** Puts back the sound that was at the address. Returns false if it hasn't been changed. */
  public revert(address: number): boolean {
    const edit = this.edits.get(address);
    if (!edit) return false;
    this.ctx.data[edit.file].set(edit.original, edit.offset);
    return this.edits.delete(address);
  }

  /** `DcsSound` has a frame after the end, where the sound fades out. It isn't encoded. */
  private withoutFadeOut(address: number, samples: Int16Array): Int16Array {
    const edit = this.edits.get(address);
    const { file, offset } = this.ctx.locate(address);
    const frameCounts = [
      readFrameCount(this.ctx.data[file], offset),
      ...(edit ? [readFrameCount(edit.original, 0)] : []),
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

/** Makes both sums in the checksum the same as for the old bytes, with the last two bytes. */
function balance(bytes: Uint8Array, old: Uint8Array): void {
  const differences = [0, 0];
  bytes.forEach((byte, i) => (differences[i % 2] += old[i] - byte));
  for (let i = bytes.length - CHECKSUM_SIZE; i < bytes.length; i++) bytes[i] = differences[i % 2];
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
