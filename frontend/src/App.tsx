import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, FileVideo, LoaderCircle, Mic, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useNavigate } from "react-router-dom";


import AppHeader from "./components/AppHeader";
import NewMeetingModal from "./components/NewMeetingModal";
import StatusPill from "./components/StatusPill";
import { deleteMeeting, getMeetings, renameMeeting } from "./lib/api";
import { formatDate, formatLength, languageName } from "./lib/format";
import { loadPreferences } from "./lib/preferences";
import { isWorking } from "./lib/status";
import type { Meeting } from "./types/meeting";

const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mov", ".mkv"];

function isVideoFile(name: string): boolean {
  return VIDEO_EXTENSIONS.some((extension) => name.toLowerCase().endsWith(extension));
}

function App() {
  const navigate = useNavigate();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  function startRename(meeting: Meeting) {
    setRenamingId(meeting.id);
    setRenameDraft(meeting.title);
    setRenameError(null);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameError(null);
  }

  async function saveRename(meeting: Meeting) {
    const title = renameDraft.trim();
    if (!title) {
      setRenameError("Give the meeting a name.");
      return;
    }
    if (title === meeting.title) {
      cancelRename();
      return;
    }
    setRenameSaving(true);
    try {
      const updated = await renameMeeting(meeting.id, title);
      setMeetings((current) =>
        current.map((item) => (item.id === meeting.id ? { ...item, title: updated.title } : item)),
      );
      cancelRename();
    } catch (error) {
      setRenameError(error instanceof Error ? error.message : "The name couldn't be saved. Try again.");
    } finally {
      setRenameSaving(false);
    }
  }

  const load = useCallback(async () => {
    const data = await getMeetings();
    setMeetings(data);
    setError(null);
  }, []);

  useEffect(() => {
    getMeetings()
      .then(setMeetings)
      .catch(() => setError("CharchaNotes can't reach its backend. Check that the containers are running, then reload."))
      .finally(() => setLoading(false));
  }, [load]);

  const anyWorking = meetings.some((meeting) => isWorking(meeting.status));

  useEffect(() => {
    if (!anyWorking) return;

    const timer = setInterval(() => {
      load().catch(() => undefined);
    }, 4000);

    return () => clearInterval(timer);
  }, [anyWorking, load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return meetings;

    return meetings.filter(
      (meeting) =>
        meeting.title.toLowerCase().includes(needle) ||
        meeting.original_filename.toLowerCase().includes(needle) ||
        languageName(meeting.language).toLowerCase().includes(needle),
    );
  }, [meetings, query]);

  const totalLength = meetings.reduce((sum, meeting) => sum + (meeting.duration ?? 0), 0);
  const needNames = meetings.filter((meeting) => meeting.status === "awaiting_speakers");

  const toggle = (meetingId: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(meetingId)) next.delete(meetingId);
      else next.add(meetingId);
      return next;
    });

  const stopSelecting = () => {
    setSelected(new Set());
    setSelecting(false);
    setDeleteError(null);
  };

  const deleteSelected = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0 || deleting) return;

    const noun = ids.length === 1 ? "meeting" : `${ids.length} meetings`;
    if (loadPreferences().confirmDelete && !window.confirm(`Delete ${noun}, with recordings and notes?`)) return;

    try {
      setDeleting(true);
      setDeleteError(null);
      await Promise.all(ids.map((meetingId) => deleteMeeting(meetingId)));
      setMeetings((current) => current.filter((meeting) => !selected.has(meeting.id)));
      stopSelecting();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Some meetings couldn't be deleted.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="page">
      <NewMeetingModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSuccess={(meetingId) => {
          setIsModalOpen(false);
          navigate(`/meetings/${meetingId}`);
        }}
      />

      <AppHeader />

      <main className="home">
        <div className="home-head">
          <div>
            <h1>Meetings</h1>
            {meetings.length > 0 && (
              <p className="home-summary">
                {meetings.length} {meetings.length === 1 ? "recording" : "recordings"}
                {totalLength > 0 && `, ${formatLength(totalLength)} in total`}
              </p>
            )}
          </div>

          <button className="button button--primary" onClick={() => setIsModalOpen(true)}>
            <Plus size={17} />
            New meeting
          </button>
        </div>

        {needNames.length > 0 && (
          <div className="home-callout">
            <strong>
              {needNames.length === 1
                ? "One meeting is waiting for speaker names."
                : `${needNames.length} meetings are waiting for speaker names.`}
            </strong>
            <span>Name the speakers so the summary can be written.</span>
            <button
              className="button button--secondary"
              onClick={() => navigate(`/meetings/${needNames[0].id}`)}
            >
              Name speakers in {needNames[0].title}
            </button>
          </div>
        )}

        {meetings.length > 0 && (
          <div className="home-tools">
            <label className="search-field">
              <Search size={16} />
              <span className="visually-hidden">Search meetings</span>
              <input
                type="search"
                placeholder="Search by title, file or language"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>

            {selecting ? (
              <div className="selection-bar">
                <span>{selected.size} selected</span>
                <button
                  className="button button--quiet"
                  onClick={() => setSelected(new Set(filtered.map((meeting) => meeting.id)))}
                  disabled={filtered.length === 0}
                >
                  Select all
                </button>
                <button
                  className="button button--quiet button--danger"
                  onClick={deleteSelected}
                  disabled={selected.size === 0 || deleting}
                >
                  <Trash2 size={15} />
                  {deleting ? "Deleting" : "Delete"}
                </button>
                <button className="button button--quiet" onClick={stopSelecting}>
                  <X size={15} />
                  Done
                </button>
              </div>
            ) : (
              <button className="button button--quiet" onClick={() => setSelecting(true)}>
                Select
              </button>
            )}
          </div>
        )}

        {deleteError && <p className="inline-error">{deleteError}</p>}

        {loading && (
          <p className="home-empty">
            <LoaderCircle className="spinner" size={18} /> Loading meetings
          </p>
        )}

        {!loading && error && (
          <div className="home-empty">
            <strong>Backend unavailable</strong>
            <span>{error}</span>
            <button className="button button--secondary" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        )}

        {!loading && !error && meetings.length === 0 && (
          <div className="home-empty home-empty--first">
            <strong>Add your first recording</strong>
            <span>
              Upload a meeting as audio or video. CharchaNotes transcribes it,
              asks you who each voice belongs to, and writes the summary, all on
              this computer.
            </span>
            <button className="button button--primary" onClick={() => setIsModalOpen(true)}>
              <Plus size={17} />
              New meeting
            </button>
          </div>
        )}

        {!loading && !error && meetings.length > 0 && filtered.length === 0 && (
          <p className="home-empty">No meetings match "{query}".</p>
        )}

        {!loading && !error && filtered.length > 0 && (
          <ul className="meeting-list">
            {filtered.map((meeting) => {
              const isSelected = selected.has(meeting.id);
              const video = isVideoFile(meeting.original_filename);

              return (
                <li key={meeting.id} className={isSelected ? "is-selected" : ""}>
                  {selecting && (
                    <button
                      className={"row-check" + (isSelected ? " is-checked" : "")}
                      aria-pressed={isSelected}
                      aria-label={`Select ${meeting.title}`}
                      onClick={() => toggle(meeting.id)}
                    >
                      {isSelected && <Check size={13} />}
                    </button>
                  )}

                  {renamingId === meeting.id ? (
                    <form
                      className="row-rename"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void saveRename(meeting);
                      }}
                    >
                      <span className="meeting-row-kind" aria-hidden="true">
                        {video ? <FileVideo size={18} /> : <Mic size={18} />}
                      </span>
                      <div className="row-rename-field">
                        <input
                          autoFocus
                          value={renameDraft}
                          aria-label="Meeting name"
                          maxLength={200}
                          disabled={renameSaving}
                          onChange={(event) => setRenameDraft(event.target.value)}
                          onFocus={(event) => event.currentTarget.select()}
                          onKeyDown={(event) => event.key === "Escape" && cancelRename()}
                        />
                        {renameError && (
                          <span className="row-rename-error" role="alert">
                            {renameError}
                          </span>
                        )}
                      </div>
                      <button type="submit" className="button button--primary" disabled={renameSaving}>
                        {renameSaving ? <LoaderCircle size={15} className="spinner" /> : <Check size={15} />}
                        Save
                      </button>
                      <button type="button" className="button button--quiet" onClick={cancelRename}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                    <button
                      className="meeting-row"
                      onClick={() =>
                        selecting ? toggle(meeting.id) : navigate(`/meetings/${meeting.id}`)
                      }
                    >
                      <span className="meeting-row-kind" aria-hidden="true">
                        {video ? <FileVideo size={18} /> : <Mic size={18} />}
                      </span>
                      <span className="meeting-row-title">
                        <strong>{meeting.title}</strong>
                        <span>{meeting.original_filename}</span>
                      </span>
                      <span className="meeting-row-date">{formatDate(meeting.created_at)}</span>
                      <span className="meeting-row-length">{formatLength(meeting.duration)}</span>
                      <span className="meeting-row-lang">{languageName(meeting.language)}</span>
                      <StatusPill status={meeting.status} />
                    </button>
                      {!selecting && (
                        <button
                          className="icon-button row-rename-button"
                          aria-label={`Rename ${meeting.title}`}
                          title="Rename"
                          onClick={() => startRename(meeting)}
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}

export default App;
