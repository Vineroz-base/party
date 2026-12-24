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
    "items": ["Item one", "Item two", "Item three", "Item four", "Item five", "Item six"]
  }
}
```

- `id`: unique stable identifier, formatted `r{round}-q{two-digit-number}`.
- `image`: repository-relative path to the question image.
- `answer`: short answer shown on the master page and on the game page only after reveal.
- `choices`: array of three strings for a Multiple Choice lifeline; use an empty array when no choices are prepared.
- The correct choice is the entry matching `answer` (ignoring case and surrounding spaces). If the choice text differs from the answer, add `correctChoice: 0`, `1`, or `2` for the first, second, or third option. The master page warns if no correct option can be determined.
- Keep each round array in the order questions should be played.

R4 uses the same question fields as R1–R3. Add as many R4 questions as desired for sudden death; if they run out, the master chooses the winner. The Final `items` array must contain exactly six nonempty answer strings in the intended button order; the game displays each only after the master marks it solved.

## Image naming and preparation

Use `questions/images/r{round}-q{two-digit-number}.jpg` for rounds 1–4 and `questions/images/final-01.jpg` for the Final (or `.png` / `.webp` if needed). Keep the filename stem identical to the question ID, for example `r4-q01` should point to `questions/images/r4-q01.jpg`. Use landscape 16:9 images for the big screen and avoid baking the answer into the visible picture. The committed `{id}-placeholder.svg` files are labelled for editing; replace each with its real image and update its JSON `image` path.

## RTDB location and permissions

Live data is rooted at `/somethingsMissing`; authoritative state is `/somethingsMissing/state`, master commands are under `/somethingsMissing/commands/master`, and player commands are under `/somethingsMissing/commands/players/{anonymousUid}`. In R4 each question has a unique `/somethingsMissing/buzz/{questionKey}` transaction node. The first committed buzz wins; the engine checks the slot and question and applies it to state. Pages derive countdowns from absolute deadlines plus `.info/serverTimeOffset`. Player device tokens stay on-device, with only their SHA-256 hashes in state.

The complete console-ready rules are in `firebase/somethings-missing.rules.jsonc`; `firebase/somethings-missing-rules.diff` shows the addition relative to the complete current rules supplied by the user for M3. They are not deployed by this repository. Re-check the current console rules before pasting: a full replacement would otherwise overwrite later edits.

The state write rule allows the current engine UID to write state, or an announced replacement UID with a matching pending claim command to take over. The game page checks the master PIN when applying a claim, but Firebase does not enforce that PIN: a modified client can bypass the browser check. This is a party trust model, not a hostile-client security boundary.
