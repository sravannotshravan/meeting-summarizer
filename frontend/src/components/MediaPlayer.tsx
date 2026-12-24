import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  Captions,
  CaptionsOff,
  Download,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from "lucide-react";

import type { SpeakerTranscriptSegment } from "../types/meeting";
import { formatClock } from "../lib/format";
import { segmentAt, UNKNOWN_COLOR } from "../lib/speakers";

export type PlayerClip = { start: number; end: number };

export type MediaPlayerHandle = {
  seek: (time: number, play?: boolean) => void;
  playRange: (start: number, end: number) => void;
  pause: () => void;
};

type MediaPlayerProps = {
  ref?: Ref<MediaPlayerHandle>;
  src: string;
  segments: SpeakerTranscriptSegment[];
  colors: Record<string, string>;
  nameOf: (speaker: string) => string;
  knownDuration?: number | null;
  initialRate?: number;
  initialCaptions?: boolean;
  /** Start playback position in seconds (e.g. from a search result). */
  startAt?: number;
  onTime?: (time: number) => void;
  onClipChange?: (clip: PlayerClip | null) => void;
  onDownloadSubtitles?: () => void;
};

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;

  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
  );
}

export default function MediaPlayer({
  ref,
  src,
  segments,
  colors,
  nameOf,
  knownDuration,
  initialRate = 1,
  initialCaptions = true,
  startAt,
  onTime,
  onClipChange,
  onDownloadSubtitles,
}: MediaPlayerProps) {
  const mediaRef = useRef<HTMLVideoElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<PlayerClip | null>(null);
  const scrubbingRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(knownDuration ?? 0);
  const [hasVideo, setHasVideo] = useState<boolean | null>(null);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(initialRate);
  const [captions, setCaptions] = useState(initialCaptions);
  const [fullscreen, setFullscreen] = useState(false);
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const [clip, setClip] = useState<PlayerClip | null>(null);
  const [loadError, setLoadError] = useState(false);

  const setClipState = useCallback(
    (next: PlayerClip | null) => {
      clipRef.current = next;
      setClip(next);
      onClipChange?.(next);
    },
    [onClipChange],
  );

  const reportTime = useCallback(
    (value: number) => {
      setTime(value);
      onTime?.(value);

      const active = clipRef.current;
      if (active && value >= active.end) {
        mediaRef.current?.pause();
        setClipState(null);
      }
    },
    [onTime, setClipState],
  );

  // ── Imperative API for the page ─────────────────────────

  const seek = useCallback(
    (target: number, play = false) => {
      const media = mediaRef.current;
      if (!media) return;

      const limit = media.duration || duration || target;
      media.currentTime = Math.min(Math.max(0, target), limit);
      reportTime(media.currentTime);

      if (play && media.paused) void media.play().catch(() => undefined);
    },
    [duration, reportTime],
  );

  useImperativeHandle(
    ref,
    () => ({
      seek: (target, play) => {
        setClipState(null);
        seek(target, play);
      },
      playRange: (start, end) => {
        setClipState({ start, end });
        seek(start, true);
      },
      pause: () => mediaRef.current?.pause(),
    }),
    [seek, setClipState],
  );

  // ── Media element events ────────────────────────────────

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;

    media.playbackRate = rate;
  }, [rate]);

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;

    media.volume = volume;
    media.muted = muted;
  }, [volume, muted]);

  useEffect(() => {
    const media = mediaRef.current;
    if (!media || !playing) return;

    // Smooth progress and captions while playing.
    let frame = requestAnimationFrame(function tick() {
      reportTime(media.currentTime);
      frame = requestAnimationFrame(tick);
    });

    return () => cancelAnimationFrame(frame);
  }, [playing, reportTime]);

  useEffect(() => {
    const onChange = () =>
      setFullscreen(document.fullscreenElement === shellRef.current);

    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const togglePlay = useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;

    if (media.paused) {
      void media.play().catch(() => undefined);
    } else {
      media.pause();
    }
  }, []);

  const skip = useCallback(
    (delta: number) => {
      setClipState(null);
      seek((mediaRef.current?.currentTime ?? 0) + delta);
    },
    [seek, setClipState],
  );

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void shellRef.current?.requestFullscreen().catch(() => undefined);
    }
  }, []);

  // ── Keyboard shortcuts ──────────────────────────────────

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTyping(event.target)) return;

      const onButton = event.target instanceof HTMLButtonElement;

      switch (event.key) {
        case " ":
        case "k":
          if (event.key === " " && onButton) return;
          event.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
        case "j":
          event.preventDefault();
          skip(event.key === "j" ? -10 : -5);
          break;
        case "ArrowRight":
        case "l":
          event.preventDefault();
          skip(event.key === "l" ? 10 : 5);
          break;
        case "c":
          setCaptions((value) => !value);
          break;
        case "m":
          setMuted((value) => !value);
          break;
        case "f":
          toggleFullscreen();
          break;
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [skip, toggleFullscreen, togglePlay]);

  // ── Speaker ribbon (seek bar) ───────────────────────────

  const total = duration || knownDuration || 0;

  const bars = useMemo(() => {
    if (!total) return [];

    return segments.map((segment, index) => ({
      key: index,
      left: (segment.start / total) * 100,
      width: Math.max(0.15, ((segment.end - segment.start) / total) * 100),
      color: colors[segment.speaker] ?? UNKNOWN_COLOR,
    }));
  }, [segments, colors, total]);

  const timeFromPointer = (clientX: number): number => {
    const track = trackRef.current;
    if (!track || !total) return 0;

    const rect = track.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));

    return fraction * total;
  };

  const onTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!total) return;

    scrubbingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    setClipState(null);
    seek(timeFromPointer(event.clientX));
  };

  const onTrackPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (!track || !total) return;

    const at = timeFromPointer(event.clientX);
    setHover({ x: event.clientX - track.getBoundingClientRect().left, time: at });

    if (scrubbingRef.current) seek(at);
  };

  const onTrackPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    scrubbingRef.current = false;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const onTrackKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Home") seek(0);
    else if (event.key === "End") seek(total);
    else return;

    event.preventDefault();
  };

  // ── Captions ────────────────────────────────────────────

  const currentIndex = segmentAt(segments, time);
  const current = currentIndex >= 0 ? segments[currentIndex] : null;
  const hoverIndex = hover ? segmentAt(segments, hover.time) : -1;
  const hoverSegment = hoverIndex >= 0 ? segments[hoverIndex] : null;
  const progress = total ? (time / total) * 100 : 0;
  const audioOnly = hasVideo === false;

  return (
    <div
      ref={shellRef}
      className={
        "player" +
        (audioOnly ? " player--audio" : "") +
        (fullscreen ? " player--fullscreen" : "")
      }
    >
      <div className="player-stage">
        <video
          ref={mediaRef}
          className="player-video"
          src={src}
          preload="metadata"
          playsInline
          onClick={togglePlay}
          onLoadedMetadata={(event) => {
            const media = event.currentTarget;
            if (Number.isFinite(media.duration)) setDuration(media.duration);
            setHasVideo(media.videoWidth > 0);
            media.playbackRate = rate;
            if (startAt && startAt > 0) {
              media.currentTime = Math.min(startAt, media.duration || startAt);
              reportTime(media.currentTime);
            }
          }}
          onDurationChange={(event) => {
            const value = event.currentTarget.duration;
            if (Number.isFinite(value)) setDuration(value);
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            reportTime(mediaRef.current?.currentTime ?? 0);
          }}
          onEnded={() => setPlaying(false)}
          onSeeked={(event) => reportTime(event.currentTarget.currentTime)}
          onError={() => setLoadError(true)}
        />

        {audioOnly && (
          <button
            type="button"
            className="player-audio-face"
            onClick={togglePlay}
            aria-label={playing ? "Pause" : "Play"}
          >
            {!captions || !current ? (
              <span className="player-audio-hint">
                {playing ? "Listening" : "Press play to listen"}
              </span>
            ) : null}
          </button>
        )}

        {captions && current && (
          <div className="player-caption" aria-live="off">
            <span
              className="player-caption-speaker"
              style={{ color: colors[current.speaker] ?? UNKNOWN_COLOR }}
            >
              {nameOf(current.speaker)}
            </span>
            <span className="player-caption-text">{current.text}</span>
          </div>
        )}

        {clip && (
          <div className="player-clip-badge">
            Playing clip {formatClock(clip.start)} to {formatClock(clip.end)}
          </div>
        )}

        {loadError && (
          <div className="player-error">
            This recording can't be played in the browser. The transcript and
            summary still work.
          </div>
        )}

        {!playing && !audioOnly && hasVideo && !loadError && (
          <button
            type="button"
            className="player-big-play"
            onClick={togglePlay}
            aria-label="Play"
          >
            <Play size={30} fill="currentColor" />
          </button>
        )}
      </div>

      <div className="player-controls">
        <div
          ref={trackRef}
          className="player-track"
          role="slider"
          tabIndex={0}
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={formatClock(time)}
          onPointerDown={onTrackPointerDown}
          onPointerMove={onTrackPointerMove}
          onPointerUp={onTrackPointerUp}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onTrackKey}
        >
          <div className="player-ribbon">
            {bars.map((bar) => (
              <span
                key={bar.key}
                className="player-ribbon-bar"
                style={{
                  left: `${bar.left}%`,
                  width: `${bar.width}%`,
                  background: bar.color,
                }}
              />
            ))}
          </div>

          {clip && total > 0 && (
            <div
              className="player-track-clip"
              style={{
                left: `${(clip.start / total) * 100}%`,
                width: `${((clip.end - clip.start) / total) * 100}%`,
              }}
            />
          )}

          <div className="player-track-played" style={{ width: `${progress}%` }} />
          <div className="player-track-head" style={{ left: `${progress}%` }} />

          {hover && (
            <div className="player-track-tip" style={{ left: hover.x }}>
              <strong>{formatClock(hover.time)}</strong>
              {hoverSegment && (
                <span
                  style={{ color: colors[hoverSegment.speaker] ?? UNKNOWN_COLOR }}
                >
                  {nameOf(hoverSegment.speaker)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="player-buttons">
          <button
            type="button"
            className="player-button player-button--play"
            onClick={togglePlay}
            aria-label={playing ? "Pause (k)" : "Play (k)"}
            title={playing ? "Pause (k)" : "Play (k)"}
          >
            {playing ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" />
            )}
          </button>

          <button
            type="button"
            className="player-button"
            onClick={() => skip(-10)}
            aria-label="Back 10 seconds (j)"
            title="Back 10 seconds (j)"
          >
            <RotateCcw size={17} />
          </button>

          <button
            type="button"
            className="player-button"
            onClick={() => skip(10)}
            aria-label="Forward 10 seconds (l)"
            title="Forward 10 seconds (l)"
          >
            <RotateCw size={17} />
          </button>

          <span className="player-time">
            {formatClock(time)} <span>/ {formatClock(total)}</span>
          </span>

          <span className="player-spacer" />

          <div className="player-volume">
            <button
              type="button"
              className="player-button"
              onClick={() => setMuted((value) => !value)}
              aria-label={muted ? "Unmute (m)" : "Mute (m)"}
              title={muted ? "Unmute (m)" : "Mute (m)"}
            >
              {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              aria-label="Volume"
              onChange={(event) => {
                setVolume(Number(event.target.value));
                setMuted(false);
              }}
            />
          </div>

          <select
            className="player-rate"
            value={rate}
            aria-label="Playback speed"
            onChange={(event) => setRate(Number(event.target.value))}
          >
            {RATES.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>

          <button
            type="button"
            className={"player-button" + (captions ? " is-on" : "")}
            onClick={() => setCaptions((value) => !value)}
            aria-pressed={captions}
            aria-label="Captions (c)"
            title="Captions (c)"
          >
            {captions ? <Captions size={18} /> : <CaptionsOff size={18} />}
          </button>

          {onDownloadSubtitles && (
            <button
              type="button"
              className="player-button"
              onClick={onDownloadSubtitles}
              aria-label="Download subtitles (.srt)"
              title="Download subtitles (.srt)"
            >
              <Download size={17} />
            </button>
          )}

          <button
            type="button"
            className="player-button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? "Exit full screen (f)" : "Full screen (f)"}
            title={fullscreen ? "Exit full screen (f)" : "Full screen (f)"}
          >
            {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
          </button>
        </div>
      </div>
    </div>
  );
}
