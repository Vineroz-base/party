# Something's Missing RTDB schema (M1)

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
```

The engine additionally stores question undo snapshots and question counts in `state`; they follow the same M1-only schema version. `mainDeadline`, `questionDeadline`, and `lifeline.deadline` are absolute milliseconds on the Firebase server-time estimate. Pages display remaining time locally using `.info/serverTimeOffset`; they do not write countdown ticks.

M1 master command types are `setup`, `startQuestion`, `judgeCorrect`, `judgeWrong`, `useLifeline`, `nextQuestion`, `endRound`, `nextRound`, `pause`, `resume`, `adjustMoney`, `undo`, and `reveal`. The game-page engine validates the current stage, PIN hash, deadlines, lifeline availability, and command-specific values before updating `/state`. The master phone writes only under `/commands/master`; it never writes `/state`.

The rules fragment binds subsequent `/state` writes to the anonymous UID recorded by the engine on initial state creation. Commands are writable by signed-in clients; the master PIN and browser code are not strong authentication. Do not deploy the fragment as a complete root rules file. Merge its `somethingsMissing` child into the deployed RTDB rules only after checking the live rules and confirming all other game paths are preserved.
