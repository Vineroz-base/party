# Something's Missing — Party Edition: Game Rules Spec (v3.5)

> Source of truth for the game engine. Based on TVB's 《弊傢伙！有嘢唔見咗！》, adapted for a party.
> Items marked are engine defaults not yet confirmed by Freeman.

## 1. Roles & Devices

| Page | Device | Purpose |
|---|---|---|
| Game page | Big screen/laptop | Runs the game engine and shows the question image, timers, team info (Team A left, Team B right), and join QR codes |
| Player page | Phone (one per active player) | Controller: lifeline choice (R1–3), buzzer (R4) |
| Master page | Phone (mobile-first) | Controls the game flow and judges answers |

- Static Pages host the pages and question content. Firebase Realtime Database (RTDB) stores live game data; there is no separate backend.
- The game page runs the engine and is the only client that writes authoritative game state to this game's RTDB node. The master page writes to the shared master command node and player pages write to their own command nodes; the engine validates and applies them.
- Two teams: **A** and **B**. Each team has **one active player slot** at a time.
- This is a party-game trust model, not a hostile-client security boundary. The master PIN and browser engine are client-side; answer secrecy is out of scope.

## 2. Player Slots

- Game page shows a join QR per team **while that team's slot is empty**.
- Scanning the QR claims the slot; the QR is then hidden.
- Master page has a **Release slot** button per team: the current phone is disconnected from the slot (shows "Released"), and the game page shows the QR again for a new scan.
- A phone that refreshes or reconnects resumes its slot with its device token unless it was released. A released or token-less phone can rescan to claim a new token.
- Slot release is disabled while a question is running.
- Officially one different player per round for R1–R4. The engine does not enforce identity; the master manages swaps.

## 3. Points

- Each team has a running score in points (分), starting at 0. Internally the engine still tracks dollar amounts; points are shown as $100 = 1 point.
- Losing team ultimately wins nothing (their points only feeds the Jackpot).

## 4. Lifelines ("SIM")

- Each team owns **S, I, M — each usable once per game**.
- Any unused lifeline may be used in any round, with **at most one lifeline per question** across both teams.
- **Not available in the Final.**
- Using a lifeline **stops the main clock and the 10 s question timer**; the lifeline has its own clock, unaffected by the main clock.

| Lifeline | Clock | Answering |
|---|---|---|
| **S — SOS** | 30 s | Player may consult teammates; **one answer only** |
| **I — Ice** | 30 s | Unlimited guesses |
| **M — Multiple Choice** | No limit | 3 options shown on game page; **one answer only** |

