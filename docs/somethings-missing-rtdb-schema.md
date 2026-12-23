# Something's Missing RTDB schema (M3)

Live data is isolated under `/somethingsMissing`; it does not share paths with Tap or other games.

```text
/somethingsMissing
  /state
    schemaVersion: 1
    engineUid: string
    gameId: string (absent for games created before the first restart)
    stage: "ready" | "question" | "resolved" | "roundComplete" | "r4PickWinner" | "finalReady" | "finalPreview" | "finalCountdown" | "finalComplete"
    round: 1 | 2 | 3 | 4 | 5
    questionIndex: integer
    startingTeam: "A" | "B"
    activeTeam: "A" | "B"
    teams
      /A
      /B
        name: string
        money: number
        points: number
        lifelines: { S: boolean, I: boolean, M: boolean }
        lifelinesUsedThisRound: boolean
    mainRemainingMs: { A: number, B: number }
    mainDeadline: number | null
    questionDeadline: number | null
    lifeline: { type: "S" | "I" | "M", deadline: number | null } | null
    playerSlots: { A: slot | null, B: slot | null }
      slot: { uid: string, tokenHash: string, claimedAt: number }
    playerSlotEpoch: { A: integer, B: integer }
    lastPlayerCommand: { uid, commandId, type, lifeline, accepted, error } | null
    r4: { questionKey, phase, answerStartedAt, leaderAmount, winner }
    final: { team, jackpot, solved, previewDeadline, deadline, durationMs, payout }
    paused: boolean
    pauseRemaining: { mainMs, questionMs, lifelineMs } | null
    currentQuestion: { id, image, answer, choices } | null
    revealed: boolean
    roundBonus: number
    roundEndReason: string | null
    masterPinHash: string | null
    lastUndo: snapshot | null
    lastCommandKey: string | null
    lastCommandAccepted: boolean | null
    lastCommandError: string | null
    updatedAt: number
  /commands
    /master
      /{pushId}
        type: string
        pinHash: string
        gameId: string
        requestedAt: Firebase server timestamp
        ...command-specific fields
    /players
      /{anonymousUid}
        /{pushId}
          type: "claimSlot" | "useLifeline"
          uid: same as anonymousUid
          team: "A" | "B"
          tokenHash: SHA-256 device token
          slotEpoch: integer from the scanned QR code
          gameId: string
          requestedAt: Firebase server timestamp
          ...command-specific fields
  /buzz
    /{questionKey}
      questionKey: string
      team: "A" | "B"
      uid: anonymous player UID
      tokenHash: string
      buzzedAt: Firebase server timestamp
  /engineCandidate
    uid: string
  /engineClaimResult
    key: string
    accepted: boolean
    error: string (only on rejection)
```

The engine additionally stores question undo snapshots and question counts in `state`; they follow the same schema version. `mainDeadline`, `questionDeadline`, and non-null `lifeline.deadline` are absolute milliseconds on the Firebase server-time estimate. Pages display remaining time locally using `.info/serverTimeOffset`; they do not write countdown ticks.

Master command types include `setup`, `restartGame`, `startQuestion`, `judgeCorrect`, `judgeWrong`, `useLifeline`, `nextQuestion`, `endRound`, `nextRound`, `pause`, `resume`, `adjustMoney`, `undo`, `reveal`, `claimEngine`, `releasePlayerSlot`, `pickR4Winner`, `startFinal`, and `solveFinalItem`. The game-page engine validates the current stage, PIN hash, deadlines, lifeline availability, and command-specific values before updating `/state`. The master phone writes only under `/commands/master`; it never writes `/state`.

The master can confirm **Restart game** after entering the current PIN. This clears scores, progress, team setup and PIN, releases both slots, and keeps the current engine UID. Enter a new PIN and save setup to start again. Each restart uses its unique command key as `gameId` and increments both QR epochs; commands from previous games and old QR codes are rejected, even if the same PIN is reused. Old buzz records remain inert under their unique question keys. Existing games without `gameId` are treated as `legacy` until restarted; refresh all pages after updating the site.

Player pages write only under `/commands/players/{their anonymous UID}`. The engine validates the UID, team, device-token hash, QR epoch, current turn, and lifeline availability. A slot release clears its claim and increments that team's epoch, making old QR codes unusable; the player must scan the newly displayed QR code. The player token is random and stored locally; only its SHA-256 hash is in RTDB state.

In R4 a player's transaction creates the unique question's buzz node only if it does not exist. Rules require an armed matching question and a matching player slot, and require `buzzedAt` to equal the Firebase server timestamp. The engine validates the committed record, starts the five-second answer period from that timestamp, and recovers pending buzzes after refresh or engine takeover. Old buzz records remain under their unique question keys and cannot activate a later question.

When the laptop's anonymous UID changes, open the game page on that laptop, enter the existing PIN on the master phone, and tap **Claim new game screen**. The replacement game page checks the PIN and transactionally updates `engineUid`, then resumes queued commands and timers. As an emergency fallback, delete `/somethingsMissing/state` in the Firebase console; this erases the game state and starts a new game, not a recovery of scores.

The complete merged RTDB rules are `firebase/somethings-missing.rules.jsonc` (ready to paste into the Firebase console); `firebase/somethings-missing-rules.diff` shows the changes against the supplied live rules. The existing Tap rules, including their comment, are unchanged. Before pasting, compare the live rules to the supplied baseline: a replacement would overwrite subsequent changes. No rules are deployed automatically.

The state rule permits the current engine UID to write state. A new UID can take over when it matches the announced candidate and the pending claim command referenced by the state. The browser PIN check is not server-enforced and can be bypassed by a modified client. Master commands and claim results remain writable by signed-in clients; player command paths are limited to the submitting UID plus the current engine for cleanup. These rules are for a trusted party, not protection against hostile clients.
