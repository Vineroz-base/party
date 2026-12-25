export function imagePathsForRound(questions, round) {
  const items = [...(questions[String(round)] || []), questions.final].filter(Boolean);
  return [...new Set(items.flatMap(item => [item.image, item.revealImage, ...(item.itemRevealImages || [])]).filter(Boolean))];
}

export function finalOverlays(question, final, stage) {
  const solved = new Set(stage === "finalComplete" ? [0, 1, 2, 3, 4, 5] : final?.solved || []);
  return (question.itemRevealImages || [])
    .map((src, index) => ({ index, src }))
    .filter(item => item.src && solved.has(item.index));
}

export function revealAllowed(state) {
  return !!state.revealed && !(state.round === 4 && state.stage === "question");
}

export function questionJudgement(state) {
  if (state.round > 3 || !state.currentQuestion || !revealAllowed(state)
    || !["resolved", "roundComplete"].includes(state.stage)) return null;
  if (state.stage === "roundComplete" && state.questionUndoBase) return "wrong";
  return state.lastAnswerCorrect ? "correct" : "wrong";
}

export function questionHints(question, round) {
  if (String(round) !== "3") return "";
  const artist = (question?.artist || "").trim();
  const song = (question?.song || "").trim();
  if (!artist && !song) return "";
  const parts = [];
  if (artist) parts.push(`歌手：${artist}`);
  if (song) parts.push(`歌曲：${song}`);
  return parts.join(" ｜ ");
}

export function questionImagePath(question, revealed) {
  return (revealed && question.revealImage) || question.image || "";
}

export function cardParts(question, revealed, isFinal = false) {
  const chunks = (question.text || "").split(/＿{2,}(?:（\d+字）)?/u);
  if (!revealed || chunks.length === 1) return [{ text: question.text || "", answer: false }];
  const answers = isFinal ? question.items || [] : [question.answer || ""];
  return chunks.flatMap((chunk, index) => index < chunks.length - 1
    ? [{ text: chunk, answer: false }, { text: answers[isFinal ? index : 0] || "", answer: true }]
    : [{ text: chunk, answer: false }]);
}
