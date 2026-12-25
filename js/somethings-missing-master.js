import { authReady, serverNow, submitMasterCommand, subscribeToEngineCandidate, subscribeToEngineClaimResult, subscribeToState } from "./somethings-missing-firebase.mjs";
import { displaySeconds, finalRemaining, hasChoices, refreshCurrentQuestion } from "./somethings-missing-engine.mjs";
import { enableWakeLock } from "./somethings-missing-wake-lock.mjs";

const $ = id => document.getElementById(id);
const pinInput = $("pinInput");
const saveSetup = $("saveSetup");
const masterStatus = $("masterStatus");
const controls = {
  startQuestion: $("startQuestion"),
  correctAnswer: $("correctAnswer"),
  wrongAnswer: $("wrongAnswer"),
  revealAnswer: $("revealAnswer"),
  nextQuestion: $("nextQuestion"),
  undoAnswer: $("undoAnswer"),
  pauseClocks: $("pauseClocks"),
  resumeClocks: $("resumeClocks"),
  endRound: $("endRound"),
  nextRound: $("nextRound")
};
const startLifelineClock = $("startLifelineClock");
let gameState = null;
let currentPinHash = null;
let busy = false;
let pendingCommandKey = null;
let candidateUid = null;
let questionBank = {};

async function hashPin(pin) {
  const bytes = new TextEncoder().encode(pin);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `sha-256:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")}`;
}

function setStatus(text, isError = false) {
  masterStatus.textContent = text;
  masterStatus.classList.toggle("error", isError);
}

function authorized() {
  return !!gameState?.masterPinHash && currentPinHash === gameState.masterPinHash;
}

function updateButtons() {
  const unlocked = authorized() && !busy;
  saveSetup.disabled = busy || !gameState || !pinInput.value || (!!gameState.masterPinHash && !authorized());
  $("newGame").disabled = !unlocked;
  controls.startQuestion.classList.toggle("hidden", gameState?.stage !== "ready");
  controls.nextQuestion.classList.toggle("hidden", gameState?.stage !== "resolved");
  controls.startQuestion.disabled = !unlocked || gameState?.stage !== "ready" || gameState?.round >= 5;
  const canJudge = gameState?.stage === "question" && (gameState.round !== 4 || ["answer", "steal"].includes(gameState.r4?.phase));
  $("startSteal").disabled = !unlocked || gameState?.stage !== "question" || gameState?.paused || gameState?.r4?.phase !== "stealPending";
  controls.correctAnswer.disabled = !unlocked || !canJudge;
  controls.wrongAnswer.disabled = !unlocked || !canJudge;
  controls.revealAnswer.disabled = !unlocked || !gameState?.currentQuestion || gameState.revealed
    || (gameState.round === 4 && gameState.stage === "question") || gameState.round === 5;
  controls.nextQuestion.disabled = !unlocked || gameState?.stage !== "resolved";
  controls.undoAnswer.disabled = !unlocked || !gameState?.lastUndo || gameState?.stage === "question";
  controls.pauseClocks.disabled = !unlocked || gameState?.stage !== "question" || gameState?.paused;
  controls.resumeClocks.disabled = !unlocked || gameState?.stage !== "question" || !gameState?.paused;
  controls.endRound.disabled = !unlocked || gameState?.round >= 4 || !["ready", "question", "resolved"].includes(gameState?.stage);
  controls.nextRound.disabled = !unlocked || gameState?.stage !== "roundComplete" || gameState?.round >= 5;
  $("claimEngine").disabled = !unlocked || !gameState?.masterPinHash || !candidateUid || candidateUid === gameState?.engineUid;
  for (const team of ["A", "B"]) {
    $(`releaseSlot${team}`).disabled = !unlocked || gameState?.stage === "question" || !gameState?.playerSlots?.[team];
  }
  $("addMoney").disabled = !unlocked || gameState?.stage === "question" || !Number($("adjustAmount").value);
  $("subtractMoney").disabled = !unlocked || gameState?.stage === "question" || !Number($("adjustAmount").value);
  document.querySelectorAll("[data-lifeline]").forEach(button => {
    const key = button.dataset.lifeline;
    const team = gameState?.teams?.[gameState.activeTeam];
    button.disabled = !unlocked || gameState?.stage !== "question" || gameState?.paused || !!gameState?.lifeline
      || (gameState.round === 4 && !["answer", "steal"].includes(gameState.r4?.phase))
      || !team?.lifelines?.[key] || !!gameState?.questionLifelineUsed
      || (key === "M" && !hasChoices(gameState?.currentQuestion));
  });
  startLifelineClock.disabled = !unlocked || gameState?.stage !== "question" || gameState?.paused
    || !gameState?.lifeline || !["S", "I"].includes(gameState.lifeline.type)
    || gameState.lifeline.deadline != null;
  $("lifelineSelectionStatus").textContent = gameState?.lifeline
    ? gameState.lifeline.type === "M"
      ? "Multiple Choice selected: no countdown; master judges one answer."
      : gameState.lifeline.deadline == null
        ? `${gameState.lifeline.type} selected: clocks are paused. Start its 30-second clock when ready.`
        : `${gameState.lifeline.type} clock is running.`
    : "";
  $("r4WinnerControls").classList.toggle("hidden", gameState?.stage !== "r4PickWinner");
  $("pickWinnerA").disabled = $("pickWinnerB").disabled = !unlocked || gameState?.stage !== "r4PickWinner";
  $("finalControls").classList.toggle("hidden", gameState?.round !== 5);
  $("startFinal").disabled = !unlocked || gameState?.stage !== "finalReady";
  document.querySelectorAll("[data-final-item]").forEach(button => {
    const index = Number(button.dataset.finalItem);
    button.textContent = gameState?.currentQuestion?.items?.[index] || `Item ${index + 1}`;
    button.disabled = !unlocked || !["finalPreview", "finalCountdown"].includes(gameState?.stage)
      || (gameState?.final?.solved || []).includes(index);
  });
}

