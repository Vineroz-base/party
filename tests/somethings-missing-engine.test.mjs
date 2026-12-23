import test from "node:test";
import assert from "node:assert/strict";
import {
  ANSWER_GRACE_MS,
  advanceTime,
  applyCommand,
  applyPlayerCommand,
  canAcceptMasterCorrect,
  consumeLifeline,
  correctAnswerPrize,
  createInitialState,
  displaySeconds,
  drainedJackpot,
  finalPayout,
  transferR4LeaderAmount,
  wholeSeconds
} from "../js/somethings-missing-engine.mjs";

const questionBank = {
  "1": [{ id: "r1-q01", image: "q.svg", answer: "answer", choices: [] }],
  "2": [{ id: "r2-q01", image: "q.svg", answer: "answer", choices: [] }],
  "3": [{ id: "r3-q01", image: "q.svg", answer: "answer", choices: [] }]
};
const pinHash = "sha-256:demo";

function setupGame(now = 0, bank = questionBank) {
  const initial = createInitialState(bank);
  return applyCommand(initial, {
    type: "setup",
    pinHash,
    teamNames: { A: "Alpha", B: "Beta" },
    startingTeam: "A",
    requestedAt: now
  }, now, bank);
}

function startQuestion(state, now = 0, bank = questionBank) {
  return applyCommand(state, { type: "startQuestion", pinHash, requestedAt: now }, now, bank);
}

function bankWithChoices() {
  return {
    ...questionBank,
    "1": [{ id: "r1-q01", image: "q.svg", answer: "answer", choices: ["A", "B", "C"] }]
  };
}

test("round scoring values and remaining-second floor are correct", () => {
  assert.equal(correctAnswerPrize(1), 300);
  assert.equal(correctAnswerPrize(2), 500);
  assert.equal(correctAnswerPrize(3), 800);
  assert.equal(wholeSeconds(5_999), 5);
  assert.equal(displaySeconds(10_000, 9_001), 1);
});

test("deadline expiry wins ties while a master correct tap gets less than 500ms grace", () => {
  assert.equal(canAcceptMasterCorrect(10_000, 10_000), true);
  assert.equal(canAcceptMasterCorrect(10_000, 10_499), true);
  assert.equal(canAcceptMasterCorrect(10_000, 10_500), false);
  assert.equal(ANSWER_GRACE_MS, 500);

  let state = startQuestion(setupGame(), 0);
  state = applyCommand(state, { type: "judgeCorrect", pinHash, requestedAt: 10_499 }, 10_499, questionBank);
  assert.equal(state.teams.A.money, 300);
  assert.equal(state.stage, "resolved");

  state = startQuestion(setupGame(), 0);
  state = applyCommand(state, { type: "judgeCorrect", pinHash, requestedAt: 10_500 }, 10_500, questionBank);
  assert.equal(state.teams.A.money, 0);
  assert.equal(state.lastAnswerCorrect, false);
});

test("lifelines are consumed once per game and at most one per team per round", () => {
  const team = { lifelines: { S: true, I: true, M: true }, lifelinesUsedThisRound: false };
  assert.equal(consumeLifeline(team, "S"), true);
  assert.equal(consumeLifeline(team, "I"), false);
  team.lifelinesUsedThisRound = false;
  assert.equal(consumeLifeline(team, "I"), true);
  assert.equal(consumeLifeline(team, "S"), false);
});

test("S and I selection pauses clocks without starting a timer; master starts 30s clock explicitly", () => {
  let state = startQuestion(setupGame(), 1_000);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "S", requestedAt: 5_000 }, 5_000, questionBank);
  assert.equal(state.mainRemainingMs.A, 56_000);
  assert.equal(state.mainDeadline, null);
  assert.equal(state.questionDeadline, null);
  assert.equal(state.lifeline.deadline, null);
  state = advanceTime(state, 90_000);
  assert.equal(state.stage, "question");
  assert.equal(state.mainRemainingMs.A, 56_000);
  state = applyCommand(state, { type: "startLifelineClock", pinHash, requestedAt: 90_000 }, 90_000, questionBank);
  assert.equal(state.lifeline.deadline, 120_000);
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 92_000 }, 92_000, questionBank);
  assert.equal(state.activeTeam, "B");
  assert.equal(state.stage, "resolved");
  assert.equal(state.teams.A.lifelines.S, false);

  state = startQuestion(setupGame(), 0);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "I", requestedAt: 1_000 }, 1_000, questionBank);
  assert.equal(state.lifeline.deadline, null);
  state = applyCommand(state, { type: "startLifelineClock", pinHash, requestedAt: 12_345 }, 12_345, questionBank);
  assert.equal(state.lifeline.deadline, 42_345);
});

