/** Writes numbers of any number of bits, highest bit first. */
export class BitWriter {
  private readonly bytes: number[] = [];
  private current = 0;
  private bitCount = 0;

  public write(value: number, length: number): void {
    for (let bit = length - 1; bit >= 0; bit--) {
      this.current = (this.current << 1) | ((value >> bit) & 1);
      if (++this.bitCount === 8) {
        this.bytes.push(this.current);
        this.current = 0;
        this.bitCount = 0;
      }
    }
  }

  /** All bytes so far. The last one is filled with zeros. */
  public toBytes(): number[] {
    if (this.bitCount === 0) return [...this.bytes];
    return [...this.bytes, this.current << (8 - this.bitCount)];
  }
}