function render() {
  if (!gameState) return;
  const teamA = gameState.teams.A;
  const teamB = gameState.teams.B;
  $("roundHeading").textContent = gameState.round === 5 ? "Final" : `Round ${gameState.round}`;
  $("activeTeamLabel").textContent = gameState.teams[gameState.activeTeam].name;
  $("questionSummary").textContent = gameState.currentQuestion
    ? `${gameState.currentQuestion.id}: ${gameState.currentQuestion.answer || (gameState.currentQuestion.items || []).join(", ")}${gameState.paused ? " · CLOCKS PAUSED" : ""}`
    : gameState.stage === "roundComplete" ? `Round ended (${gameState.roundEndReason}).` : "No question running";
  const question = gameState.round <= 4 ? gameState.currentQuestion : null;
  const correctChoice = Number.isInteger(question?.correctChoice) ? question.correctChoice
    : question?.choices?.findIndex(choice => choice.trim().toLocaleLowerCase() === question.answer?.trim().toLocaleLowerCase());
  $("currentChoices").textContent = hasChoices(question)
    ? `Choices: ${question.choices.map((choice, index) => `${String.fromCharCode(65 + index)}. ${choice}${index === correctChoice ? " ✓" : ""}`).join(" · ")}${correctChoice < 0 || correctChoice > 2 ? " · Correct option not specified" : ""}`
    : "";
  const nextIndex = gameState.questionIndex + (gameState.currentQuestion ? 1 : 0);
  const next = gameState.round <= 4 && !["roundComplete", "r4PickWinner"].includes(gameState.stage)
    ? questionBank[String(gameState.round)]?.[nextIndex] : null;
  $("nextAnswer").textContent = next ? `Next: ${next.id} — ${next.answer}` : "";
  const slots = gameState.playerSlots || {};
  const slotA = slots.A ? "claimed" : "empty";
  const slotB = slots.B ? "claimed" : "empty";
  $("teamSummary").textContent = `${teamA.name}: $${teamA.money.toLocaleString("en-US")} · ${teamB.name}: $${teamB.money.toLocaleString("en-US")} · Player slots: A ${slotA}, B ${slotB}`;
  const now = serverNow();
  if (gameState.final) {
    const f = gameState.final;
    const remaining = f.payout ? f.payout.total : f.deadline ? finalRemaining(f, now) : f.jackpot;
    $("finalSummary").textContent = f.payout
      ? `Final payout: $${remaining.toLocaleString("en-US")} (includes $${f.payout.guarantee.toLocaleString("en-US")} guarantee)`
      : `Jackpot: $${remaining.toLocaleString("en-US")} · solved ${(f.solved || []).length}/6`;
  }
  const activeClock = gameState.paused
    ? gameState.pauseRemaining?.mainMs ?? gameState.mainRemainingMs[gameState.activeTeam]
    : gameState.mainDeadline != null
      ? gameState.mainDeadline - now : gameState.mainRemainingMs[gameState.activeTeam];
  const clockA = gameState.activeTeam === "A" && gameState.stage === "question"
    ? activeClock : gameState.mainRemainingMs.A;
  const clockB = gameState.activeTeam === "B" && gameState.stage === "question"
    ? activeClock : gameState.mainRemainingMs.B;
  $("clockSummary").textContent = `Main clocks — ${teamA.name}: ${displaySeconds(
    now + clockA, now
  )}s · ${teamB.name}: ${displaySeconds(
    now + clockB, now
  )}s`;
  if (!gameState.lifeline) {
    $("lifelineSummary").textContent = "No lifeline running";
  } else if (gameState.lifeline.type === "M") {
    $("lifelineSummary").textContent = "M lifeline (no timer)";
  } else if (gameState.paused && gameState.pauseRemaining?.lifelineMs != null) {
    $("lifelineSummary").textContent = `Paused ${gameState.lifeline.type} lifeline (${displaySeconds(now + gameState.pauseRemaining.lifelineMs, now)}s)`;
  } else if (gameState.lifeline.deadline == null) {
    $("lifelineSummary").textContent = `${gameState.lifeline.type} lifeline awaiting start`;
  } else {
    $("lifelineSummary").textContent = `${gameState.lifeline.type} lifeline (${displaySeconds(gameState.lifeline.deadline, now)}s)`;
  }
  if (gameState.masterPinHash && !authorized()) setStatus("PIN required to control the game.", true);
  else if (!gameState.masterPinHash) setStatus("Enter a PIN and save setup to initialize the game.");
  updateButtons();
}

