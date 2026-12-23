# Something's Missing question content

The browser loads `questions/questions.json` and the referenced image files from the static site. Answer secrecy is out of scope; do not put private content in the repository.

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

Use `questions/images/r{round}-q{two-digit-number}.jpg` (or `.png` / `.webp` if needed). Keep the filename stem identical to the question ID, for example `r1-q01` in JSON should point to `questions/images/r1-q01.jpg`. Use landscape 16:9 images for the big screen and avoid baking the answer into the visible picture. The committed `*-placeholder.svg` files demonstrate the expected location and can be replaced by real files; update each JSON `image` path when changing the extension.

## RTDB location and permissions

Live data is rooted at `/somethingsMissing`; authoritative state is `/somethingsMissing/state`, and M1 master commands are written under `/somethingsMissing/commands/master`. The game-page engine listens to commands, validates them, and writes state. Pages render from state and derive local countdowns from absolute deadlines plus `.info/serverTimeOffset`.

The matching `firebase/somethings-missing.rules.fragment.json` is only a fragment to merge under the existing RTDB root `rules` object. It is not a standalone replacement rules file and is not wired into Firebase CLI deployment. This repository does not contain the deployed RTDB rules, so merge compatibility and isolation from other games must be checked against the live rules before deployment. The rule binds subsequent state writes to the anonymous UID recorded by the first game-page engine initialization; that initial claim can still be raced, and Firebase anonymous auth plus a client-side PIN are not a hostile-client security boundary.
