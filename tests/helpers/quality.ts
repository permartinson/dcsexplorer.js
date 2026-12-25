/** How much stronger the sound is than the error, in dB. Higher is better. */
export function signalToNoise(
  wanted: ArrayLike<number>,
  actual: ArrayLike<number>,
  { start = 0, end = wanted.length } = {},
): number {
  let signal = 0;
  let noise = 0;
  for (let i = start; i < end; i++) {
    signal += wanted[i] ** 2;
    noise += (wanted[i] - actual[i]) ** 2;
  }
  return 10 * Math.log10(signal / noise);
}
