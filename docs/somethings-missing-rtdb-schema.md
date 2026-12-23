# Something's Missing RTDB schema (M1.5)

Live data is isolated under `/somethingsMissing`; it does not share paths with Tap or other games.

```text
/somethingsMissing
  /state
    schemaVersion: 1
    engineUid: string
    stage: "ready" | "question" | "resolved" | "roundComplete"
    round: 1 | 2 | 3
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
    lifeline: { type: "S" | "I" | "M", deadline: number } | null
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
        requestedAt: Firebase server timestamp
        ...command-specific fields
  /engineCandidate
    uid: string
  /engineClaimResult
    key: string
    accepted: boolean
    error: string (only on rejection)
```

The engine additionally stores question undo snapshots and question counts in `state`; they follow the same M1-only schema version. `mainDeadline`, `questionDeadline`, and `lifeline.deadline` are absolute milliseconds on the Firebase server-time estimate. Pages display remaining time locally using `.info/serverTimeOffset`; they do not write countdown ticks.

M1.5 master command types are `setup`, `startQuestion`, `judgeCorrect`, `judgeWrong`, `useLifeline`, `nextQuestion`, `endRound`, `nextRound`, `pause`, `resume`, `adjustMoney`, `undo`, `reveal`, and `claimEngine`. The game-page engine validates the current stage, PIN hash, deadlines, lifeline availability, and command-specific values before updating `/state`. The master phone writes only under `/commands/master`; it never writes `/state`.

When the laptop's anonymous UID changes, open the game page on that laptop, enter the existing PIN on the master phone, and tap **Claim new game screen**. The replacement game page checks the PIN and transactionally updates `engineUid`, then resumes queued commands and timers. As an emergency fallback, delete `/somethingsMissing/state` in the Firebase console; this erases the game state and starts a new game, not a recovery of scores.

The complete merged rules are `firebase/somethings-missing.rules.jsonc`; the diff against the supplied live rules is `firebase/somethings-missing-rules.diff`. The Firebase console rules editor accepts the included comment. Before pasting, compare the live rules to the supplied baseline: a replacement would overwrite subsequent changes. No rules are deployed automatically.

The state rule permits the current engine UID to write state. A new UID can take over when it matches the announced candidate and the pending claim command referenced by the state. The browser PIN check is not server-enforced and can be bypassed by a modified client. Commands and claim results are also writable by signed-in clients; these rules are for a trusted party, not protection against hostile clients.
