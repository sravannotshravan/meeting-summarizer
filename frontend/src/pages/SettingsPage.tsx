import { useState } from "react";
import { Check } from "lucide-react";

import AppHeader from "../components/AppHeader";
import { API_BASE_URL } from "../lib/api";
import {
  loadPreferences,
  savePreferences,
  type Preferences,
} from "../lib/preferences";

export default function SettingsPage() {
  const [preferences, setPreferences] = useState<Preferences>(loadPreferences);
  const [saved, setSaved] = useState(false);

  const update = <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    savePreferences(next);
    setSaved(true);
  };

  return (
    <div className="page">
      <AppHeader />

      <main className="settings">
        <div className="settings-head">
          <h1>Settings</h1>
          <p>
            Changes save as you make them and apply to this browser.
            {saved && (
              <span className="settings-saved">
                <Check size={14} /> Saved
              </span>
            )}
          </p>
        </div>

        <section className="settings-group">
          <h2>Playback</h2>

          <label className="settings-row">
            <span>
              <strong>Show captions</strong>
              <small>Show the current line, with the speaker's name, over the video.</small>
            </span>
            <input
              className="switch"
              type="checkbox"
              checked={preferences.showCaptions}
              onChange={(event) => update("showCaptions", event.target.checked)}
            />
          </label>

          <label className="settings-row">
            <span>
              <strong>Follow playback in the transcript</strong>
              <small>Keep the line being spoken in view as the recording plays.</small>
            </span>
            <input
              className="switch"
              type="checkbox"
              checked={preferences.autoFollowTranscript}
              onChange={(event) => update("autoFollowTranscript", event.target.checked)}
            />
          </label>

          <label className="settings-row">
            <span>
              <strong>Playback speed</strong>
              <small>The speed recordings start at.</small>
            </span>
            <select
              value={preferences.playbackSpeed}
              onChange={(event) => update("playbackSpeed", event.target.value)}
            >
              {["0.75", "1", "1.25", "1.5", "1.75", "2"].map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
          </label>
        </section>

        <section className="settings-group">
          <h2>Deleting</h2>

          <label className="settings-row">
            <span>
              <strong>Ask before deleting</strong>
              <small>Confirm before a meeting and its recording are removed.</small>
            </span>
            <input
              className="switch"
              type="checkbox"
              checked={preferences.confirmDelete}
              onChange={(event) => update("confirmDelete", event.target.checked)}
            />
          </label>
        </section>

        <section className="settings-group">
          <h2>On this computer</h2>
          <p className="settings-note">
            Recordings, transcripts and summaries stay in the CharchaNotes data
            folder. Nothing is sent to an online AI service.
          </p>

          <dl className="settings-facts">
            <div>
              <dt>Speech to text</dt>
              <dd>whisper.cpp, small model</dd>
            </div>
            <div>
              <dt>Telling voices apart</dt>
              <dd>pyannote community-1</dd>
            </div>
            <div>
              <dt>Summaries</dt>
              <dd>Qwen3-8B through llama.cpp, temperature 0.1</dd>
            </div>
            <div>
              <dt>Backend address</dt>
              <dd>{API_BASE_URL || window.location.origin}</dd>
            </div>
          </dl>
        </section>
      </main>
    </div>
  );
}