- Selecting S or I immediately pauses the main and question clocks. Their 30 s countdown starts only when the master taps **Start lifeline clock**. M has no countdown: it pauses the clocks, shows the three choices, and accepts one judged answer. If no three choices are prepared for a question, M is unavailable.
- If an S or I lifeline clock expires without a correct answer (or SOS's single answer is wrong), the answer is revealed and the question is marked wrong. For M, the master taps ✅ for a correct answer or ❌ for a wrong answer; the answer is revealed and the master then taps **Next question**. In R4 a failed lifeline is a failed answer, so the other team gets the steal.
- After a lifeline question resolves, the main clock resumes from where it stopped on the next question.
  - Example: Team A has 60 s, uses 4 s on Q1, triggers Ice → 30 s Ice clock. Team A starts its next question with **56 s**.

## 5. Rounds 1–3 — Alternating Chess-Clock Rounds

| Round | Main clock per team | Prize per correct answer | Time bonus |
|---|---|---|---|
| R1 | 60 s | 3 points | 1 point / remaining second |
| R2 | 50 s | 5 points | 1 point / remaining second |
| R3 | 40 s | 8 points | 1 point / remaining second |

**Who starts:** physical coin flip before R1; master selects the starting team in the system. Starting team alternates each round (R2 = other team, R3 = same as R1, R4 not applicable).

**Per question:**
1. Master taps **Start question** → image shown on game page; the active team's main clock and a **10 s question timer** run together.
2. Player answers verbally; wrong guesses require no master input. There is no penalty and no skipping.
3. Master taps ✅ → prize added, answer revealed, turn passes to the other team.
4. If the 10 s timer expires → wrong answer, no prize, answer revealed, turn passes.
5. Player may select a lifeline on their phone during their turn (see §4). Selecting S or I pauses both clocks; the master starts the 30 s countdown with **Start lifeline clock**. M pauses both clocks but has no countdown.
6. Between questions, both main clocks are paused. Master taps **Next question** to immediately start the next image and clocks.
7. Master may tap ❌ to end a question manually. ❌ is also used to submit the single SOS answer; it is not required for ordinary wrong guesses.

**Deadlines:** countdowns use absolute deadlines derived from Firebase server time (`.info/serverTimeOffset`). Expiry wins ties. For the master's ✅ tap only, allow a 0.5 s reaction grace after a question/lifeline deadline; the answer is accepted only if its server-time estimate is strictly before `deadline + 500 ms`. At or after that boundary, expiry wins. For timeout resolution, compare this grace-adjusted boundary with the main deadline; the main clock wins ties and has no grace. On reconnect, resolve the earliest expired deadline at its original time, not at the reconnect time.

**Round end:**
- As soon as either team's main clock reaches 0, the round ends immediately. The other team gets **remaining seconds × 1 point**. Fractional seconds are rounded up.
- If the question bank for the round runs out first, the round ends automatically without a time bonus.

## 6. Round 4 — Buzzer Round (Best of 5)

- One player per team. Player phones show **only the buzzer button**.
- 5 questions. Correct = 1 point. First to 3, or higher score after 5. If tied after 5, play extra questions until one team answers correctly. If questions run out during sudden death, the master picks the winner.

**Per question:**
1. Master taps **Start question** → image shown; buzzers armed.
2. First committed write to the RTDB buzz node wins; both buzzers lock.
3. The buzzing team has **5 s from the buzz** to answer **or** use a lifeline (master selects a lifeline on the master page; the lifeline clock replaces the 5 s).
4. ✅ → 1 point. ❌ (or timeout) → the master taps **Start steal** when ready; the other team's 5 s then begins. The stealing team may use a lifeline only if none was used on this question.
5. Steal ✅ → 1 point to stealer. Steal ❌ (including a failed lifeline) → nobody scores.
6. Master taps **Next question** to immediately arm the next question.

The answer, filled text and reveal image stay hidden after the first failed answer and throughout the pending and active steal. They appear only after a correct answer or when the steal ends.

**R4 result:**
- **Leader amount** = the points of the team that led after R3.
- R4 winner **receives the leader amount** in addition to its own points. If the R3 leader also wins R4, its points double.
- If tied after R3, the leader amount = that tied amount.
- R4 winner advances to the Final.

## 7. Final — Jackpot

- **Jackpot** = Team A points + Team B points after R4.
- Finalist team is guaranteed **10% of the Jackpot** regardless of outcome.
- Any 2 players from the finalist team look at the big screen and shout answers. No phones are needed.
- One image with **6 missing items**. Master page shows **6 buttons**; master taps each one when it is answered correctly (any order, unlimited guesses).

**Time limit by Jackpot:**

| Jackpot | Countdown |
|---|---|
| ≤ 300 points | 60 s |
| 300.01 – 400 points | 70 s |
| 400.01 – 500 points | 80 s |
| > 500 points | 90 s |

**Flow:**
1. Master starts the Final → **10 s preview** (answers already accepted; Jackpot does not drain).
2. Countdown starts → displayed Jackpot **drains linearly to 0** over the countdown, rounded to the nearest whole point on the game and master screens. This display rounding does not change the payout calculation.
3. All 6 correct before preview ends → award the full Jackpot plus the 10% guarantee.
4. All 6 correct during the countdown → the drain stops and the finalist wins the remaining amount plus the 10% guarantee.
5. Time runs out before all 6 are correct → Final prize 0, plus the 10% guarantee. Amounts are computed in whole dollars (rounded to the nearest dollar) and shown in points, up to two decimals.

## 8. Master Controls (minimum)

- Setup: team names, choose starting team, master PIN, release slot A/B (disabled during a running question).
- Per question: Start, ✅, ❌, Next question, reveal answer.
- Lifelines: start lifeline clock; in R4, select a lifeline on behalf of the buzzing team.
- Clocks: pause/resume (emergency).
- Round: End round (override), advance to the next round.
- **Undo last score change** (including its R4 score and lifeline effects), only before **Next**; time is not restored and the question does not reopen.
- Manual points adjustment ±.
- **New game** requires the PIN and confirmation; it resets progress, points, R4 scores and lifelines while retaining team settings, PIN and connected player slots.
- Repeated identical commands within one second are ignored; distinct item buttons remain usable.
- The master sees the current answer, choices with the correct option marked, and the next answer. Game and player pages do not display answers before reveal.

## 9. Game Page Display (minimum)

- On a 16:9 screen, team A is on the left, the question image is centred at the largest fitting size, and team B is on the right. The question timer or active lifeline clock is above the image. Layout scales to fit without page scrolling.
- Sides: team name, points, main clock, remaining lifelines (S/I/M), active-turn highlight, join QR when the slot is empty.
- Reserve side-panel space for the R4 scoreboard (0–3) and centre space for the Final's six item slots (M3).
- R4: scoreboard and buzz-winner highlight.
- Final: six slots ticking off, live draining Jackpot, countdown.
- Questions may be images or centred text cards with `＿＿` blanks. On reveal, blanks are filled and highlighted. In R1–R4, an optional reveal image replaces the question image. The Final may instead use one transparent overlay per item: show it when the item is solved and show all overlays at the end.

## 10. Content & Implementation Scope

- Questions ship in the repository as static JSON plus images; answer secrecy is out of scope.
- New RTDB rules must be scoped only to this game's node and must not alter rules for other games.
- Every page refresh recovers its view from RTDB. Phones write only commands; the game-page engine applies validated commands to authoritative state.
- The game preloads the current round's images and the Final image; master and player pages request a screen wake lock where supported.
- No animations or sound. Use a plain, readable, high-contrast projector UI. Keep page colors, fonts, sizes, and spacing in CSS variables so later redesign is CSS-only.
- Engine logic has unit tests for scoring, clocks, lifelines, R4 transfer, and Final drain using a fake clock. Other behavior is tested manually.
- Edge cases such as multiple tabs, lost tokens, and near-simultaneous buzzes are handled by releasing the slot and rescanning; no extra coordination machinery is required.
