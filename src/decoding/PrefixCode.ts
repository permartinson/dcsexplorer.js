import type { BitReader } from "./BitReader.js";

type Node<T> = { value: T } | { zero: Node<T>; one: Node<T> };

export interface Codeword {
  readonly length: number;
  readonly bits: number;
}

/**
 * A variable-length code. The codewords are listed in order (all zeros first, all ones last), so
 * their lengths are enough to know the bits of each one.
 */
export class PrefixCode<T> {
  private readonly root: Node<T>;

  constructor(entries: readonly (readonly [length: number, value: T])[]) {
    let next = 0;
    const build = (depth: number): Node<T> => {
      const entry = entries[next];
      if (entry === undefined || entry[0] < depth) throw new Error("The code is not complete");
      if (entry[0] === depth) {
        next++;
        return { value: entry[1] };
      }
      return { zero: build(depth + 1), one: build(depth + 1) };
    };
    this.root = build(0);
    if (next !== entries.length) throw new Error("The code has too many entries");
  }

  read(reader: BitReader): T {
    let node = this.root;
    while (!("value" in node)) node = reader.readBit() === 0 ? node.zero : node.one;
    return node.value;
  }

  /** The codeword for each value, for writing. */
  codewords(): Map<T, Codeword> {
    const words = new Map<T, Codeword>();
    const visit = (node: Node<T>, length: number, bits: number): void => {
      if ("value" in node) {
        words.set(node.value, { length, bits });
        return;
      }
      visit(node.zero, length + 1, bits * 2);
      visit(node.one, length + 1, bits * 2 + 1);
    };
    visit(this.root, 0, 0);
    return words;
  }
}
