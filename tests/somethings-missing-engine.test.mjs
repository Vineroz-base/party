import test from "node:test";
import assert from "node:assert/strict";
import {
  ANSWER_GRACE_MS,
  advanceTime,
  applyBuzz,
  applyCommand,
  applyPlayerCommand,
  canAcceptMasterCorrect,
  consumeLifeline,
  correctAnswerPrize,
  createInitialState,
  displaySeconds,
  drainedJackpot,
  finalPayout,
  finalDurationMs,
  finalRemaining,
  questionAt,
  refreshCurrentQuestion,
  transferR4LeaderAmount,
  bonusSeconds
} from "../js/somethings-missing-engine.mjs";

const questionBank = {
  "1": [{ id: "r1-q01", image: "q.svg", answer: "answer", choices: [] }],
  "2": [{ id: "r2-q01", image: "q.svg", answer: "answer", choices: [] }],
  "3": [{ id: "r3-q01", image: "q.svg", answer: "answer", choices: [] }]
};
const pinHash = "sha-256:demo";

function setupGame(now = 0, bank = questionBank) {
  const initial = createInitialState(bank, null, () => 0.999);
  const state = applyCommand(initial, {
    type: "setup",
    pinHash,
    teamNames: { A: "Alpha", B: "Beta" },
    startingTeam: "A",
    requestedAt: now
  }, now, bank);
  // Timing/scoring fixtures model existing games without presentation metadata.
  delete state.themeIntro;
  state.round1Started = true;
  return state;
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

test("new states shuffle R1-R4 independently once without repeats or changing the bank", () => {
  const bank = Object.fromEntries(["1", "2", "3", "4"].map(round => [
    round, Array.from({ length: 4 }, (_, index) => ({ id: `r${round}-q${index}`, answer: String(index) }))
  ]));
  bank.final = { id: "final", items: ["1", "2", "3", "4", "5", "6"] };
  const original = JSON.stringify(bank);
  const state = createInitialState(bank, "engine", () => 0);
  for (const round of ["1", "2", "3", "4"]) {
    const order = state.questionOrderByRound[round];
    assert.deepEqual(order, [1, 2, 3, 0].map(index => `r${round}-q${index}`));
    assert.equal(new Set(order).size, bank[round].length);
    assert.deepEqual([...order].sort(), bank[round].map(q => q.id).sort());
  }
  assert.equal(state.questionOrderByRound.final, undefined);
  state.questionOrderByRound["1"].reverse();
  assert.deepEqual(state.questionOrderByRound["2"], [1, 2, 3, 0].map(index => `r2-q${index}`));
  assert.equal(JSON.stringify(bank), original);
});

test("saved round order survives recovery, drives preview and never repeats R1-R3 questions", () => {
  const bank = Object.fromEntries(["1", "2", "3"].map(round => [
    round, Array.from({ length: 4 }, (_, index) => ({ id: `r${round}-q${index}`, answer: String(index) }))
  ]));
  for (const round of [1, 2, 3]) {
    let state = setupGame(0, bank);
    state.round = round;
    state.questionOrderByRound[String(round)] = [2, 0, 3, 1].map(index => `r${round}-q${index}`);
    const savedOrder = structuredClone(state.questionOrderByRound);
    const seen = [];
    for (let index = 0; index < 4; index++) {
      state = JSON.parse(JSON.stringify(state));
      const expected = questionAt(state, bank, index);
      state = applyCommand(state, {
        type: index === 0 ? "startQuestion" : "nextQuestion", pinHash, requestedAt: index * 2_000 + 1
      }, index * 2_000 + 1, bank);
      assert.equal(state.currentQuestion.id, expected.id);
      seen.push(state.currentQuestion.id);
      const next = questionAt(state, bank, index + 1);
      assert.equal(next?.id, savedOrder[String(round)][index + 1]);
      state.currentQuestion.answer = "stale";
      const reordered = { ...bank, [String(round)]: [...bank[String(round)]].reverse() };
      refreshCurrentQuestion(state, reordered);
      assert.equal(state.currentQuestion.answer, expected.answer);
      state = applyCommand(state, {
        type: "judgeCorrect", pinHash, requestedAt: index * 2_000 + 2
      }, index * 2_000 + 2, bank);
    }
    assert.deepEqual(seen, savedOrder[String(round)]);
    assert.equal(new Set(seen).size, 4);
    assert.deepEqual(state.questionOrderByRound, savedOrder);
    state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 8_001 }, 8_001, bank);
    assert.equal(state.stage, "roundComplete");
    assert.equal(state.roundEndReason, "questionsExhausted");
  }
});

