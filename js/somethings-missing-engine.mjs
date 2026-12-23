export const ROUND_RULES = {
  1: { clockMs: 60_000, prize: 300 },
  2: { clockMs: 50_000, prize: 500 },
  3: { clockMs: 40_000, prize: 800 }
};

export const LIFELINE_RULES = {
  S: { durationMs: 30_000, answerLimit: 1 },
  I: { durationMs: 30_000, answerLimit: Infinity },
  M: { durationMs: null, answerLimit: 1 }
};

export const ANSWER_GRACE_MS = 500;

const otherTeam = team => team === "A" ? "B" : "A";
const clone = value => JSON.parse(JSON.stringify(value));

export function createInitialState(questions = [], engineUid = null) {
  return {
    schemaVersion: 1,
    stage: "ready",
    round: 1,
    questionIndex: 0,
    questionCountByRound: Object.fromEntries(
      Object.entries(questions).map(([round, items]) => [round, items.length])
    ),
    startingTeam: "A",
    activeTeam: "A",
    teams: {
      A: { name: "Team A", money: 0, points: 0, lifelines: { S: true, I: true, M: true }, lifelinesUsedThisRound: false },
      B: { name: "Team B", money: 0, points: 0, lifelines: { S: true, I: true, M: true }, lifelinesUsedThisRound: false }
    },
    mainRemainingMs: { A: ROUND_RULES[1].clockMs, B: ROUND_RULES[1].clockMs },
    mainDeadline: null,
    questionDeadline: null,
    lifeline: null,
    playerSlots: { A: null, B: null },
    playerSlotEpoch: { A: 0, B: 0 },
    lastPlayerCommand: null,
    paused: false,
    pauseRemaining: null,
    currentQuestion: null,
    questionUndoBase: null,
    revealed: false,
    lastUndo: null,
    roundEndReason: null,
    roundBonus: 0,
    engineUid,
    masterPinHash: null,
    lastCommandAccepted: null,
    lastCommandError: null,
    lastCommandKey: null,
    updatedAt: null
  };
}

