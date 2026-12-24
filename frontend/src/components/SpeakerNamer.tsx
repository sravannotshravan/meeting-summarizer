import { useEffect, useState, type CSSProperties } from "react";
import { LoaderCircle, Pause, Play, Shuffle } from "lucide-react";

import { getSpeakerSamples } from "../lib/api";
import { formatClock, formatLength } from "../lib/format";
import { UNKNOWN_COLOR } from "../lib/speakers";
import type { SpeakerClip, SpeakerSample } from "../types/meeting";
import type { PlayerClip } from "./MediaPlayer";

type Action = {
  label: string;
  run: (names: Record<string, string>) => Promise<void> | void;
  kind?: "primary" | "secondary" | "quiet";
  /** Send no names at all (keep "Speaker 1", "Speaker 2", ...). */
  withoutNames?: boolean;
};

type SpeakerNamerProps = {
  meetingId: string;
  colors: Record<string, string>;
  initialNames: Record<string, string>;
  activeClip: PlayerClip | null;
  onPlayClip: (clip: SpeakerClip) => void;
  onStopClip: () => void;
  title: string;
  intro: string;
  actions: Action[];
};

function sameClip(a: PlayerClip | null, b: SpeakerClip | undefined): boolean {
  return !!a && !!b && a.start === b.start && a.end === b.end;
}

export default function SpeakerNamer({
  meetingId,
  colors,
  initialNames,
  activeClip,
  onPlayClip,
  onStopClip,
  title,
  intro,
  actions,
}: SpeakerNamerProps) {
  const [samples, setSamples] = useState<SpeakerSample[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>(initialNames);
  const [clipIndex, setClipIndex] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    getSpeakerSamples(meetingId)
      .then((data) => {
        if (!cancelled) setSamples(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Couldn't load the speakers.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  const run = async (action: Action) => {
    setBusy(action.label);
    setError(null);

    try {
      await action.run(action.withoutNames ? {} : names);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  if (loadError) {
    return <p className="namer-message namer-message--error">{loadError}</p>;
  }

  if (!samples) {
    return (
      <p className="namer-message">
        <LoaderCircle className="spinner" size={16} /> Finding a clip of each voice
      </p>
    );
  }

  return (
    <form
      className="namer"
      onSubmit={(event) => {
        event.preventDefault();
        void run(actions[0]);
      }}
    >
      <div className="namer-head">
        <h2>{title}</h2>
        <p>{intro}</p>
      </div>

      {samples.length === 0 && (
        <p className="namer-message">
          No separate voices were found in this recording.
        </p>
      )}

      <ul className="namer-list">
        {samples.map((sample) => {
          const index = clipIndex[sample.speaker] ?? 0;
          const clip = sample.clips[index];
          const playing = sameClip(activeClip, clip);
          const color = colors[sample.speaker] ?? UNKNOWN_COLOR;

          return (
            <li
              key={sample.speaker}
              className={"namer-row" + (playing ? " is-playing" : "")}
              style={{ "--speaker": color } as CSSProperties}
            >
              <button
                type="button"
                className="namer-play"
                disabled={!clip}
                onClick={() => (playing ? onStopClip() : clip && onPlayClip(clip))}
                aria-label={
                  playing
                    ? `Stop the clip of ${sample.default_label}`
                    : `Play a clip of ${sample.default_label}`
                }
              >
                {playing ? (
                  <Pause size={16} fill="currentColor" />
                ) : (
                  <Play size={16} fill="currentColor" />
                )}
              </button>

              <div className="namer-info">
                <div className="namer-who">
                  <strong>{sample.default_label}</strong>
                  <span>
                    talks for {formatLength(sample.talk_time)}
                    {clip ? `, clip at ${formatClock(clip.start)}` : ""}
                  </span>
                </div>

                {clip?.text && <q className="namer-quote">{clip.text}</q>}

                {sample.clips.length > 1 && (
                  <button
                    type="button"
                    className="namer-next"
                    onClick={() => {
                      const next = (index + 1) % sample.clips.length;
                      setClipIndex((current) => ({ ...current, [sample.speaker]: next }));
                      onPlayClip(sample.clips[next]);
                    }}
                  >
                    <Shuffle size={13} />
                    Hear another clip
                  </button>
                )}
              </div>

              <label className="namer-name">
                <span className="visually-hidden">Name for {sample.default_label}</span>
                <input
                  value={names[sample.speaker] ?? ""}
                  placeholder={`Who is ${sample.default_label}?`}
                  autoComplete="off"
                  onChange={(event) =>
                    setNames((current) => ({
                      ...current,
                      [sample.speaker]: event.target.value,
                    }))
                  }
                />
              </label>
            </li>
          );
        })}
      </ul>

      {error && <p className="namer-message namer-message--error">{error}</p>}

      <div className="namer-actions">
        {actions.map((action) => (
          <button
            key={action.label}
            type={action === actions[0] ? "submit" : "button"}
            className={`button button--${action.kind ?? "primary"}`}
            disabled={busy !== null}
            onClick={action === actions[0] ? undefined : () => void run(action)}
          >
            {busy === action.label && <LoaderCircle className="spinner" size={15} />}
            {action.label}
          </button>
        ))}
      </div>
    </form>
  );
}