async function send(type, details = {}) {
  if (!authorized() && !(type === "setup" && gameState && !gameState.masterPinHash && currentPinHash)) {
    setStatus("Enter the correct master PIN first.", true);
    return;
  }
  busy = true;
  updateButtons();
  try {
    const r4Attempt = gameState?.round === 4 && ["judgeCorrect", "judgeWrong", "useLifeline", "startLifelineClock", "startSteal"].includes(type)
      ? { questionKey: gameState.r4?.questionKey, r4Phase: gameState.r4?.phase } : {};
    await submitMasterCommand({ type, ...details, ...r4Attempt, gameId: gameState.gameId || "legacy" }, currentPinHash, key => {
      pendingCommandKey = key;
      setStatus("Command queued; waiting for the game engine.");
    });
  } catch (error) {
    console.error("Master command failed:", error);
    setStatus(`Command failed: ${error.message || error}`, true);
  } finally {
    busy = false;
    updateButtons();
  }
}

pinInput.addEventListener("input", async () => {
  currentPinHash = pinInput.value ? await hashPin(pinInput.value) : null;
  if (gameState?.masterPinHash && currentPinHash !== gameState.masterPinHash) {
    setStatus("PIN does not match.", true);
  } else {
    setStatus(gameState?.masterPinHash ? "PIN accepted for this page." : "PIN will be set when setup is saved.");
  }
  updateButtons();
});

saveSetup.addEventListener("click", async () => {
  if (!pinInput.value) {
    setStatus("Enter a master PIN.", true);
    return;
  }
  if (gameState?.masterPinHash && currentPinHash !== gameState.masterPinHash) {
    setStatus("PIN does not match.", true);
    return;
  }
  await send("setup", {
    teamNames: { A: $("teamAInput").value, B: $("teamBInput").value },
    startingTeam: $("startingTeamInput").value
  });
});

