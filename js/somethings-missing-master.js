import { authReady, serverNow, submitMasterCommand, subscribeToEngineCandidate, subscribeToEngineClaimResult, subscribeToState } from "./somethings-missing-firebase.mjs";
import { canStartRound1, displaySeconds, finalRemaining, hasChoices, questionAt, refreshCurrentQuestion } from "./somethings-missing-engine.mjs";
import { enableWakeLock } from "./somethings-missing-wake-lock.mjs";
import { displayError, lifelineLabel, roundEndReason } from "./somethings-missing-i18n.mjs";
import { themeIntroActive } from "./somethings-missing-themes.mjs";

const $ = id => document.getElementById(id);
const pinInput = $("pinInput");
const saveSetup = $("saveSetup");
const masterStatus = $("masterStatus");
const controls = {
  startRound: $("startRound"),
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
  const introActive = themeIntroActive(gameState, serverNow());
  const firstRoundWaiting = canStartRound1(gameState);
  controls.startRound.classList.toggle("hidden", !firstRoundWaiting);
  controls.startRound.disabled = !unlocked || !firstRoundWaiting;
  controls.startQuestion.disabled = !unlocked || gameState?.stage !== "ready" || gameState?.round >= 5 || introActive || firstRoundWaiting;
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
      ? "已選擇 M - MC：不設倒數，由主持人判斷一次作答。"
      : gameState.lifeline.deadline == null
        ? `已選擇 ${lifelineLabel(gameState.lifeline.type)}：計時已暫停。準備好後請開始 30 秒錦囊計時。`
        : `${lifelineLabel(gameState.lifeline.type)} 計時中。`
    : "";
  $("r4WinnerControls").classList.toggle("hidden", gameState?.stage !== "r4PickWinner");
  $("pickWinnerA").disabled = $("pickWinnerB").disabled = !unlocked || gameState?.stage !== "r4PickWinner";
  $("finalControls").classList.toggle("hidden", gameState?.round !== 5);
  $("startFinal").disabled = !unlocked || gameState?.stage !== "finalReady" || introActive;
  document.querySelectorAll("[data-final-item]").forEach(button => {
    const index = Number(button.dataset.finalItem);
    button.textContent = gameState?.currentQuestion?.items?.[index] || `項目 ${index + 1}`;
    button.disabled = !unlocked || !["finalPreview", "finalCountdown"].includes(gameState?.stage)
      || (gameState?.final?.solved || []).includes(index);
  });
}

function render() {
  if (!gameState) return;
  const teamA = gameState.teams.A;
  const teamB = gameState.teams.B;
  $("roundHeading").textContent = gameState.round === 5 ? "終極回合" : `第 ${gameState.round} 回合`;
  $("activeTeamLabel").textContent = gameState.teams[gameState.activeTeam].name;
  $("questionSummary").textContent = gameState.currentQuestion
    ? `${gameState.currentQuestion.id}: ${gameState.currentQuestion.answer || (gameState.currentQuestion.items || []).join(", ")}${gameState.paused ? " · 計時已暫停" : ""}`
    : gameState.stage === "roundComplete" ? `回合已結束（${roundEndReason(gameState.roundEndReason)}）。` : "目前沒有進行中的題目";
  const question = gameState.round <= 4 ? gameState.currentQuestion : null;
  const correctChoice = Number.isInteger(question?.correctChoice) ? question.correctChoice
    : question?.choices?.findIndex(choice => choice.trim().toLocaleLowerCase() === question.answer?.trim().toLocaleLowerCase());
  $("currentChoices").textContent = hasChoices(question)
    ? `選項：${question.choices.map((choice, index) => `${String.fromCharCode(65 + index)}. ${choice}${index === correctChoice ? " ✓" : ""}`).join(" · ")}${correctChoice < 0 || correctChoice > 2 ? " · 未指定正確選項" : ""}`
    : "";
  const nextIndex = gameState.questionIndex + (gameState.currentQuestion ? 1 : 0);
  const next = gameState.round <= 4 && !["roundComplete", "r4PickWinner"].includes(gameState.stage)
    ? questionAt(gameState, questionBank, nextIndex) : null;
  $("nextAnswer").textContent = next ? `下一題：${next.id} — ${next.answer}` : "";
  const slots = gameState.playerSlots || {};
  const slotA = slots.A ? "已佔用" : "空置";
  const slotB = slots.B ? "已佔用" : "空置";
  $("teamSummary").textContent = `${teamA.name}: $${teamA.money.toLocaleString("en-US")} · ${teamB.name}: $${teamB.money.toLocaleString("en-US")} · 玩家位置：A 隊${slotA}，B 隊${slotB}`;
  const now = serverNow();
  if (gameState.final) {
    const f = gameState.final;
    const remaining = f.payout ? f.payout.total : f.deadline ? finalRemaining(f, now) : f.jackpot;
    $("finalSummary").textContent = f.payout
      ? `終極回合獎金：$${remaining.toLocaleString("en-US")}（包括保證獎金 $${f.payout.guarantee.toLocaleString("en-US")}）`
      : `獎池：$${remaining.toLocaleString("en-US")} · 已解答 ${(f.solved || []).length}/6`;
  }
  const activeClock = gameState.paused
    ? gameState.pauseRemaining?.mainMs ?? gameState.mainRemainingMs[gameState.activeTeam]
    : gameState.mainDeadline != null
      ? gameState.mainDeadline - now : gameState.mainRemainingMs[gameState.activeTeam];
  const clockA = gameState.activeTeam === "A" && gameState.stage === "question"
    ? activeClock : gameState.mainRemainingMs.A;
  const clockB = gameState.activeTeam === "B" && gameState.stage === "question"
    ? activeClock : gameState.mainRemainingMs.B;
  $("clockSummary").textContent = `主計時 — ${teamA.name}: ${displaySeconds(
    now + clockA, now
  )} 秒 · ${teamB.name}: ${displaySeconds(
    now + clockB, now
  )} 秒`;
  if (!gameState.lifeline) {
    $("lifelineSummary").textContent = "沒有使用中的求助錦囊";
  } else if (gameState.lifeline.type === "M") {
    $("lifelineSummary").textContent = "M - MC（不設計時）";
  } else if (gameState.paused && gameState.pauseRemaining?.lifelineMs != null) {
    $("lifelineSummary").textContent = `${lifelineLabel(gameState.lifeline.type)} 已暫停（${displaySeconds(now + gameState.pauseRemaining.lifelineMs, now)} 秒）`;
  } else if (gameState.lifeline.deadline == null) {
    $("lifelineSummary").textContent = `${lifelineLabel(gameState.lifeline.type)} 等候開始計時`;
  } else {
    $("lifelineSummary").textContent = `${lifelineLabel(gameState.lifeline.type)}（${displaySeconds(gameState.lifeline.deadline, now)} 秒）`;
  }
  if (gameState.masterPinHash && !authorized()) setStatus("須輸入密碼才能控制遊戲。", true);
  else if (!gameState.masterPinHash) setStatus("請輸入密碼並儲存設定，以初始化遊戲。");
  updateButtons();
}

