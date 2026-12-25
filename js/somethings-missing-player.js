import { authReady, currentAuthUid, submitBuzz, submitPlayerCommand, subscribeToState } from "./somethings-missing-firebase.mjs";
import { hasChoices, refreshCurrentQuestion } from "./somethings-missing-engine.mjs";
import { enableWakeLock } from "./somethings-missing-wake-lock.mjs";
import { displayError, lifelineLabel } from "./somethings-missing-i18n.mjs";

const $ = id => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const team = params.get("team")?.toUpperCase();
const qrEpoch = Number(params.get("epoch"));
const validTeam = ["A", "B"].includes(team) && Number.isSafeInteger(qrEpoch) && qrEpoch >= 0;
const heading = $("playerTeamHeading");
const status = $("playerStatus");
const controls = $("playerControls");
const buzzButton = $("buzzButton");
const connection = $("connectionStatus");
let uid = null;
let tokenHash = null;
let gameState = null;
let claimSubmitted = false;
let pendingCommandKey = null;
let completedMessage = null;
let completedError = false;
let busy = false;
let buzzPending = false;
let buzzMessage = "";
let questionBank = {};
let connectionIssue = null;
let networkOffline = window.navigator?.onLine === false;

function setStatus(message, isError = false) {
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle("error", isError);
}

function createDeviceToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function hashToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function claimSlot(state) {
  if (claimSubmitted || !validTeam || !uid || !state || state.round >= 5) return;
  claimSubmitted = true;
  const currentEpoch = state.playerSlotEpoch?.[team] || 0;
  if (currentEpoch !== qrEpoch) return;
  try {
    const storageKey = `somethingsMissing.playerToken.${team}.${qrEpoch}`;
    let token = localStorage.getItem(storageKey);
    if (!token) {
      token = createDeviceToken();
      localStorage.setItem(storageKey, token);
    }
    tokenHash = await hashToken(token);
    await submitPlayerCommand({
      type: "claimSlot",
      team,
      tokenHash,
      slotEpoch: qrEpoch,
      gameId: state.gameId || "legacy"
    }, key => {
      pendingCommandKey = key;
      setStatus("已向遊戲畫面發送加入請求。");
    });
  } catch (error) {
    console.error("Player slot claim failed:", error);
    pendingCommandKey = null;
    completedMessage = `加入隊伍失敗：${displayError(error)} 請重新載入或再次掃描 QR 碼。`;
    completedError = true;
    render();
  }
}

function commandResult() {
  const result = gameState?.lastPlayerCommand;
  if (!result || result.uid !== uid || result.commandId !== pendingCommandKey) return null;
  pendingCommandKey = null;
  completedError = !result.accepted;
  if (!result.accepted) {
    completedMessage = result.error ? displayError(result.error) : "遊戲拒絕了該請求。";
  } else if (result.type === "claimSlot") {
    completedMessage = `此手機已加入 ${team} 隊。`;
  } else if (result.type === "useLifeline" && result.lifeline === "M") {
    completedMessage = "已選擇 M - MC。請作答一次，由主持人判斷。";
  } else if (result.type === "useLifeline") {
    completedMessage = `已選擇 ${lifelineLabel(result.lifeline)}。主持人會開始 30 秒計時。`;
  }
  return result;
}

