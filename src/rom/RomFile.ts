export interface RomChecksum {
  /** The checksum in the catalog. It is always 0 for the first file. */
  readonly stored: number;
  /** The checksum calculated from the bytes of the file. */
  readonly calculated: number;
  /** True if they are the same. */
  readonly isValid: boolean;
}

/** One of the sound ROMs of a game. */
export interface RomFile {
  /** The number in the name of the chip: 2 for U2 or S2, 3 for U3 or S3 and so on. */
  readonly chip: number;
  /**
   * Its place in the array that was given to `load()`, for example to find its file name. Undefined
   * for a ROM that `rom.expand()` has added.
   */
  readonly inputIndex: number | undefined;
  /** The size in bytes. */
  readonly size: number;
  readonly checksum: RomChecksum;
}

/** One 8-bit sum of the bytes at even positions, and one of those at odd positions. */
export function calculateChecksum(bytes: Uint8Array): number {
  let even = 0;
  let odd = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    even += bytes[i];
    odd += bytes[i + 1];
  }
  return ((even & 0xff) << 8) | (odd & 0xff);
}

export function compareChecksum(bytes: Uint8Array, stored: number): RomChecksum {
  const calculated = calculateChecksum(bytes);
  return { stored, calculated, isValid: stored === calculated };
}