test("legacy games keep sequential order until an explicit new game creates fresh orders", t => {
  const random = t.mock.method(Math, "random", () => 0);
  const bank = {
    "1": Array.from({ length: 3 }, (_, index) => ({ id: `q${index}`, answer: "a" })),
    "2": [{ id: "round2", answer: "b" }]
  };
  let state = setupGame(0, bank);
  delete state.questionOrderByRound;
  state.questionIndex = 1;
  state = startQuestion(state, 1, bank);
  assert.equal(state.currentQuestion.id, "q1");
  assert.equal(questionAt(state, bank, 2).id, "q2");
  assert.equal(state.questionOrderByRound, undefined);
  const recovered = JSON.parse(JSON.stringify(state));
  refreshCurrentQuestion(recovered, bank);
  assert.deepEqual(recovered, state);
  const reset = applyCommand(state, { type: "newGame", pinHash, commandId: "reset" }, 2, bank);
  assert.deepEqual(reset.questionOrderByRound, { "1": ["q1", "q2", "q0"], "2": ["round2"], "3": [], "4": [] });
  assert.equal(reset.questionIndex, 0);
  assert.equal(reset.currentQuestion, null);
  random.mock.mockImplementation(() => 0.999);
  const second = applyCommand(reset, {
    type: "newGame", pinHash, gameId: "reset", commandId: "reset-again", requestedAt: 2_002
  }, 2_002, bank);
  assert.deepEqual(second.questionOrderByRound["1"], ["q0", "q1", "q2"]);
  assert.deepEqual(reset.questionOrderByRound["1"], ["q1", "q2", "q0"]);
});

test("live bank refresh replaces a snapshot question without changing game progress", () => {
  const state = startQuestion(setupGame());
  state.currentQuestion = {
    ...state.currentQuestion,
    image: "r1-q01-placeholder.svg",
    answer: "placeholder",
    artist: "",
    song: ""
  };
  state.revealed = false;
  const latest = {
    "1": [{
      id: "r1-q01",
      type: "text",
      text: "猜＿＿",
      image: "r1-q01-real.jpg",
      revealImage: "r1-q01-orig.jpg",
      answer: "real",
      artist: "陳奕迅",
      song: "單車",
      choices: []
    }]
  };
  refreshCurrentQuestion(state, latest);
  assert.equal(state.currentQuestion.image, "r1-q01-real.jpg");
  assert.equal(state.currentQuestion.answer, "real");
  assert.equal(state.currentQuestion.artist, "陳奕迅");
  assert.equal(state.currentQuestion.song, "單車");
  assert.equal(state.stage, "question");
  assert.equal(state.questionIndex, 0);

  state.currentQuestion = { id: "different", answer: "keep", image: "keep.jpg" };
  refreshCurrentQuestion(state, latest);
  assert.equal(state.currentQuestion.answer, "keep");

  const staleState = startQuestion(setupGame(), 0);
  staleState.currentQuestion = { ...staleState.currentQuestion, choices: [] };
  const choicesBank = bankWithChoices();
  const refreshedCommandState = applyCommand(
    staleState,
    { type: "useLifeline", pinHash, lifeline: "M", requestedAt: 1_000 },
    1_000,
    choicesBank
  );
  assert.equal(refreshedCommandState.lastCommandAccepted, true);
  assert.equal(refreshedCommandState.currentQuestion.choices.length, 3);
});