test("M requires three choices, pauses clocks, has no timer, and accepts only one judged answer", () => {
  let state = startQuestion(setupGame(), 0);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "M", requestedAt: 1_000 }, 1_000, questionBank);
  assert.equal(state.lastCommandAccepted, false);
  assert.equal(state.lifeline, null);

  const bank = bankWithChoices();
  state = startQuestion(setupGame(0, bank), 0, bank);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "M", requestedAt: 1_000 }, 1_000, bank);
  assert.equal(state.lastCommandAccepted, true);
  assert.equal(state.mainDeadline, null);
  assert.equal(state.questionDeadline, null);
  assert.equal(state.lifeline.deadline, null);
  state = advanceTime(state, 180_000);
  assert.equal(state.stage, "question");
  state = applyCommand(state, { type: "judgeCorrect", pinHash, requestedAt: 180_001 }, 180_001, bank);
  assert.equal(state.stage, "resolved");
  assert.equal(state.teams.A.money, 300);
  assert.equal(state.revealed, true);
  const afterOneAnswer = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 180_002 }, 180_002, bank);
  assert.equal(afterOneAnswer.teams.A.money, 300);
  assert.equal(afterOneAnswer.stage, "resolved");
});

test("pending and running S lifelines survive state refresh without consuming time early", () => {
  let state = startQuestion(setupGame(), 0);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "S", requestedAt: 4_000 }, 4_000, questionBank);
  const reconnected = structuredClone(state);
  assert.equal(reconnected.lifeline.deadline, null);
  assert.equal(advanceTime(reconnected, 60_000).stage, "question");
  const started = applyCommand(reconnected, { type: "startLifelineClock", pinHash, requestedAt: 60_000 }, 60_000, questionBank);
  assert.equal(started.lifeline.deadline, 90_000);
  assert.equal(advanceTime(structuredClone(started), 90_500).stage, "resolved");
});

test("clock expiry ends the round and awards the other team's floored time bonus", () => {
  const ready = setupGame();
  ready.mainRemainingMs.A = 5_000;
  const state = startQuestion(ready, 0);
  const expired = advanceTime(state, 60_000);
  assert.equal(expired.stage, "roundComplete");
  assert.equal(expired.roundBonus, 6_000);
  assert.equal(expired.teams.B.money, 6_000);
});

test("lifeline use persists across questions until the next round", () => {
  const bank = { ...questionBank, "1": Array.from({ length: 3 }, (_, i) => ({ id: `q${i}`, answer: "a" })) };
  let state = startQuestion(setupGame(0, bank), 0, bank);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "S", requestedAt: 1_000 }, 1_000, bank);
  state = applyCommand(state, { type: "startLifelineClock", pinHash, requestedAt: 1_500 }, 1_500, bank);
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 2_000 }, 2_000, bank);
  assert.equal(state.stage, "resolved");
  state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 3_000 }, 3_000, bank);
  state = applyCommand(state, { type: "startQuestion", pinHash, requestedAt: 4_000 }, 4_000, bank);
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 5_000 }, 5_000, bank);
  state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 6_000 }, 6_000, bank);
  state = applyCommand(state, { type: "startQuestion", pinHash, requestedAt: 7_000 }, 7_000, bank);
  assert.equal(state.stage, "question");
  assert.equal(state.activeTeam, "A");
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "I", requestedAt: 8_000 }, 8_000, bank);
  assert.equal(state.lastCommandAccepted, false);
  assert.equal(state.teams.A.lifelines.I, true);
  state = applyCommand(state, { type: "endRound", pinHash, requestedAt: 9_000 }, 9_000, bank);
  state = applyCommand(state, { type: "nextRound", pinHash, requestedAt: 10_000 }, 10_000, bank);
  assert.equal(state.teams.A.lifelinesUsedThisRound, false);
  assert.equal(state.teams.A.lifelines.S, false);
});

