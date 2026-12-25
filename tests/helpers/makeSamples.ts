const SAMPLE_RATE = 31250;

/** A few tones that change slowly, and some noise that is the same every time. */
export function makeSamples(length: number, seed = 1): Int16Array {
  let random = seed;
  return Int16Array.from({ length }, (_, i) => {
    const time = i / SAMPLE_RATE;
    random = (random * 16807) % 2147483647;
    const tones = [220, 660, 1500, 3100, 9000].map(
      (frequency, n) => Math.sin(2 * Math.PI * frequency * seed * time) / (n + 1),
    );
    const noise = random / 2147483647 - 0.5;
    const loudness = 2500 * (1 + 0.5 * Math.sin(12 * time));
    return loudness * (tones.reduce((sum, value) => sum + value, 0) + noise);
  });
}
