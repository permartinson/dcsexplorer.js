/**
 * Why the library couldn't do something:
 *
 * - `not-a-dcs-rom`: none of the files is the first sound ROM (U2 or S2) of a DCS game.
 * - `unsupported-format`: sounds can't be replaced in the games from 1993 yet.
 * - `missing-file`: one of the game's sound ROMs isn't among the files.
 * - `several-games`: the files have the first sound ROM of more than one game or version.
 * - `damaged`: something in the ROM can't be read.
 * - `invalid-sound`: the samples or the settings for a new sound can't be used.
 * - `invalid-track`: the steps for a track can't be used.
 * - `no-room`: a new sound can't be made small enough for its place in the ROM, or there is no
 *   free space left for a longer track.
 */
export type DcsExplorerErrorCode =
  | "not-a-dcs-rom"
  | "unsupported-format"
  | "missing-file"
  | "several-games"
  | "damaged"
  | "invalid-sound"
  | "invalid-track"
  | "no-room";

/** An error that the library throws on purpose. */
export class DcsExplorerError extends Error {
  public override readonly name = "DcsExplorerError";

  constructor(
    /** Tells the errors apart. The message can change between versions, but not the code. */
    public readonly code: DcsExplorerErrorCode,
    message: string,
  ) {
    super(message);
  }
}
