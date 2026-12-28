import { DcsExplorerError } from "../DcsExplorerError.js";
import { readNumber } from "./catalog.js";
import type { Catalog } from "./catalog.js";

const POINTER_SIZE = 3;
const CHIP_MASK = 7;
const NO_TRACK = 0xffffff;

/** Where something is: which file (the first is 0), and the position in it. */
export interface FilePosition {
  readonly file: number;
  readonly offset: number;
}

/** The bytes of the sound ROMs, and how the pointers in them work. */
export class RomContext {
  /** The new addresses of the sounds that have moved, by their old ones. */
  public movedSounds: ReadonlyMap<number, number> = new Map();
  /** Goes up every time something changes. */
  public revision = 0;

  constructor(
    public data: readonly Uint8Array[],
    public catalog: Catalog,
  ) {}

  /** Where the sound is now, by the address that it had when the ROM was loaded. */
  public locateSound(address: number): FilePosition {
    return this.locate(this.movedSounds.get(address) ?? address);
  }

  /** The file and position for an address, which is how the ROM writes its 3-byte pointers. */
  public locate(address: number): FilePosition {
    const file = (address >> this.catalog.chipShift) & CHIP_MASK;
    const offset = address & ((1 << this.catalog.chipShift) - 1);
    if (offset >= (this.data[file]?.length ?? 0)) {
      throw new DcsExplorerError(
        "damaged",
        "A pointer in the ROM goes to a place that doesn't exist.",
      );
    }
    return { file, offset };
  }

  /** The address for a file and position: the opposite of `locate()`. */
  public addressOf({ file, offset }: FilePosition): number {
    return (file << this.catalog.chipShift) | offset;
  }

  /** Where the list of tracks has the address of the track. */
  public trackPointer(number: number): FilePosition {
    return this.locate(this.catalog.trackListPointer + number * POINTER_SIZE);
  }

  /** Reads a number, highest byte first. */
  public read(address: number, byteCount: number): number {
    const { file, offset } = this.locate(address);
    if (offset + byteCount > this.data[file].length) {
      throw new DcsExplorerError(
        "damaged",
        "Something in the ROM continues past the end of a file.",
      );
    }
    return readNumber(this.data[file], offset, byteCount);
  }

  /** The address of every track, by its number. Many numbers aren't used. */
  public trackAddresses(): Map<number, number> {
    const { trackListPointer, trackCount } = this.catalog;
    const addresses = new Map<number, number>();
    for (let number = 0; number < trackCount; number++) {
      const address = this.read(trackListPointer + number * POINTER_SIZE, POINTER_SIZE);
      if (address !== NO_TRACK) addresses.set(number, address);
    }
    return addresses;
  }
}
