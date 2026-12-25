import { advanceTime, createInitialState, displaySeconds, applyBuzz, applyCommand, applyPlayerCommand, commandMatchesGame, finalRemaining, hasChoices, refreshCurrentQuestion } from "./somethings-missing-engine.mjs";
import { cardParts, finalOverlays, imagePathsForRound, questionHints, questionImagePath, questionJudgement, revealAllowed } from "./somethings-missing-content.mjs";
import { displayError, formatJackpotCountdown, formatPoints, lifelineLabel } from "./somethings-missing-i18n.mjs";
import { THEME_CYCLE_MS, themeIntroActive, themePresentation } from "./somethings-missing-themes.mjs";
import {
  authReady,
  announceEngineCandidate,
  claimState,
  currentAuthUid,
  readState,
  readBuzz,
  removeCommand,
  removePlayerCommand,
  serverNow,
  subscribeToCommands,
  subscribeToBuzz,
  subscribeToPlayerCommands,
  subscribeToState,
  writeState,
  writeEngineClaimResult
} from "./somethings-missing-firebase.mjs";

const $ = id => document.getElementById(id);
const elements = {
  connection: $("connectionStatus"),
  roundTitle: $("roundTitle"),
  turnLabel: $("turnLabel"),
  questionClockLabel: $("questionClockLabel"),
  questionClock: $("questionClock"),
  questionNumber: $("questionNumber"),
  questionImage: $("questionImage"),
  finalOverlays: $("finalOverlays"),
  questionText: $("questionText"),
  questionHints: $("questionHints"),
  emptyQuestion: $("emptyQuestion"),
  answerReveal: $("answerReveal"),
  choicePanel: $("choicePanel"),
  questionStatus: $("questionStatus"),
  lifelineClock: $("lifelineClock"),
  teams: {
    A: { card: $("teamA"), name: $("teamAName"), money: $("teamAMoney"), clock: $("teamAClock"), lifelines: $("teamALifelines"), join: $("teamAJoin"), qr: $("teamAQr") },
    B: { card: $("teamB"), name: $("teamBName"), money: $("teamBMoney"), clock: $("teamBClock"), lifelines: $("teamBLifelines"), join: $("teamBJoin"), qr: $("teamBQr") }
  }
};

let questions = {};
let currentState = null;
let commandQueue = Promise.resolve();
let tickQueued = false;
let unsubscribeCommands = null;
let unsubscribePlayerCommands = null;
let unsubscribeBuzz = null;
const qrCodes = { A: null, B: null };
let preloadedRound = null;
let preloadedImages = [];
let overlayQuestionKey = null;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function renderTheme(state, now) {
  const presentation = themePresentation(state, now, reducedMotion.matches);
  const theme = presentation?.label;
  const emptyText = theme || "下一題將在這裏顯示";
  if (elements.emptyQuestion.textContent !== emptyText) elements.emptyQuestion.textContent = emptyText;
  elements.emptyQuestion.classList.toggle("round-theme", !!theme);
  elements.emptyQuestion.classList.toggle("theme-spinning", !!presentation?.spinning);
  elements.emptyQuestion.setAttribute("aria-live", presentation?.spinning ? "off" : "polite");
}

