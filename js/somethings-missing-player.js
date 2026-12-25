import { authReady, currentAuthUid, submitBuzz, submitPlayerCommand, subscribeToState } from "./somethings-missing-firebase.mjs";
import { hasChoices, refreshCurrentQuestion } from "./somethings-missing-engine.mjs";
import { enableWakeLock } from "./somethings-missing-wake-lock.mjs";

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
let busy = false;
let buzzPending = false;
let buzzMessage = "";
let questionBank = {};

function setStatus(message, isError = false) {
  status.textContent = message;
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
      setStatus("Claim request sent to the game screen.");
    });
  } catch (error) {
    console.error("Player slot claim failed:", error);
    pendingCommandKey = null;
    completedMessage = `Slot claim failed: ${error.message || error}. Reload or rescan the QR code.`;
    render();
  }
}

function commandResult() {
  const result = gameState?.lastPlayerCommand;
  if (!result || result.uid !== uid || result.commandId !== pendingCommandKey) return null;
  pendingCommandKey = null;
  if (!result.accepted) {
    completedMessage = result.error || "The game rejected that request.";
  } else if (result.type === "claimSlot") {
    completedMessage = `Team ${team} slot claimed on this phone.`;
  } else if (result.type === "useLifeline" && result.lifeline === "M") {
    completedMessage = "Multiple Choice selected. Give one answer for the master to judge.";
  } else if (result.type === "useLifeline") {
    completedMessage = `${result.lifeline} selected. The master starts its 30-second clock.`;
  }
  return result;
}

function render() {
  if (!validTeam) {
    heading.textContent = "Scan a team QR code";
    controls.classList.add("hidden");
    setStatus("Open this page by scanning the Team A or Team B QR code on the game screen.");
    return;
  }
  heading.textContent = `Team ${team} player`;
  const epochMatches = (gameState?.playerSlotEpoch?.[team] || 0) === qrEpoch;
  const slot = gameState?.playerSlots?.[team] || null;
  const ownsSlot = !!slot && slot.uid === uid && slot.tokenHash === tokenHash && epochMatches;
  const result = commandResult();
  controls.classList.toggle("hidden", !ownsSlot || gameState?.round >= 4);
  buzzButton.classList.toggle("hidden", !ownsSlot || gameState?.round !== 4);
  buzzButton.disabled = !ownsSlot || busy || buzzPending || gameState?.stage !== "question"
    || gameState?.r4?.phase !== "armed" || gameState?.paused;

  if (!gameState) {
    setStatus("Connecting to the game.");
  } else if (!epochMatches) {
    setStatus("This phone has been released or the game restarted. Scan the current QR code on the game screen.");
  } else if (gameState.round === 5) {
    setStatus("The Final is played on the game screen; phones are not needed.");
  } else if (ownsSlot && gameState.round === 4) {
    setStatus(buzzMessage || (gameState.r4?.phase === "armed" ? "Buzz when you know the answer."
      : gameState.r4?.phase === "steal" ? `${gameState.teams[gameState.activeTeam].name} has the steal.`
        : "Buzzers locked. Follow the game screen."));
  } else if (ownsSlot) {
    setStatus(completedMessage || "Slot connected. Lifelines are available during your team's turn.");
  } else if (slot) {
    setStatus("This team's slot is already claimed. Ask the master to release it, then scan the new QR code.");
  } else if (result && !result.accepted) {
    setStatus(completedMessage || "The game rejected this request.", true);
  } else {
    setStatus(completedMessage || (claimSubmitted ? "Waiting for the game screen to confirm the claim." : "Claiming this team slot…"), !!completedMessage);
  }

  async function buzz() {
    if (buzzButton.disabled) return;
    const key = gameState.r4.questionKey;
    buzzMessage = "";
    buzzPending = true;
    render();
    try {
      const result = await submitBuzz(key, team, tokenHash);
      if (!result.committed) buzzMessage = "Another team buzzed first.";
    } catch (error) {
      console.error("Buzz failed:", error);
      buzzMessage = `Buzz failed: ${error.message || error}`;
    } finally {
      buzzPending = false;
      render();
    }
  }

  buzzButton.addEventListener("click", buzz);

  const teamState = gameState?.teams?.[team];
  const canChoose = ownsSlot && !busy && !pendingCommandKey && gameState?.stage === "question" && !gameState.paused
    && gameState.activeTeam === team && !gameState.lifeline;
  document.querySelectorAll("[data-lifeline]").forEach(button => {
    const key = button.dataset.lifeline;
    button.disabled = !canChoose || !teamState?.lifelines?.[key] || !!gameState?.questionLifelineUsed
      || (key === "M" && !hasChoices(gameState?.currentQuestion));
  });
  $("playerPrompt").textContent = gameState?.activeTeam === team && gameState?.stage === "question"
    ? gameState.lifeline ? "Your team's lifeline is active." : "Your team is playing. Select an available lifeline if needed."
    : "Wait for your team's turn to use a lifeline.";
}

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
      setStatus("Lifeline request sent to the game screen.");
    });
  } catch (error) {
    console.error("Player lifeline request failed:", error);
    pendingCommandKey = null;
    completedMessage = `Lifeline request failed: ${error.message || error}`;
  } finally {
    busy = false;
    render();
  }
}

document.querySelectorAll("[data-lifeline]").forEach(button => {
  button.addEventListener("click", () => sendLifeline(button.dataset.lifeline));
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
    connection.textContent = "Connected";
    subscribeToState(snapshot => {
      const previousKey = gameState?.r4?.questionKey;
      const previousGameId = gameState ? gameState.gameId || "legacy" : null;
      gameState = refreshCurrentQuestion(snapshot.val(), questionBank);
      if (previousGameId !== null && previousGameId !== (gameState?.gameId || "legacy")) {
        pendingCommandKey = null;
        completedMessage = null;
        buzzMessage = "";
      }
      if (previousKey !== gameState?.r4?.questionKey) buzzMessage = "";
      render();
      void claimSlot(gameState);
      render();
    }, error => {
      console.error("Player state subscription failed:", error);
      connection.textContent = `Connection error: ${error.message || error}`;
      setStatus("Could not connect to the game.", true);
    });
    window.setInterval(render, 250);
  } catch (error) {
    console.error("Player sign-in failed:", error);
    connection.textContent = `Sign-in failed: ${error.message || error}`;
    setStatus("Anonymous sign-in failed. Check the connection and rescan the QR code.", true);
  }
}

start();