for (const [id, type] of [
  ["startQuestion", "startQuestion"],
  ["correctAnswer", "judgeCorrect"],
  ["wrongAnswer", "judgeWrong"],
  ["revealAnswer", "reveal"],
  ["nextQuestion", "nextQuestion"],
  ["undoAnswer", "undo"],
  ["pauseClocks", "pause"],
  ["resumeClocks", "resume"],
  ["endRound", "endRound"],
  ["nextRound", "nextRound"]
]) controls[id].addEventListener("click", () => send(type));

$("adjustAmount").addEventListener("input", updateButtons);
$("addMoney").addEventListener("click", () => send("adjustMoney", {
  team: $("adjustTeam").value,
  amount: Math.abs(Number($("adjustAmount").value))
}));
$("subtractMoney").addEventListener("click", () => send("adjustMoney", {
  team: $("adjustTeam").value,
  amount: -Math.abs(Number($("adjustAmount").value))
}));
$("claimEngine").addEventListener("click", () => send("claimEngine", { engineUid: candidateUid }));
$("newGame").addEventListener("click", () => {
  if (!authorized() || busy) return;
  if (window.confirm("Start a new game? Scores, rounds and lifelines will reset. The PIN and player slots will stay.")) {
    void send("newGame");
  }
});
$("startSteal").addEventListener("click", () => send("startSteal"));
$("releaseSlotA").addEventListener("click", () => send("releasePlayerSlot", { team: "A" }));
$("releaseSlotB").addEventListener("click", () => send("releasePlayerSlot", { team: "B" }));
$("pickWinnerA").addEventListener("click", () => send("pickR4Winner", { team: "A" }));
$("pickWinnerB").addEventListener("click", () => send("pickR4Winner", { team: "B" }));
$("startFinal").addEventListener("click", () => send("startFinal"));
document.querySelectorAll("[data-final-item]").forEach(button => {
  button.addEventListener("click", () => send("solveFinalItem", { index: Number(button.dataset.finalItem) }));
});

document.querySelectorAll("[data-lifeline]").forEach(button => {
  button.addEventListener("click", () => send("useLifeline", { lifeline: button.dataset.lifeline }));
});
startLifelineClock.addEventListener("click", () => send("startLifelineClock"));

async function start() {
  try {
    enableWakeLock();
    const response = await fetch("questions/questions.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not load question bank (${response.status})`);
    questionBank = (await response.json()).rounds;
    await authReady;
    subscribeToEngineCandidate(snapshot => {
      candidateUid = snapshot.val()?.uid || null;
      $("engineCandidateStatus").textContent = candidateUid && candidateUid !== gameState?.engineUid
        ? "A new game screen is waiting for takeover." : "No new game screen waiting.";
      updateButtons();
    }, error => setStatus(`Engine candidate error: ${error.message}`, true));
    subscribeToEngineClaimResult(snapshot => {
      const result = snapshot.val();
      if (!result || result.key !== pendingCommandKey) return;
      setStatus(result.accepted ? "New game screen claimed." : result.error || "Engine claim rejected.", !result.accepted);
      pendingCommandKey = null;
    }, error => setStatus(`Engine claim error: ${error.message}`, true));
    subscribeToState(snapshot => {
      gameState = refreshCurrentQuestion(snapshot.val(), questionBank);
      if (!gameState) {
        setStatus("Waiting for the game screen to initialize state.");
        return;
      }
      $("connectionStatus").textContent = "Connected";
      render();
      if (pendingCommandKey && gameState?.lastCommandKey === pendingCommandKey) {
        setStatus(gameState.lastCommandAccepted
          ? "Command applied by the game engine."
          : gameState.lastCommandError || "Command rejected by the game engine.", !gameState.lastCommandAccepted);
        pendingCommandKey = null;
      }
    }, error => {
      console.error("Master state subscription failed:", error);
      $("connectionStatus").textContent = `Connection error: ${error.message}`;
    });
    window.setInterval(render, 250);
  } catch (error) {
    console.error("Master sign-in failed:", error);
    $("connectionStatus").textContent = `Sign-in failed: ${error.message || error}`;
    setStatus("Firebase sign-in failed. Check the connection and try again.", true);
  }
}

start();