function positionOverlays() {
  const image = elements.questionImage;
  const frame = image.parentElement;
  if (!image.naturalWidth || !image.naturalHeight || image.classList.contains("hidden")) {
    elements.finalOverlays.style.display = "none";
    return;
  }
  const scale = Math.min(frame.clientWidth / image.naturalWidth, frame.clientHeight / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  Object.assign(elements.finalOverlays.style, {
    display: "", width: `${width}px`, height: `${height}px`,
    left: `${(frame.clientWidth - width) / 2}px`, top: `${(frame.clientHeight - height) / 2}px`
  });
}

function renderFinalOverlays(state) {
  const question = state.currentQuestion;
  const key = state.round === 5 && state.stage !== "finalReady" && question
    ? `${state.gameId || "legacy"}:${question.id}` : null;
  if (key !== overlayQuestionKey) {
    elements.finalOverlays.replaceChildren();
    overlayQuestionKey = key;
  }
  const wanted = key ? finalOverlays(question, state.final, state.stage) : [];
  const indices = new Set(wanted.map(item => String(item.index)));
  for (const child of [...elements.finalOverlays.children]) {
    if (!indices.has(child.dataset.index)) child.remove();
  }
  for (const { index, src } of wanted) {
    const existing = elements.finalOverlays.querySelector(`[data-index="${index}"]`);
    if (existing && existing.getAttribute("src") === src) continue;
    if (existing) existing.remove();
    const image = document.createElement("img");
    image.alt = "";
    image.dataset.index = String(index);
    image.src = src;
    elements.finalOverlays.append(image);
  }
  positionOverlays();
}

elements.questionImage.addEventListener("load", positionOverlays);
new ResizeObserver(positionOverlays).observe(elements.questionImage.parentElement);

function preloadImages(round) {
  if (round === preloadedRound) return;
  preloadedRound = round;
  preloadedImages = imagePathsForRound(questions, round).map(src => { const image = new Image(); image.src = src; return image; });
}

function fitCard(card, maxSize = 256) {
  const frame = card.parentElement;
  let low = 1;
  let high = Math.min(Math.floor(maxSize), frame.clientHeight);
  while (low < high) {
    const size = Math.ceil((low + high) / 2);
    card.style.fontSize = `${size}px`;
    if (card.scrollHeight <= frame.clientHeight && card.scrollWidth <= frame.clientWidth) low = size;
    else high = size - 1;
  }
  card.style.fontSize = `${low}px`;
}

function showError(error) {
  console.error("Something's Missing engine error:", error);
  elements.connection.textContent = `連線或遊戲引擎錯誤：${displayError(error)}`;
  elements.connection.classList.add("error");
}

function enqueue(task) {
  commandQueue = commandQueue.then(task).catch(showError);
  return commandQueue;
}

function render() {
  if (!currentState) return;
  const now = serverNow();
  const state = refreshCurrentQuestion(currentState, questions);
  const isFinal = state.round === 5;
  const answerRow = $("answerRow");
  answerRow.classList.toggle("reserved", !isFinal);
  if (!isFinal) answerRow.classList.remove("hidden");
  const timerVisible = state.stage === "question" && (state.round !== 4 || ["answer", "steal"].includes(state.r4?.phase))
    || ["finalPreview", "finalCountdown"].includes(state.stage);
  const timer = $("questionTimer");
  const playingTeam = isFinal ? state.final?.team || state.activeTeam : state.activeTeam;
  const timerHost = $(`team${playingTeam}TimerSlot`);
  if (timer.parentElement !== timerHost) timerHost.append(timer);
  const countdownRunning = state.stage === "question" && !state.paused
    && (state.lifeline ? state.lifeline.deadline != null : state.questionDeadline != null);
  $("questionTimer").classList.toggle("hidden", !timerVisible);
  $("questionTimer").classList.toggle("active", timerVisible);
  $("r4ScorePanel").classList.toggle("hidden", state.round !== 4);
  $("finalReserve").classList.toggle("hidden", !isFinal);
  elements.questionNumber.classList.toggle("final-jackpot", isFinal);
  elements.roundTitle.textContent = isFinal ? "終極回合" : `第 ${state.round} 回合`;
  elements.turnLabel.textContent = state.stage === "question" ? state.round === 4 && state.r4?.phase === "armed"
    ? "搶答已開始" : state.round === 4 && state.r4?.phase === "stealPending"
      ? "等候主持人開始搶答" : `${state.teams[state.activeTeam].name}${state.paused ? " · 已暫停" : ""}` : ({
    ready: "準備就緒",
    resolved: "作答已結束",
    roundComplete: state.r4?.winner ? `${state.teams[state.r4.winner].name}贏得第四回合` : "回合完成",
    r4PickWinner: "由主持人選出勝方",
    finalReady: "準備進入終極回合",
    finalPreview: "預覽",
    finalCountdown: "終極回合",
    finalComplete: "終極回合完成"
  }[state.stage] || "等候中");
  elements.questionClockLabel.textContent = isFinal
    ? state.stage === "finalPreview" ? "預覽" : "終極回合"
    : state.lifeline ? `${lifelineLabel(state.lifeline.type)} 求助錦囊` : state.round === 4 ? "作答" : "題目";
  const questionRemaining = state.paused
    ? (state.lifeline ? state.pauseRemaining?.lifelineMs : state.pauseRemaining?.questionMs)
    : null;
  elements.questionClock.textContent = isFinal
    ? state.stage === "finalPreview" ? displaySeconds(state.final.previewDeadline, now)
      : state.stage === "finalCountdown" ? displaySeconds(state.final.deadline, now) : "—"
    : state.paused
    ? questionRemaining == null ? "—" : displaySeconds(now + questionRemaining, now)
    : state.lifeline
      ? state.lifeline.deadline == null ? "—" : displaySeconds(state.lifeline.deadline, now)
      : displaySeconds(state.questionDeadline, now) || (state.stage === "question" ? "0" : "—");
  elements.questionNumber.textContent = isFinal ? (state.final?.payout
    ? `獎分 ${formatPoints(state.final.payout.total)} 分`
    : `獎池 ${formatJackpotCountdown(state.final?.deadline ? finalRemaining(state.final, now) : state.final?.jackpot || 0)} 分`) : state.currentQuestion
    ? `第 ${state.questionIndex + 1} 題`
    : state.stage === "roundComplete" ? "回合完成" : "準備就緒";

  for (const teamId of ["A", "B"]) {
    const team = state.teams[teamId];
    const view = elements.teams[teamId];
    view.name.textContent = team.name;
    view.money.textContent = `${formatPoints(team.money)} 分`;
    const r4Waiting = state.round === 4 && state.stage === "question"
      && ["armed", "stealPending"].includes(state.r4?.phase);
    const r4Playing = state.round === 4 && state.stage === "question"
      && ["answer", "steal"].includes(state.r4?.phase);
    const teamPlaying = isFinal ? timerVisible
      : state.stage === "question" && (state.round !== 4 || r4Playing);
    view.card.classList.toggle("active", teamPlaying && playingTeam === teamId);
    view.card.classList.toggle("dimmed", r4Waiting || (r4Playing || countdownRunning) && playingTeam !== teamId);
    const remaining = state.paused && state.activeTeam === teamId
      ? state.pauseRemaining?.mainMs ?? state.mainRemainingMs[teamId]
      : state.mainDeadline != null && state.activeTeam === teamId
        ? state.mainDeadline - now
        : state.mainRemainingMs[teamId];
    view.clock.textContent = displaySeconds(now + remaining, now);
    for (const card of view.lifelines.querySelectorAll("[data-lifeline]")) {
      const used = !team.lifelines[card.dataset.lifeline];
      card.classList.toggle("used", used);
      card.setAttribute("aria-disabled", String(used));
      card.setAttribute("aria-label", `${lifelineLabel(card.dataset.lifeline)}${used ? "（已使用）" : "（可用）"}`);
    }
    $(`team${teamId}Score`).textContent = state.round >= 4 ? String(team.points || 0) : "—";
    $(`team${teamId}ScoreName`).textContent = team.name;
    const slot = state.playerSlots?.[teamId] || null;
    view.join.classList.toggle("hidden", !!slot || isFinal);
    if (!slot && !isFinal) {
      const epoch = state.playerSlotEpoch?.[teamId] || 0;
      const joinUrl = new URL("player-somethings-missing.html", window.location.href);
      joinUrl.searchParams.set("team", teamId);
      joinUrl.searchParams.set("epoch", String(epoch));
      if (!qrCodes[teamId]) {
        qrCodes[teamId] = new window.QRious({ element: view.qr, size: 180, level: "M" });
      }
      qrCodes[teamId].value = joinUrl.toString();
    }
  }

  if (state.currentQuestion && !(isFinal && state.stage === "finalReady")) {
    const question = state.currentQuestion;
    const revealed = revealAllowed(state);
    const hints = questionHints(question, state.round);
    elements.questionHints.textContent = hints;
    elements.questionHints.classList.toggle("hidden", !hints);
    const textCard = question.type === "text";
    const imageSrc = isFinal && question.itemRevealImages
      ? question.image || "" : questionImagePath(question, revealed);
    if (imageSrc) elements.questionImage.src = imageSrc;
    else elements.questionImage.removeAttribute("src");
    elements.questionImage.alt = `題目 ${state.currentQuestion.id}`;
    elements.questionImage.classList.toggle("hidden", !imageSrc);
    elements.questionText.classList.toggle("hidden", !textCard);
    if (textCard) {
      const parts = cardParts(question, revealed, isFinal);
      const frame = elements.questionText.parentElement;
      let maxTextSize = timerVisible && state.round !== 4
        ? parseFloat(window.getComputedStyle($("questionClock")).fontSize) * 0.85 : 256;
      const hintMaxSize = Math.min(72, Math.max(28, window.innerWidth * 0.035));
      if (hints) maxTextSize = Math.min(maxTextSize, hintMaxSize / 0.8);
      const fitKey = JSON.stringify([parts, frame.clientWidth, frame.clientHeight, maxTextSize]);
      if (elements.questionText.dataset.fitKey !== fitKey) {
        elements.questionText.replaceChildren(...parts.map(part => {
          const node = document.createElement(part.answer ? "mark" : "span");
          node.textContent = part.text;
          return node;
        }));
        fitCard(elements.questionText, maxTextSize);
        elements.questionText.dataset.fitKey = fitKey;
      }
      if (hints) {
        const lyricSize = parseFloat(elements.questionText.style.fontSize);
        elements.questionHints.style.fontSize = `${Math.min(hintMaxSize, lyricSize * 0.8, frame.clientWidth / Math.max(1, [...hints].length) * 1.8)}px`;
      }
    }
    elements.emptyQuestion.classList.add("hidden");
    const answer = isFinal ? (question.items || []).join(" · ") : question.answer || "";
    elements.answerReveal.textContent = revealed ? `答案：${answer}` : "";
    elements.answerReveal.classList.toggle("hidden", !revealed || state.round === 3);
    elements.choicePanel.replaceChildren();
    if (state.lifeline?.type === "M" && hasChoices(state.currentQuestion)) {
      state.currentQuestion.choices.forEach((choice, index) => {
        const option = document.createElement("span");
        option.textContent = `${String.fromCharCode(65 + index)}. ${choice}`;
        elements.choicePanel.append(option);
      });
      elements.choicePanel.classList.remove("hidden");
    } else {
      elements.choicePanel.classList.add("hidden");
    }
    renderFinalOverlays(state);
  } else {
    elements.questionImage.removeAttribute("src");
    elements.questionImage.classList.add("hidden");
    elements.finalOverlays.replaceChildren();
    elements.finalOverlays.style.display = "none";
    overlayQuestionKey = null;
    elements.questionText.classList.add("hidden");
    elements.questionText.replaceChildren();
    delete elements.questionText.dataset.fitKey;
    elements.questionHints.textContent = "";
    elements.questionHints.classList.add("hidden");
    renderTheme(state, now);
    elements.emptyQuestion.classList.remove("hidden");
    elements.answerReveal.classList.add("hidden");
    elements.choicePanel.replaceChildren();
    elements.choicePanel.classList.add("hidden");
  }
  const judgement = questionJudgement(state);
  $("questionJudgement").textContent = judgement === "correct" ? "✅" : judgement === "wrong" ? "❌" : "";
  $("questionJudgement").setAttribute("aria-label", judgement === "correct" ? "答對" : "答錯或時間到");
  $("questionJudgement").classList.toggle("hidden", !judgement);
  answerRow.classList.toggle("hidden", isFinal && !judgement && elements.answerReveal.classList.contains("hidden"));

  if (state.lifeline) {
    elements.lifelineClock.textContent = state.lifeline.type === "M"
      ? "只可作答一次 · 不設計時"
      : state.lifeline.deadline == null
        ? "等候主持人開始錦囊計時"
        : state.paused
          ? `錦囊計時已暫停：${displaySeconds(now + (state.pauseRemaining?.lifelineMs || 0), now)} 秒`
          : `錦囊計時：${displaySeconds(state.lifeline.deadline, now)} 秒`;
  } else {
    elements.lifelineClock.textContent = "";
  }
  elements.questionStatus.textContent = ({
    ready: "等候主持人開始。",
    question: `${state.teams[state.activeTeam].name}正在作答。`,
    resolved: state.lastAnswerCorrect ? "答對了，輪到另一隊。" : "題目結束，輪到另一隊。",
    roundComplete: state.roundEndReason === "clock"
      ? `時間到。時間獎分：${formatPoints(state.roundBonus)} 分。`
      : "回合已結束。"
  }[state.stage] || "");
  if (state.round === 4 && state.stage === "question") {
    elements.questionStatus.textContent = state.r4?.phase === "armed" ? "先按搶答的隊伍作答。"
      : state.r4?.phase === "stealPending" ? `等候主持人讓${state.teams[state.activeTeam].name}搶答。`
      : state.r4?.phase === "steal" ? `由${state.teams[state.activeTeam].name}搶答。`
        : `${state.teams[state.activeTeam].name}率先搶答。`;
  } else if (isFinal) {
    elements.questionStatus.textContent = state.final?.payout
      ? `終極回合獎分 ${formatPoints(state.final.payout.total)} 分，包括保證獎分 ${formatPoints(state.final.payout.guarantee)} 分。`
      : "找出全部六個缺少的項目。";
  }
  if (themePresentation(state, now)?.spinning) elements.questionStatus.textContent = "正在抽選回合主題…";
  $("finalLabel").textContent = isFinal ? "終極回合項目" : "終極回合項目 · 預留";
  document.querySelectorAll("#finalSlots span").forEach((item, index) => {
    const solved = isFinal && (state.final?.solved || []).includes(index);
    item.classList.toggle("solved", solved);
    item.textContent = solved ? state.currentQuestion?.items?.[index] || `${index + 1} ✓` : String(index + 1);
  });
  if (state.lastCommandError) {
    elements.questionStatus.textContent += ` ${displayError(state.lastCommandError)}`;
  }
}

async function loadQuestions() {
  const response = await fetch("questions/questions.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load question bank (${response.status})`);
  const data = await response.json();
  if (data.schemaVersion !== 1 || !data.rounds) throw new Error("Unsupported question bank format");
  questions = { ...data.rounds, final: data.final };
}

async function processCommand(snapshot) {
  const key = snapshot.key;
  const command = snapshot.val();
  let state = await readState();
  if (!state) throw new Error("Game state is missing");
  if (command.type === "claimEngine") {
    if (command.engineUid !== currentAuthUid()) return;
    if (!commandMatchesGame(state, command)) {
      await writeEngineClaimResult({ key, accepted: false, error: "Command belongs to a previous game." });
      await removeCommand(key);
      return;
    }
    if (!state.masterPinHash || state.masterPinHash !== command.pinHash) {
      await writeEngineClaimResult({ key, accepted: false, error: "Master PIN rejected." });
      await removeCommand(key);
      return;
    }
    const result = await claimState(current => {
      if (!current || !commandMatchesGame(current, command) || !current.masterPinHash || current.masterPinHash !== command.pinHash) return;
      const next = applyCommand(current, command, serverNow(), questions);
      next.lastCommandKey = key;
      next.updatedAt = serverNow();
      return next;
    });
    if (!result.committed) throw new Error("Engine claim failed; state or PIN changed.");
    await writeEngineClaimResult({ key, accepted: true });
    await removeCommand(key);
    currentState = result.snapshot.val();
    render();
    subscribeCommands();
    subscribePlayerCommands();
    subscribeBuzz();
    window.setInterval(() => {
      const now = serverNow();
      if (themeIntroActive(currentState, now)) renderTheme(currentState, now);
    }, THEME_CYCLE_MS);
    return;
  }
  if (state.engineUid !== currentAuthUid()) return;
  if (state.lastCommandKey === key) {
    await removeCommand(key);
    return;
  }
  if (state.round === 4 && state.r4?.phase === "armed") {
    const buzz = await readBuzz(state.r4.questionKey);
    if (buzz) state = applyBuzz(state, buzz, Math.max(serverNow(), buzz.buzzedAt));
  }
  const next = applyCommand(state, { ...command, commandId: key, ...(["startQuestion", "nextQuestion"].includes(command.type) ? { questionKey: key } : {}) }, serverNow(), questions);
  next.lastCommandKey = key;
  next.updatedAt = serverNow();
  await writeState(next);
  currentState = next;
  render();
  await removeCommand(key);
  if (next.round === 4 && next.r4?.phase === "armed") {
    const buzz = await readBuzz(next.r4.questionKey);
    if (buzz) await processBuzz(buzz);
  }
}

async function processBuzz(buzz) {
  const state = await readState();
  if (!state || state.engineUid !== currentAuthUid()) return;
  const next = applyBuzz(state, buzz, Math.max(serverNow(), buzz.buzzedAt));
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  next.updatedAt = serverNow();
  await writeState(next);
  currentState = next;
  render();
}

async function processPlayerCommand(uid, snapshot) {
  const key = snapshot.key;
  const command = snapshot.val();
  const state = await readState();
  if (!state) throw new Error("Game state is missing");
  if (state.engineUid !== currentAuthUid()) return;
  if (state.lastPlayerCommand?.uid === uid && state.lastPlayerCommand?.commandId === key) {
    await removePlayerCommand(uid, key);
    return;
  }
  const validOwner = command?.uid === uid;
  const next = applyPlayerCommand(state, {
    ...(command || {}),
    uid: validOwner ? command.uid : uid,
    tokenHash: validOwner ? command.tokenHash : "",
    commandId: key
  }, serverNow(), questions);
  await writeState(next);
  currentState = next;
  render();
  await removePlayerCommand(uid, key);
}

function subscribeCommands() {
  if (unsubscribeCommands) unsubscribeCommands();
  unsubscribeCommands = subscribeToCommands(snapshot => {
    enqueue(() => processCommand(snapshot));
  }, showError);
}

function subscribePlayerCommands() {
  if (unsubscribePlayerCommands) unsubscribePlayerCommands();
  unsubscribePlayerCommands = subscribeToPlayerCommands((uid, snapshot) => {
    enqueue(() => processPlayerCommand(uid, snapshot));
  }, showError);
}

function subscribeBuzz() {
  if (unsubscribeBuzz) unsubscribeBuzz();
  unsubscribeBuzz = subscribeToBuzz(snapshot => {
    enqueue(() => processBuzz(snapshot.val()));
  }, showError);
}

async function start() {
  try {
    await authReady;
    await loadQuestions();
    const state = await readState();
    if (!state) await writeState(createInitialState(questions, currentAuthUid()));
    else if (state.engineUid !== currentAuthUid()) await announceEngineCandidate(currentAuthUid());
    subscribeToState(snapshot => {
      currentState = snapshot.val();
      if (currentState) preloadImages(currentState.round);
      elements.connection.textContent = currentState?.engineUid === currentAuthUid()
        ? "已連線 · 遊戲引擎運作中"
        : "等候主持人接管此遊戲畫面";
      elements.connection.classList.remove("error");
      render();
    }, showError);
    subscribeCommands();
    subscribePlayerCommands();
    subscribeBuzz();
    window.setInterval(() => {
      render();
      if (!currentState || currentState.engineUid !== currentAuthUid() || currentState.paused || tickQueued) return;
      const now = serverNow();
      const timeIsUp = (currentState.stage === "finalPreview" && now >= currentState.final.previewDeadline)
        || (currentState.stage === "finalCountdown" && now >= currentState.final.deadline)
        || (currentState.stage === "question" && ((currentState.mainDeadline != null && now >= currentState.mainDeadline)
        || (currentState.lifeline
          ? currentState.lifeline.deadline != null && now >= currentState.lifeline.deadline + 500
          : currentState.questionDeadline != null && now >= currentState.questionDeadline + 500)));
      if (!timeIsUp) return;
      tickQueued = true;
      enqueue(async () => {
        const latest = await readState();
        if (!latest) return;
        const next = advanceTime(latest, serverNow());
        if (JSON.stringify(next) !== JSON.stringify(latest)) {
          next.updatedAt = serverNow();
          await writeState(next);
          currentState = next;
          render();
        }
      }).finally(() => { tickQueued = false; });
    }, 100);
  } catch (error) {
    showError(error);
  }
}

start();
