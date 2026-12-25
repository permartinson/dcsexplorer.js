/** The first file starts with a jump over a text, such as `World Cup Soccer (c)1993 Williams`. */
const TEXT_START = 4;
const MAX_LENGTH = 100;
const PRINTABLE = /^[\x20-\x7e]+/;

export interface GameInfo {
  /** The name and copyright, or an empty text if the file has none. */
  readonly name: string;
}

export function readGameInfo(file: Uint8Array): GameInfo {
  const text = String.fromCharCode(...file.subarray(TEXT_START, TEXT_START + MAX_LENGTH));
  return { name: PRINTABLE.exec(text)?.[0].trim() ?? "" };
}
