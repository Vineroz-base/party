export function imagePathsForRound(questions, round) {
  const items = [...(questions[String(round)] || []), questions.final].filter(Boolean);
  return [...new Set(items.flatMap(item => [item.image, item.revealImage]).filter(Boolean))];
}

export function revealAllowed(state) {
  return !!state.revealed && !(state.round === 4 && state.stage === "question");
}

export function questionImagePath(question, revealed) {
  return (revealed && question.revealImage) || question.image || "";
}

export function cardParts(question, revealed, isFinal = false) {
  const chunks = (question.text || "").split("＿＿");
  if (!revealed || chunks.length === 1) return [{ text: question.text || "", answer: false }];
  const answers = isFinal ? question.items || [] : [question.answer || ""];
  return chunks.flatMap((chunk, index) => index < chunks.length - 1
    ? [{ text: chunk, answer: false }, { text: answers[isFinal ? index : 0] || "", answer: true }]
    : [{ text: chunk, answer: false }]);
}
