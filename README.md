# DCSExplorer.js

DCSExplorer.js is a JavaScript library that reads the sound ROM files of Williams and Bally pinball games with the DCS sound system. It lists the sounds, decodes them to WAV files, mixes whole tracks, and shows which sounds each track plays and when.

It is an independent TypeScript port of the decoder in [DCSExplorer](https://github.com/mjrgh/DCSExplorer), a Windows program by Michael J Roberts, who also worked out and documented the format. It isn't the original project, and has only a part of what that can do. Please report problems with this library [here](https://github.com/permartinson/dcsexplorer.js/issues), not there.

The library follows [WPCEdit.js](https://github.com/permartinson/wpcedit.js), which reads the game ROM of the same machines, and works in the same way.

## Disclaimer

DCSExplorer.js is an independent project. It is not affiliated with, endorsed by or sponsored by the copyright or trademark holders of the games. Names of games and companies are only used to describe what the software works with, and trademarks belong to their respective owners.

- **ROM images are not included.** You need to have the right to use the ROM images that you load, and it is up to you to determine if you can use this software without violating any agreement or law.
- **The contents of a ROM image are copyrighted.** Do not distribute ROM images, modified or not, and do not publish or sell exported sounds or code without permission from the copyright holder. The license of this software covers only its own code.

## Games

The library reads the format that the games have from 1994 and on. It is tested with World Cup Soccer, The Flintstones, Corvette, Jack\*Bot, Junk Yard, Medieval Madness (1.0 and 0.20) and Cactus Canyon. Others should work, but haven't been tried.

Indiana Jones, Judge Dredd and Star Trek: The Next Generation, from 1993, have an older format that the library can't read. Games from before that don't have DCS sound.

## Installation

```
npm install dcsexplorer
```

```javascript
import { DCSExplorer } from "dcsexplorer";
```

The library runs in browsers and in Node.js. It has no dependencies.

## Quick start

```javascript
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { DCSExplorer, formatAddress, formatTrackNumber } from "dcsexplorer";

const files = readdirSync("wcs").map((name) => new Uint8Array(readFileSync(`wcs/${name}`)));
const rom = DCSExplorer.load(files);

// Every sound as a WAV file
for (let i = 0; i < rom.sounds.count; i++) {
  const { address, isLooped } = rom.sounds.info(i);
  const sound = rom.sounds.get(i);
  if (sound) writeFileSync(`${formatAddress(address)}.wav`, sound.toWav({ loop: isLooped }));
}

// Every track as a WAV file, with its sounds mixed together
for (const number of rom.tracks.numbers) {
  const track = rom.tracks.mix(number);
  if (track) writeFileSync(`track-${formatTrackNumber(number)}.wav`, track.toWav());
}

// What every track plays
writeFileSync("tracks.txt", rom.tracks.toText());
```

## API

### `DCSExplorer`

- `DCSExplorer.load(files)`: reads the sound ROMs of one game, as an array of `Uint8Array`, and returns a `Rom`. A game has several sound ROMs that are used together: the first (U2 or S2) has the list of tracks, and the sounds are spread over all of them. They are recognized by their contents, so the order doesn't matter, and other files, such as the game ROM, are ignored. The data is copied. Several games can be open at the same time.

- `DCSExplorer.identify(files)`: tells what the files are, without reading the sounds. Use it when files can come one at a time, or when you don't know what they are. It takes any files and doesn't throw. Copies of the same file count once. It returns:
  - `games`: one for each first sound ROM (U2 or S2), since only that one knows which others belong to the game. Each has `game.name`, `files` (as `rom.files`), `missingChips` (for example `[3, 5]` when U3 and U5 are missing) and `isSupported`, which is `false` for the games from 1993.
  - `others`: files that belong to none of the games, with `inputIndex` and `chip`. `chip` is the number of the chip if the file is labelled as a DCS sound ROM, otherwise `undefined`.

### `Rom`

- `rom.sounds`: the sounds, see below.
- `rom.tracks`: the tracks, see below.
- `rom.game.name`: the text at the start of the first file, for example `World Cup Soccer (c)1993 Williams`. Empty if there is none.
- `rom.files`: the sound ROMs in order. Each has `chip` (2 for U2 or S2), `inputIndex` (its position in the array you loaded), `size` and `checksum`, with `stored`, `calculated` and `isValid`.
- `rom.size`: the size of all files in bytes.

### `rom.sounds`

The ROM has no list of sounds and no names for them. These are the sounds that the tracks play, in the order of their addresses.

- `rom.sounds.count`: the number of sounds.
- `rom.sounds.get(index, options?)`: decodes the sound and returns a `DcsSound`, or `null` if there is none or it is damaged. It is decoded as loud as the first track plays it. `{ level }` gives another level, from -128 to 127. `rom.sounds` can also be used in a `for...of` loop.
- `rom.sounds.info(index)`: where the sound is, without decoding it to samples, or `null` if there is none:
  - `address`: its address, the way the ROM's own pointers are written. `formatAddress(address)` gives it as text, for example `12B4EC`.
  - `file` and `offset`: the index in `rom.files`, and the position in that file.
  - `size`: how many bytes it takes in the ROM, or `undefined` if it is damaged.
  - `frameCount` and `duration`: its length in frames of 7.68 ms, and in seconds.
  - `level`: how loud the first track plays it.
  - `tracks`: the numbers of the tracks that play it.
  - `isLooped`: `true` if a track plays it over and over, with nothing in between.

### `DcsSound`

- `sound.samples`: an `Int16Array` with one channel. The last 240 samples come after the end of the sound, where it fades out.
- `sound.sampleRate`: always 31250.
- `sound.duration`: the length in seconds, with the fade-out.
- `sound.address` and `sound.level`.
- `sound.toWav(options?)`: a complete WAV file as a `Uint8Array`: mono, 16 bits. `{ loop: true }` adds loop points for programs that can use them, so that the sound repeats without the fade-out.

### `rom.tracks`

The game asks the sound board for a track by its number. A track is a small program that plays sounds after each other or at the same time, on different channels. Music often has an intro and then a part that repeats.

- `rom.tracks.count` and `rom.tracks.numbers`: how many tracks there are, and their numbers. Most games skip many numbers.
- `rom.tracks.get(number)`: the `Track` with the number, or `null`. `rom.tracks` can also be used in a `for...of` loop.
- `rom.tracks.mix(number)`: plays the whole track and returns a `MixedTrack`, or `null` if there is no such track, if it plays nothing or if a sound is damaged. All its sounds, and the tracks that it starts, are mixed together with the levels and fades that the track has, exactly as in the sound board. A part that repeats is played once.
- `rom.tracks.toText()`: all tracks as text.

### `MixedTrack`

- `track.number`, `track.samples` (an `Int16Array` with one channel), `track.sampleRate` (31250) and `track.duration` in seconds.
- `track.loop`: `start` and `end` of the samples that repeat, or `undefined`. Playing from `start` again after the sample before `end` gives no click. After the end the samples fade out, in at most two frames.
- `track.toWav()`: a complete WAV file as a `Uint8Array`: mono, 16 bits, with loop points if the track repeats.

### `Track`

- `track.number`, `track.address` and `track.channel`. A new track on the same channel stops this one.
- `track.sounds`: the sounds in the order they start, one time through the loop. Each has `sound` (its index in `rom.sounds`), `address`, `channel`, `level`, `repeats` (how many times in a row, or 0 until something stops it), `startFrame` and `frameCount` (how long it is played, with the repeats).
- `track.loop`: `startFrame` and `endFrame` of the part that repeats until another track takes over, or `undefined`. What comes before is the intro.
- `track.events`: where the track starts other tracks. `start-track` starts `track`. `start-deferred` is a place in the music where a track that the game has asked for can take over.
- `track.deferredTrack`: some tracks do nothing but ask for another one, which starts at the next `start-deferred`. This is its number, otherwise `undefined`.
- `track.frameCount` and `track.duration`: the length, one time through the loop.
- `track.toText()`: the track as text. Times are in seconds:

```
Track 0003, channel 0
Intro:
   0.00  sound 00EA6C  3.16 s  (level 108, channel 0)
   3.16  sound 0148E0  1.51 s  (level 108, channel 0)
Loop:
   4.66  sound 0179FA  11.99 s  (level 105, channel 0)
  16.65  sound 2331C8  2.99 s  (level 105, channel 0)
  19.64  back to 4.66
```

All times in tracks are in frames of 7.68 ms: multiply by `FRAME_SECONDS` to get seconds. When a track changes the level little by little, the new level is shown as if it came at once.

### Errors

When the files can't be read the library throws a `DcsExplorerError`. It is an `Error` with a `message` in English and a `code` that a program can compare with. The messages can change between versions, but the codes stay the same:

| `code` | Meaning |
|---|---|
| `not-a-dcs-rom` | None of the files is the first sound ROM (U2 or S2) of a DCS game. |
| `unsupported-format` | The game is from 1993 and has the older format. |
| `missing-file` | One or more of the sound ROMs are missing. The message says which. |
| `several-games` | There are first sound ROMs from more than one game or version. |
| `damaged` | The tracks can't be read. |

A sound ROM with the wrong checksum is loaded anyway, if its label shows where it belongs. `checksum.isValid` is then `false`.

## Development

- `npm run check`: type check, lint, tests and build. Run it before every commit.
- `npm run test:update`: makes the snapshots again, after an intended change.
- `npm run hooks:on`: runs the check before every push.

ROM files are never part of the repository. To run all tests, put the sound ROMs in `roms/`, with one folder per game, or set `DCSEXPLORER_ROMS` to another folder with the same layout. Without them those tests are skipped, and the rest use a small made-up game.

- `tests/reference/` has a fingerprint of every sound in the tested games, made with the original DCSExplorer. The library must give the same samples. The files that end in `.tracks.txt` have the mixed tracks.
- `tests/snapshots/` shows what the library finds in each game, so that a change is always noticed.

## License

DCSExplorer.js is released under the [BSD 3-Clause license](LICENSE), the same as the original DCSExplorer. A program that includes the library has to show the copyright notice and the license text, for example in its About dialog.
