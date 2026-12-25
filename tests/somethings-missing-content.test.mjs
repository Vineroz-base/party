import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cardParts, finalOverlays, imagePathsForRound, questionHints, questionImagePath, questionJudgement, revealAllowed } from "../js/somethings-missing-content.mjs";
import { advanceTime, applyCommand, createInitialState } from "../js/somethings-missing-engine.mjs";

test("preload includes round and Final images and reveal images", () => {
  const bank = { "1": [{ image: "q", revealImage: "a" }, { type: "text", revealImage: "a" }], final: { image: "f", revealImage: "fa" } };
  assert.deepEqual(imagePathsForRound(bank, 1), ["q", "a", "f", "fa"]);
});

test("text blanks stay hidden and all occurrences are highlighted on reveal", () => {
  const q = { text: "猜＿＿、＿＿", answer: "<答案>" };
  assert.deepEqual(cardParts(q, false), [{ text: q.text, answer: false }]);
  assert.deepEqual(cardParts(q, true).filter(p => p.answer).map(p => p.text), ["<答案>", "<答案>"]);
  const final = { text: "＿＿ ＿＿ ＿＿ ＿＿ ＿＿ ＿＿", items: ["一", "二", "三", "四", "五", "六"] };
  assert.deepEqual(cardParts(final, true, true).filter(p => p.answer).map(p => p.text), final.items);
});

test("a counted R3 blank reveals one answer and preserves surrounding text", () => {
  const q = { text: "前段 ＿＿＿＿＿＿＿（7字） 後段", answer: "一二三四五六七" };
  assert.deepEqual(cardParts(q, false), [{ text: q.text, answer: false }]);
  assert.deepEqual(cardParts(q, true), [
    { text: "前段 ", answer: false },
    { text: q.answer, answer: true },
    { text: " 後段", answer: false }
  ]);
  assert.deepEqual(cardParts({ text: "＿＿＿", answer: "𠮷日好" }, true),
    [{ text: "", answer: false }, { text: "𠮷日好", answer: true }, { text: "", answer: false }]);
});

test("the published R3 bank has visible counts and exactly one answer per blank", async () => {
  const bank = JSON.parse(await readFile(new URL("../questions/questions.json", import.meta.url), "utf8"));
  for (const q of bank.rounds["3"]) {
    assert.match(q.text, /＿{2,}（\d+字）/u, q.id);
    const hidden = cardParts(q, false);
    assert.equal(hidden.some(part => part.answer || part.text.includes(q.answer)), false, q.id);
    const revealed = cardParts(q, true);
    assert.deepEqual(revealed.filter(part => part.answer).map(part => part.text), [q.answer], q.id);
    assert.equal(revealed.some(part => /＿|（\d+字）/u.test(part.text)), false, q.id);
    assert.ok(q.artist && q.song, q.id);
  }
});

test("R4 never reveals while the question is running", () => {
  assert.equal(revealAllowed({ round: 4, stage: "question", revealed: true }), false);
  assert.equal(revealAllowed({ round: 4, stage: "resolved", revealed: true }), true);
  assert.equal(revealAllowed({ round: 1, stage: "resolved", revealed: false }), false);
});

test("R3 hints are compact and optional", () => {
  assert.equal(questionHints({ artist: "陳奕迅", song: "單車" }, 3), "歌手：陳奕迅 ｜ 歌曲：單車");
  assert.equal(questionHints({ artist: "陳奕迅" }, 3), "歌手：陳奕迅");
  assert.equal(questionHints({ artist: "陳奕迅", song: "單車" }, 1), "");
  assert.equal(questionHints({}, 3), "");
});

test("reveal image replaces the question image, with fallback when missing", () => {
  assert.equal(questionImagePath({ image: "q", revealImage: "a" }, false), "q");
  assert.equal(questionImagePath({ image: "q", revealImage: "a" }, true), "a");
  assert.equal(questionImagePath({ image: "q" }, true), "q");
  assert.equal(questionImagePath({ type: "text" }, false), "");
});

test("Final overlays follow item indexes in random solve order and reveal all at end", () => {
  const question = { itemRevealImages: ["a", "b", "", "d", "e", "f"] };
  assert.deepEqual(finalOverlays(question, { solved: [4, 0, 3] }, "finalCountdown"),
    [{ index: 0, src: "a" }, { index: 3, src: "d" }, { index: 4, src: "e" }]);
  assert.deepEqual(finalOverlays(question, { solved: [4, 0, 3] }, "finalComplete").map(item => item.index),
    [0, 1, 3, 4, 5]);
  assert.deepEqual(finalOverlays({}, { solved: [1] }, "finalCountdown"), []);
  assert.deepEqual(imagePathsForRound({ final: { image: "base", ...question } }, 5),
    ["base", "a", "b", "d", "e", "f"]);
});

test("R1-R3 judgments require resolution and reveal, including stale correct flags on main timeout", () => {
  const bank = { "1": [{ id: "q", answer: "a", choices: ["a", "b", "c"] }] };
  const ready = createInitialState(bank);
  ready.masterPinHash = "pin";
  ready.round1Started = true;
  const send = (state, type, at, details = {}) => applyCommand(state, { type, pinHash: "pin", requestedAt: at, ...details }, at, bank);
  const playing = send(ready, "startQuestion", 0);
  assert.equal(questionJudgement(playing), null);
  assert.equal(questionJudgement(send(playing, "reveal", 1)), null);
  const correct = send(playing, "judgeCorrect", 1);
  assert.equal(questionJudgement(correct), "correct");
  assert.equal(questionJudgement({ ...correct, revealed: false }), null);
  assert.equal(questionJudgement(send(playing, "judgeWrong", 1)), "wrong");
  assert.equal(questionJudgement(advanceTime(playing, 10500)), "wrong");
  const lifeline = send(playing, "useLifeline", 1, { lifeline: "M" });
  assert.equal(questionJudgement(lifeline), null);
  assert.equal(questionJudgement(send(lifeline, "judgeWrong", 2)), "wrong");
  const sos = send(playing, "useLifeline", 1, { lifeline: "S" });
  const timedSos = send(sos, "startLifelineClock", 2);
  assert.equal(questionJudgement(advanceTime(timedSos, 30502)), "wrong");
  assert.equal(questionJudgement(send(playing, "endRound", 1)), "wrong");
  const stale = structuredClone(playing);
  stale.lastAnswerCorrect = true;
  stale.mainDeadline = 1000;
  assert.equal(questionJudgement(advanceTime(stale, 1000)), "wrong");
  assert.equal(questionJudgement(send(correct, "endRound", 2)), "correct");
  assert.equal(questionJudgement({ ...correct, round: 4 }), null);
  assert.equal(questionJudgement({ ...correct, round: 5 }), null);
});
