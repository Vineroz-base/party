# Something's Missing question content

The browser loads `questions/questions.json` and the referenced image files from the static site. The bank includes 20 editable placeholders each for R1, R2, and R3; replace their answers, three choices, and image files with prepared content. R4 and Final content are outside the current milestone. Answer secrecy is out of scope; do not put private content in the repository.

## JSON format

The top level has `schemaVersion: 1` and a `rounds` object keyed by `"1"`, `"2"`, and `"3"`. Each round is an ordered array of question objects:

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
    "3": []
  }
}
```

- `id`: unique stable identifier, formatted `r{round}-q{two-digit-number}`.
- `image`: repository-relative path to the question image.
- `answer`: short answer shown when the master reveals it.
- `choices`: array of three strings for a Multiple Choice lifeline; use an empty array when no choices are prepared.
- Keep each round array in the order questions should be played.

The game page uses `rounds` to look up questions. Round 4 and Final content are not consumed by M1.

## Image naming and preparation

Use `questions/images/r{round}-q{two-digit-number}.jpg` (or `.png` / `.webp` if needed). Keep the filename stem identical to the question ID, for example `r1-q01` in JSON should point to `questions/images/r1-q01.jpg`. Use landscape 16:9 images for the big screen and avoid baking the answer into the visible picture. The committed `{id}-placeholder.svg` files demonstrate the expected location and are labelled for editing; replace each with its real image and update that question's JSON `image` path when changing the extension.

## RTDB location and permissions

Live data is rooted at `/somethingsMissing`; authoritative state is `/somethingsMissing/state`, master commands are written under `/somethingsMissing/commands/master`, and player commands are written under `/somethingsMissing/commands/players/{anonymousUid}`. The game-page engine listens to both command paths, validates commands, and writes state. Pages render from state and derive local countdowns from absolute deadlines plus `.info/serverTimeOffset`. Player slots and QR epochs are stored in state; player device tokens stay on-device, with only their SHA-256 hashes in state.

The complete console-ready rules are in `firebase/somethings-missing.rules.jsonc`; `firebase/somethings-missing-rules.diff` shows the additions relative to the live rules supplied for M1.5, including the scoped player-command permissions. They are not deployed by this repository. Re-check the current console rules for changes before pasting: a full replacement would otherwise overwrite later edits.

The state write rule allows the current engine UID to write state, or an announced replacement UID with a matching pending claim command to take over. The game page checks the master PIN when applying a claim, but Firebase does not enforce that PIN: a modified client can bypass the browser check. This is a party trust model, not a hostile-client security boundary.
