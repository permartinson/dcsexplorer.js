# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.11.0] - 2026-12-31

### Added

- `rom.tracks.mixChunks()` gives the samples of a mixed track about a quarter of a second at a time, so that a long track can start to play at once. They are the same as from `mix()`.

## [0.10.0] - 2026-12-29

### Added

- `rom.sounds.format` and `format` in `EncodedSound` tell how a sound is packed. `edit()` and `add()` throw `invalid-sound` for a sound that was made for a game with another format. Before, they accepted it, and it sounded wrong. A sound that you make with `new EncodedSound()` without `format` isn't checked.
- `isCut` in `MixedTrack` is `true` if the track goes on for more than ten minutes without repeating. `rom.tracks.mix()` leaves out the rest, and nothing showed it before.
- `isDamaged` in `Track`.

### Changed

- A game with a damaged track can be loaded. `isDamaged` is `true` for that track, and the others work as usual. Before, `load()` threw `damaged` if one single track couldn't be read. It still does if none of them can.

### Fixed

- No Fear and Congo are read right when the first sound ROM (U2 or S2) comes before the others in the list. The library also used it as U6 or S4, since it has the same checksum, and 46 sounds were wrong. Nothing showed that something was wrong.
- A damaged or changed sound ROM is found in Cactus Canyon, Cirqus Voltaire, Congo and Ticket Tac Toe too. They have another kind of label, and the file was said to be missing.
- Track 000F in NBA Fastbreak can be changed. It starts a track that doesn't exist, so even its own steps weren't accepted.
- `rom.sounds.largestNewRoom` leaves 64 bytes for the track that plays the new sound. A sound that took all of it left no room for a track. The message for `no-room` no longer blames the sound when it is the track that doesn't fit.

## [0.9.0] - 2026-12-28

### Added

- `rom.sounds.add()` adds a sound without replacing another one, and `rom.sounds.encodeNew()` makes it. `rom.sounds.largestNewRoom` tells how large it can be.
- `rom.tracks.add()` adds a track, for example for a new sound. `rom.tracks.unusedNumbers` has the numbers that it can get.

## [0.8.0] - 2026-12-28

### Added

- A new sound can be larger than the old one. `rom.sounds.edit()` moves it to free space, and the tracks that play it are changed to find it there. `rom.sounds.encode()` makes such a sound when `maxSize` is larger than `room`, and `largestRoom` in `rom.sounds.info()` tells how large it can be.
- `rom.expand()` adds a sound ROM in an empty place, or makes one larger, up to 1 MB. `rom.expansions` tells what is possible. It is a last resort: PinMAME can't use such files, a machine needs other chips, and it hasn't been tried in one.
- `rom.updateChecksums()` makes wrong checksums right, also those that were wrong when the files were loaded.
- `rom.revert()` puts back everything as it was, also the sizes.
- The error code `invalid-size`.

### Changed

- `inputIndex` in `rom.files` and `rom.changedFiles` is `undefined` for a ROM that `rom.expand()` has added.
- `rom.sounds.encode()` makes a larger sound than before if `maxSize` is larger than `room` and there is free space. Before, `room` was always the limit.

## [0.7.0] - 2026-12-25

### Added

- Sounds can be replaced in the games from 1993 too: Star Trek: The Next Generation, Indiana Jones and Judge Dredd. `rom.sounds.encode()` and `rom.sounds.edit()` work as for the other games, with the same options. A new sound needs 10 to 30 percent more bytes for the same quality.

### Removed

- `rom.sounds.canEncode` and the error code `unsupported-format`, since sounds can be replaced in all games with DCS sound.

## [0.6.0] - 2026-12-25

### Added

- The three games from 1993 can be read: Star Trek: The Next Generation, Indiana Jones and Judge Dredd. Their sounds can be played and exported, and their tracks can be mixed and changed. Every sound and track in Star Trek is the same as in the original DCSExplorer. So is what could be tested of the other two: U2 of Indiana Jones, and U5 and U9 of Judge Dredd.
- `rom.sounds.canEncode` tells if the sounds can be replaced. It is `false` for the games from 1993.
- `every` in a `signal` step, for the signals that Indiana Jones and Judge Dredd can send again and again.

### Changed

- `DCSExplorer.load()` doesn't refuse games from 1993. `rom.sounds.encode()` and `rom.sounds.edit()` throw `unsupported-format` for them instead.

### Removed

- `isSupported` in the result of `DCSExplorer.identify()`, since all games with DCS sound can be read.

## [0.5.0] - 2026-12-25

### Added
- `rom.tracks.steps()` gives what a track does as a list of steps with times, and `rom.tracks.edit()` puts a changed list back. Change when sounds start, which sounds are played and how many times, levels, loops and everything else in a track.
- `rom.tracks.get()` and `rom.tracks.mix()` can take steps, to see and hear a changed track before the ROM changes.
- `rom.tracks.revert()` puts back one track or all of them, and `track.isEdited` tells which are changed.
- A track that gets longer, or shares its bytes with another, moves to unused space in the ROM. The checksums stay the same.
- The error code `invalid-track`.

## [0.4.0] - 2026-12-25

### Added
- `rom.sounds.encode()` makes a new sound that fits where an old one is, and `rom.sounds.edit()` puts it there. The encoder is written for this library. At the same size and with the same treble, it came as close to four uncompressed sounds as the ones in the games do.
- Encoding is automatic, and options set the size, where the treble ends, and which frequencies and parts of the sound get better quality.
- `rom.sounds.revert()` puts back one sound or all of them.
- `rom.changedFiles` has the files to save. Their checksums are the same as before.
- `rom.sounds.info()` has `room` and `isEdited`.

## [0.3.0] - 2026-12-25

### Added
- `rom.tracks.mix()` plays a whole track, with all its sounds and the tracks that it starts mixed together, with levels and fades. The result can be saved as a WAV file, with loop points if the track repeats. All 4,609 tracks in the eight tested sets of sound ROMs give the same samples as the original DCSExplorer.

## [0.2.0] - 2026-12-25

### Added
- `DCSExplorer.identify()` tells which games some files belong to, which sound ROMs are missing, and which files it doesn't know, without reading the sounds. It is for programs where the files can come one at a time.

## [0.1.1] - 2026-12-25

### Fixed
- Junk Yard can be loaded. One of its tracks ends a loop that never started, and the library took that for a damaged ROM.
- Star Trek: The Next Generation gives the error `unsupported-format`, as it should. It was loaded as if it had the newer format, and none of its sounds could be decoded.

## [0.1.0] - 2026-12-24

The first version. It reads the sound ROMs, but can't change them yet.

### Added
- `DCSExplorer.load()` reads all sound ROMs of a game at once, in any order, and tells which one is missing.
- `rom.sounds`: every sound that the game plays, decoded to samples or to a WAV file with loop points, and where it is in the ROM.
- `rom.tracks`: which sounds each track plays and when, its intro and loop, and the same as text.

[Unreleased]: https://github.com/permartinson/dcsexplorer.js/compare/v0.11.0...HEAD
[0.11.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/permartinson/dcsexplorer.js/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/permartinson/dcsexplorer.js/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/permartinson/dcsexplorer.js/releases/tag/v0.1.0
