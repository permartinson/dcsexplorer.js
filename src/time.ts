import { SAMPLES_PER_FRAME } from "./decoding/InverseTransform.js";

/** Samples per second. The same in all games. */
export const SAMPLE_RATE = 31250;

/** The sound board does everything in frames: 240 samples, or 7.68 ms. */
export const FRAME_SECONDS = SAMPLES_PER_FRAME / SAMPLE_RATE;
