import { describe, expect, test } from "vitest";
import { BitReader } from "../src/decoding/BitReader.js";
import { sampleCodes, TWO_ZEROS } from "../src/decoding/codebooks.js";
import { FRAME_BUFFER_SIZE, InverseTransform } from "../src/decoding/InverseTransform.js";
import { frameGain } from "../src/decoding/level.js";
import { PrefixCode } from "../src/decoding/PrefixCode.js";

describe("decoding", () => {
  test("reads signed numbers across byte boundaries", () => {
    const reader = new BitReader(new Uint8Array([0b10111111, 0b10000000]), 0);
    expect(reader.readSigned(3)).toBe(-3);
    expect(reader.readSigned(6)).toBe(-1);
  });

  test("stops at the end of the file", () => {
    expect(() => new BitReader(new Uint8Array(1), 1).readBit()).toThrow(/past the end/);
  });

  test("rejects a code that isn't complete", () => {
    expect(() => new PrefixCode([[1, 0]])).toThrow(/not complete/);
  });

  test("reads two zeros as one codeword", () => {
    expect(sampleCodes[0].read(new BitReader(new Uint8Array([0x80]), 0))).toBe(TWO_ZEROS);
  });

  test("turns silence into silence", () => {
    const output = new InverseTransform().transform(new Int16Array(FRAME_BUFFER_SIZE), 0);
    expect(output.every((sample) => sample === 0)).toBe(true);
  });

  test("makes a higher level louder", () => {
    const loudness = (level: number) => {
      const { multiplier, shift } = frameGain(level, "1994");
      return multiplier / 2 ** shift;
    };
    expect(loudness(127)).toBeGreaterThan(loudness(100));
    expect(loudness(100)).toBeGreaterThan(loudness(-128));
  });
});