test("a delayed tick resolves the first expired deadline and main-clock ties first", () => {
  let state = startQuestion(setupGame(), 0);
  let expired = advanceTime(state, 90_000);
  assert.equal(expired.stage, "resolved");
  assert.equal(expired.activeTeam, "B");
  assert.equal(expired.mainRemainingMs.A, 49_500);
  assert.equal(expired.teams.B.money, 0);

  state = startQuestion(setupGame(), 0);
  state.mainDeadline = state.questionDeadline + ANSWER_GRACE_MS;
  expired = advanceTime(state, 90_000);
  assert.equal(expired.stage, "roundComplete");
  assert.equal(expired.roundBonus, 6_000);

  const bank = bankWithChoices();
  state = startQuestion(setupGame(0, bank), 0, bank);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "M", requestedAt: 2_000 }, 2_000, bank);
  expired = advanceTime(state, 90_000);
  assert.equal(expired.stage, "question");
  assert.equal(expired.mainRemainingMs.A, 58_000);
});

test("exhausted question bank ends the round without a time bonus", () => {
  let state = startQuestion(setupGame(), 0);
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 1_000 }, 1_000, questionBank);
  state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 2_000 }, 2_000, questionBank);
  assert.equal(state.stage, "roundComplete");
  assert.equal(state.roundEndReason, "questionsExhausted");
  assert.equal(state.roundBonus, 0);
});

test("claimEngine accepts the PIN and new UID and rejects the wrong PIN", () => {
  const state = setupGame();
  state.engineUid = "old-uid";
  const wrong = applyCommand(state, { type: "claimEngine", pinHash: "wrong", engineUid: "new-uid", requestedAt: 1 }, 1, questionBank);
  assert.equal(wrong.engineUid, "old-uid");
  assert.equal(wrong.lastCommandAccepted, false);
  const claimed = applyCommand(state, { type: "claimEngine", pinHash, engineUid: "new-uid", requestedAt: 1 }, 1, questionBank);
  assert.equal(claimed.engineUid, "new-uid");
  assert.equal(claimed.lastCommandAccepted, true);
});

test("player claim is token and epoch bound; lifeline commands require the owned active slot", () => {
  const tokenHash = "a".repeat(64);
  let state = setupGame();
  state = applyPlayerCommand(state, {
    type: "claimSlot",
    team: "A",
    uid: "player-a",
    tokenHash,
    slotEpoch: 0,
    commandId: "claim-a",
    requestedAt: 1
  }, 1, questionBank);
  assert.equal(state.lastPlayerCommand.accepted, true);
  assert.equal(state.playerSlots.A.uid, "player-a");

  state = startQuestion(state, 2);
  const wrongToken = applyPlayerCommand(state, {
    type: "useLifeline",
    team: "A",
    uid: "player-a",
    tokenHash: "b".repeat(64),
    slotEpoch: 0,
    commandId: "wrong-token",
    lifeline: "S",
    requestedAt: 3
  }, 3, questionBank);
  assert.equal(wrongToken.lastPlayerCommand.accepted, false);
  assert.equal(wrongToken.lifeline, null);

  const noChoices = applyPlayerCommand(state, {
    type: "useLifeline",
    team: "A",
    uid: "player-a",
    tokenHash,
    slotEpoch: 0,
    commandId: "no-choices",
    lifeline: "M",
    requestedAt: 3
  }, 3, questionBank);
  assert.equal(noChoices.lastPlayerCommand.accepted, false);
  assert.equal(noChoices.teams.A.lifelines.M, true);

  const selected = applyPlayerCommand(state, {
    type: "useLifeline",
    team: "A",
    uid: "player-a",
    tokenHash,
    slotEpoch: 0,
    commandId: "use-s",
    lifeline: "S",
    requestedAt: 3
  }, 3, questionBank);
  assert.equal(selected.lastPlayerCommand.accepted, true);
  assert.equal(selected.lifeline.type, "S");
  assert.equal(selected.lifeline.deadline, null);
});

