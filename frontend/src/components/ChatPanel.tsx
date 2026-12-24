import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, RotateCcw, Square } from "lucide-react";

import { streamChat } from "../lib/api";
import { formatDate } from "../lib/format";
import { sourceWhen } from "../lib/sources";
import type { ChatTurn, SearchSource } from "../types/meeting";

type Turn = {
  role: "user" | "assistant";
  content: string;
  sources?: SearchSource[];
  error?: string;
  pending?: boolean;
};

type ChatPanelProps = {
  /** Limit the conversation to one meeting. */
  meetingId?: string;
  /** Called when a citation or source is chosen. */
  onOpenSource: (source: SearchSource) => void;
  /** Called with each question, e.g. to show search results beside the chat. */
  onAsk?: (question: string) => void;
  suggestions: string[];
  placeholder: string;
  emptyTitle: string;
  emptyText: string;
};

const CITATION = /\[(\d+)\]/g;

function storageKey(meetingId?: string): string {
  return `charchanotes-chat:${meetingId ?? "all"}`;
}

function loadTurns(meetingId?: string): Turn[] {
  try {
    const stored = sessionStorage.getItem(storageKey(meetingId));
    return stored ? (JSON.parse(stored) as Turn[]).filter((turn) => !turn.pending) : [];
  } catch {
    return [];
  }
}

/** Answer text with [n] turned into buttons that open source n. */
function renderAnswer(
  text: string,
  sources: SearchSource[],
  onOpen: (source: SearchSource) => void,
): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;

  for (const match of text.matchAll(CITATION)) {
    const number = Number(match[1]);
    const source = sources[number - 1];
    const at = match.index ?? 0;

    parts.push(text.slice(last, at));

    if (source) {
      parts.push(
        <button
          key={`${at}-${number}`}
          type="button"
          className="cite"
          title={`${source.title}, ${sourceWhen(source)}`}
          onClick={() => onOpen(source)}
        >
          {number}
        </button>,
      );
    } else {
      parts.push(match[0]);
    }

    last = at + match[0].length;
  }

  parts.push(text.slice(last));
  return parts;
}

export default function ChatPanel({
  meetingId,
  onOpenSource,
  onAsk,
  suggestions,
  placeholder,
  emptyTitle,
  emptyText,
}: ChatPanelProps) {
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns(meetingId));
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    sessionStorage.setItem(storageKey(meetingId), JSON.stringify(turns));
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns, meetingId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const updateLast = (change: (turn: Turn) => Turn) =>
    setTurns((current) => [...current.slice(0, -1), change(current[current.length - 1])]);

  const ask = async (raw: string) => {
    const question = raw.trim();
    if (!question || busy) return;

    const history: ChatTurn[] = turns
      .filter((turn) => !turn.error && turn.content)
      .map((turn) => ({ role: turn.role, content: turn.content }));

    setInput("");
    setBusy(true);
    onAsk?.(question);
    setTurns((current) => [
      ...current,
      { role: "user", content: question },
      { role: "assistant", content: "", sources: [], pending: true },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamChat(
        { question, meeting_id: meetingId, history },
        (event) => {
          if (event.type === "sources") {
            updateLast((turn) => ({ ...turn, sources: event.sources }));
          } else if (event.type === "token") {
            updateLast((turn) => ({ ...turn, content: turn.content + event.text }));
          } else if (event.type === "error") {
            updateLast((turn) => ({ ...turn, error: event.message }));
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        updateLast((turn) => ({
          ...turn,
          error: err instanceof Error ? err.message : "The answer couldn't be loaded.",
        }));
      }
    } finally {
      updateLast((turn) => ({ ...turn, pending: false }));
      setBusy(false);
      abortRef.current = null;
      inputRef.current?.focus();
    }
  };

  return (
    <div className="chat">
      <div className="chat-log" aria-live="polite">
        {turns.length === 0 && (
          <div className="chat-empty">
            <strong>{emptyTitle}</strong>
            <span>{emptyText}</span>
            <div className="chat-suggestions">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="chip"
                  onClick={() => void ask(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, index) =>
          turn.role === "user" ? (
            <p key={index} className="chat-question">
              {turn.content}
            </p>
          ) : (
            <div key={index} className="chat-answer">
              {turn.pending && !turn.content && !turn.error && (
                <p className="chat-thinking">
                  {turn.sources?.length
                    ? `Reading ${turn.sources.length} passages`
                    : "Searching the meetings"}
                </p>
              )}

              {turn.content && (
                <p className="chat-text">
                  {renderAnswer(turn.content, turn.sources ?? [], onOpenSource)}
                  {turn.pending && <span className="chat-caret" aria-hidden="true" />}
                </p>
              )}

              {turn.error && (
                <p className="chat-error">
                  The answer stopped: {turn.error}
                </p>
              )}

              {!turn.pending && turn.sources && turn.sources.length > 0 && (
                <details className="chat-sources">
                  <summary>Sources ({turn.sources.length})</summary>
                  <ol>
                    {turn.sources.map((source, number) => (
                      <li key={number}>
                        <button type="button" onClick={() => onOpenSource(source)}>
                          <span className="chat-source-head">
                            <span className="chat-source-number">{number + 1}</span>
                            {!meetingId && <strong>{source.title}</strong>}
                            <span>{sourceWhen(source)}</span>
                            {!meetingId && <span>{formatDate(source.created_at)}</span>}
                          </span>
                          <span className="chat-source-text">{source.excerpt}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </div>
          ),
        )}
        <div ref={endRef} />
      </div>

      <form
        className="chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(input);
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void ask(input);
            }
          }}
        />

        {busy ? (
          <button
            type="button"
            className="chat-send"
            aria-label="Stop the answer"
            onClick={() => abortRef.current?.abort()}
          >
            <Square size={14} fill="currentColor" />
          </button>
        ) : (
          <button type="submit" className="chat-send" aria-label="Ask" disabled={!input.trim()}>
            <ArrowUp size={18} />
          </button>
        )}
      </form>

      {turns.length > 0 && !busy && (
        <button type="button" className="chat-reset" onClick={() => setTurns([])}>
          <RotateCcw size={13} />
          New conversation
        </button>
      )}
    </div>
  );
}
