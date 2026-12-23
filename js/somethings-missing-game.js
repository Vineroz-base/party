import { advanceTime, createInitialState, displaySeconds, applyCommand, applyPlayerCommand, hasChoices } from "./somethings-missing-engine.mjs";
import {
  authReady,
  announceEngineCandidate,
  claimState,
  currentAuthUid,
  readState,
  removeCommand,
  removePlayerCommand,
  serverNow,
  subscribeToCommands,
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
const qrCodes = { A: null, B: null };

function showError(error) {
  console.error("Something's Missing engine error:", error);
  elements.connection.textContent = `Connection / engine error: ${error.message || error}`;
  elements.connection.classList.add("error");
}

function enqueue(task) {
  commandQueue = commandQueue.then(task).catch(showError);
  return commandQueue;
}

function render() {
  if (!currentState) return;
  const now = serverNow();
  const state = currentState;
  elements.roundTitle.textContent = `ROUND ${state.round}`;
  elements.turnLabel.textContent = state.stage === "question" ? `${state.teams[state.activeTeam].name}${state.paused ? " · PAUSED" : ""}` : ({
    ready: "Ready",
    resolved: "Answer locked",
    roundComplete: "Round complete"
  }[state.stage] || "Waiting");
  elements.questionClockLabel.textContent = state.lifeline ? `${state.lifeline.type} LIFELINE` : "QUESTION";
  const questionRemaining = state.paused
    ? (state.lifeline ? state.pauseRemaining?.lifelineMs : state.pauseRemaining?.questionMs)
    : null;
  elements.questionClock.textContent = state.paused
    ? questionRemaining == null ? "—" : displaySeconds(now + questionRemaining, now)
    : state.lifeline
      ? state.lifeline.deadline == null ? "—" : displaySeconds(state.lifeline.deadline, now)
      : displaySeconds(state.questionDeadline, now) || (state.stage === "question" ? "0" : "—");
  elements.questionNumber.textContent = state.currentQuestion
    ? `QUESTION ${state.questionIndex + 1}`
    : state.stage === "roundComplete" ? "ROUND COMPLETE" : "READY";

  for (const teamId of ["A", "B"]) {
    const team = state.teams[teamId];
    const view = elements.teams[teamId];
    view.name.textContent = team.name.toUpperCase();
    view.money.textContent = `$${Math.round(team.money).toLocaleString("en-US")}`;
    view.card.classList.toggle("active", state.stage === "question" && state.activeTeam === teamId);
    const remaining = state.paused && state.activeTeam === teamId
      ? state.pauseRemaining?.mainMs ?? state.mainRemainingMs[teamId]
      : state.mainDeadline != null && state.activeTeam === teamId
        ? state.mainDeadline - now
        : state.mainRemainingMs[teamId];
    view.clock.textContent = displaySeconds(now + remaining, now);
    view.lifelines.textContent = ["S", "I", "M"].filter(key => team.lifelines[key]).join(" · ") || "None";
    const slot = state.playerSlots?.[teamId] || null;
    view.join.classList.toggle("hidden", !!slot);
    if (!slot) {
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

  if (state.currentQuestion) {
    elements.questionImage.src = state.currentQuestion.image;
    elements.questionImage.alt = `Question ${state.currentQuestion.id}`;
    elements.questionImage.classList.remove("hidden");
    elements.emptyQuestion.classList.add("hidden");
    elements.answerReveal.textContent = `ANSWER: ${state.currentQuestion.answer}`;
    elements.answerReveal.classList.toggle("hidden", !state.revealed);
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
  } else {
    elements.questionImage.removeAttribute("src");
    elements.questionImage.classList.add("hidden");
    elements.emptyQuestion.classList.remove("hidden");
    elements.answerReveal.classList.add("hidden");
    elements.choicePanel.replaceChildren();
    elements.choicePanel.classList.add("hidden");
  }

  if (state.lifeline) {
    elements.lifelineClock.textContent = state.lifeline.type === "M"
      ? "Single answer · no timer"
      : state.lifeline.deadline == null
        ? "Awaiting master to start lifeline clock"
        : state.paused
          ? `Lifeline paused: ${displaySeconds(now + (state.pauseRemaining?.lifelineMs || 0), now)}s`
          : `Lifeline: ${displaySeconds(state.lifeline.deadline, now)}s`;
  } else {
    elements.lifelineClock.textContent = "";
  }
  elements.questionStatus.textContent = ({
    ready: "Waiting for the master to start.",
    question: `${state.teams[state.activeTeam].name} is playing.`,
    resolved: state.lastAnswerCorrect ? "Correct — turn passes." : "Question ended — turn passes.",
    roundComplete: state.roundEndReason === "clock"
      ? `Clock expired. Time bonus: $${state.roundBonus.toLocaleString("en-US")}.`
      : "Round ended."
  }[state.stage] || "");
  if (state.lastCommandError) {
    elements.questionStatus.textContent += ` ${state.lastCommandError}`;
  }
}

async function loadQuestions() {
  const response = await fetch("questions/questions.json");
  if (!response.ok) throw new Error(`Could not load question bank (${response.status})`);
  const data = await response.json();
  if (data.schemaVersion !== 1 || !data.rounds) throw new Error("Unsupported question bank format");
  questions = data.rounds;
}

async function processCommand(snapshot) {
  const key = snapshot.key;
  const command = snapshot.val();
  const state = await readState();
  if (!state) throw new Error("Game state is missing");
  if (command.type === "claimEngine") {
    if (command.engineUid !== currentAuthUid()) return;
    if (!state.masterPinHash || state.masterPinHash !== command.pinHash) {
      await writeEngineClaimResult({ key, accepted: false, error: "Master PIN rejected." });
      await removeCommand(key);
      return;
    }
    const result = await claimState(current => {
      if (!current || !current.masterPinHash || current.masterPinHash !== command.pinHash) return;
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
    return;
  }
  if (state.engineUid !== currentAuthUid()) return;
  if (state.lastCommandKey === key) {
    await removeCommand(key);
    return;
  }
  const next = applyCommand(state, command, serverNow(), questions);
  next.lastCommandKey = key;
  next.updatedAt = serverNow();
  await writeState(next);
  currentState = next;
  render();
  await removeCommand(key);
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

async function start() {
  try {
    await authReady;
    await loadQuestions();
    const state = await readState();
    if (!state) await writeState(createInitialState(questions, currentAuthUid()));
    else if (state.engineUid !== currentAuthUid()) await announceEngineCandidate(currentAuthUid());
    subscribeToState(snapshot => {
      currentState = snapshot.val();
      elements.connection.textContent = currentState?.engineUid === currentAuthUid()
        ? "Connected · engine running"
        : "Waiting for master to claim this game screen";
      elements.connection.classList.remove("error");
      render();
    }, showError);
    subscribeCommands();
    subscribePlayerCommands();
    window.setInterval(() => {
      render();
      if (!currentState || currentState.engineUid !== currentAuthUid() || currentState.stage !== "question" || currentState.paused || tickQueued) return;
      const now = serverNow();
      const timeIsUp = (currentState.mainDeadline != null && now >= currentState.mainDeadline)
        || (currentState.lifeline
          ? currentState.lifeline.deadline != null && now >= currentState.lifeline.deadline + 500
          : currentState.questionDeadline != null && now >= currentState.questionDeadline + 500);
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
