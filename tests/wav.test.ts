import { describe, expect, test } from "vitest";
import { DcsSound } from "../src/DCSExplorer.js";

describe("WAV files", () => {
  test("have the length and the samples", () => {
    const file = new DcsSound({ samples: new Int16Array([1, -1]), address: 0, level: 100 }).toWav();
    expect(file).toHaveLength(48);
    expect(new DataView(file.buffer).getUint32(24, true)).toBe(31250);
    expect([...file.subarray(44)]).toEqual([1, 0, 255, 255]);
  });
});