test("round scoring values and remaining-second ceiling are correct", () => {
  assert.equal(correctAnswerPrize(1), 300);
  assert.equal(correctAnswerPrize(2), 500);
  assert.equal(correctAnswerPrize(3), 800);
  assert.equal(bonusSeconds(5_001), 6);
  assert.equal(bonusSeconds(5_000), 5);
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

test("lifelines are consumed once per game", () => {
  const team = { lifelines: { S: true, I: true, M: true } };
  assert.equal(consumeLifeline(team, "S"), true);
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
  assert.equal(expired.revealed, true);
  assert.equal(expired.roundBonus, 6_000);
  assert.equal(expired.teams.B.money, 6_000);
});

test("a team may use different lifelines on different questions in one round", () => {
  const bank = { ...questionBank, "1": Array.from({ length: 3 }, (_, i) => ({ id: `q${i}`, answer: "a" })) };
  let state = startQuestion(setupGame(0, bank), 0, bank);
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "S", requestedAt: 1_000 }, 1_000, bank);
  state = applyCommand(state, { type: "startLifelineClock", pinHash, requestedAt: 1_500 }, 1_500, bank);
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 2_000 }, 2_000, bank);
  assert.equal(state.stage, "resolved");
  state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 3_000 }, 3_000, bank);
  assert.equal(state.stage, "question");
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 5_000 }, 5_000, bank);
  state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 6_000 }, 6_000, bank);
  assert.equal(state.stage, "question");
  assert.equal(state.activeTeam, "A");
  state = applyCommand(state, { type: "useLifeline", pinHash, lifeline: "I", requestedAt: 8_000 }, 8_000, bank);
  assert.equal(state.lastCommandAccepted, true);
  assert.equal(state.teams.A.lifelines.I, false);
  state = applyCommand(state, { type: "endRound", pinHash, requestedAt: 9_000 }, 9_000, bank);
  state = applyCommand(state, { type: "nextRound", pinHash, requestedAt: 10_000 }, 10_000, bank);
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

const m3Bank = {
  ...questionBank,
  "4": Array.from({ length: 6 }, (_, index) => ({
    id: `r4-q${index + 1}`, image: "q.svg", answer: "a", choices: ["A", "B", "C"]
  })),
  final: { id: "final-01", image: "final.svg", items: ["1", "2", "3", "4", "5", "6"] }
};

test("Final content does not introduce undefined round counts into fresh Firebase state", () => {
  const state = createInitialState(m3Bank, "engine");
  assert.deepEqual(state.questionCountByRound, { "1": 1, "2": 1, "3": 1, "4": 6 });
});

test("new game resets R1, R4 and Final while preserving engine, PIN and slots", () => {
  for (const round of [1, 4, 5]) {
    let state = setupGame(0, m3Bank);
    state.engineUid = "engine";
    state.round = round;
    state.stage = round === 5 ? "finalCountdown" : "question";
    if (round === 5) state.final = { jackpot: 500, previewDeadline: 100, deadline: 100_000, durationMs: 99_900 };
    if (round === 4) state.r4 = { phase: "armed", questionKey: "old-buzz", leaderAmount: 500 };
    state.teams.A.money = 500;
    state.teams.B.points = 2;
    state.teams.A.lifelines.S = false;
    state.playerSlotEpoch = { A: 3, B: 8 };
    state.playerSlots = { A: { uid: "old-a", tokenHash: "a".repeat(64) }, B: { uid: "old-b", tokenHash: "b".repeat(64) } };
    const wrong = applyCommand(state, { type: "newGame", pinHash: "wrong", commandId: "reset-1" }, 1, m3Bank);
    assert.equal(wrong.lastCommandAccepted, false);
    assert.equal(wrong.round, round);
    const reset = applyCommand(state, { type: "newGame", pinHash, commandId: "reset-1" }, 1, m3Bank);
    assert.equal(reset.lastCommandAccepted, true);
    assert.equal(reset.gameId, "reset-1");
    assert.equal(reset.engineUid, "engine");
    assert.equal(reset.masterPinHash, pinHash);
    assert.equal(reset.round, 1);
    assert.equal(reset.stage, "ready");
    assert.equal(reset.teams.A.name, "Alpha");
    assert.equal(reset.teams.A.money, 0);
    assert.equal(reset.teams.B.points, 0);
    assert.deepEqual(reset.teams.A.lifelines, { S: true, I: true, M: true });
    assert.deepEqual(reset.playerSlots, state.playerSlots);
    assert.deepEqual(reset.playerSlotEpoch, { A: 3, B: 8 });
    assert.equal(reset.mainRemainingMs.A, 60_000);
    assert.equal(reset.currentQuestion, null);
    assert.equal(reset.final, undefined);
    assert.equal(reset.r4, undefined);
  }
});