async function send(type, details = {}) {
  if (!authorized() && !(type === "setup" && gameState && !gameState.masterPinHash && currentPinHash)) {
    setStatus("請先輸入正確的主持人密碼。", true);
    return;
  }
  busy = true;
  updateButtons();
  try {
    const r4Attempt = gameState?.round === 4 && ["judgeCorrect", "judgeWrong", "useLifeline", "startLifelineClock", "startSteal"].includes(type)
      ? { questionKey: gameState.r4?.questionKey, r4Phase: gameState.r4?.phase } : {};
    await submitMasterCommand({ type, ...details, ...r4Attempt, gameId: gameState.gameId || "legacy" }, currentPinHash, key => {
      pendingCommandKey = key;
      setStatus("指令已排隊，等候遊戲引擎處理。");
    });
  } catch (error) {
    console.error("Master command failed:", error);
    setStatus(`指令執行失敗：${displayError(error)}`, true);
  } finally {
    busy = false;
    updateButtons();
  }
}

pinInput.addEventListener("input", async () => {
  currentPinHash = pinInput.value ? await hashPin(pinInput.value) : null;
  if (gameState?.masterPinHash && currentPinHash !== gameState.masterPinHash) {
    setStatus("密碼不正確。", true);
  } else {
    setStatus(gameState?.masterPinHash ? "此頁面已驗證密碼。" : "儲存設定時將設定密碼。");
  }
  updateButtons();
});

saveSetup.addEventListener("click", async () => {
  if (!pinInput.value) {
    setStatus("請輸入主持人密碼。", true);
    return;
  }
  if (gameState?.masterPinHash && currentPinHash !== gameState.masterPinHash) {
    setStatus("密碼不正確。", true);
    return;
  }
  await send("setup", {
    teamNames: { A: $("teamAInput").value, B: $("teamBInput").value },
    startingTeam: $("startingTeamInput").value
  });
});

for (const [id, type] of [
  ["startRound", "startRound"],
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
  if (window.confirm("開始新遊戲？分數、回合及求助錦囊將會重設，密碼及玩家位置則會保留。")) {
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
        ? "有新遊戲畫面等候接管。" : "沒有等候接管的新遊戲畫面。";
      updateButtons();
    }, error => setStatus(`遊戲畫面接管錯誤：${displayError(error)}`, true));
    subscribeToEngineClaimResult(snapshot => {
      const result = snapshot.val();
      if (!result || result.key !== pendingCommandKey) return;
      setStatus(result.accepted ? "已接管新遊戲畫面。" : result.error ? displayError(result.error) : "接管遊戲畫面的請求被拒絕。", !result.accepted);
      pendingCommandKey = null;
    }, error => setStatus(`接管遊戲畫面失敗：${displayError(error)}`, true));
    subscribeToState(snapshot => {
      gameState = refreshCurrentQuestion(snapshot.val(), questionBank);
      if (!gameState) {
        setStatus("等候遊戲畫面初始化。");
        return;
      }
      $("connectionStatus").textContent = "已連線";
      render();
      if (pendingCommandKey && gameState?.lastCommandKey === pendingCommandKey) {
        setStatus(gameState.lastCommandAccepted
          ? "遊戲引擎已執行指令。"
          : gameState.lastCommandError ? displayError(gameState.lastCommandError) : "遊戲引擎拒絕了指令。", !gameState.lastCommandAccepted);
        pendingCommandKey = null;
      }
    }, error => {
      console.error("Master state subscription failed:", error);
      $("connectionStatus").textContent = `連線錯誤：${displayError(error)}`;
    });
    window.setInterval(render, 250);
  } catch (error) {
    console.error("Master sign-in failed:", error);
    $("connectionStatus").textContent = `登入或載入失敗：${displayError(error)}`;
    setStatus("未能登入或載入遊戲資料，請檢查連線並重試。", true);
  }
}

start();
