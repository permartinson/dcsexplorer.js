# DCSExplorer.js

DCSExplorer.js is a JavaScript library that reads and changes the sound ROM files of Williams and Bally pinball games with the DCS sound system. It lists the sounds, decodes them to WAV files, mixes whole tracks, shows which sounds each track plays and when, and replaces sounds with new ones. If there is no room for a sound, it can add sound ROMs or make them larger.

It is an independent TypeScript port of the decoder in [DCSExplorer](https://github.com/mjrgh/DCSExplorer), a Windows program by Michael J Roberts, who also worked out and documented the format. It isn't the original project, and has only a part of what that can do. The encoder for new sounds is written for this library and isn't a port. Please report problems with this library [here](https://github.com/permartinson/dcsexplorer.js/issues), not there.

The library follows [WPCEdit.js](https://github.com/permartinson/wpcedit.js), which reads the game ROM of the same machines, and works in the same way.

## Disclaimer

DCSExplorer.js is an independent project. It is not affiliated with, endorsed by or sponsored by the copyright or trademark holders of the games. Names of games and companies are only used to describe what the software works with, and trademarks belong to their respective owners.

- **ROM images are not included.** You need to have the right to use the ROM images that you load, and it is up to you to determine if you can use this software without violating any agreement or law.
- **The contents of a ROM image are copyrighted.** Do not distribute ROM images, modified or not, and do not publish or sell exported sounds or code without permission from the copyright holder. The license of this software covers only its own code.

## Games

The library reads all games with DCS sound. It is tested with 32 of them, from Indiana Jones and Judge Dredd to Cactus Canyon. Every sound and every mixed track gives the same samples as in the original DCSExplorer, and changed ROMs were played with the games' own sound programs in an emulator. The tests that come with the library use eight sets of ROMs.

Indiana Jones, Judge Dredd and Star Trek: The Next Generation, from 1993, have older formats. Everything works with them too, but a new sound needs 10 to 30 percent more bytes for the same quality.

Games from before that don't have DCS sound.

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

// A new sound in the place of the sixth one. `samples` is an Int16Array: mono, 31,250 per second
const sound = rom.sounds.encode(5, samples);
writeFileSync("listen-first.wav", sound.toWav());
rom.sounds.edit(5, sound);
for (const { inputIndex, bytes } of rom.changedFiles) writeFileSync(`new-${inputIndex}.rom`, bytes);
```

## API

### `DCSExplorer`

- `DCSExplorer.load(files)`: reads the sound ROMs of one game, as an array of `Uint8Array`, and returns a `Rom`. A game has several sound ROMs that are used together: the first (U2 or S2) has the list of tracks, and the sounds are spread over all of them. They are recognized by their contents, so the order doesn't matter, and other files, such as the game ROM, are ignored. The data is copied. Several games can be open at the same time.

- `DCSExplorer.identify(files)`: tells what the files are, without reading the sounds. Use it when files can come one at a time, or when you don't know what they are. It takes any files and doesn't throw. Copies of the same file count once. It returns:
  - `games`: one for each first sound ROM (U2 or S2), since only that one knows which others belong to the game. Each has `game.name`, `files` (as `rom.files`), `missingChips` (for example `[3, 5]` when U3 and U5 are missing).
  - `others`: files that belong to none of the games, with `inputIndex` and `chip`. `chip` is the number of the chip if the file is labelled as a DCS sound ROM, otherwise `undefined`.

### `Rom`

- `rom.sounds`: the sounds, see below.
- `rom.tracks`: the tracks, see below.
- `rom.game.name`: the text at the start of the first file, for example `World Cup Soccer (c)1993 Williams`. Empty if there is none.
- `rom.files`: the sound ROMs in order. Each has `chip` (2 for U2 or S2), `inputIndex` (its position in the array you loaded, or `undefined` for one that `rom.expand()` has added), `size` and `checksum`, with `stored`, `calculated` and `isValid`.
- `rom.size`: the size of all files in bytes.
- `rom.changedFiles`: the files to save after a change, each with `inputIndex`, `chip` and `bytes`. Empty if nothing has changed.
- `rom.expansions`: the sound ROMs that can be added or made larger, or an empty array. Each has `chip`, `size` (0 for an empty place), `sizes` (the sizes it can have instead, in bytes) and `factorySizes`. Those are the sizes that some game with the same kind of sound board had from the factory. It isn't known if the board can use the others.
- `rom.expand(chip, size)`: makes a sound ROM larger, or adds one. See [Larger and more sound ROMs](#larger-and-more-sound-roms).
- `rom.updateChecksums()`: makes the checksums of all files right. `edit()` and `expand()` keep them as they were, so this is only for files that were wrong when they were loaded. The checksums are in the first file, so that is the one that changes. A wrong checksum can mean that a file is damaged, and the file is still damaged after this. So find out why it is wrong first.
- `rom.revert()`: puts back everything as it was when the ROM was loaded, also the sizes and the checksums.

### `rom.sounds`

The ROM has no list of sounds and no names for them. These are the sounds that the tracks play, in the order of their addresses, and then those that you have added.

- `rom.sounds.count`: the number of sounds.
- `rom.sounds.format`: how the sounds are packed. `1993-early` is Indiana Jones and Judge Dredd, `1993` is Star Trek: The Next Generation, and `1994` is all the others.
- `rom.sounds.get(index, options?)`: decodes the sound and returns a `DcsSound`, or `null` if there is none or it is damaged. It is decoded as loud as the first track plays it. `{ level }` gives another level, from -128 to 127. `rom.sounds` can also be used in a `for...of` loop.
- `rom.sounds.info(index)`: where the sound is, without decoding it to samples, or `null` if there is none:
  - `address`: the address it had when the ROM was loaded, the way the ROM's own pointers are written. It stays the same if the sound moves, so it can be used as a name. A sound that you have added has a number that is too high for the ROM, from 0x1000000, until the files are saved and loaded again. `formatAddress(address)` gives it as text, for example `12B4EC`.
  - `file` and `offset`: where it is now, as the index in `rom.files` and the position in that file.
  - `size`: how many bytes it takes in the ROM, or `undefined` if it is damaged.
  - `room`: how many bytes a new sound can take there. It stays the same when the sound is changed.
  - `largestRoom`: how many bytes a new sound can take if it moves to free space. It gets less when other changes use the space, and more after `rom.expand()`.
  - `isEdited`: `true` after `edit()`, until `revert()`, and for an added sound.
  - `frameCount` and `duration`: its length in frames of 7.68 ms, and in seconds.
  - `level`: how loud the first track plays it.
  - `tracks`: the numbers of the tracks that play it.
  - `isLooped`: `true` if a track plays it over and over, with nothing in between.

- `rom.sounds.encode(index, samples, options?)`: makes a new sound for the place of the sound at the index and returns an `EncodedSound`. Nothing in the ROM changes. See [Replacing sounds](#replacing-sounds).
- `rom.sounds.edit(index, sound)`: replaces the sound with an `EncodedSound`, for all tracks that play it.
- `rom.sounds.revert(index?)`: puts back the sound that the ROM had when it was loaded, or all of them without an index. Added sounds stay until `rom.revert()`.
- `rom.sounds.encodeNew(samples, options?)`: makes a sound for `add()`. It has the same options as `encode()`, and `level`, which is how loud the track will play it. Without `level` it is 100, and without `maxSize` the sound gets as many bytes for each second as the game's own sounds usually have. See [Adding sounds](#adding-sounds).
- `rom.sounds.add(sound)`: adds an `EncodedSound` and returns its index. It is after all the others, so they keep theirs.
- `rom.sounds.largestNewRoom`: the most bytes that an added sound can take. 64 bytes are left for a new track that plays it. Tracks and sounds share the same free space.

### `DcsSound`

- `sound.samples`: an `Int16Array` with one channel. The last 240 samples come after the end of the sound, where it fades out.
- `sound.sampleRate`: always 31250.
- `sound.duration`: the length in seconds, with the fade-out.
- `sound.address` and `sound.level`.
- `sound.toWav(options?)`: a complete WAV file as a `Uint8Array`: mono, 16 bits. `{ loop: true }` adds loop points for programs that can use them, so that the sound repeats without the fade-out.

### `EncodedSound`

A `DcsSound` with exactly the samples that the game will play, so listen to it before you use it. It also has `size` in bytes, `bytes` (the sound as it is stored) `highCut`, where the treble ends in Hz, and `format`. A sound can only be used in games with the same `rom.sounds.format`: `edit()` and `add()` throw for the others.

### `rom.tracks`

The game asks the sound board for a track by its number. A track is a small program that plays sounds after each other or at the same time, on different channels. Music often has an intro and then a part that repeats.

- `rom.tracks.count` and `rom.tracks.numbers`: how many tracks there are, and their numbers. Most games skip many numbers.
- `rom.tracks.get(number, steps?)`: the `Track` with the number, or `null`. `rom.tracks` can also be used in a `for...of` loop. With `steps` it is the track as it would be with them, and nothing changes.
- `rom.tracks.mix(number, steps?)`: plays the whole track and returns a `MixedTrack`, or `null` if there is no such track, if it plays nothing, or if it is damaged or uses a sound or track that is. All its sounds, and the tracks that it starts, are mixed together with the levels and fades that the track has, exactly as in the sound board. A part that repeats is played once. With `steps` it plays them instead, so that you can listen before you change the track.
- `rom.tracks.mixChunks(number, steps?)`: the same samples as from `mix()`, about a quarter of a second at a time, for a `for...of` loop. Each chunk is made when you ask for it, so a program can start to play a long track at once, and doesn't need to have all of it in memory. There are no chunks when `mix()` gives `null`, but a `DcsExplorerError` with the code `damaged` is thrown when it comes to something that is damaged. Don't change the ROM until you have the last one.
- `rom.tracks.steps(number)`: what the track does, step by step, or `null` if there is no such track, if it only asks for another one or if it is damaged. See [Changing tracks](#changing-tracks).
- `rom.tracks.edit(number, steps)`: replaces everything that the track does.
- `rom.tracks.add(steps, { channel, number? })`: adds a track and returns its number. Without `number` it gets the first unused one.
- `rom.tracks.unusedNumbers`: the numbers that a new track can have.
- `rom.tracks.revert(number?)`: puts back the track that the ROM had when it was loaded, or all of them without a number. Added tracks stay until `rom.revert()`.
- `rom.tracks.toText()`: all tracks as text.

### `MixedTrack`

- `track.number`, `track.samples` (an `Int16Array` with one channel), `track.sampleRate` (31250) and `track.duration` in seconds.
- `track.loop`: `start` and `end` of the samples that repeat, or `undefined`. Playing from `start` again after the sample before `end` gives no click. After the end the samples fade out, in at most two frames.
- `track.isCut`: `true` if the track goes on for more than ten minutes without repeating. The rest is left out.
- `track.toWav()`: a complete WAV file as a `Uint8Array`: mono, 16 bits, with loop points if the track repeats.

### `Track`

- `track.number`, `track.address` and `track.channel`. A new track on the same channel stops this one.
- `track.sounds`: the sounds in the order they start, one time through the loop. Each has `sound` (its index in `rom.sounds`), `address`, `channel`, `level`, `repeats` (how many times in a row, or 0 until something stops it), `startFrame` and `frameCount` (how long it is played, with the repeats).
- `track.loop`: `startFrame` and `endFrame` of the part that repeats until another track takes over, or `undefined`. What comes before is the intro.
- `track.events`: where the track starts other tracks. `start-track` starts `track`. `start-deferred` is a place in the music where a track that the game has asked for can take over.
- `track.deferredTrack`: some tracks do nothing but ask for another one, which starts at the next `start-deferred`. This is its number, otherwise `undefined`.
- `track.frameCount` and `track.duration`: the length, one time through the loop.
- `track.isEdited`: `true` after `rom.tracks.edit()`, until `revert()`, and for an added track.
- `track.isDamaged`: `true` if the track can't be read. Then it has no sounds, and can't be mixed or changed. The other tracks work as usual.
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

### Replacing sounds

A new sound goes where the old one was, and doesn't take more bytes than that unless you ask for it. The sounds are compressed, as in an MP3 file: fewer bytes give more noise, less treble, or both. `encode()` finds the best sound that fits.

- `samples` is an `Int16Array` with one channel and 31,250 samples per second, as loud as `rom.sounds.get(index)`. In a browser, an `OfflineAudioContext` can read a sound file and convert it.
- The length can be another than before, but the tracks don't wait for a longer sound. What they start next starts at the same time as before.
- Encoding takes about as long as the sound lasts, or a few times that. Use a worker to keep a page responsive.

Without options everything is automatic. These options can be combined, and what they leave out is still automatic:

| Option | Meaning |
|---|---|
| `maxSize` | The most bytes to use. Without it: `info(index).room`. A larger sound, up to `info(index).largestRoom`, has to move, see below. |
| `highCut` | Where the treble ends, in Hz, up to 15625. Less treble leaves more space for the rest. Automatic: from 5859 to 15625, higher when there are more bytes for each second. |
| `bandQuality` | How much lower the noise should be in each of the 16 frequency bands, in dB, from the lowest. 0 is as usual, and negative numbers give more noise. The first band ends at 488 Hz and the second at 977 Hz. The rest are 977 Hz wide, except the last, from 13,672 Hz, which is 1,953 Hz. |
| `sections` | Parts of the sound that should have lower or higher noise than the rest, as `{ start, end, quality }`, in seconds and dB. |

All of them share the same bytes. When one band or part gets better, the rest gets a little worse.

```javascript
const sound = rom.sounds.encode(5, samples, {
  highCut: 8000,
  sections: [{ start: 0.2, end: 0.9, quality: 4 }],
});
```

A sound that fits where the old one was changes nothing but those bytes. Two of them are used to keep the checksum of the file the same, so only the files with changed sounds need to be replaced in the machine.

A sound that is larger than that moves to free space, and the tracks that play it are changed to find it there. So the first sound ROM (U2 or S2) has to be replaced too. The old place can then be used by other sounds that move. The games have little free space, at most 9 kB in each ROM of the four where it was measured. To keep the quality of a sound that gets longer, give it as much more space as it is longer:

```javascript
const { room, duration, largestRoom } = rom.sounds.info(5);
const wanted = Math.ceil((room * samples.length) / SAMPLE_RATE / duration);
if (wanted <= largestRoom) rom.sounds.edit(5, rom.sounds.encode(5, samples, { maxSize: wanted }));
```

### Adding sounds

A sound can be added without replacing another one. It needs a track that plays it, and the game program has to ask for the number of that track. This library doesn't change the game program.

```javascript
const sound = rom.sounds.add(rom.sounds.encodeNew(samples, { level: 108 }));
const { frameCount } = rom.sounds.info(sound);
const steps = [
  { frame: 0, type: "set-level", channel: 2, level: 108 },
  { frame: 0, type: "play", sound, channel: 2, repeats: 1 },
  { frame: frameCount, type: "end" },
];
const number = rom.tracks.add(steps, { channel: 2 });
```

The channel decides what the new track stops. It is often best to start with the steps of a track of the same kind, from `rom.tracks.steps()`, and to change its sound. Then the new track also lowers the music in the same way.

The number of a new track must be less than the length of the game's own list, which most games have many unused numbers in. The six tested games have between 597 and 2,667.

### Larger and more sound ROMs

`rom.expand()` gives a game more free space for sounds and tracks. It adds a sound ROM in the next empty place on the sound board, or makes one larger. **See it as a last resort**, when a sound can't be made shorter or with lower quality, and there is no room for it in another way:

- **It doesn't work in PinMAME, or in Visual Pinball, which uses it.** They have a fixed number of files and a fixed size for each.
- **A machine needs other chips:** a larger or a new one, and always a new U2 or S2, which has the list of all files.
- **It hasn't been tried in a real machine.** It is tested with the sound programs of six games in a changed PinMAME.

```javascript
console.log(rom.expansions); // [{ chip: 2, size: 524288, sizes: [1048576], factorySizes: [1048576] }, ...]
rom.expand(2, 1048576);
```

What is possible depends on the sound board:

| Sound board | Places | Sizes |
|---|---|---|
| **U2 to U9**, the games from 1993 to 1995 | 8 | 512 kB. The sound program can use 1 MB too, but no game had that from the factory, and it isn't known if the board can. |
| **S2 to S7**, the later games (WPC-95) | 6 | 512 kB or 1 MB. Both were used from the factory. |

On the later boards it is often best to make S2 larger, if it has 512 kB. It has to be replaced anyway, so that is the only new chip if the sound also goes there.

512 kB is about a minute and a half of sound. Everything in the old files keeps its address. The sound board checks all ROMs when it starts, also the new ones, and plays nothing if one is wrong.

### Changing tracks

A track is a list of steps. Read them, change them, listen, and put them back:

```javascript
const steps = rom.tracks.steps(0x0104);
// [
//   { frame: 0, type: "play", sound: 312, channel: 2, repeats: 1 },
//   { frame: 75, type: "play", sound: 12, channel: 1, repeats: 1 },
//   { frame: 441, type: "end" }
// ]
steps[1].frame += 26; // 0.2 seconds later
writeFileSync("listen-first.wav", rom.tracks.mix(0x0104, steps).toWav());
rom.tracks.edit(0x0104, steps);
```

`frame` is the time from the start of the track, in whole frames of 7.68 ms. Moving a step doesn't move the others. Steps can be added, removed and given in any order. Those with the same frame happen in the order they have.

| `type` | What it does |
|---|---|
| `play` | Plays `sound`, an index in `rom.sounds`, on `channel`, `repeats` times in a row. 0 is until something stops it. What was playing on the channel stops. |
| `stop` | Stops what plays on `channel`. |
| `set-level`, `raise-level`, `lower-level` | Changes how loud `channel` is, from -128 to 127: to `level`, or by `level`. With `fade` it takes that many frames, and without it happens at once. |
| `loop-start`, `loop-end` | What is between them is played `passes` times. 0 is until another track takes over. |
| `start-track` | Starts the track with the number `track`. It has to exist, unless the track started it when the ROM was loaded. |
| `start-deferred` | If the game has asked for a deferred track on `channel`, it starts here. |
| `signal` | Sends `value` to the game program. Corvette and Junk Yard do it often, probably to move something in time with the sound, so move the signals together with their sound. With `every`, which only games from 1993 can have, it is sent again and again with that many frames between. |
| `end` | The last step. It also stops the sound on the track's own channel. |
| `wait-forever` | The last step in a track that goes on until another one takes over. Its `frame` has no meaning. |
| `other` | A `code` with `operands` that the library doesn't know. |

What is in a loop has its times as in the first pass, and what comes after a loop doesn't count the other passes.

A track that needs more bytes than before, or that shares its bytes with another track, moves to unused space at the end of a sound ROM. If there isn't enough, `rom.expand()` gives more. The library takes for granted that space filled with `FF` is unused. Two bytes there keep the checksum of the file the same. In the tested games all tracks are in the first sound ROM (U2 or S2), so that is the file that changes.

### Errors

When something can't be done the library throws a `DcsExplorerError`. It is an `Error` with a `message` in English and a `code` that a program can compare with. The messages can change between versions, but the codes stay the same:

| `code` | Meaning |
|---|---|
| `not-a-dcs-rom` | None of the files is the first sound ROM (U2 or S2) of a DCS game. |
| `missing-file` | One or more of the sound ROMs are missing. The message says which. |
| `several-games` | There are first sound ROMs from more than one game or version. |
| `damaged` | None of the tracks can be read, or there is no sound to replace at the index. |
| `invalid-sound` | The samples or the options for a new sound can't be used. |
| `invalid-track` | The steps for a track can't be used, or there is no track with steps at the number. |
| `no-room` | A new sound can't be made small enough, or there is no free space left for a larger sound, a longer track or a new checksum. |
| `invalid-size` | The game can't have a sound ROM of that size in that place. |

A sound ROM with the wrong checksum is loaded anyway, if its label shows where it belongs. `checksum.isValid` is then `false`.

## Development

- `npm run check`: type check, lint, tests and build. Run it before every commit.
- `npm run test:update`: makes the snapshots again, after an intended change.
- `npm run hooks:on`: runs the check before every push.

ROM files are never part of the repository. To run all tests, put the sound ROMs in `roms/`, with one folder per game, or set `DCSEXPLORER_ROMS` to another folder with the same layout. Without them those tests are skipped, and the rest use a small made-up game.

- `tests/reference/` has a fingerprint of every sound in the tested games, made with the original DCSExplorer. The library must give the same samples. The files that end in `.tracks.txt` have the mixed tracks.
- `tests/editReference*.test.ts` replace sounds in every game, and check that everything else is as before.
- `tests/moveReference*.test.ts` add sound ROMs to every game and make them larger, move sounds there, and check that all tracks play the same sounds.
- `tests/stepReference.test.ts` changes tracks in every game, and checks that everything else is as before.
- `tests/snapshots/` shows what the library finds in each game, so that a change is always noticed.

## License

DCSExplorer.js is released under the [BSD 3-Clause license](LICENSE), the same as the original DCSExplorer. A program that includes the library has to show the copyright notice and the license text, for example in its About dialog.
