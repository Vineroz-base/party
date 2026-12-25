# Something's Missing question content

The browser loads `questions/questions.json` and the referenced image files from the static site. The bank includes 20 editable placeholders each for R1–R3, six R4 placeholders (five plus a sudden-death example), and one Final placeholder. Replace their answers, choices, items, and images with prepared content. Answer secrecy is out of scope; do not put private content in the repository.

## JSON format

The top level has `schemaVersion: 1`, a `rounds` object keyed by `"1"` through `"4"`, and a `final` object. Each round is an ordered array of question objects:

```json
{
  "schemaVersion": 1,
  "rounds": {
    "1": [
      {
        "id": "r1-q01",
        "image": "questions/images/r1-q01.svg",
        "answer": "The missing item",
        "choices": []
      }
    ],
    "2": [],
    "3": [],
    "4": [
      {
        "id": "r4-q01",
        "image": "questions/images/r4-q01.jpg",
        "answer": "The missing item",
        "choices": ["One", "Two", "Three"]
      }
    ]
  },
  "final": {
    "id": "final-01",
    "image": "questions/images/final-01.jpg",
    "items": ["Item one", "Item two", "Item three", "Item four", "Item five", "Item six"],
    "itemRevealImages": ["questions/images/final-01-item1.png", "", "", "", "", ""]
  }
}
```

- `id`: unique stable identifier, formatted `r{round}-q{two-digit-number}`.
- `image`: repository-relative path to the question image.
- `type`: `image` (the default when omitted) or `text`. Text questions use `text` instead of `image`; write each blank as `＿＿` (two full-width underscores). A continuous run of full-width underscores is one blank, regardless of length; separate blanks with other text or spaces. Add an optional count directly after a blank, such as `＿＿（7字）`, to show the intended character count before reveal. Revealing replaces the whole run and its count with the highlighted answer exactly once. Separate blanks still each receive the answer; a text Final uses its six item answers in order.
- `revealImage` for R1–R4: optional repository-relative path displayed on reveal. If omitted, the question image remains; text cards remain visible, with a reveal image behind them if supplied.
- `answer`: short answer shown on the master page and on the game page only after reveal.
- `choices`: array of three strings for a Multiple Choice lifeline; use an empty array when no choices are prepared.
- The correct choice is the entry matching `answer` (ignoring case and surrounding spaces). If the choice text differs from the answer, add `correctChoice: 0`, `1`, or `2` for the first, second, or third option. The master page warns if no correct option can be determined.
- `artist` and `song`: optional R3 hints. If present, the game shows a compact `歌手：… ｜ 歌曲：…` line above the R3 question card. Missing hints are valid and do not affect other rounds.
- R1–R4 are shuffled independently once when an initial game or **New game** is created. The engine saves question IDs in `state.questionOrderByRound`; question indexes and the master's next-answer preview follow that saved order without repeats. Keep IDs stable when correcting content. Refreshes and round transitions do not reshuffle; Final is unchanged. Games created before this feature have no saved order and continue using the bank's original array order until **New game**.

When a game page, master page or player page reloads, it refreshes the current in-progress question from the latest bank by matching the round, question index and stable question ID. This does not reset points, clocks, lifelines, slots or completed questions. The live RTDB state is not deliberately migrated or deleted; a normal refresh is the safe way to pick up corrected question images or hints in an already-started game.

The host's **Start Round 1** button and each **Start next round** show a five-second theme roulette on the game card, ending on the round's fixed theme. Setup, **New game**, and page entry do not start the R1 roulette; `state.round1Started` records its manual start. Dummy labels cycle every 50ms on a separate presentation timer; gameplay timing is unchanged. With reduced motion enabled, the fixed theme stays visible during the same five-second wait. The host starts questions or Final separately after the roulette; no playing clocks run during it. `state.themeIntro` stores the round, start timestamp and visual seed so all screens use elapsed time and reloads never restart the five seconds. Existing in-progress games keep their current phase; a game waiting at the first question can use the manual Round 1 start even without the new field.

The game screen puts question and Final preview/countdown timers inside the playing team's card; Final uses its saved `final.team`, not the previous round's active team. R1–R3 dim the inactive team only while a countdown is running. R4 dims both teams before a buzz and while waiting for the host to start a steal; only an active answer or steal highlights the playing team. Between rounds both cards remain undimmed. R4 keeps both scores in the center. Team lifelines are S/I/M cards, with used cards visibly disabled. Revealed answer bars sit below the artwork, not over it. R3 uses highlighted lyrics instead of an answer bar, with larger hints slightly smaller than the lyrics. R1–R3 show a tick or cross only after a revealed, resolved question, and clear it on every pre-question/roulette transition. A new game shows `準備開始` before manual Round 1 start. Final item indicators are hidden until Final, and the status text below the answer bar is available only to screen readers.

