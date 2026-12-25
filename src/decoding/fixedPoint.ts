// The sound board's processor calculates with 16-bit integers that stand for fractions (32768 is
// 1.0). The rounding below is the processor's own, which makes the result exact to the last bit.

const FRACTION_ONE = 65536;

export function saturate(value: number): number {
  return Math.max(-32768, Math.min(32767, value));
}

/** Keeps the lowest 16 bits, as a signed number. */
export function wrap(value: number): number {
  return (value << 16) >> 16;
}

/** The product of two signed fractions, before rounding. */
export function product(a: number, b: number): number {
  return a * b * 2;
}

/** Rounds a sum of products to 16 bits. */
export function round(sum: number): number {
  return wrap(Math.floor((sum + 0x8000) / FRACTION_ONE));
}

/** Adds a product to `sum` and rounds. */
export function addAndRound(sum: number, lastProduct: number): number {
  return roundHalfToEven(sum + (lastProduct | 0), lastProduct);
}

/** Subtracts a product from `sum` and rounds. */
export function subtractAndRound(sum: number, lastProduct: number): number {
  return roundHalfToEven(sum - (lastProduct | 0), lastProduct);
}

/** When the last product ends in exactly one half, the result becomes an even number. */
function roundHalfToEven(sum: number, lastProduct: number): number {
  const rounded = Math.floor((sum + 0x8000) / FRACTION_ONE);
  return wrap((lastProduct & 0xffff) === 0x8000 ? rounded & ~1 : rounded);
}
