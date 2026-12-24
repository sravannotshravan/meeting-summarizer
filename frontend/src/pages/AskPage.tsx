import { useEffect, useMemo, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { useNavigate } from "react-router-dom";

import AppHeader from "../components/AppHeader";
import ChatPanel from "../components/ChatPanel";
import { sourceWhen } from "../lib/sources";
import { getSearchStatus, searchMeetings } from "../lib/api";
import { formatDate } from "../lib/format";
import type { SearchSource } from "../types/meeting";

type Moments = {
  query: string;
  results: SearchSource[] | null;
  error?: string;
};

export default function AskPage() {
  const navigate = useNavigate();
  const [moments, setMoments] = useState<Moments | null>(null);
  const [searchable, setSearchable] = useState<number | null>(null);

  useEffect(() => {
    getSearchStatus()
      .then((status) => setSearchable(status.indexed_meetings.length))
      .catch(() => setSearchable(null));
  }, []);

  const open = (source: SearchSource) => {
    const time = source.kind === "transcript" ? `?t=${Math.floor(source.start)}` : "";
    navigate(`/meetings/${source.meeting_id}${time}`);
  };

  const findMoments = (question: string) => {
    setMoments({ query: question, results: null });

    searchMeetings(question, undefined, 12)
      .then((data) => setMoments({ query: question, results: data.results }))
      .catch((err: unknown) =>
        setMoments({
          query: question,
          results: [],
          error: err instanceof Error ? err.message : "Search failed.",
        }),
      );
  };

  // Group hits by meeting, keeping the best-ranked meeting first.
  const grouped = useMemo(() => {
    const groups = new Map<string, SearchSource[]>();

    for (const result of moments?.results ?? []) {
      groups.set(result.meeting_id, [...(groups.get(result.meeting_id) ?? []), result]);
    }

    return [...groups.values()];
  }, [moments]);

  return (
    <div className="page">
      <AppHeader />

      <main className="ask">
        <div className="ask-head">
          <h1>Ask your meetings</h1>
          <p>
            Ask a question and get an answer with links to the moments it came
            from. Matching works on exact words and on meaning, across every
            meeting with a summary.
            {searchable !== null && (
              <span className="ask-count">
                {searchable === 1 ? " 1 meeting is searchable." : ` ${searchable} meetings are searchable.`}
              </span>
            )}
          </p>
        </div>

        <div className="ask-layout">
          <section className="ask-chat" aria-label="Conversation">
            <ChatPanel
              onOpenSource={open}
              onAsk={findMoments}
              placeholder="Ask about any meeting"
              emptyTitle="What do you want to know?"
              emptyText="Questions can span meetings, and follow-up questions keep the context."
              suggestions={[
                "What did we decide last week?",
                "Which tasks are still open, and who owns them?",
                "When was the launch date discussed?",
              ]}
            />
          </section>

          <aside className="ask-moments" aria-label="Matching moments">
            <h2>Matching moments</h2>

            {!moments && (
              <p className="ask-moments-empty">
                Moments that match your latest question appear here. Select one
                to play the recording from that point.
              </p>
            )}

            {moments && moments.results === null && (
              <p className="ask-moments-empty">
                <LoaderCircle className="spinner" size={15} /> Searching
              </p>
            )}

            {moments?.error && <p className="inline-error">{moments.error}</p>}

            {moments?.results && moments.results.length === 0 && !moments.error && (
              <p className="ask-moments-empty">Nothing matches "{moments.query}".</p>
            )}

            {grouped.map((group) => (
              <div className="moment-group" key={group[0].meeting_id}>
                <h3>
                  {group[0].title}
                  <span>{formatDate(group[0].created_at)}</span>
                </h3>
                <ul>
                  {group.map((result, index) => (
                    <li key={index}>
                      <button type="button" onClick={() => open(result)}>
                        <span className="moment-when">
                          <span>{sourceWhen(result)}</span>
                          {result.speakers.length > 0 && <span>{result.speakers.join(", ")}</span>}
                        </span>
                        <span className="moment-text">{result.excerpt}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </aside>
        </div>
      </main>
    </div>
  );
}