export function displaySeconds(deadline, now) {
  return deadline == null ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function wholeSeconds(milliseconds) {
  return Math.max(0, Math.floor(milliseconds / 1000));
}

export function canAcceptMasterCorrect(deadline, requestedAt) {
  return deadline != null && requestedAt < deadline + ANSWER_GRACE_MS;
}

export function consumeLifeline(teamState, lifeline) {
  if (!LIFELINE_RULES[lifeline] || !teamState.lifelines[lifeline] || teamState.lifelinesUsedThisRound) {
    return false;
  }
  teamState.lifelines[lifeline] = false;
  teamState.lifelinesUsedThisRound = true;
  return true;
}

export function correctAnswerPrize(round) {
  const rule = ROUND_RULES[round];
  if (!rule) throw new RangeError(`Unsupported round: ${round}`);
  return rule.prize;
}

export function transferR4LeaderAmount(teams, winner, leaderAmount) {
  const next = clone(teams);
  next[winner].money += leaderAmount;
  return next;
}

export function drainedJackpot(jackpot, elapsedMs, durationMs) {
  if (durationMs <= 0) return 0;
  const remaining = Math.max(0, Math.min(1, (durationMs - elapsedMs) / durationMs));
  return Math.max(0, Math.round(jackpot * remaining));
}

export function finalPayout(jackpot, remainingJackpot, solvedCount, duringPreview = false) {
  const guarantee = Math.round(jackpot * 0.1);
  const finalPrize = solvedCount >= 6 ? (duringPreview ? jackpot : remainingJackpot) : 0;
  return { guarantee, finalPrize: Math.round(finalPrize), total: guarantee + Math.round(finalPrize) };
}

function pauseMainClock(state, now) {
  if (state.paused && state.pauseRemaining?.mainMs != null) {
    state.mainRemainingMs[state.activeTeam] = state.pauseRemaining.mainMs;
    return;
  }
  if (state.mainDeadline != null) {
    state.mainRemainingMs[state.activeTeam] = Math.max(0, state.mainDeadline - now);
    state.mainDeadline = null;
  }
}

function switchTurn(state) {
  state.activeTeam = otherTeam(state.activeTeam);
}

function snapshotUndo(state) {
  return {
    teams: clone(state.teams),
    mainRemainingMs: clone(state.mainRemainingMs)
  };
}

function finishQuestion(state, correct, now) {
  pauseMainClock(state, now);
  const before = state.questionUndoBase || snapshotUndo(state);
  const team = state.teams[state.activeTeam];
  if (correct) team.money += correctAnswerPrize(state.round);
  state.lastUndo = correct
    ? { teams: before.teams, mainRemainingMs: clone(state.mainRemainingMs) }
    : null;
  state.stage = "resolved";
  state.questionDeadline = null;
  state.lifeline = null;
  state.paused = false;
  state.pauseRemaining = null;
  state.revealed = true;
  state.lastAnswerCorrect = correct;
  state.questionUndoBase = null;
  switchTurn(state);
  return state;
}

function finishRound(state, reason) {
  const beforeBonus = snapshotUndo(state);
  state.mainDeadline = null;
  state.questionDeadline = null;
  state.lifeline = null;
  state.paused = false;
  state.pauseRemaining = null;
  state.roundEndReason = reason;
  state.stage = "roundComplete";
  state.roundBonus = 0;
  if (reason === "clock") {
    const remaining = state.mainRemainingMs[otherTeam(state.activeTeam)];
    state.roundBonus = wholeSeconds(remaining) * 100;
    state.teams[otherTeam(state.activeTeam)].money += state.roundBonus;
    if (state.roundBonus > 0) {
      state.lastUndo = { teams: beforeBonus.teams, mainRemainingMs: clone(state.mainRemainingMs) };
    }
  }
  return state;
}

function applyAt(state, command, now, questions) {
  switch (command.type) {
    case "setup": {
      if (state.stage !== "ready") return state;
      state.teams.A.name = String(command.teamNames?.A || "Team A").slice(0, 30);
      state.teams.B.name = String(command.teamNames?.B || "Team B").slice(0, 30);
      state.startingTeam = command.startingTeam === "B" ? "B" : "A";
      state.activeTeam = state.startingTeam;
      state.masterPinHash = state.masterPinHash || command.pinHash || null;
      return state;
    }
    case "startQuestion": {
      if (state.stage !== "ready") return state;
      const bank = questions[String(state.round)] || [];
      const question = bank[state.questionIndex];
      if (!question) return finishRound(state, "questionsExhausted");
      state.currentQuestion = clone(question);
      state.revealed = false;
      state.roundEndReason = null;
      state.roundBonus = 0;
      state.lastUndo = null;
      state.questionUndoBase = snapshotUndo(state);
      state.stage = "question";
      state.mainDeadline = now + state.mainRemainingMs[state.activeTeam];
      state.questionDeadline = now + 10_000;
      return state;
    }
    case "judgeCorrect": {
      if (state.stage !== "question" || (!state.paused && !state.lifeline && state.mainDeadline == null)
        || (state.mainDeadline != null && now >= state.mainDeadline)) return state;
      const deadline = state.lifeline ? state.lifeline.deadline : state.questionDeadline;
      if (state.lifeline && ["S", "I"].includes(state.lifeline.type) && deadline == null) return state;
      if (!state.lifeline?.type || state.lifeline.type !== "M") {
        if (!state.paused && !canAcceptMasterCorrect(deadline, command.requestedAt ?? now)) return state;
      }
      return finishQuestion(state, true, now);
    }
    case "judgeWrong": {
      if (state.stage !== "question" || (!state.paused && !state.lifeline && state.mainDeadline == null)
        || (state.mainDeadline != null && now >= state.mainDeadline)) return state;
      if (state.lifeline && ["S", "I"].includes(state.lifeline.type) && state.lifeline.deadline == null) return state;
      return finishQuestion(state, false, now);
    }
    case "useLifeline": {
      if (state.stage !== "question" || state.paused || state.lifeline || state.mainDeadline == null || now >= state.mainDeadline) return state;
      if (!LIFELINE_RULES[command.lifeline]) return state;
      if (command.lifeline === "M" && !hasChoices(state.currentQuestion)) return state;
      const team = state.teams[state.activeTeam];
      if (!consumeLifeline(team, command.lifeline)) return state;
      pauseMainClock(state, now);
      state.questionDeadline = null;
      state.lifeline = {
        type: command.lifeline,
        deadline: null
      };
      return state;
    }
    case "startLifelineClock":
      if (state.stage !== "question" || state.paused || !state.lifeline || !["S", "I"].includes(state.lifeline.type)
        || state.lifeline.deadline != null) return state;
      state.lifeline.deadline = now + LIFELINE_RULES[state.lifeline.type].durationMs;
      return state;
    case "nextQuestion": {
      if (state.stage !== "resolved") return state;
      state.questionIndex += 1;
      state.currentQuestion = null;
      state.questionUndoBase = null;
      state.lastUndo = null;
      state.revealed = false;
      state.questionDeadline = null;
      state.mainDeadline = null;
      state.lifeline = null;
      state.paused = false;
      state.pauseRemaining = null;
      state.stage = "ready";
      if (!(questions[String(state.round)] || [])[state.questionIndex]) {
        return finishRound(state, "questionsExhausted");
      }
      return state;
    }
    case "endRound":
      if (state.stage === "ready" || state.stage === "question" || state.stage === "resolved") {
        pauseMainClock(state, now);
        return finishRound(state, "manual");
      }
      return state;
    case "nextRound": {
      if (state.stage !== "roundComplete" || state.round >= 3) return state;
      state.round += 1;
      state.questionIndex = 0;
      state.stage = "ready";
      state.currentQuestion = null;
      state.questionUndoBase = null;
      state.revealed = false;
      state.lastUndo = null;
      state.roundEndReason = null;
      state.roundBonus = 0;
      state.mainRemainingMs = {
        A: ROUND_RULES[state.round].clockMs,
        B: ROUND_RULES[state.round].clockMs
      };
      state.activeTeam = state.round === 2
        ? otherTeam(state.startingTeam)
        : state.startingTeam;
      state.teams.A.lifelinesUsedThisRound = false;
      state.teams.B.lifelinesUsedThisRound = false;
      return state;
    }
    case "pause": {
      if (state.stage !== "question" || state.paused) return state;
      state.pauseRemaining = {
        mainMs: state.mainDeadline == null ? null : Math.max(0, state.mainDeadline - now),
        questionMs: state.questionDeadline == null ? null : Math.max(0, state.questionDeadline - now),
        lifelineMs: state.lifeline?.deadline == null ? null : Math.max(0, state.lifeline.deadline - now)
      };
      state.mainDeadline = null;
      state.questionDeadline = null;
      if (state.lifeline) state.lifeline.deadline = null;
      state.paused = true;
      return state;
    }
    case "resume": {
      if (state.stage !== "question" || !state.paused || !state.pauseRemaining) return state;
      state.mainDeadline = state.pauseRemaining.mainMs == null ? null : now + state.pauseRemaining.mainMs;
      state.questionDeadline = state.pauseRemaining.questionMs == null ? null : now + state.pauseRemaining.questionMs;
      if (state.lifeline) {
        state.lifeline.deadline = state.pauseRemaining.lifelineMs == null ? null : now + state.pauseRemaining.lifelineMs;
      }
      state.pauseRemaining = null;
      state.paused = false;
      return state;
    }
    case "adjustMoney": {
      if (state.stage === "question" || !["A", "B"].includes(command.team) || !Number.isFinite(command.amount) || command.amount === 0) return state;
      const before = snapshotUndo(state);
      state.teams[command.team].money += command.amount;
      state.lastUndo = { teams: before.teams, mainRemainingMs: clone(state.mainRemainingMs) };
      return state;
    }
    case "undo": {
      if (state.stage === "question" || !state.lastUndo) return state;
      state.teams = state.lastUndo.teams;
      state.mainRemainingMs = state.lastUndo.mainRemainingMs;
      state.lastUndo = null;
      return state;
    }
    case "reveal":
      if (!state.currentQuestion || state.revealed) return state;
      state.revealed = true;
      return state;
    case "claimEngine":
      if (typeof command.engineUid !== "string" || !command.engineUid) return state;
      state.engineUid = command.engineUid;
      return state;
    case "releasePlayerSlot": {
      if (state.stage === "question" || !["A", "B"].includes(command.team)) return state;
      state.playerSlots ||= { A: null, B: null };
      state.playerSlotEpoch ||= { A: 0, B: 0 };
      if (!state.playerSlots[command.team]) return state;
      state.playerSlots[command.team] = null;
      state.playerSlotEpoch[command.team] = (state.playerSlotEpoch[command.team] || 0) + 1;
      return state;
    }
    default:
      return state;
  }
}

export function advanceTime(input, now) {
  const state = clone(input);
  if (state.stage !== "question" || state.paused) return state;
  const deadline = state.lifeline ? state.lifeline.deadline : state.questionDeadline;
  const questionExpiry = deadline == null ? Infinity : deadline + ANSWER_GRACE_MS;
  if (state.mainDeadline != null && now >= state.mainDeadline && state.mainDeadline <= questionExpiry) {
    state.mainRemainingMs[state.activeTeam] = 0;
    return finishRound(state, "clock");
  }
  if (now >= questionExpiry) {
    return finishQuestion(state, false, questionExpiry);
  }
  return state;
}

export function hasChoices(question) {
  return Array.isArray(question?.choices) && question.choices.length === 3
    && question.choices.every(choice => typeof choice === "string" && choice.trim().length > 0);
}

export function applyCommand(input, command, now, questions = {}) {
  const state = advanceTime(input, command.requestedAt ?? now);
  let pinWasSet = false;
  if (!state.masterPinHash) {
    if (command.type !== "setup" || !command.pinHash) {
      state.lastCommandAccepted = false;
      state.lastCommandError = "A master PIN must be set before using controls.";
      return advanceTime(state, now);
    }
    state.masterPinHash = command.pinHash;
    pinWasSet = true;
  } else if (command.pinHash !== state.masterPinHash) {
    state.lastCommandAccepted = false;
    state.lastCommandError = "Master PIN rejected.";
    return advanceTime(state, now);
  }
  const before = JSON.stringify(state);
  const updated = applyAt(state, command, command.requestedAt ?? now, questions);
  const applied = pinWasSet || (command.type === "setup" && state.stage === "ready")
    || JSON.stringify(updated) !== before;
  updated.lastCommandAccepted = applied;
  updated.lastCommandError = applied ? null : `Command "${command.type}" is not valid in the current game state.`;
  updated.updatedAt = now;
  return advanceTime(updated, now);
}

export function applyPlayerCommand(input, command, now, questions = {}) {
  const requestedAt = command.requestedAt ?? now;
  const state = advanceTime(input, requestedAt);
  state.playerSlots ||= { A: null, B: null };
  state.playerSlotEpoch ||= { A: 0, B: 0 };
  const team = command.team;
  if (["A", "B"].includes(team)) state.playerSlotEpoch[team] ??= 0;
  const reject = error => {
    state.lastPlayerCommand = {
      uid: command.uid || null,
      commandId: command.commandId || null,
      type: command.type || null,
      lifeline: command.lifeline || null,
      accepted: false,
      error
    };
    state.updatedAt = now;
    return advanceTime(state, now);
  };

  if (!["A", "B"].includes(team) || typeof command.uid !== "string"
    || !/^[a-f0-9]{64}$/.test(command.tokenHash || "")
    || command.slotEpoch !== state.playerSlotEpoch[team]) {
    return reject("Invalid team slot claim.");
  }

  const slot = state.playerSlots[team];
  if (command.type === "claimSlot") {
    if (slot && (slot.uid !== command.uid || slot.tokenHash !== command.tokenHash)) {
      return reject("This team slot is already claimed. Ask the master to release it.");
    }
    state.playerSlots[team] = slot || {
      uid: command.uid,
      tokenHash: command.tokenHash,
      claimedAt: requestedAt
    };
    state.lastPlayerCommand = {
      uid: command.uid,
      commandId: command.commandId || null,
      type: command.type,
      lifeline: command.lifeline || null,
      accepted: true,
      error: null
    };
    state.updatedAt = now;
    return advanceTime(state, now);
  }

  if (!slot || slot.uid !== command.uid || slot.tokenHash !== command.tokenHash) {
    return reject("This phone no longer owns the team slot. Scan the current QR code.");
  }
  if (command.type !== "useLifeline" || state.activeTeam !== team) {
    return reject("It is not this team's turn.");
  }

  const before = JSON.stringify(state);
  const updated = applyAt(state, { ...command, type: "useLifeline" }, requestedAt, questions);
  const accepted = JSON.stringify(updated) !== before;
  updated.lastPlayerCommand = {
    uid: command.uid,
    commandId: command.commandId || null,
    type: command.type,
    lifeline: command.lifeline || null,
    accepted,
    error: accepted ? null : "That lifeline is unavailable right now."
  };
  updated.updatedAt = now;
  return advanceTime(updated, now);
}