test("new game rejects old commands and buzzes while retaining player credentials", () => {
  let state = setupGame(0, m3Bank);
  state.engineUid = "engine";
  state.playerSlots = { A: { uid: "a", tokenHash: "a".repeat(64) }, B: null };
  state = applyCommand(state, { type: "newGame", pinHash, commandId: "reset-1" }, 1, m3Bank);
  for (const type of ["setup", "startQuestion", "claimEngine", "newGame"]) {
    const old = applyCommand(state, { type, pinHash, commandId: "old", engineUid: "old-engine" }, 2, m3Bank);
    assert.equal(old.lastCommandAccepted, false);
    assert.equal(old.masterPinHash, pinHash);
    assert.equal(old.engineUid, "engine");
  }
  assert.equal(applyCommand(state, { type: "startQuestion", pinHash }, 4, m3Bank).lastCommandAccepted, false);
  const oldClaim = { type: "claimSlot", team: "A", uid: "a", tokenHash: "a".repeat(64), slotEpoch: 0 };
  assert.equal(applyPlayerCommand(state, oldClaim, 4, m3Bank).lastPlayerCommand.accepted, false);
  state = applyPlayerCommand(state, { ...oldClaim, gameId: "reset-1" }, 5, m3Bank);
  assert.equal(state.lastPlayerCommand.accepted, true);
  state.round = 4;
  state.stage = "question";
  state.r4 = { phase: "armed", questionKey: "new-question" };
  const afterBuzz = applyBuzz(state, { questionKey: "old-question", team: "A", uid: "a", tokenHash: "a".repeat(64), buzzedAt: 5 }, 5);
  assert.equal(afterBuzz.r4.phase, "armed");
});

function m3Command(state, type, now, details = {}, bank = m3Bank) {
  const attempt = state.round === 4 ? { questionKey: state.r4?.questionKey, r4Phase: state.r4?.phase } : {};
  return applyCommand(state, { type, pinHash, requestedAt: now, ...attempt, ...details }, now, bank);
}

function r4Ready() {
  const state = setupGame(0, m3Bank);
  state.round = 3;
  state.stage = "roundComplete";
  state.teams.A.money = 1_000;
  state.teams.B.money = 600;
  state.playerSlots = {
    A: { uid: "a", tokenHash: "a".repeat(64) },
    B: { uid: "b", tokenHash: "b".repeat(64) }
  };
  const ready = m3Command(state, "nextRound", 0);
  delete ready.themeIntro;
  return ready;
}

function startR4(state, now, key) {
  return m3Command(state, "startQuestion", now, { questionKey: key });
}

function buzzR4(state, team, at, now = at, questionKey = state.r4.questionKey) {
  return applyBuzz(state, {
    questionKey, team, uid: team.toLowerCase(), tokenHash: team.toLowerCase().repeat(64), buzzedAt: at
  }, now);
}

test("R4 wrong answer waits for the master before starting the steal", () => {
  let state = startR4(r4Ready(), 1_000, "key1");
  assert.equal(buzzR4(state, "A", 2_000, 2_000, "old").r4.phase, "armed");
  state = buzzR4(state, "A", 2_000);
  assert.equal(state.questionDeadline, 7_000);
  assert.equal(buzzR4(state, "B", 2_001).activeTeam, "A");
  state = m3Command(state, "judgeWrong", 3_000);
  assert.equal(state.activeTeam, "B");
  assert.equal(state.r4.phase, "stealPending");
  assert.equal(state.questionDeadline, null);
  state = advanceTime(state, 20_000);
  assert.equal(state.r4.phase, "stealPending");
  state = m3Command(state, "startSteal", 21_000);
  assert.equal(state.questionDeadline, 26_000);
  state = m3Command(state, "judgeCorrect", 22_000);
  assert.equal(state.teams.B.points, 1);
  assert.equal(state.stage, "resolved");
});

test("R4 lifeline and answer timeouts wait for a master-started steal", () => {
  let state = buzzR4(startR4(r4Ready(), 0, "q1"), "A", 1_000);
  state = m3Command(state, "useLifeline", 2_000, { lifeline: "S" });
  assert.equal(state.lifeline.deadline, null);
  state = m3Command(state, "startLifelineClock", 10_000);
  state = advanceTime(state, 40_500);
  assert.equal(state.r4.phase, "stealPending");
  assert.equal(state.questionDeadline, null);
  state = m3Command(state, "startSteal", 50_000);
  assert.equal(state.questionDeadline, 55_000);
  assert.equal(advanceTime(state, 55_500).stage, "resolved");

  state = buzzR4(startR4(r4Ready(), 0, "q2"), "A", 1_000, 20_000);
  assert.equal(state.r4.phase, "stealPending");
  assert.equal(state.teams.A.points + state.teams.B.points, 0);
});

