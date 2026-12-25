import { themeIntroActive } from "./somethings-missing-themes.mjs";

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

export function commandMatchesGame(state, command) {
  return (state.gameId || "legacy") === (command.gameId || "legacy");
}

export function createInitialState(questions = [], engineUid = null, random = Math.random) {
  const questionOrderByRound = {};
  for (const round of ["1", "2", "3", "4"]) {
    const ids = (questions[round] || []).map(question => question.id);
    for (let index = ids.length - 1; index > 0; index--) {
      const swap = Math.floor(random() * (index + 1));
      [ids[index], ids[swap]] = [ids[swap], ids[index]];
    }
    questionOrderByRound[round] = ids;
  }
  return {
    schemaVersion: 1,
    stage: "ready",
    round: 1,
    round1Started: false,
    questionIndex: 0,
    questionOrderByRound,
    questionCountByRound: Object.fromEntries(
      Object.entries(questions).filter(([, items]) => Array.isArray(items)).map(([round, items]) => [round, items.length])
    ),
    startingTeam: "A",
    activeTeam: "A",
    teams: {
      A: { name: "Team A", money: 0, points: 0, lifelines: { S: true, I: true, M: true } },
      B: { name: "Team B", money: 0, points: 0, lifelines: { S: true, I: true, M: true } }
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
    questionLifelineUsed: false,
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

export function questionAt(state, questions = {}, index = state.questionIndex) {
  const bank = questions[String(state.round)] || [];
  const order = state.questionOrderByRound?.[String(state.round)];
  if (!order) return bank[index];
  const id = order[index];
  return id === undefined ? undefined : bank.find(question => question.id === id);
}

export function canStartRound1(state) {
  return state?.round === 1 && state.stage === "ready" && state.questionIndex === 0
    && !state.currentQuestion && !state.round1Started;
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
  if (!LIFELINE_RULES[lifeline] || !teamState.lifelines[lifeline]) {
    return false;
  }
  teamState.lifelines[lifeline] = false;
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

export function finalDurationMs(jackpot) {
  return (jackpot <= 30_000 ? 60 : jackpot <= 40_000 ? 70 : jackpot <= 50_000 ? 80 : 90) * 1000;
}

export function finalRemaining(final, now) {
  return drainedJackpot(final.jackpot, Math.max(0, now - final.previewDeadline), final.durationMs);
}

function completeR4(state, winner) {
  const before = state.questionUndoBase || snapshotUndo(state);
  state.teams = transferR4LeaderAmount(state.teams, winner, state.r4.leaderAmount);
  state.r4.winner = winner;
  state.stage = "roundComplete";
  state.roundEndReason = "winner";
  state.lastUndo = { teams: before.teams, mainRemainingMs: clone(state.mainRemainingMs), r4Winner: true };
  state.questionDeadline = null;
  state.lifeline = null;
}

function finishR4Answer(state, correct, at) {
  state.lifeline = null;
  state.questionDeadline = null;
  state.paused = false;
  state.pauseRemaining = null;
  if (!correct && state.r4.phase === "answer") {
    state.activeTeam = otherTeam(state.activeTeam);
    state.r4.phase = "stealPending";
    state.r4.answerStartedAt = null;
    return;
  }
  if (correct) state.teams[state.activeTeam].points += 1;
  state.stage = "resolved";
  state.r4.phase = "resolved";
  state.revealed = true;
  state.lastAnswerCorrect = correct;
  const { A, B } = state.teams;
  const played = state.questionIndex + 1;
  const winner = A.points >= 3 || (played >= 5 && A.points > B.points) ? "A"
    : B.points >= 3 || (played >= 5 && B.points > A.points) ? "B" : null;
  if (winner) completeR4(state, winner);
}

function finishFinal(state, now, solved) {
  const f = state.final;
  const payout = finalPayout(f.jackpot, finalRemaining(f, now), solved ? 6 : 0, now < f.previewDeadline);
  f.payout = payout;
  f.completedAt = now;
  state.stage = "finalComplete";
  state.revealed = true;
}

function applyR4At(state, command, now, questions) {
  switch (command.type) {
    case "startQuestion": {
      if (state.stage !== "ready") return true;
      const question = questionAt(state, questions);
      if (!question) {
        state.stage = "r4PickWinner";
        return true;
      }
      if (typeof command.questionKey !== "string" || !command.questionKey) return true;
      state.currentQuestion = clone(question);
      state.questionUndoBase = snapshotUndo(state);
      state.questionLifelineUsed = false;
      state.r4.questionKey = command.questionKey;
      state.r4.phase = "armed";
      state.stage = "question";
      state.revealed = false;
      state.questionDeadline = null;
      state.lifeline = null;
      state.lastUndo = null;
      return true;
    }
    case "judgeCorrect":
    case "judgeWrong": {
      if (state.stage !== "question" || !["answer", "steal"].includes(state.r4.phase) || state.paused
        || now < state.r4.answerStartedAt) return true;
      const deadline = state.lifeline ? state.lifeline.deadline : state.questionDeadline;
      if (state.lifeline && state.lifeline.type !== "M" && deadline == null) return true;
      if (command.type === "judgeCorrect" && state.lifeline?.type !== "M"
        && !canAcceptMasterCorrect(deadline, now)) return true;
      finishR4Answer(state, command.type === "judgeCorrect", command.type === "judgeWrong" && deadline != null
        ? Math.min(now, deadline) : now);
      return true;
    }
    case "useLifeline": {
      if (state.stage !== "question" || state.paused || state.lifeline || state.questionLifelineUsed
        || !["answer", "steal"].includes(state.r4.phase)
        || state.questionDeadline == null || now < state.r4.answerStartedAt || now >= state.questionDeadline) return true;
      if (!LIFELINE_RULES[command.lifeline] || (command.lifeline === "M" && !hasChoices(state.currentQuestion))) return true;
      if (!consumeLifeline(state.teams[state.activeTeam], command.lifeline)) return true;
      state.questionLifelineUsed = true;
      state.questionDeadline = null;
      state.lifeline = { type: command.lifeline, deadline: null };
      return true;
    }
    case "startSteal":
      if (state.stage !== "question" || state.paused || state.r4.phase !== "stealPending") return true;
      state.r4.phase = "steal";
      state.r4.answerStartedAt = now;
      state.questionDeadline = now + 5_000;
      return true;
    case "nextQuestion":
      if (state.stage !== "resolved") return true;
      state.questionIndex += 1;
      state.currentQuestion = null;
      state.questionUndoBase = null;
      state.revealed = false;
      state.lastUndo = null;
      state.r4.phase = null;
      state.r4.questionKey = null;
      state.stage = questionAt(state, questions) ? "ready" : "r4PickWinner";
      if (state.stage === "ready") applyR4At(state, { ...command, type: "startQuestion" }, now, questions);
      return true;
    case "pickR4Winner":
      if (state.stage === "r4PickWinner" && ["A", "B"].includes(command.team)) completeR4(state, command.team);
      return true;
    case "nextRound":
      if (state.stage !== "roundComplete" || !state.r4.winner || !questions.final) return true;
      state.round = 5;
      state.stage = "finalReady";
      state.currentQuestion = clone(questions.final);
      state.revealed = false;
      state.lastUndo = null;
      state.final = { team: state.r4.winner, jackpot: state.teams.A.money + state.teams.B.money, solved: [] };
      return true;
    case "endRound":
      return true;
    default:
      return false;
  }
}

function applyFinalAt(state, command, now) {
  if (command.type === "startFinal") {
    if (state.stage !== "finalReady") return true;
    state.final.durationMs = finalDurationMs(state.final.jackpot);
    state.final.previewDeadline = now + 10_000;
    state.final.deadline = state.final.previewDeadline + state.final.durationMs;
    state.stage = "finalPreview";
    return true;
  }
  if (command.type === "solveFinalItem") {
    state.final.solved ||= [];
    if (!["finalPreview", "finalCountdown"].includes(state.stage)
      || !Number.isInteger(command.index) || command.index < 0 || command.index >= 6
      || state.final.solved.includes(command.index)) return true;
    state.final.solved.push(command.index);
    if (state.final.solved.length === 6) finishFinal(state, now, true);
    return true;
  }
  return false;
}

export function applyBuzz(input, buzz, now) {
  const state = clone(input);
  if (state.round !== 4 || state.stage !== "question" || state.r4?.phase !== "armed"
    || state.paused || buzz?.questionKey !== state.r4.questionKey
    || !["A", "B"].includes(buzz.team) || !Number.isFinite(buzz.buzzedAt)
    || buzz.buzzedAt > now || state.playerSlots?.[buzz.team]?.uid !== buzz.uid
    || state.playerSlots?.[buzz.team]?.tokenHash !== buzz.tokenHash) return state;
  state.activeTeam = buzz.team;
  state.r4.phase = "answer";
  state.r4.answerStartedAt = buzz.buzzedAt;
  state.questionDeadline = buzz.buzzedAt + 5_000;
  return advanceTime(state, now);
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
  if (state.stage === "question" && state.currentQuestion) state.revealed = true;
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
  if (["startQuestion", "startFinal"].includes(command.type) && themeIntroActive(state, now)) return state;
  if (command.type === "startQuestion" && canStartRound1(state)) return state;
  if (command.type === "startRound") {
    if (canStartRound1(state)) state.round1Started = true;
    return state;
  }
  if (command.type === "newGame") {
    if (!state.masterPinHash || typeof command.commandId !== "string" || !command.commandId) return state;
    const reset = createInitialState(questions, state.engineUid);
    reset.gameId = command.commandId;
    reset.playerSlotEpoch = clone(state.playerSlotEpoch || { A: 0, B: 0 });
    reset.playerSlots = clone(state.playerSlots || { A: null, B: null });
    reset.masterPinHash = state.masterPinHash;
    reset.teams.A.name = state.teams.A.name;
    reset.teams.B.name = state.teams.B.name;
    reset.startingTeam = state.startingTeam;
    reset.activeTeam = state.startingTeam;
    return reset;
  }
  if (state.round === 4 && applyR4At(state, command, now, questions)) return state;
  if (state.round === 5 && applyFinalAt(state, command, now)) return state;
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
      const question = questionAt(state, questions);
      if (!question) return finishRound(state, "questionsExhausted");
      state.currentQuestion = clone(question);
      state.revealed = false;
      state.roundEndReason = null;
      state.roundBonus = 0;
      state.lastUndo = null;
      state.questionUndoBase = snapshotUndo(state);
      state.questionLifelineUsed = false;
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
      if (state.stage !== "question" || state.paused || state.lifeline || state.questionLifelineUsed || state.mainDeadline == null || now >= state.mainDeadline) return state;
      if (!LIFELINE_RULES[command.lifeline]) return state;
      if (command.lifeline === "M" && !hasChoices(state.currentQuestion)) return state;
      const team = state.teams[state.activeTeam];
      if (!consumeLifeline(team, command.lifeline)) return state;
      state.questionLifelineUsed = true;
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
      if (!questionAt(state, questions)) {
        return finishRound(state, "questionsExhausted");
      }
      return applyAt(state, { ...command, type: "startQuestion" }, now, questions);
    }
    case "endRound":
      if (state.stage === "ready" || state.stage === "question" || state.stage === "resolved") {
        pauseMainClock(state, now);
        return finishRound(state, "manual");
      }
      return state;
    case "nextRound": {
      if (state.stage !== "roundComplete" || state.round >= 4) return state;
      if (state.round === 3) {
        state.round = 4;
        state.stage = "ready";
        state.questionIndex = 0;
        state.currentQuestion = null;
        state.revealed = false;
        state.lastUndo = null;
        state.teams.A.points = state.teams.B.points = 0;
        state.r4 = { phase: null, leaderAmount: Math.max(state.teams.A.money, state.teams.B.money), questionKey: null };
        return state;
      }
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
      if (state.round === 4 && state.lastUndo.r4Winner) {
        state.r4.winner = null;
        state.stage = "r4PickWinner";
      }
      state.lastUndo = null;
      return state;
    }
    case "reveal":
      if (!state.currentQuestion || state.revealed) return state;
      if ((state.round === 4 && state.stage === "question") || state.round === 5) return state;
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
  if (state.round === 5 && ["finalPreview", "finalCountdown"].includes(state.stage)) {
    if (now >= state.final.deadline) finishFinal(state, state.final.deadline, false);
    else if (now >= state.final.previewDeadline) state.stage = "finalCountdown";
    return state;
  }
  if (state.round === 4 && state.stage === "question" && !state.paused) {
    const deadline = state.lifeline ? state.lifeline.deadline : state.questionDeadline;
    if (deadline != null && now >= deadline + ANSWER_GRACE_MS) {
      finishR4Answer(state, false, deadline);
      return advanceTime(state, now);
    }
    return state;
  }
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

export function refreshCurrentQuestion(state, questions = {}) {
  if (!state?.currentQuestion) return state;
  const latest = state.round === 5
    ? questions.final
    : questionAt(state, questions);
  if (!latest || latest.id !== state.currentQuestion.id) return state;
  state.currentQuestion = clone(latest);
  return state;
}

export function applyCommand(input, command, now, questions = {}) {
  if (!commandMatchesGame(input, command)) {
    return { ...clone(input), lastCommandAccepted: false, lastCommandError: "Command belongs to a previous game.", updatedAt: now };
  }
  const state = advanceTime(input, command.requestedAt ?? now);
  refreshCurrentQuestion(state, questions);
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
  if (state.round === 4 && ["judgeCorrect", "judgeWrong", "useLifeline", "startLifelineClock", "startSteal"].includes(command.type)
    && (state.stage !== "question" || command.questionKey !== state.r4?.questionKey || command.r4Phase !== state.r4?.phase)) {
    state.lastCommandAccepted = false;
    state.lastCommandError = "That answer attempt is no longer active.";
    state.updatedAt = now;
    return advanceTime(state, now);
  }
  const commandTime = command.requestedAt ?? now;
  const signature = JSON.stringify([command.type, command.index ?? null, command.team ?? null, command.lifeline ?? null, command.amount ?? null]);
  const recent = state.recentMasterCommands || [];
  if (recent.some(entry => entry.signature === signature && commandTime >= entry.at && commandTime - entry.at < 1000)) {
    state.lastCommandAccepted = false;
    state.lastCommandError = "Repeated command ignored.";
    state.updatedAt = now;
    return advanceTime(state, now);
  }
  const before = JSON.stringify(state);
  const updated = applyAt(state, command, command.requestedAt ?? now, questions);
  const applied = pinWasSet || (command.type === "setup" && state.stage === "ready")
    || JSON.stringify(updated) !== before;
  if (applied) {
    if (command.type === "startRound"
      || command.type === "nextRound" && updated.round !== input.round) {
      updated.themeIntro = { round: updated.round, startedAt: commandTime, seed: Math.floor(Math.random() * 1_000_000) };
    }
    updated.recentMasterCommands = recent.filter(entry => commandTime >= entry.at && commandTime - entry.at < 1000);
    updated.recentMasterCommands.push({ signature, at: commandTime });
  }
  updated.lastCommandAccepted = applied;
  updated.lastCommandError = applied ? null : `Command "${command.type}" is not valid in the current game state.`;
  updated.updatedAt = now;
  return advanceTime(updated, now);
}

export function applyPlayerCommand(input, command, now, questions = {}) {
  const requestedAt = command.requestedAt ?? now;
  const state = commandMatchesGame(input, command) ? advanceTime(input, requestedAt) : clone(input);
  refreshCurrentQuestion(state, questions);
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

  if (!commandMatchesGame(state, command)) return reject("This game has restarted. Scan the current QR code.");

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
  if (state.round >= 4 || command.type !== "useLifeline" || state.activeTeam !== team) {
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
