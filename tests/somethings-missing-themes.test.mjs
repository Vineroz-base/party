import test from "node:test";
import assert from "node:assert/strict";
import { applyCommand, createInitialState, questionAt } from "../js/somethings-missing-engine.mjs";
import { themeIntroActive, themePresentation } from "../js/somethings-missing-themes.mjs";

const bank = { "1": [{ id: "q", answer: "a" }], final: { id: "final", items: ["1", "2", "3", "4", "5", "6"] } };
const command = (state, type, at, details = {}) => applyCommand(state, { type, pinHash: "pin", requestedAt: at, ...details }, at, bank);

test("manual Round 1 start persists one intro, while setup and new game wait for the host", () => {
  let state = command(createInitialState(bank), "setup", 0);
  assert.equal(state.themeIntro, undefined);
  assert.deepEqual(themePresentation(state, 500), { label: "準備開始", spinning: false });
  assert.equal(command(state, "startQuestion", 500).stage, "ready");
  state = command(state, "startRound", 1000);
  const intro = structuredClone(state.themeIntro);
  const order = structuredClone(state.questionOrderByRound);
  assert.equal(intro.startedAt, 1000);
  assert.equal(themeIntroActive(state, 5999), true);
  assert.equal(themeIntroActive(state, 6000), false);
  assert.deepEqual(themePresentation(state, 2400), themePresentation(JSON.parse(JSON.stringify(state)), 2400));
  assert.notEqual(themePresentation(state, 1000).label, themePresentation(state, 1400).label);
  state = command(state, "setup", 2500);
  assert.deepEqual(state.themeIntro, intro);
  const blocked = command(state, "startQuestion", 5999);
  assert.equal(blocked.stage, "ready");
  assert.equal(blocked.questionDeadline, null);
  const started = command(state, "startQuestion", 6000);
  assert.equal(started.stage, "question");
  assert.equal(started.questionDeadline, 16000);
  assert.equal(started.mainDeadline, 66000);
  assert.equal(started.currentQuestion.id, questionAt(state, bank).id);
  assert.deepEqual(started.questionOrderByRound, order);
  assert.equal(themePresentation(started, 6000), null);
  const legacyPlaying = structuredClone(started);
  delete legacyPlaying.round1Started;
  const judgedLegacy = command(legacyPlaying, "judgeCorrect", 6500);
  assert.equal(judgedLegacy.stage, "resolved");
  assert.equal(judgedLegacy.teams.A.money, 300);
  const reset = command(started, "newGame", 7000, { commandId: "new" });
  assert.equal(reset.themeIntro, undefined);
  assert.equal(reset.round1Started, false);
  assert.deepEqual(themePresentation(reset, 7500), { label: "準備開始", spinning: false });
  const rejected = command(reset, "nextRound", 8000, { gameId: "new" });
  assert.deepEqual(rejected.themeIntro, reset.themeIntro);
  const manual = command(reset, "startRound", 8000, { gameId: "new" });
  assert.equal(manual.themeIntro.startedAt, 8000);
  const repeated = command(manual, "startRound", 9500, { gameId: "new" });
  assert.deepEqual(repeated.themeIntro, manual.themeIntro);
});

test("each round transition has a timed intro and Final keeps its full preview", () => {
  for (let round = 1; round <= 4; round++) {
    const state = createInitialState(bank);
    state.masterPinHash = "pin";
    state.round = round;
    state.stage = "roundComplete";
    state.r4 = { winner: "A" };
    state.teams.A.money = 1234;
    const next = command(state, "nextRound", 1000);
    assert.equal(next.themeIntro.round, round + 1);
    assert.equal(next.themeIntro.startedAt, 1000);
    assert.equal(next.teams.A.money, 1234);
    assert.equal(themePresentation(next, 5999).spinning, true);
    assert.equal(themePresentation(next, 6000).spinning, false);
    assert.equal(themePresentation(next, 6000).label, ["", "", "表情符號", "經典廣東歌詞", "著名品牌", "經典兒時遊戲"][round + 1]);
    if (round === 4) {
      const blocked = command(next, "startFinal", 5999);
      assert.equal(blocked.stage, "finalReady");
      assert.equal(blocked.final.deadline, undefined);
      const started = command(next, "startFinal", 6000);
      assert.equal(started.final.previewDeadline, 16000);
      assert.equal(themePresentation(started, 6000), null);
    }
  }
});

test("late start delivery uses event time and legacy or active phases never spin", () => {
  const state = command(createInitialState(bank), "setup", 0);
  const late = applyCommand(state, { type: "startRound", pinHash: "pin", requestedAt: 1000 }, 7000, bank);
  assert.equal(themePresentation(late, 7000).label, "飲品／食品");
  assert.equal(themePresentation(late, 7000).spinning, false);
  for (const stage of ["question", "resolved", "roundComplete", "finalPreview", "finalCountdown", "finalComplete"]) {
    assert.equal(themePresentation({ ...late, stage }, 1500), null);
  }
  delete late.themeIntro;
  assert.equal(themePresentation(late, 1500).spinning, false);
});

test("dummy themes cycle every 50ms for five seconds and reduced motion avoids rapid changes", () => {
  const state = createInitialState(bank);
  state.themeIntro = { round: 1, startedAt: 1000, seed: 7 };
  const first = themePresentation(state, 1000).label;
  assert.equal(themePresentation(state, 1049).label, first);
  assert.notEqual(themePresentation(state, 1050).label, first);
  let changes = 0;
  let previous = first;
  for (let at = 1050; at < 6000; at += 50) {
    const current = themePresentation(state, at);
    if (current.label !== previous) changes++;
    assert.equal(current.spinning, true);
    assert.deepEqual(current, themePresentation(JSON.parse(JSON.stringify(state)), at));
    previous = current.label;
    assert.deepEqual(themePresentation(state, at, true), { label: "飲品／食品", spinning: true });
  }
  assert.equal(changes, 99);
  assert.deepEqual(themePresentation(state, 6000), { label: "飲品／食品", spinning: false });
  assert.deepEqual(themePresentation(state, 6000, true), { label: "飲品／食品", spinning: false });
});