R4 uses the same question fields as R1–R3. Its answer and reveal image remain hidden after the first failure until the steal ends. Add as many R4 questions as desired for sudden death; if they run out, the master chooses the winner. The Final `items` array must contain exactly six nonempty answer strings in button order. Optional `itemRevealImages` contains six corresponding paths (or empty strings), displayed as overlays as each item is solved and all displayed at the end. Use transparent PNG or WebP images with the same canvas dimensions and alignment as the base image; overlays are scaled to the base's displayed rectangle. Legacy Final content with a single `revealImage` and no `itemRevealImages` still swaps that image at the end. A text Final must contain six `＿＿` blanks, filled in item order, and cannot use item overlays.

The player page uses the team's red or blue background across the phone viewport. R1–R3 show equally sized S/I/M touch cards; used cards stay visible with a strike-through and other unavailable cards show a lock. R4 replaces them with a viewport-filling lightning buzz button; answering and pending/active steals keep it locked, with host-controlled lifelines unchanged. Routine text is screen-reader-only while playing, except the team name and necessary locked/error feedback. Joining, released slots, Final instructions, connection failures and recovery remain visible. Offline controls are disabled until the phone reconnects. Layout follows the dynamic viewport and safe-area insets without scrolling; portrait cards stack and landscape cards sit side by side.

The master panels are ordered as round controls (including contextual R4 winner/Final controls), compact game settings, points adjustment, player release, and live status. Explanatory paragraphs are omitted; required input labels, clock-selection feedback, validation/errors and the New game confirmation remain. Reveal answer and undo-last-score-change buttons are no longer exposed on the master page; their underlying engine commands are unchanged.

The round panel keeps Correct and Next question on its top row. Wrong is shown only during R1–R3 lifelines or an R4 answer/steal; Start steal appears only while R4 waits for the host to start a steal. A single pause/resume toggle sits last in the panel. S/I/M lifeline buttons stay on one row, and points-adjustment fields remain in two columns on phones as well as larger screens.

## Import from Excel or CSV

Start with `questions/questions-template.csv`. Required columns, in order: `id,round,type,image,revealImage,text,answer,choiceA,choiceB,choiceC,correctChoice`. Optional R3 hint columns `artist,song` may be appended. Existing CSVs with only the required columns remain valid. Save from Excel as **CSV UTF-8**; direct `.xlsx` import is not supported. UTF-8 BOM, quoted commas, line breaks and Chinese text are supported. Run from the repository root with Python 3.9+:

```powershell
python scripts\import-somethings-missing.py path\to\questions.csv
```

The importer replaces `questions/questions.json` only after validation. To preview elsewhere, add `--output path\to\preview.json`. Paths in `image` and `revealImage` are relative to the repository root, use `/`, and must already exist. Give each R1–R4 question a unique ID and a round of `1`–`4`. An omitted type means `image`. Image rows need an image and no text; text rows need text containing `＿＿` and no image. A question may have no choices; otherwise give three distinct choices and set `correctChoice` to `A`, `B` or `C`.

For the Final, supply **six rows**, one item answer per row in button order, each with `round` set to `final`, the same ID and identical `type`, `image`, and `text`. Each row's optional `revealImage` is that item's transparent overlay; leave it blank for no overlay. Leave all choice columns empty. This six-row group represents one Final question; its ID must differ from all other questions. A text Final needs exactly six blanks and no overlays. No output is written if validation fails.

## Image naming and preparation

Use `questions/images/r{round}-q{two-digit-number}.jpg` for rounds 1–4 and `questions/images/final-01.jpg` for the Final (or `.png` / `.webp` if needed). Keep the filename stem identical to the question ID, for example `r4-q01` should point to `questions/images/r4-q01.jpg`. Use landscape 16:9 images for the big screen and avoid baking the answer into the visible picture. The committed `{id}-placeholder.svg` files are labelled for editing; replace each with its real image and update its JSON `image` path.

## RTDB location and permissions

Live data is rooted at `/somethingsMissing`; authoritative state is `/somethingsMissing/state`, master commands are under `/somethingsMissing/commands/master`, and player commands are under `/somethingsMissing/commands/players/{anonymousUid}`. In R4 each question has a unique `/somethingsMissing/buzz/{questionKey}` transaction node. The first committed buzz wins; the engine checks the slot and question and applies it to state. Pages derive countdowns from absolute deadlines plus `.info/serverTimeOffset`. Player device tokens stay on-device, with only their SHA-256 hashes in state.

The complete console-ready rules are in `firebase/somethings-missing.rules.jsonc`; `firebase/somethings-missing-rules.diff` shows the addition relative to the complete current rules supplied by the user for M3. They are not deployed by this repository. Re-check the current console rules before pasting: a full replacement would otherwise overwrite later edits.

The state write rule allows the current engine UID to write state, or an announced replacement UID with a matching pending claim command to take over. The game page checks the master PIN when applying a claim, but Firebase does not enforce that PIN: a modified client can bypass the browser check. This is a party trust model, not a hostile-client security boundary.
