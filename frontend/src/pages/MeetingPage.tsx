import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeft,
  Check,
  LoaderCircle,
  MessageSquareText,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import MediaPlayer, { type MediaPlayerHandle, type PlayerClip } from "../components/MediaPlayer";
import ChatPanel from "../components/ChatPanel";
import SpeakerNamer from "../components/SpeakerNamer";
import StatusPill from "../components/StatusPill";
import ThemePicker from "../components/ThemePicker";
import {
  deleteMeeting,
  getMeeting,
  getSpeakerTranscript,
  getSummary,
  mediaUrl,
  renameMeeting,
  retryMeeting,
  summarizeMeeting,
  updateSpeakerNames,
} from "../lib/api";
import { formatClock, formatDateTime, formatLength, languageName } from "../lib/format";
import { loadPreferences } from "../lib/preferences";
import {
  buildSpeakerColors,
  defaultSpeakerLabel,
  segmentAt,
  speakerOrder,
  talkTimes,
  UNKNOWN_COLOR,
} from "../lib/speakers";
import { PIPELINE_STEPS, isWorking, pipelineStep } from "../lib/status";
import { buildSrt, downloadText } from "../lib/subtitles";
import type { Meeting, SearchSource, SpeakerTranscript, Summary } from "../types/meeting";