test("R4 rejects a late answer from the first team rather than awarding the steal", () => {
  const answering = buzzR4(startR4(r4Ready(), 1_000, "q1"), "A", 1_100);
  const state = m3Command(answering, "judgeCorrect", 6_600);
  assert.equal(state.lastCommandAccepted, false);
  assert.equal(state.r4.phase, "stealPending");
  assert.equal(state.activeTeam, "B");
  assert.equal(state.teams.B.points, 0);
});

test("one lifeline per question applies across R4 answer and steal", () => {
  let state = buzzR4(startR4(r4Ready(), 0, "q1"), "A", 1_000);
  state = m3Command(state, "useLifeline", 2_000, { lifeline: "M" });
  state = m3Command(state, "judgeWrong", 3_000);
  state = m3Command(state, "startSteal", 4_000);
  state = m3Command(state, "useLifeline", 5_000, { lifeline: "S" });
  assert.equal(state.lastCommandAccepted, false);
  assert.equal(state.teams.B.lifelines.S, true);
  assert.equal(state.questionDeadline, 9_000);
});

test("R4 reveal is blocked until correct or steal has ended", () => {
  let state = buzzR4(startR4(r4Ready(), 0, "q1"), "A", 1_000);
  state = m3Command(state, "reveal", 1_100);
  assert.equal(state.revealed, false);
  state = m3Command(state, "judgeWrong", 2_000);
  assert.equal(state.r4.phase, "stealPending");
  assert.equal(state.revealed, false);
  state = m3Command(state, "reveal", 3_000);
  assert.equal(state.revealed, false);
  state = m3Command(state, "startSteal", 4_000);
  assert.equal(state.revealed, false);
  state = advanceTime(state, 9_500);
  assert.equal(state.revealed, true);
});

test("steal lifeline failure resolves without offering another steal", () => {
  let state = buzzR4(startR4(r4Ready(), 0, "q1"), "A", 1_000);
  state = m3Command(state, "judgeWrong", 2_000);
  state = m3Command(state, "startSteal", 3_000);
  state = m3Command(state, "useLifeline", 4_000, { lifeline: "S" });
  state = m3Command(state, "startLifelineClock", 5_000);
  state = advanceTime(state, 35_500);
  assert.equal(state.stage, "resolved");
  assert.equal(state.teams.A.points + state.teams.B.points, 0);
});

test("duplicate master commands within one second are ignored but distinct final items work", () => {
  let state = setupGame();
  state = applyCommand(state, { type: "adjustMoney", pinHash, team: "A", amount: 100, requestedAt: 1_000 }, 1_000, questionBank);
  state = applyCommand(state, { type: "adjustMoney", pinHash, team: "A", amount: 100, requestedAt: 1_999 }, 1_999, questionBank);
  assert.equal(state.teams.A.money, 100);
  assert.equal(state.lastCommandAccepted, false);
  state = applyCommand(state, { type: "adjustMoney", pinHash, team: "A", amount: 100, requestedAt: 2_000 }, 2_000, questionBank);
  assert.equal(state.teams.A.money, 200);
});

test("duplicate next cannot skip a rapidly resolved question", () => {
  const bank = { ...questionBank, "1": Array.from({ length: 3 }, (_, i) => ({ id: `q${i}`, answer: "a" })) };
  let state = startQuestion(setupGame(0, bank), 0, bank);
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 1_000 }, 1_000, bank);
  state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 2_000 }, 2_000, bank);
  assert.equal(state.questionIndex, 1);
  assert.equal(state.questionDeadline, 12_000);
  state = applyCommand(state, { type: "judgeWrong", pinHash, requestedAt: 2_100 }, 2_100, bank);
  state = applyCommand(state, { type: "nextQuestion", pinHash, requestedAt: 2_200 }, 2_200, bank);
  assert.equal(state.lastCommandAccepted, false);
  assert.equal(state.questionIndex, 1);
  assert.equal(state.stage, "resolved");
});

