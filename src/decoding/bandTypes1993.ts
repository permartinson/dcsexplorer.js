import { PrefixCode } from "./PrefixCode.js";

interface BandTypeChange {
  readonly change: number;
  /** Switches between samples that are stored as they are and as differences. */
  readonly switches: boolean;
}

type Entry = readonly [length: number, value: BandTypeChange];
const keep = (length: number, change: number): Entry => [length, { change, switches: false }];
const flip = (length: number, change: number): Entry => [length, { change, switches: true }];

/** The change in a band's type since the frame before, in type 1 sounds from 1993. */
// prettier-ignore
export const bandTypeChangeCode1993 = new PrefixCode<BandTypeChange>([
  keep(2, -1), flip(5, 0), flip(6, -1), keep(9, 4), flip(12, -3), keep(12, -4),
  keep(12, 6), keep(15, 8), flip(19, 9), flip(19, -8), keep(19, -7), keep(19, 10),
  keep(18, -6), keep(19, 14), keep(20, -9), keep(20, 13), keep(16, -5), flip(14, 3),
  keep(17, 9), flip(20, -7), flip(20, 8), keep(20, -11), flip(20, -9), flip(18, 6),
  flip(16, -4), keep(20, 11), flip(20, 10), keep(26, -15), keep(26, -14), flip(28, -10),
  flip(29, -13), flip(30, 12), flip(30, 13), flip(27, -11), flip(26, -14), flip(26, 14),
  flip(26, 15), keep(25, -13), flip(24, -12), keep(24, -12), flip(24, -15), flip(24, -16),
  flip(23, 11), keep(21, 12), keep(20, -8), flip(20, 7), flip(20, -5), flip(20, -6),
  keep(20, -10), flip(17, 5), flip(16, 4), keep(14, 7), flip(11, 2), keep(11, 5),
  flip(9, -2), keep(9, -3), flip(8, 1), keep(8, 3), keep(5, -2), keep(5, 2),
  keep(3, 1), keep(1, 0),
]);
