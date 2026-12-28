/**
 * A sound that isn't from the loaded ROM has no old address to be called by, so it gets one that is
 * too high for a real pointer. They are even, as `Spaces` keeps a sound at an even or odd position.
 */
const FIRST_ADDRESS = 0x1000000;
const STEP = 2;

export const isNewSound = (address: number): boolean => address >= FIRST_ADDRESS;

/** The address for one more new sound. `addresses` has those of all sounds. */
export const nextNewSound = (addresses: Iterable<number>): number =>
  Math.max(FIRST_ADDRESS - STEP, ...[...addresses].filter(isNewSound)) + STEP;