test("R4 saved order continues without repeats through sudden death and bank exhaustion", () => {
  let state = r4Ready();
  const order = [...state.questionOrderByRound["4"]].reverse();
  state.questionOrderByRound["4"] = order;
  const seen = [];
  for (let index = 0; index < order.length; index++) {
    const time = index * 10_000;
    state = JSON.parse(JSON.stringify(state));
    if (index === 0) state = startR4(state, time, "first");
    seen.push(state.currentQuestion.id);
    assert.equal(state.currentQuestion.id, order[index]);
    assert.equal(questionAt(state, m3Bank, index + 1)?.id, order[index + 1]);
    state = buzzR4(state, "A", time + 1);
    state = m3Command(state, "judgeWrong", time + 2);
    state = m3Command(state, "startSteal", time + 3);
    state = m3Command(state, "judgeWrong", time + 1_003);
    state = m3Command(state, "nextQuestion", time + 2_004, { questionKey: `next-${index}` });
  }
  assert.deepEqual(seen, order);
  assert.equal(new Set(seen).size, order.length);
  assert.equal(state.stage, "r4PickWinner");
  assert.equal(state.teams.A.points, 0);
  assert.equal(state.teams.B.points, 0);
  assert.deepEqual(state.questionOrderByRound["4"], order);
});

test("R4 best of five transfers leader amount; tied fifth enters sudden death and bank exhaustion requires a pick", () => {
  let state = r4Ready();
  for (let i = 0; i < 5; i++) {
    const time = i * 10_000;
    if (i === 0) state = startR4(state, time, `q${i}`);
    state = buzzR4(state, i % 2 ? "B" : "A", time + 1);
    state = m3Command(state, i === 4 ? "judgeWrong" : "judgeCorrect", time + 2);
    if (i === 4) {
      state = m3Command(state, "startSteal", time + 3);
      state = m3Command(state, "judgeWrong", time + 1_003);
    }
    state = m3Command(state, "nextQuestion", time + 2_004, { questionKey: `q${i + 1}` });
  }
  assert.equal(state.teams.A.points, 2);
  assert.equal(state.teams.B.points, 2);
  state = buzzR4(state, "B", 60_001);
  state = m3Command(state, "judgeCorrect", 60_002);
  assert.equal(state.r4.winner, "B");
  assert.equal(state.teams.B.money, 1_600);
  assert.equal(state.teams.A.money, 1_000);

  state = r4Ready();
  state.questionIndex = 5;
  state.teams.A.points = state.teams.B.points = 2;
  state = buzzR4(startR4(state, 0, "last"), "A", 1);
  state = m3Command(state, "judgeWrong", 2);
  state = m3Command(state, "startSteal", 3);
  state = m3Command(state, "judgeWrong", 1_002);
  state = m3Command(state, "nextQuestion", 1_004, { questionKey: "after-last" });
  assert.equal(state.stage, "r4PickWinner");
  state = m3Command(state, "pickR4Winner", 1_005, { team: "A" });
  assert.equal(state.r4.winner, "A");
  assert.equal(state.teams.A.money, 2_000);
});

test("Final preview and countdown award correct payout, and expiry wins a tie", () => {
  assert.deepEqual([30_000, 30_001, 40_001, 50_001].map(finalDurationMs), [60_000, 70_000, 80_000, 90_000]);
  let state = r4Ready();
  state.stage = "r4PickWinner";
  state = m3Command(state, "pickR4Winner", 0, { team: "B" });
  state = m3Command(state, "nextRound", 1_001);
  state = m3Command(state, "startFinal", 6_001);
  assert.equal(state.stage, "finalPreview");
  const jackpot = state.final.jackpot;
  let preview = state;
  for (let index = 0; index < 6; index++) preview = m3Command(preview, "solveFinalItem", 9_000, { index });
  assert.equal(preview.final.payout.total, jackpot + Math.round(jackpot * .1));
  assert.equal(preview.revealed, true);
  let countdown = advanceTime(state, 46_001);
  assert.equal(countdown.stage, "finalCountdown");
  assert.equal(finalRemaining(countdown.final, 46_001), Math.round(jackpot / 2));
  for (let index = 0; index < 6; index++) countdown = m3Command(countdown, "solveFinalItem", 46_001, { index });
  assert.equal(countdown.final.payout.finalPrize, Math.round(jackpot / 2));
  const expired = m3Command(state, "solveFinalItem", state.final.deadline, { index: 0 });
  assert.equal(expired.stage, "finalComplete");
  assert.equal(expired.revealed, true);
  assert.equal(expired.final.payout.finalPrize, 0);
  assert.equal(expired.final.payout.guarantee, Math.round(jackpot * .1));
});
