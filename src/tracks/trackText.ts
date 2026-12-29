import { formatAddress, formatTrackNumber } from "../hex.js";
import { FRAME_SECONDS } from "../time.js";
import type { TrackEvent } from "./playTrack.js";
import type { TrackData, TrackSound } from "./Track.js";

interface Line {
  readonly frame: number;
  readonly text: string;
}

/** Lists the sounds and events of a track in the order they happen. */
export function describeTrack(track: TrackData): string {
  const name = `Track ${formatTrackNumber(track.number)}`;
  const title = `${name}, channel ${track.channel}`;
  if (track.isDamaged) return `${name}\nDamaged, and can't be read.\n`;
  if (track.deferredTrack !== undefined) {
    return `${title}\nAsks for track ${formatTrackNumber(track.deferredTrack)}, which starts when the music is ready for it.\n`;
  }
  const { loop } = track;
  const lines: Line[] = [
    ...track.sounds.map((sound) => ({ frame: sound.startFrame, text: describeSound(sound) })),
    ...track.events.map((event) => ({ frame: event.startFrame, text: describeEvent(event) })),
  ].sort((a, b) => a.frame - b.frame);
  const isIntro = ({ frame }: Line) => loop !== undefined && frame < loop.startFrame;
  const intro = lines.filter(isIntro);
  const rest = lines.filter((line) => !isIntro(line));

  const sections = [title];
  if (intro.length > 0) sections.push("Intro:", ...intro.map(formatLine));
  if (loop) sections.push("Loop:");
  sections.push(...rest.map(formatLine));
  const end = formatTime(track.frameCount);
  sections.push(loop ? `${end}  back to ${formatTime(loop.startFrame).trim()}` : `${end}  end`);
  return sections.join("\n") + "\n";
}

function describeSound({ address, frameCount, repeats, level, channel }: TrackSound): string {
  const times =
    repeats === 1 ? "" : repeats === 0 ? ", repeats until stopped" : `, ${repeats} times`;
  const length = formatTime(frameCount).trim();
  return `sound ${formatAddress(address)}  ${length} s${times}  (level ${level}, channel ${channel})`;
}

function describeEvent({ type, track, channel }: TrackEvent): string {
  return type === "start-track"
    ? `starts track ${formatTrackNumber(track ?? 0)}`
    : `a deferred track on channel ${channel} can start here`;
}

const formatLine = ({ frame, text }: Line) => `${formatTime(frame)}  ${text}`;

const formatTime = (frames: number) => (frames * FRAME_SECONDS).toFixed(2).padStart(7);
