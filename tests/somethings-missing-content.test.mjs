import test from "node:test";
import assert from "node:assert/strict";
import { cardParts, imagePathsForRound, questionImagePath, revealAllowed } from "../js/somethings-missing-content.mjs";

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

test("R4 never reveals while the question is running", () => {
  assert.equal(revealAllowed({ round: 4, stage: "question", revealed: true }), false);
  assert.equal(revealAllowed({ round: 4, stage: "resolved", revealed: true }), true);
  assert.equal(revealAllowed({ round: 1, stage: "resolved", revealed: false }), false);
});

test("reveal image replaces the question image, with fallback when missing", () => {
  assert.equal(questionImagePath({ image: "q", revealImage: "a" }, false), "q");
  assert.equal(questionImagePath({ image: "q", revealImage: "a" }, true), "a");
  assert.equal(questionImagePath({ image: "q" }, true), "q");
  assert.equal(questionImagePath({ type: "text" }, false), "");
});
