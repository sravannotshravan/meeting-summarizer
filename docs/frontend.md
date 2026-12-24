# Frontend

React 19 + TypeScript + Vite, in `frontend/`. Built into static files and
served by nginx in Docker.

## Pages

| Route | File | Shows |
|---|---|---|
| `/` | `src/App.tsx` | Meeting list, upload, select and delete, a notice when meetings need speaker names |
| `/meetings/:id` | `src/pages/MeetingPage.tsx` | Player, transcript, speaker naming, summary, chat |
| `/meetings/:id?t=95` | same | Opens with the player at 1:35 (used by search links) |
| `/ask` | `src/pages/AskPage.tsx` | Chat across all meetings, with matching moments |
| `/settings` | `src/pages/SettingsPage.tsx` | Browser preferences, what runs where |

The meeting list refreshes every 4 seconds while any meeting is processing;
a meeting page every 2.5 seconds.

## The meeting page

```
┌ Meetings   Title (rename)                    status   Ask about this meeting   Delete ┐
├───────────────────────────────────────────────┬────────────────────────────────────────┤
│ player: video or audio, captions,             │ Transcript   [x] Follow playback       │
│ speaker-coloured seek bar, controls           │ Find in transcript                     │
│ speakers legend (share of talk time)          │ 0:00 Zira                              │
│ then one of:                                  │      Good morning everyone.            │
│   progress steps (while processing)           │ 0:08 David                             │
│   "Who's speaking?" (naming speakers)         │      Thanks. Engineering finished...   │
│   summary (overview, points, decisions,       │ ...                                    │
│   action items table)                         │                                        │
└───────────────────────────────────────────────┴────────────────────────────────────────┘
```

### Player (`src/components/MediaPlayer.tsx`)

* Always a `<video>` element; if the file has no picture it switches to an
  audio layout with large captions in the middle.
* **Captions**: the line being spoken, with the speaker's name in their
  colour. Toggle with the CC button or `c`; the default is in Settings.
* **Seek bar**: each transcript segment is drawn in its speaker's colour, so
  you can see who talked when. Hover shows the time and speaker; click or drag
  to seek; `Home`/`End` when focused.
* Controls: play, back/forward 10 s, time, volume, speed (0.75-2x), captions,
  download subtitles (`.srt` with speaker names), full screen (keeps captions).
* Keyboard (when not typing): `space`/`k` play-pause, `j`/`l` 10 s back/forward,
  arrow keys 5 s, `c` captions, `m` mute, `f` full screen.
* It exposes `seek(time, play)`, `playRange(start, end)` (stops at `end`; used
  for speaker clips) and `pause()` to the page.

### Transcript

Line by line, grouped by speaker. The current line is highlighted and kept in
view while playing ("Follow playback", default in Settings). Clicking a line
plays from there. "Find in transcript" filters lines by text or speaker.

### Naming speakers (`src/components/SpeakerNamer.tsx`)

When processing reaches `awaiting_speakers` the page shows **Who's speaking?**:
one row per voice with talk time, a quote, a play button (plays the clip in
the main player, so a video shows the person too), **Hear another clip**, and a
name box. **Summarize with these names** saves them and writes the summary;
**Skip naming** writes it with "Speaker 1", "Speaker 2".

Later, **Rename speakers** under the player opens the same panel with **Save
and rewrite summary**, **Save names** (transcript, captions and search only)
and **Cancel**.

### Chat (`src/components/ChatPanel.tsx`)

**Ask about this meeting** (shown once the summary exists) opens a side
panel. Answers stream in; citations like `1` are buttons that play that
moment. **Sources** under each answer lists the passages used. Follow-up
questions keep the conversation's context. `Esc` closes the panel.

The same component runs the Ask page, where citations and moments open the
meeting at that time. Conversations are kept per tab in `sessionStorage`;
**New conversation** clears one.

## Shared code

| File | Contents |
|---|---|
| `src/lib/api.ts` | Every API call; `streamChat` reads the JSON-lines stream |
| `src/lib/speakers.ts` | Speaker colours, default labels, talk time, finding the current segment |
| `src/lib/status.ts` | Status labels, tones and the processing steps |
| `src/lib/format.ts` | Clock times, lengths, dates, language names |
| `src/lib/subtitles.ts` | Building and downloading `.srt` files |
| `src/lib/sources.ts` | Describing a search source's time |
| `src/lib/preferences.ts` | Settings stored in `localStorage` |
| `src/lib/theme.ts` | Light, dark or system colour theme |

## Design

* Colours (`src/index.css`): mist ground `#EEF1F4`, white surfaces, indigo ink
  `#1B1F4B`, slate `#5B6478`, marigold `#E9A23B` for what is playing or needs
  attention, a deep indigo stage `#12163A` for the player.
* Dark mode: the picker at the top right of every page (`ThemePicker.tsx`)
  offers Light, Dark and System. System follows the operating system and
  changes with it. The choice is kept in `localStorage`
  (`charchanotes-theme`; System removes the key) and set as
  `data-theme` on `<html>`. A small script in `index.html` applies it before
  the first paint so there is no flash. The dark palette in `index.css`
  overrides the same colour tokens, so components need no dark-mode rules
  of their own; speaker colours are lightened for transcript text on navy.
* Speakers keep one colour everywhere: seek bar, captions, transcript, legend,
  naming panel.
* Type: Bricolage Grotesque (headings) and Atkinson Hyperlegible Next (body
  and captions, chosen for legibility), bundled with the app via Fontsource,
  so no font is loaded from the internet.
* Keyboard focus is always visible; motion is reduced when the system asks
  for it.

## Development

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173, API at http://127.0.0.1:8000
npm run build      # type-check and build into dist/
npx eslint src
```