function render() {
  document.body.classList.toggle("team-a", validTeam && team === "A");
  document.body.classList.toggle("team-b", validTeam && team === "B");
  if (!validTeam) {
    heading.textContent = "掃描隊伍 QR 碼";
    controls.classList.add("hidden");
    setStatus("請掃描遊戲畫面上 A 隊或 B 隊的 QR 碼，開啟此頁面。");
    return;
  }
  const epochMatches = (gameState?.playerSlotEpoch?.[team] || 0) === qrEpoch;
  const slot = gameState?.playerSlots?.[team] || null;
  const ownsSlot = !!slot && slot.uid === uid && slot.tokenHash === tokenHash && epochMatches;
  const result = commandResult();
  const playing = ownsSlot && gameState?.round <= 4;
  const disconnected = networkOffline || !!connectionIssue;
  heading.textContent = gameState?.teams?.[team]?.name || `${team} 隊玩家`;
  document.body.classList.toggle("player-playing", playing);
  $("playerHeader").classList.toggle("sr-only", playing && !disconnected);
  connection.textContent = networkOffline ? "連線中斷，請檢查網絡。" : connectionIssue || (uid ? "已連線" : "連線中…");
  status.classList.toggle("sr-only", playing && !disconnected && !completedError && !buzzMessage
    && !(gameState.round === 4 && (gameState.paused || gameState.stage !== "question" || gameState.r4?.phase !== "armed")));
  controls.classList.toggle("hidden", !ownsSlot || gameState?.round >= 4);
  buzzButton.classList.toggle("hidden", !ownsSlot || gameState?.round !== 4);
  buzzButton.disabled = !ownsSlot || disconnected || busy || buzzPending || gameState?.stage !== "question"
    || gameState?.r4?.phase !== "armed" || gameState?.paused;
  buzzButton.setAttribute("aria-label", buzzButton.disabled ? "搶答（已鎖定）" : "搶答");
  const buzzIndicator = buzzButton.querySelector(".control-state");
  if (buzzIndicator) buzzIndicator.textContent = buzzButton.disabled ? "🔒" : "";

  if (disconnected) {
    setStatus(networkOffline ? "連線中斷。請恢復網絡連線，控制按鈕暫時停用。" : connectionIssue, true);
  } else if (!gameState) {
    setStatus("正在連接遊戲。");
  } else if (!epochMatches) {
    setStatus("此手機的位置已被釋放或遊戲已重新開始。請掃描遊戲畫面上目前的 QR 碼。");
  } else if (gameState.round === 5) {
    setStatus("終極回合在遊戲畫面進行，毋須使用手機。");
  } else if (ownsSlot && gameState.round === 4) {
    setStatus(buzzMessage || (gameState.paused ? "遊戲已暫停，搶答已鎖定。"
      : gameState.stage !== "question" ? "搶答已鎖定，請等候主持人開始下一題。"
      : gameState.r4?.phase === "armed" ? "知道答案時請按搶答。"
      : gameState.r4?.phase === "stealPending" ? "等候主持人開始搶答，按鈕已鎖定。"
      : gameState.r4?.phase === "steal" ? `由${gameState.teams[gameState.activeTeam].name}搶答。`
        : "搶答已鎖定，請留意遊戲畫面。"));
  } else if (ownsSlot) {
    setStatus(completedMessage || "已加入隊伍。輪到你的隊伍時可使用求助錦囊。", completedError);
  } else if (slot) {
    setStatus("此隊伍位置已被佔用。請主持人釋放位置，然後掃描新的 QR 碼。");
  } else if (result && !result.accepted) {
    setStatus(completedMessage || "遊戲拒絕了此請求。", true);
  } else {
    setStatus(completedMessage || (claimSubmitted ? "等候遊戲畫面確認加入。" : "正在加入此隊伍…"), !!completedMessage);
  }

  const teamState = gameState?.teams?.[team];
  const canChoose = ownsSlot && !disconnected && !busy && !pendingCommandKey && gameState?.stage === "question" && !gameState.paused
    && gameState.activeTeam === team && !gameState.lifeline;
  document.querySelectorAll("[data-lifeline]").forEach(button => {
    const key = button.dataset.lifeline;
    button.disabled = !canChoose || !teamState?.lifelines?.[key] || !!gameState?.questionLifelineUsed
      || (key === "M" && !hasChoices(gameState?.currentQuestion));
    const used = !!teamState && !teamState.lifelines?.[key];
    button.classList.toggle("used", used);
    button.setAttribute("aria-label", `${lifelineLabel(key)}（${used ? "已使用" : button.disabled ? "暫時不可用" : "可用"}）`);
    const indicator = button.querySelector(".control-state");
    if (indicator) indicator.textContent = used ? "×" : button.disabled ? "🔒" : "";
  });
  $("playerPrompt").textContent = gameState?.activeTeam === team && gameState?.stage === "question"
    ? gameState.lifeline ? "你的隊伍正在使用求助錦囊。" : "你的隊伍正在作答，如有需要可選擇可用的求助錦囊。"
    : "請等候你的隊伍作答，才可使用求助錦囊。";
}

async function buzz() {
  if (buzzButton.disabled) return;
  const key = gameState.r4.questionKey;
  buzzMessage = "";
  buzzPending = true;
  render();
  try {
    const result = await submitBuzz(key, team, tokenHash);
    if (!result.committed) buzzMessage = "另一隊已率先搶答。";
  } catch (error) {
    console.error("Buzz failed:", error);
    buzzMessage = `搶答失敗：${displayError(error)}`;
  } finally {
    buzzPending = false;
    render();
  }
}

buzzButton.addEventListener("click", buzz);

async function sendLifeline(lifeline) {
  if (busy || !validTeam || !gameState || !gameState.playerSlots?.[team]
    || gameState.playerSlots[team].uid !== uid || gameState.playerSlots[team].tokenHash !== tokenHash) return;
  busy = true;
  render();
  try {
    await submitPlayerCommand({
      type: "useLifeline",
      team,
      tokenHash,
      slotEpoch: qrEpoch,
      gameId: gameState.gameId || "legacy",
      lifeline
    }, key => {
      pendingCommandKey = key;
      setStatus("已向遊戲畫面發送使用錦囊的請求。");
    });
  } catch (error) {
    console.error("Player lifeline request failed:", error);
    pendingCommandKey = null;
    completedMessage = `錦囊請求失敗：${displayError(error)}`;
    completedError = true;
  } finally {
    busy = false;
    render();
  }
}

document.querySelectorAll("[data-lifeline]").forEach(button => {
  button.addEventListener("click", () => sendLifeline(button.dataset.lifeline));
});

window.addEventListener("offline", () => {
  networkOffline = true;
  render();
});
window.addEventListener("online", () => {
  networkOffline = false;
  render();
});

async function start() {
  enableWakeLock();
  if (!validTeam) {
    render();
    return;
  }
  try {
    const response = await fetch("questions/questions.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not load question bank (${response.status})`);
    const bank = await response.json();
    questionBank = { ...bank.rounds, final: bank.final };
    await authReady;
    uid = currentAuthUid();
    connection.textContent = "已連線";
    subscribeToState(snapshot => {
      const previousKey = gameState?.r4?.questionKey;
      const previousGameId = gameState ? gameState.gameId || "legacy" : null;
      gameState = refreshCurrentQuestion(snapshot.val(), questionBank);
      connectionIssue = null;
      if (previousGameId !== null && previousGameId !== (gameState?.gameId || "legacy")) {
        pendingCommandKey = null;
        completedMessage = null;
        completedError = false;
        buzzMessage = "";
      }
      if (previousKey !== gameState?.r4?.questionKey) buzzMessage = "";
      render();
      void claimSlot(gameState);
      render();
    }, error => {
      console.error("Player state subscription failed:", error);
      connectionIssue = `連線錯誤：${displayError(error)} 請檢查連線並重新載入。`;
      render();
    });
    window.setInterval(render, 250);
  } catch (error) {
    console.error("Player sign-in failed:", error);
    connectionIssue = `登入或載入失敗：${displayError(error)} 請檢查連線並重新掃描 QR 碼。`;
    render();
  }
}

start();