export default function MeetingPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const startAt = Number(searchParams.get("t")) || undefined;
  const [chatOpen, setChatOpen] = useState(false);
  const [preferences] = useState(loadPreferences);

  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [transcript, setTranscript] = useState<SpeakerTranscript | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [renamingSpeakers, setRenamingSpeakers] = useState(false);

  const playerRef = useRef<MediaPlayerHandle>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [activeClip, setActiveClip] = useState<PlayerClip | null>(null);
  const [follow, setFollow] = useState(preferences.autoFollowTranscript);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  const lastStatus = useRef<string | null>(null);

  // ── Data ────────────────────────────────────────────────

  const loadArtifacts = useCallback(async (meetingId: string) => {
    const [transcriptResult, summaryResult] = await Promise.allSettled([
      getSpeakerTranscript(meetingId),
      getSummary(meetingId),
    ]);

    if (transcriptResult.status === "fulfilled") setTranscript(transcriptResult.value);
    if (summaryResult.status === "fulfilled") setSummary(summaryResult.value);
  }, []);

  const refresh = useCallback(async () => {
    if (!id) return;

    const data = await getMeeting(id);
    setMeeting(data);

    if (data.status !== lastStatus.current) {
      lastStatus.current = data.status;
      await loadArtifacts(id);
    }
  }, [id, loadArtifacts]);

  useEffect(() => {
    lastStatus.current = null;

    // refresh() only sets state after awaiting the API, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh()
      .catch(() => setLoadError("This meeting couldn't be loaded. Check that the backend is running."))
      .finally(() => setLoading(false));
  }, [refresh]);

  const status = meeting?.status ?? "";
  const working = isWorking(status);

  useEffect(() => {
    if (!working) return;

    const timer = setInterval(() => {
      refresh().catch(() => undefined);
    }, 2500);

    return () => clearInterval(timer);
  }, [working, refresh]);

  // ── Speakers ────────────────────────────────────────────

  const segments = useMemo(() => transcript?.segments ?? [], [transcript]);
  const speakers = useMemo(() => speakerOrder(segments), [segments]);
  const colors = useMemo(() => buildSpeakerColors(speakers), [speakers]);
  const talk = useMemo(() => talkTimes(segments), [segments]);
  const totalTalk = Object.values(talk).reduce((sum, value) => sum + value, 0);
  const names = meeting?.speaker_names ?? {};

  const nameOf = useCallback(
    (speaker: string) => names[speaker] || defaultSpeakerLabel(speaker),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meeting?.speaker_names],
  );

  // ── Playback sync ───────────────────────────────────────

  const onTime = useCallback(
    (time: number) => setActiveIndex(segmentAt(segments, time)),
    [segments],
  );

  useEffect(() => {
    if (!follow || query || activeIndex < 0) return;

    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!list || !row) return;

    list.scrollTo({
      top: row.offsetTop - list.clientHeight / 3,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [activeIndex, follow, query]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = segments.map((segment, index) => ({ segment, index }));

    if (!needle) return rows;

    return rows.filter(
      ({ segment }) =>
        segment.text.toLowerCase().includes(needle) ||
        nameOf(segment.speaker).toLowerCase().includes(needle),
    );
  }, [segments, query, nameOf]);

  // ── Actions ─────────────────────────────────────────────

  const fail = (err: unknown, fallback: string) =>
    setActionError(err instanceof Error ? err.message : fallback);

  const handleDelete = async () => {
    if (!id) return;
    if (preferences.confirmDelete && !window.confirm("Delete this meeting, its recording and its notes?")) return;

    try {
      await deleteMeeting(id);
      navigate("/");
    } catch (err) {
      fail(err, "The meeting couldn't be deleted.");
    }
  };

  const handleRetry = async () => {
    if (!id) return;

    try {
      setActionError(null);
      await retryMeeting(id);
      await refresh();
    } catch (err) {
      fail(err, "Processing couldn't be restarted.");
    }
  };

  const saveTitle = async () => {
    if (!id || !meeting) return;

    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === meeting.title) return;

    try {
      const result = await renameMeeting(id, next);
      setMeeting({ ...meeting, title: result.title });
    } catch (err) {
      fail(err, "The meeting couldn't be renamed.");
    }
  };

  const startSummary = async (speakerNames: Record<string, string>) => {
    if (!id) return;

    playerRef.current?.pause();
    const result = await summarizeMeeting(id, speakerNames);
    setRenamingSpeakers(false);
    setMeeting((current) =>
      current ? { ...current, status: result.status, speaker_names: result.speaker_names } : current,
    );
    lastStatus.current = result.status;
    await loadArtifacts(id);
  };

  const saveNamesOnly = async (speakerNames: Record<string, string>) => {
    if (!id) return;

    const result = await updateSpeakerNames(id, speakerNames);
    setMeeting((current) => (current ? { ...current, speaker_names: result.speaker_names } : current));
    setRenamingSpeakers(false);
    await loadArtifacts(id);
  };

  useEffect(() => {
    if (!chatOpen) return;

    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setChatOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chatOpen]);

  const openSource = (source: SearchSource) => {
    if (source.meeting_id !== id) {
      navigate(`/meetings/${source.meeting_id}?t=${Math.floor(source.start)}`);
    } else if (source.kind === "transcript") {
      playerRef.current?.seek(source.start, true);
    }
  };

  const playClip = (clip: { start: number; end: number }) =>
    playerRef.current?.playRange(clip.start, clip.end);

  // ── States ──────────────────────────────────────────────

  if (loading) {
    return (
      <div className="page-state">
        <LoaderCircle className="spinner" size={22} />
        Loading the meeting
      </div>
    );
  }

  if (loadError || !meeting || !id) {
    return (
      <div className="page-state">
        <p>{loadError ?? "This meeting doesn't exist any more."}</p>
        <button className="button button--secondary" onClick={() => navigate("/")}>
          Back to meetings
        </button>
      </div>
    );
  }

  const step = pipelineStep(status);
  const details = [
    formatDateTime(meeting.created_at),
    formatLength(meeting.duration),
    languageName(meeting.language),
  ].filter(Boolean);

  const canRename =
    !!transcript && speakers.some((speaker) => speaker !== "UNKNOWN") &&
    (status === "completed" || status === "failed");

  // ── Right-hand / lower content ──────────────────────────

  const renderWork = () => {
    if (status === "awaiting_speakers") {
      return (
        <SpeakerNamer
          meetingId={id}
          colors={colors}
          initialNames={names}
          activeClip={activeClip}
          onPlayClip={playClip}
          onStopClip={() => playerRef.current?.pause()}
          title="Who's speaking?"
          intro="Play a clip of each voice and type who it is. The summary will use these names, for example to say who agreed to do what."
          actions={[
            { label: "Summarize with these names", run: startSummary },
            { label: "Skip naming", run: startSummary, kind: "quiet", withoutNames: true },
          ]}
        />
      );
    }

    if (renamingSpeakers) {
      return (
        <SpeakerNamer
          meetingId={id}
          colors={colors}
          initialNames={names}
          activeClip={activeClip}
          onPlayClip={playClip}
          onStopClip={() => playerRef.current?.pause()}
          title="Rename speakers"
          intro="New names show up in the transcript and captions straight away. Rewrite the summary to use them there too."
          actions={[
            { label: "Save and rewrite summary", run: startSummary },
            { label: "Save names", run: saveNamesOnly, kind: "secondary" },
            { label: "Cancel", run: () => setRenamingSpeakers(false), kind: "quiet" },
          ]}
        />
      );
    }

    if (working) {
      return (
        <section className="progress" aria-live="polite">
          <h2>Working on it</h2>
          <ol className="progress-steps">
            {PIPELINE_STEPS.map((label, index) => (
              <li
                key={label}
                className={index < step ? "is-done" : index === step ? "is-current" : ""}
              >
                <span className="progress-marker">
                  {index < step ? <Check size={13} /> : index + 1}
                </span>
                {label}
                {index === step && <LoaderCircle className="spinner" size={14} />}
              </li>
            ))}
          </ol>
          <p className="progress-note">
            You can leave this page. Processing carries on, and the meeting will
            ask you to name the speakers when it gets there.
          </p>
        </section>
      );
    }

    if (status === "failed" && !summary) {
      return (
        <section className="notice notice--failed">
          <h2>Processing stopped</h2>
          <p>
            Something went wrong while processing this recording. The backend
            log has the details. Try again, or rename the speakers to rewrite
            just the summary if the transcript is already here.
          </p>
          <button className="button button--primary" onClick={handleRetry}>
            <RotateCcw size={15} />
            Process again
          </button>
        </section>
      );
    }

    if (!summary) {
      return <p className="notice">There's no summary for this meeting.</p>;
    }

    return (
      <section className="summary">
        <h2>Summary</h2>
        <p className="summary-overview">{summary.summary}</p>

        {summary.key_points.length > 0 && (
          <>
            <h3>Key points</h3>
            <ul className="summary-points">
              {summary.key_points.map((point, index) => (
                <li key={index}>{point}</li>
              ))}
            </ul>
          </>
        )}

        {summary.decisions.length > 0 && (
          <>
            <h3>Decisions</h3>
            <ul className="summary-points summary-points--decisions">
              {summary.decisions.map((decision, index) => (
                <li key={index}>{decision}</li>
              ))}
            </ul>
          </>
        )}

        {summary.action_items.length > 0 && (
          <>
            <h3>Action items</h3>
            <table className="summary-actions">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Who</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {summary.action_items.map((item, index) => (
                  <tr key={index}>
                    <td>{item.task}</td>
                    <td className={item.assignee === "Unknown" ? "is-unknown" : ""}>
                      {item.assignee}
                    </td>
                    <td className={item.deadline === "Unknown" ? "is-unknown" : ""}>
                      {item.deadline}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    );
  };

  // ── Page ────────────────────────────────────────────────

  return (
    <div className="meeting">
      <header className="meeting-bar">
        <button className="back-link" onClick={() => navigate("/")}>
          <ArrowLeft size={16} />
          Meetings
        </button>

        <div className="meeting-heading">
          {editingTitle ? (
            <form
              className="title-edit"
              onSubmit={(event) => {
                event.preventDefault();
                void saveTitle();
              }}
            >
              <input
                autoFocus
                value={titleDraft}
                aria-label="Meeting title"
                onChange={(event) => setTitleDraft(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && setEditingTitle(false)}
              />
              <button type="submit" className="icon-button" aria-label="Save title">
                <Check size={16} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Cancel"
                onClick={() => setEditingTitle(false)}
              >
                <X size={16} />
              </button>
            </form>
          ) : (
            <h1>
              {meeting.title}
              <button
                className="icon-button title-edit-button"
                aria-label="Rename meeting"
                title="Rename meeting"
                onClick={() => {
                  setTitleDraft(meeting.title);
                  setEditingTitle(true);
                }}
              >
                <Pencil size={14} />
              </button>
            </h1>
          )}
          <p className="meeting-details">
            {details.map((detail) => (
              <span key={detail}>{detail}</span>
            ))}
          </p>
        </div>

        <div className="meeting-bar-actions">
          <StatusPill status={status} />
          {status === "completed" && (
            <button
              className="button button--primary"
              aria-expanded={chatOpen}
              onClick={() => setChatOpen((open) => !open)}
            >
              <MessageSquareText size={15} />
              Ask about this meeting
            </button>
          )}
          {status === "failed" && (
            <button className="button button--secondary" onClick={handleRetry}>
              <RotateCcw size={15} />
              Process again
            </button>
          )}
          <button className="button button--quiet button--danger" onClick={handleDelete}>
            <Trash2 size={15} />
            Delete
          </button>
          <ThemePicker />
        </div>
      </header>

      {actionError && (
        <p className="meeting-error" role="alert">
          {actionError}
          <button className="icon-button" aria-label="Dismiss" onClick={() => setActionError(null)}>
            <X size={14} />
          </button>
        </p>
      )}

      <main className="meeting-layout">
        <div className="meeting-main">
          {meeting.audio_path && (
            <MediaPlayer
              ref={playerRef}
              src={mediaUrl(id)}
              segments={segments}
              colors={colors}
              nameOf={nameOf}
              knownDuration={meeting.duration}
              initialRate={Number(preferences.playbackSpeed) || 1}
              initialCaptions={preferences.showCaptions}
              startAt={startAt}
              onTime={onTime}
              onClipChange={setActiveClip}
              onDownloadSubtitles={
                segments.length
                  ? () => downloadText(`${meeting.title}.srt`, buildSrt(segments, nameOf))
                  : undefined
              }
            />
          )}

          {speakers.length > 0 && (
            <div className="speaker-strip">
              <ul className="speaker-legend" aria-label="Speakers">
                {speakers.map((speaker) => (
                  <li
                    key={speaker}
                    style={{ "--speaker": colors[speaker] ?? UNKNOWN_COLOR } as CSSProperties}
                  >
                    <span className="speaker-swatch" />
                    <span className="speaker-name">{nameOf(speaker)}</span>
                    {totalTalk > 0 && (
                      <span className="speaker-share">
                        {Math.round(((talk[speaker] ?? 0) / totalTalk) * 100)}%
                      </span>
                    )}
                  </li>
                ))}
              </ul>

              {canRename && !renamingSpeakers && (
                <button
                  className="button button--quiet"
                  onClick={() => setRenamingSpeakers(true)}
                >
                  <Users size={15} />
                  Rename speakers
                </button>
              )}
            </div>
          )}

          {renderWork()}
        </div>

        <aside className="transcript" aria-label="Transcript">
          <div className="transcript-head">
            <h2>Transcript</h2>

            {segments.length > 0 && (
              <label className="transcript-follow">
                <input
                  type="checkbox"
                  checked={follow}
                  onChange={(event) => setFollow(event.target.checked)}
                />
                Follow playback
              </label>
            )}
          </div>

          {segments.length > 0 && (
            <label className="transcript-search">
              <Search size={15} />
              <span className="visually-hidden">Find in transcript</span>
              <input
                type="search"
                placeholder="Find in transcript"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query && <span className="transcript-count">{visible.length}</span>}
            </label>
          )}

          {segments.length === 0 ? (
            <p className="transcript-empty">
              {working
                ? "The transcript appears here once the audio is transcribed and the speakers are found."
                : "There's no transcript for this meeting."}
            </p>
          ) : (
            <ol className="transcript-list" ref={listRef}>
              {visible.map(({ segment, index }) => {
                const previous = index > 0 ? segments[index - 1] : null;
                const newSpeaker = query || !previous || previous.speaker !== segment.speaker;

                return (
                  <li
                    key={index}
                    data-index={index}
                    className={
                      "line" +
                      (index === activeIndex ? " is-active" : "") +
                      (newSpeaker ? " is-new-speaker" : "")
                    }
                    style={{ "--speaker": colors[segment.speaker] ?? UNKNOWN_COLOR } as CSSProperties}
                  >
                    <button
                      className="line-button"
                      onClick={() => playerRef.current?.seek(segment.start, true)}
                    >
                      <span className="line-time">{formatClock(segment.start)}</span>
                      <span className="line-body">
                        {newSpeaker && (
                          <span className="line-speaker">{nameOf(segment.speaker)}</span>
                        )}
                        <span className="line-text">{segment.text}</span>
                      </span>
                    </button>
                  </li>
                );
              })}

              {visible.length === 0 && (
                <li className="transcript-empty">No lines match "{query}".</li>
              )}
            </ol>
          )}
        </aside>
      </main>

      {chatOpen && (
        <aside className="chat-drawer" aria-label="Ask about this meeting">
          <div className="chat-drawer-head">
            <h2>Ask about this meeting</h2>
            <button
              className="icon-button"
              aria-label="Close the chat"
              onClick={() => setChatOpen(false)}
            >
              <X size={17} />
            </button>
          </div>
          <ChatPanel
            meetingId={id}
            onOpenSource={openSource}
            placeholder="Ask about this meeting"
            emptyTitle={meeting.title}
            emptyText="Answers come from this meeting's transcript and summary. Select a citation to play that moment."
            suggestions={[
              "What was decided?",
              "What are the action items, and who owns them?",
              speakers.length > 0 && speakers[0] !== "UNKNOWN"
                ? `What did ${nameOf(speakers[0])} say?`
                : "What were the main topics?",
            ]}
          />
        </aside>
      )}
    </div>
  );
}