test("player slot release is blocked during a question and invalidates the old QR epoch", () => {
  const tokenHash = "c".repeat(64);
  let state = applyPlayerCommand(setupGame(), {
    type: "claimSlot",
    team: "B",
    uid: "player-b",
    tokenHash,
    slotEpoch: 0,
    requestedAt: 1
  }, 1, questionBank);
  state = startQuestion(state, 2);
  const running = applyCommand(state, {
    type: "releasePlayerSlot",
    team: "B",
    pinHash,
    requestedAt: 3
  }, 3, questionBank);
  assert.equal(running.playerSlots.B.uid, "player-b");
  assert.equal(running.lastCommandAccepted, false);

  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 4 }, 4, questionBank);
  state = applyCommand(state, { type: "releasePlayerSlot", team: "B", pinHash, requestedAt: 5 }, 5, questionBank);
  assert.equal(state.playerSlots.B, null);
  assert.equal(state.playerSlotEpoch.B, 1);
  const staleClaim = applyPlayerCommand(state, {
    type: "claimSlot",
    team: "B",
    uid: "player-b",
    tokenHash,
    slotEpoch: 0,
    requestedAt: 6
  }, 6, questionBank);
  assert.equal(staleClaim.lastPlayerCommand.accepted, false);
});

test("pause and resume preserve each running deadline without consuming time", () => {
  let state = startQuestion(setupGame(), 1_000);
  state = applyCommand(state, { type: "pause", pinHash, requestedAt: 4_000 }, 4_000, questionBank);
  assert.equal(state.paused, true);
  assert.equal(state.pauseRemaining.mainMs, 57_000);
  assert.equal(state.pauseRemaining.questionMs, 7_000);
  const afterWait = advanceTime(state, 90_000);
  assert.equal(afterWait.stage, "question");

  state = applyCommand(afterWait, { type: "resume", pinHash, requestedAt: 90_000 }, 90_000, questionBank);
  assert.equal(state.paused, false);
  assert.equal(state.mainDeadline, 147_000);
  assert.equal(state.questionDeadline, 97_000);
});

test("manual money adjustment is undoable until the next question", () => {
  let state = setupGame();
  state = applyCommand(state, { type: "adjustMoney", pinHash, team: "B", amount: 750, requestedAt: 1 }, 1, questionBank);
  assert.equal(state.teams.B.money, 750);
  state = applyCommand(state, { type: "undo", pinHash, requestedAt: 2 }, 2, questionBank);
  assert.equal(state.teams.B.money, 0);
});

test("engine rejects commands without the active master PIN", () => {
  const state = startQuestion(setupGame(), 0);
  const rejected = applyCommand(state, {
    type: "judgeCorrect",
    pinHash: "sha-256:wrong",
    requestedAt: 1_000
  }, 1_000, questionBank);
  assert.equal(rejected.lastCommandAccepted, false);
  assert.equal(rejected.lastCommandError, "Master PIN rejected.");
  assert.equal(rejected.teams.A.money, 0);
});

test("undo restores the latest answer's money and lifeline but does not restore elapsed time", () => {
  const bank = bankWithChoices();
  let state = startQuestion(setupGame(0, bank), 0, bank);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "M", requestedAt: 2_000 }, 2_000, bank);
  state = applyCommand(state, { type: "judgeCorrect", pinHash, requestedAt: 3_000 }, 3_000, bank);
  assert.equal(state.mainRemainingMs.A, 58_000);
  assert.equal(state.teams.A.money, 300);
  state = applyCommand(state, { type: "undo", pinHash, requestedAt: 4_000 }, 4_000, questionBank);
  assert.equal(state.teams.A.money, 0);
  assert.equal(state.teams.A.lifelines.M, true);
  assert.equal(state.mainRemainingMs.A, 58_000);
});

test("R4 transfers the leader amount to the winner without changing the losing team's money", () => {
  const teams = { A: { money: 2_400 }, B: { money: 1_100 } };
  const after = transferR4LeaderAmount(teams, "B", 2_400);
  assert.equal(after.B.money, 3_500);
  assert.equal(after.A.money, 2_400);
  assert.equal(teams.B.money, 1_100);
});

test("Final pays full jackpot during preview, remaining jackpot during countdown, or guarantee on failure", () => {
  assert.equal(drainedJackpot(20_000, 30_000, 60_000), 10_000);
  assert.equal(drainedJackpot(20_000, 60_000, 60_000), 0);
  assert.deepEqual(finalPayout(20_000, 3_000, 6, true), {
    guarantee: 2_000,
    finalPrize: 20_000,
    total: 22_000
  });
  assert.deepEqual(finalPayout(20_000, 3_000, 6, false), {
    guarantee: 2_000,
    finalPrize: 3_000,
    total: 5_000
  });
  assert.deepEqual(finalPayout(20_000, 3_000, 5, false), {
    guarantee: 2_000,
    finalPrize: 0,
    total: 2_000
  });
});
