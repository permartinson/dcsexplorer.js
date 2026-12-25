import { DcsExplorerError } from "../DcsExplorerError.js";

/** Reads bits from a byte array, highest bit first. */
export class BitReader {
  private readonly bytes: Uint8Array;
  private bitPosition: number;

  constructor(bytes: Uint8Array, byteOffset: number) {
    this.bytes = bytes;
    this.bitPosition = byteOffset * 8;
  }

  /** The offset of the first byte that has not been read at all. */
  get byteOffset(): number {
    return Math.ceil(this.bitPosition / 8);
  }

  readBit(): number {
    const byte = this.bytes[this.bitPosition >> 3];
    if (byte === undefined) {
      throw new DcsExplorerError("damaged", "A sound continues past the end of its ROM file.");
    }
    const bit = (byte >> (7 - (this.bitPosition & 7))) & 1;
    this.bitPosition++;
    return bit;
  }

  readUnsigned(bitCount: number): number {
    let value = 0;
    for (let i = 0; i < bitCount; i++) value = value * 2 + this.readBit();
    return value;
  }

  readSigned(bitCount: number): number {
    let value = -this.readBit();
    for (let i = 1; i < bitCount; i++) value = value * 2 + this.readBit();
    return value;
  }
}
