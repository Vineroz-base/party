import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import * as engine from "../js/somethings-missing-engine.mjs";
import * as content from "../js/somethings-missing-content.mjs";
import * as i18n from "../js/somethings-missing-i18n.mjs";
import * as themes from "../js/somethings-missing-themes.mjs";

class Element {
  constructor() {
    this.textContent = "";
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.listenerCounts = {};
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: (name, force = !classes.has(name)) => force ? classes.add(name) : classes.delete(name),
      contains: name => classes.has(name)
    };
    this.parentElement = { clientWidth: 100, clientHeight: 100 };
  }
  addEventListener(name, listener) {
    this.listeners[name] = listener;
    this.listenerCounts[name] = (this.listenerCounts[name] || 0) + 1;
  }
  click() { return this.listeners.click?.(); }
  replaceChildren(...children) { this.children = children; }
  append(child) { this.children.push(child); child.parentElement = this; }
  removeAttribute() {}
  setAttribute(name, value) { this.attributes[name] = value; }
  querySelector() { return null; }
  querySelectorAll() { return this.children; }
}

async function page(script, query = "", bank = {}) {
  const elements = new Map();
  const commands = [];
  const events = {};
  const confirmations = [];
  const knownIds = script === "master" ? new Set(Array.from(
    (await readFile(new URL("../master-somethings-missing.html", import.meta.url), "utf8")).matchAll(/id="([^"]+)"/g),
    match => match[1]
  )) : null;
  const get = id => {
    if (knownIds && !knownIds.has(id)) return null;
    if (!elements.has(id)) {
      const element = new Element();
      if (/^team[AB]Lifelines$/.test(id)) element.children = ["S", "I", "M"].map(lifeline => Object.assign(new Element(), { dataset: { lifeline } }));
      elements.set(id, element);
    }
    return elements.get(id);
  };
  const lifelines = ["S", "I", "M"].map(key => Object.assign(new Element(), { dataset: { lifeline: key } }));
  const items = Array.from({ length: 6 }, (_, index) => Object.assign(new Element(), { dataset: { finalItem: String(index) } }));
  const slots = Array.from({ length: 6 }, () => new Element());
  const document = {
    body: new Element(),
    getElementById: get,
    createElement: () => new Element(),
    querySelectorAll: selector => selector === "[data-lifeline]" ? lifelines
      : selector === "[data-final-item]" ? items : selector === "#finalSlots span" ? slots : []
  };
  const source = (await readFile(new URL(`../js/somethings-missing-${script}.js`, import.meta.url), "utf8"))
    .replace(/import[\s\S]*?from "[^"]+";\r?\n/g, "")
    .replace(/\nstart\(\);\s*$/, "");
  const setState = script === "game" ? "currentState = state" : "gameState = state";
  const context = vm.createContext({
    ...engine, ...content, ...i18n, ...themes, document, console, URL, URLSearchParams, testBank: bank,
    window: { innerWidth: 1920, location: { search: query, href: "https://example.test/" }, QRious: class {}, getComputedStyle: () => ({ fontSize: "100px" }), matchMedia: () => ({ matches: false }), addEventListener: (name, listener) => { events[name] = listener; }, confirm: message => { confirmations.push(message); return true; } },
    ResizeObserver: class { observe() {} },
    serverNow: () => 1000,
    submitMasterCommand: async (command, pinHash, queued) => { commands.push({ ...command, pinHash }); queued("test-command"); },
    submitPlayerCommand: async (command, queued) => { commands.push(command); queued("test-command"); },
    submitBuzz: async (key, team, tokenHash) => { commands.push({ type: "buzz", key, team, tokenHash }); return { committed: true }; }
  });
  const setBank = script === "master" ? "questionBank = testBank;" : "";
  const unlock = script === "master" ? "if (unlock) currentPinHash = state.masterPinHash;" : "";
  vm.runInContext(`${source}\nglobalThis.testRender = (state, unlock = false) => { ${setBank} ${setState}; ${unlock} render(); }; ${script === "player" ? "globalThis.testIdentify = (id, hash) => { uid = id; tokenHash = hash; }; globalThis.testConnectionError = message => { connectionIssue = message; render(); };" : ""}`, context);
  return { get, render: context.testRender, identify: context.testIdentify, connectionError: context.testConnectionError, lifelines, commands, body: document.body, events, confirmations, items };
}

test("page metadata, titles and lifeline buttons use the requested language and labels", async () => {
  for (const name of ["somethings-missing.html", "master-somethings-missing.html", "player-somethings-missing.html"]) {
    const html = await readFile(new URL(`../${name}`, import.meta.url), "utf8");
    assert.match(html, /<html lang="zh-Hant-HK">/);
    assert.match(html, /<h1>Something's Missing<\/h1>/);
    if (name === "master-somethings-missing.html") {
      for (const [key, label] of [["S", "S - SOS"], ["I", "I - ICE"], ["M", "M - MC"]]) {
        assert.match(html, new RegExp(`data-lifeline="${key}"[^>]*aria-label="${label}"[^>]*>${key}</button>`));
      }
    }
    if (name === "player-somethings-missing.html") {
      for (const [key, label] of [["S", "S - SOS"], ["I", "I - ICE"], ["M", "M - MC"]]) {
        assert.match(html, new RegExp(`data-lifeline="${key}"[^>]*aria-label="${label}"[^>]*disabled><span aria-hidden="true">${key}</span>`));
      }
      assert.match(html, /id="buzzButton"[^>]*aria-label="搶答"/);
      assert.match(html, /viewport-fit=cover/);
    }
  }
});

test("engine errors and round reasons are translated without changing stored messages", () => {
  assert.equal(i18n.displayError("Master PIN rejected."), "主持人密碼不正確。");
  assert.equal(i18n.displayError('Command "startQuestion" is not valid in the current game state.'), "目前的遊戲狀態不允許執行此指令。");
  assert.equal(i18n.displayError("This game has restarted. Scan the current QR code."), "遊戲已重新開始，請掃描目前的 QR 碼。");
  assert.equal(i18n.displayError(new Error("Could not load question bank (404)")), "未能載入題庫（404）。");
  assert.equal(i18n.roundEndReason("questionsExhausted"), "題庫已用完");
});

test("game screen renders localized stages and preserves names and question content", async () => {
  const ui = await page("game");
  const state = engine.createInitialState({}, "engine");
  state.teams.A.name = "Mixed Case 隊";
  state.playerSlots = { A: {}, B: {} };
  ui.render(state);
  assert.equal(ui.get("teamAName").textContent, "Mixed Case 隊");
  assert.equal(ui.get("roundTitle").textContent, "第 1 回合");
  assert.equal(ui.get("questionNumber").classList.contains("final-jackpot"), false);
  assert.equal(ui.get("teamALifelines").children[0].attributes["aria-label"], "S - SOS（可用）");
  state.round = 4;
  state.stage = "question";
  state.r4 = { phase: "armed" };
  ui.render(state);
  assert.equal(ui.get("turnLabel").textContent, "搶答已開始");
  state.round = 5;
  state.stage = "finalComplete";
  state.final = { payout: { total: 500, guarantee: 100 }, solved: [] };
  ui.render(state);
  assert.equal(ui.get("questionNumber").classList.contains("final-jackpot"), true);
  assert.match(ui.get("questionStatus").textContent, /終極回合獎分 5 分/);
  state.round = 1;
  state.stage = "ready";
  ui.render(state);
  assert.equal(ui.get("questionNumber").classList.contains("final-jackpot"), false);
});

test("the game card shows each theme only before its round starts", async () => {
  const ui = await page("game");
  const state = engine.createInitialState({}, "engine");
  state.playerSlots = { A: {}, B: {} };
  state.round1Started = true;
  ui.get("finalOverlays").children = [new Element()];
  for (const [round, theme] of [[1, "飲品／食品"], [2, "表情符號"], [3, "經典廣東歌詞"], [4, "著名品牌"], [5, "經典兒時遊戲"]]) {
    state.round = round;
    state.stage = round === 5 ? "finalReady" : "ready";
    state.questionIndex = 0;
    state.currentQuestion = round === 5 ? { id: "final", type: "text", text: "終極題目", items: [] } : null;
    state.final = round === 5 ? { jackpot: 500, solved: [] } : null;
    ui.render(state);
    assert.equal(ui.get("emptyQuestion").textContent, theme);
    assert.equal(ui.get("emptyQuestion").classList.contains("hidden"), false);
    assert.equal(ui.get("emptyQuestion").classList.contains("round-theme"), true);
    assert.equal(ui.get("finalOverlays").children.length, 0);
    assert.equal(ui.get("finalOverlays").style.display, "none");

    state.stage = round === 5 ? "finalPreview" : "question";
    state.currentQuestion = { id: "q", type: "text", text: "題目內容", answer: "答案" };
    if (round === 5) state.final = { jackpot: 500, solved: [], previewDeadline: 2000, deadline: 3000 };
    ui.render(state);
    assert.equal(ui.get("emptyQuestion").classList.contains("hidden"), true);
    assert.equal(ui.get("questionText").classList.contains("hidden"), false);
    assert.equal(ui.get("questionText").children[0].textContent, "題目內容");
  }
  state.round = 2;
  state.stage = "ready";
  state.questionIndex = 1;
  state.currentQuestion = null;
  ui.render(state);
  assert.equal(ui.get("emptyQuestion").textContent, "下一題將在這裏顯示");
  assert.equal(ui.get("emptyQuestion").classList.contains("round-theme"), false);
  state.stage = "roundComplete";
  state.questionIndex = 0;
  ui.render(state);
  assert.equal(ui.get("emptyQuestion").textContent, "下一題將在這裏顯示");
});

test("roulette render uses saved elapsed time and restores the fixed card and host controls", async () => {
  const ui = await page("game");
  const host = await page("master");
  const state = engine.createInitialState({}, "engine");
  state.playerSlots = { A: {}, B: {} };
  state.masterPinHash = "pin";
  state.round1Started = true;
  state.themeIntro = { round: 1, startedAt: 0, seed: 7 };
  ui.render(state);
  host.render(state, true);
  assert.equal(ui.get("emptyQuestion").classList.contains("theme-spinning"), true);
  assert.equal(ui.get("questionStatus").textContent, "正在抽選回合主題…");
  assert.equal(host.get("startQuestion").disabled, true);
  state.themeIntro.startedAt = -5000;
  ui.render(JSON.parse(JSON.stringify(state)));
  host.render(state, true);
  assert.equal(ui.get("emptyQuestion").textContent, "飲品／食品");
  assert.equal(ui.get("emptyQuestion").classList.contains("theme-spinning"), false);
  assert.equal(host.get("startQuestion").disabled, false);
});

test("game center, lifeline cards and answer row follow active and revealed states", async () => {
  const ui = await page("game");
  const state = engine.createInitialState({}, "engine");
  state.playerSlots = { A: {}, B: {} };
  state.currentQuestion = { id: "q", image: "q.svg", answer: "答案" };
  state.stage = "question";
  state.teams.A.lifelines.S = false;
  ui.render(state);
  assert.equal(ui.get("questionTimer").classList.contains("active"), true);
  assert.equal(ui.get("r4ScorePanel").classList.contains("hidden"), true);
  assert.equal(ui.get("teamALifelines").children[0].classList.contains("used"), true);
  assert.equal(ui.get("teamALifelines").children[0].attributes["aria-disabled"], "true");
  assert.equal(ui.get("answerRow").classList.contains("hidden"), false);
  assert.equal(ui.get("answerRow").classList.contains("reserved"), true);
  state.stage = "resolved";
  state.revealed = true;
  state.lastAnswerCorrect = true;
  ui.render(state);
  assert.equal(ui.get("questionTimer").classList.contains("hidden"), true);
  assert.equal(ui.get("questionJudgement").textContent, "✅");
  assert.equal(ui.get("answerReveal").classList.contains("hidden"), false);
  state.lastAnswerCorrect = false;
  ui.render(state);
  assert.equal(ui.get("questionJudgement").textContent, "❌");
  assert.equal(ui.get("answerRow").classList.contains("hidden"), false);
  state.lastAnswerCorrect = true;
  state.round = 3;
  ui.render(state);
  assert.equal(ui.get("answerReveal").classList.contains("hidden"), true);
  assert.equal(ui.get("questionJudgement").textContent, "✅");
  state.round = 4;
  state.stage = "question";
  state.r4 = { phase: "armed" };
  ui.render(state);
  assert.equal(ui.get("r4ScorePanel").classList.contains("hidden"), false);
  assert.equal(ui.get("questionTimer").classList.contains("hidden"), true);
  assert.equal(ui.get("questionJudgement").classList.contains("hidden"), true);
  state.r4.phase = "answer";
  ui.render(state);
  assert.equal(ui.get("questionTimer").classList.contains("hidden"), false);
  state.stage = "resolved";
  ui.render(state);
  assert.equal(ui.get("answerRow").classList.contains("reserved"), true);
  assert.equal(ui.get("answerReveal").classList.contains("hidden"), false);
  state.round = 5;
  state.final = { jackpot: 500, solved: [] };
  state.revealed = false;
  ui.render(state);
  assert.equal(ui.get("r4ScorePanel").classList.contains("hidden"), true);
  assert.equal(ui.get("answerRow").classList.contains("reserved"), false);
  assert.equal(ui.get("answerRow").classList.contains("hidden"), true);
});

test("question timer follows the active team, inactive dimming ends with countdown, and Final slots stay hidden", async () => {
  const ui = await page("game");
  const state = engine.createInitialState({}, "engine");
  state.playerSlots = { A: {}, B: {} };
  state.stage = "question";
  state.currentQuestion = { id: "q", image: "q.svg", answer: "答案" };
  state.questionDeadline = 5000;
  for (const team of ["A", "B"]) {
    state.activeTeam = team;
    ui.render(JSON.parse(JSON.stringify(state)));
    assert.equal(ui.get("questionTimer").parentElement, ui.get(`team${team}TimerSlot`));
    assert.equal(ui.get(`team${team}`).classList.contains("dimmed"), false);
    assert.equal(ui.get(`team${team === "A" ? "B" : "A"}`).classList.contains("dimmed"), true);
    assert.equal(ui.get("finalReserve").classList.contains("hidden"), true);
  }
  state.paused = true;
  ui.render(state);
  assert.equal(ui.get("teamA").classList.contains("dimmed"), false);
  state.paused = false;
  state.lifeline = { type: "M", deadline: null };
  state.questionDeadline = null;
  ui.render(state);
  assert.equal(ui.get("teamA").classList.contains("dimmed"), false);
  state.lifeline = { type: "S", deadline: 5000 };
  ui.render(state);
  assert.equal(ui.get("teamA").classList.contains("dimmed"), true);
  state.stage = "roundComplete";
  ui.render(state);
  for (const team of ["A", "B"]) assert.equal(ui.get(`team${team}`).classList.contains("dimmed"), false);
  state.round = 5;
  state.stage = "finalReady";
  state.final = { jackpot: 500, solved: [] };
  ui.render(state);
  assert.equal(ui.get("finalReserve").classList.contains("hidden"), false);
  assert.equal(ui.get("questionTimer").parentElement, ui.get("teamBTimerSlot"));
});

test("new game and round transitions clear judgments and show get-ready before manual R1 start", async () => {
  const ui = await page("game");
  let state = engine.createInitialState({});
  state.masterPinHash = "pin";
  state.playerSlots = { A: {}, B: {} };
  Object.assign(state, { stage: "resolved", currentQuestion: { id: "q", answer: "答案" }, revealed: true, lastAnswerCorrect: true });
  ui.render(state);
  assert.equal(ui.get("questionJudgement").textContent, "✅");
  state = engine.applyCommand(state, { type: "newGame", commandId: "new", pinHash: "pin" }, 1000, {});
  ui.render(state);
  assert.equal(ui.get("emptyQuestion").textContent, "準備開始");
  assert.equal(ui.get("questionJudgement").textContent, "");
  assert.equal(ui.get("answerRow").classList.contains("hidden"), false);
  assert.equal(ui.get("answerRow").classList.contains("reserved"), true);
  state = engine.applyCommand(state, { type: "startRound", gameId: "new", pinHash: "pin", requestedAt: 1000 }, 1000, {});
  ui.render(JSON.parse(JSON.stringify(state)));
  assert.equal(ui.get("emptyQuestion").classList.contains("theme-spinning"), true);
  assert.equal(ui.get("questionJudgement").classList.contains("hidden"), true);
  state.round = 2;
  state.themeIntro = { round: 2, startedAt: 1000, seed: 7 };
  ui.render(state);
  assert.equal(ui.get("answerRow").classList.contains("hidden"), false);
  state.round = 5;
  state.stage = "finalReady";
  state.currentQuestion = { id: "final", items: [] };
  state.final = { team: "B", jackpot: 500, solved: [] };
  ui.render(state);
  assert.equal(ui.get("questionJudgement").classList.contains("hidden"), true);
});

test("R4 buzz and steal phases focus only a playing team and Final uses its own team timer", async () => {
  const ui = await page("game");
  const state = engine.createInitialState({});
  state.playerSlots = { A: {}, B: {} };
  Object.assign(state, { round: 4, stage: "question", currentQuestion: { id: "q", image: "q.svg" }, questionDeadline: 5000 });
  for (const team of ["A", "B"]) {
    state.activeTeam = team;
    for (const phase of ["armed", "answer", "stealPending", "steal"]) {
      state.r4 = { phase };
      ui.render(JSON.parse(JSON.stringify(state)));
      const waiting = ["armed", "stealPending"].includes(phase);
      for (const candidate of ["A", "B"]) {
        assert.equal(ui.get(`team${candidate}`).classList.contains("active"), !waiting && candidate === team, `${team} ${phase}`);
        assert.equal(ui.get(`team${candidate}`).classList.contains("dimmed"), waiting || candidate !== team, `${team} ${phase}`);
      }
    }
    state.stage = "roundComplete";
    ui.render(state);
    for (const candidate of ["A", "B"]) assert.equal(ui.get(`team${candidate}`).classList.contains("dimmed"), false);
    state.stage = "question";
  }
  state.round = 5;
  state.activeTeam = "A";
  state.final = { team: "B", jackpot: 500, solved: [], previewDeadline: 3000, deadline: 6000 };
  for (const stage of ["finalPreview", "finalCountdown"]) {
    state.stage = stage;
    ui.render(JSON.parse(JSON.stringify(state)));
    assert.equal(ui.get("questionTimer").parentElement, ui.get("teamBTimerSlot"));
    assert.equal(ui.get("teamB").classList.contains("active"), true);
    assert.equal(ui.get("teamA").classList.contains("active"), false);
  }
});

test("R4 engine transitions do not highlight the stealing team before the host starts its turn", async () => {
  const ui = await page("game");
  const bank = { "4": [{ id: "r4", image: "q.svg", answer: "答案" }] };
  let state = engine.createInitialState(bank);
  Object.assign(state, { round: 4, masterPinHash: "pin", r4: { leaderAmount: 500 } });
  state.playerSlots = { A: { uid: "a", tokenHash: "a".repeat(64) }, B: {} };
  const send = (type, at, details = {}) => engine.applyCommand(state, {
    type, pinHash: "pin", requestedAt: at, questionKey: state.r4.questionKey, r4Phase: state.r4.phase, ...details
  }, at, bank);
  state = send("startQuestion", 0, { questionKey: "q-key" });
  ui.render(state);
  assert.equal(ui.get("teamA").classList.contains("dimmed"), true);
  assert.equal(ui.get("teamB").classList.contains("dimmed"), true);
  state = engine.applyBuzz(state, { team: "A", questionKey: "q-key", uid: "a", tokenHash: "a".repeat(64), buzzedAt: 1 }, 1);
  ui.render(state);
  assert.equal(ui.get("teamA").classList.contains("active"), true);
  state = send("judgeWrong", 2);
  assert.equal(state.r4.phase, "stealPending");
  ui.render(JSON.parse(JSON.stringify(state)));
  assert.equal(ui.get("turnLabel").textContent, "等候主持人開始搶答");
  assert.equal(ui.get("teamB").classList.contains("active"), false);
  assert.equal(ui.get("teamA").classList.contains("dimmed"), true);
  assert.equal(ui.get("teamB").classList.contains("dimmed"), true);
  state = send("startSteal", 3);
  ui.render(state);
  assert.equal(ui.get("teamB").classList.contains("active"), true);
  assert.equal(ui.get("teamB").classList.contains("dimmed"), false);
  assert.equal(ui.get("questionTimer").parentElement, ui.get("teamBTimerSlot"));
});

test("host offers manual Round 1 start before enabling the first question", async () => {
  const host = await page("master");
  const state = engine.createInitialState({});
  state.masterPinHash = "pin";
  host.render(state, true);
  assert.equal(host.get("startRound").classList.contains("hidden"), false);
  assert.equal(host.get("startRound").disabled, false);
  assert.equal(host.get("startQuestion").disabled, true);
  await host.get("startRound").click();
  assert.equal(host.commands[0].type, "startRound");
  assert.equal(host.commands[0].pinHash, "pin");
  state.round1Started = true;
  state.themeIntro = { round: 1, startedAt: 0, seed: 7 };
  host.render(state, true);
  assert.equal(host.get("startRound").classList.contains("hidden"), true);
  assert.equal(host.get("startQuestion").disabled, true);
  state.themeIntro.startedAt = -5000;
  host.render(JSON.parse(JSON.stringify(state)), true);
  assert.equal(host.get("startQuestion").disabled, false);
});

test("host and player render localized dynamic status", async () => {
  const host = await page("master");
  const player = await page("player", "?team=A&epoch=0");
  const state = engine.createInitialState({}, "engine");
  state.stage = "roundComplete";
  state.roundEndReason = "manual";
  host.render(state);
  assert.match(host.get("questionSummary").textContent, /主持人結束回合/);
  state.round = 5;
  state.stage = "finalReady";
  state.final = { jackpot: 500, solved: [] };
  host.render(state);
  player.render(state);
  assert.match(host.get("finalSummary").textContent, /獎池：5 分/);
  assert.match(player.get("playerStatus").textContent, /終極回合/);
});

test("game and host show whole-point jackpot countdowns without rounding the payout", async () => {
  const game = await page("game");
  const host = await page("master");
  const state = engine.createInitialState({}, "engine");
  state.round = 5;
  state.stage = "finalPreview";
  state.final = { jackpot: 1099, solved: [] };
  game.render(state);
  host.render(state);
  assert.equal(game.get("questionNumber").textContent, "獎池 11 分");
  assert.match(host.get("finalSummary").textContent, /^獎池：11 分/);

  state.final = { jackpot: 1099, solved: [], previewDeadline: 0, deadline: 2000, durationMs: 2000 };
  game.render(state);
  host.render(state);
  assert.equal(game.get("questionNumber").textContent, "獎池 6 分");
  assert.match(host.get("finalSummary").textContent, /^獎池：6 分/);
  assert.equal(engine.finalRemaining(state.final, 1000), 550);

  state.stage = "finalComplete";
  state.final.payout = { total: 655, guarantee: 105 };
  game.render(state);
  host.render(state);
  assert.equal(game.get("questionNumber").textContent, "獎分 6.55 分");
  assert.match(host.get("finalSummary").textContent, /6\.55 分（包括保證獎分 1\.05 分）/);
});

test("localized host preview follows saved round order before and after snapshot recovery", async () => {
  const bank = { "1": [
    { id: "one", answer: "答案甲" }, { id: "two", answer: "答案乙" }, { id: "three", answer: "答案丙" }
  ] };
  const host = await page("master", "", bank);
  const state = engine.createInitialState(bank, "engine", () => 0);
  host.render(state);
  assert.equal(host.get("nextAnswer").textContent, "下一題：two — 答案乙");
  state.stage = "question";
  state.currentQuestion = structuredClone(engine.questionAt(state, bank));
  host.render(JSON.parse(JSON.stringify(state)));
  assert.equal(host.get("nextAnswer").textContent, "下一題：three — 答案丙");
  delete state.questionOrderByRound;
  state.currentQuestion = structuredClone(bank["1"][0]);
  host.render(state);
  assert.equal(host.get("nextAnswer").textContent, "下一題：two — 答案乙");
});

test("player cards retain used lifelines and lock for inactive, paused and unavailable turns for both teams", async () => {
  for (const team of ["A", "B"]) {
    const ui = await page("player", `?team=${team}&epoch=2`);
    ui.identify("phone", "token");
    const state = engine.createInitialState({}, "engine");
    state.playerSlotEpoch[team] = 2;
    state.playerSlots[team] = { uid: "phone", tokenHash: "token" };
    state.teams[team].name = "Mixed Case 隊";
    state.activeTeam = team;
    state.stage = "question";
    state.currentQuestion = { choices: ["one", "two", "three"] };
    state.teams[team].lifelines.S = false;
    for (const round of [1, 2, 3]) {
      state.round = round;
      ui.render(JSON.parse(JSON.stringify(state)));
      assert.equal(ui.body.classList.contains(`team-${team.toLowerCase()}`), true);
      assert.equal(ui.body.classList.contains("player-playing"), true);
      assert.equal(ui.get("playerTeamHeading").textContent, "Mixed Case 隊");
      assert.equal(ui.get("playerHeader").classList.contains("sr-only"), true);
      assert.equal(ui.get("playerStatus").classList.contains("sr-only"), true);
      assert.equal(ui.get("playerControls").classList.contains("hidden"), false);
      assert.equal(ui.get("buzzButton").classList.contains("hidden"), true);
      assert.equal(ui.lifelines[0].disabled, true);
      assert.equal(ui.lifelines[0].classList.contains("used"), true);
      assert.equal(ui.lifelines[0].attributes["aria-label"], "S - SOS（已使用）");
      assert.equal(ui.lifelines[1].disabled, false);
      assert.equal(ui.lifelines[2].disabled, false);
    }
    state.activeTeam = team === "A" ? "B" : "A";
    ui.render(state);
    assert.ok(ui.lifelines.every(button => button.disabled));
    assert.equal(ui.lifelines[1].attributes["aria-label"], "I - ICE（暫時不可用）");
    state.activeTeam = team;
    for (const patch of [{ paused: true }, { lifeline: { type: "I" } }, { questionLifelineUsed: true }, { stage: "roundComplete" }]) {
      ui.render({ ...state, ...patch });
      assert.ok(ui.lifelines.every(button => button.disabled));
    }
    state.currentQuestion.choices = [];
    ui.render(state);
    assert.equal(ui.lifelines[1].disabled, false);
    assert.equal(ui.lifelines[2].disabled, true);
  }
});

test("player R4 buzz fires once after repeated renders and stays locked during answers and steals", async () => {
  for (const team of ["A", "B"]) {
    const ui = await page("player", `?team=${team}&epoch=0`);
    ui.identify("phone", "token");
    const state = engine.createInitialState({}, "engine");
    state.playerSlots[team] = { uid: "phone", tokenHash: "token" };
    state.round = 4;
    state.stage = "question";
    state.r4 = { phase: "armed", questionKey: "r4-q1" };
    for (let i = 0; i < 10; i++) ui.render(JSON.parse(JSON.stringify(state)));
    assert.equal(ui.get("playerControls").classList.contains("hidden"), true);
    assert.equal(ui.get("buzzButton").classList.contains("hidden"), false);
    assert.equal(ui.get("buzzButton").disabled, false);
    assert.equal(ui.get("buzzButton").listenerCounts.click, 1);
    await ui.get("buzzButton").click();
    assert.equal(ui.commands.length, 1);
    assert.deepEqual(ui.commands[0], { type: "buzz", key: "r4-q1", team, tokenHash: "token" });
    for (const phase of ["answer", "stealPending", "steal", "resolved"]) {
      state.r4.phase = phase;
      ui.render(state);
      assert.equal(ui.get("buzzButton").disabled, true);
      assert.equal(ui.get("buzzButton").attributes["aria-label"], "搶答（已鎖定）");
      assert.equal(ui.get("playerStatus").classList.contains("sr-only"), false);
      await ui.get("buzzButton").click();
      assert.equal(ui.commands.length, 1);
    }
    state.r4.phase = "stealPending";
    ui.render(state);
    assert.match(ui.get("playerStatus").textContent, /等候主持人/);
    state.r4.phase = "armed";
    state.stage = "ready";
    ui.render(state);
    assert.equal(ui.get("buzzButton").disabled, true);
    assert.equal(ui.get("playerStatus").classList.contains("sr-only"), false);
    assert.match(ui.get("playerStatus").textContent, /等候主持人/);
    state.stage = "question";
    ui.events.offline();
    assert.equal(ui.get("buzzButton").disabled, true);
    ui.events.online();
    assert.equal(ui.get("buzzButton").disabled, false);
    state.paused = true;
    ui.render(state);
    assert.equal(ui.get("buzzButton").disabled, true);
    assert.match(ui.get("playerStatus").textContent, /已暫停/);
  }
});

test("player joining, release, Final, rejected requests and reconnect errors remain visible", async () => {
  const invalid = await page("player");
  invalid.render(null);
  assert.equal(invalid.body.classList.contains("player-playing"), false);
  assert.match(invalid.get("playerStatus").textContent, /QR 碼/);
  const ui = await page("player", "?team=A&epoch=0");
  ui.identify("phone", "token");
  ui.render(null);
  assert.match(ui.get("playerStatus").textContent, /正在連接/);
  const state = engine.createInitialState({}, "engine");
  ui.render(state);
  assert.equal(ui.get("playerControls").classList.contains("hidden"), true);
  state.playerSlots.A = { uid: "other", tokenHash: "other" };
  ui.render(state);
  assert.match(ui.get("playerStatus").textContent, /位置已被佔用/);
  state.playerSlots.A = { uid: "phone", tokenHash: "token" };
  state.stage = "question";
  ui.render(state);
  await ui.lifelines[0].click();
  state.lastPlayerCommand = { uid: "phone", commandId: "test-command", accepted: false, error: "That lifeline is unavailable right now." };
  ui.render(state);
  assert.equal(ui.get("playerStatus").classList.contains("sr-only"), false);
  assert.equal(ui.get("playerStatus").classList.contains("error"), true);
  assert.match(ui.get("playerStatus").textContent, /錦囊/);
  state.lastPlayerCommand = { ...state.lastPlayerCommand, accepted: true, type: "useLifeline", lifeline: "I" };
  await ui.lifelines[1].click();
  ui.render(state);
  assert.equal(ui.get("playerStatus").classList.contains("error"), false);
  ui.events.offline();
  assert.ok(ui.lifelines.every(button => button.disabled));
  assert.equal(ui.get("playerStatus").classList.contains("sr-only"), false);
  assert.equal(ui.get("playerHeader").classList.contains("sr-only"), false);
  assert.match(ui.get("playerStatus").textContent, /連線中斷/);
  ui.events.online();
  assert.equal(ui.lifelines[0].disabled, false);
  ui.connectionError("連線錯誤：請重新載入。");
  assert.ok(ui.lifelines.every(button => button.disabled));
  assert.equal(ui.get("playerStatus").classList.contains("sr-only"), false);
  ui.connectionError(null);
  assert.equal(ui.lifelines[0].disabled, false);
  state.playerSlotEpoch.A = 1;
  ui.render(state);
  assert.equal(ui.get("playerControls").classList.contains("hidden"), true);
  assert.match(ui.get("playerStatus").textContent, /已被釋放/);
  state.playerSlotEpoch.A = 0;
  state.round = 5;
  ui.render(state);
  assert.equal(ui.get("buzzButton").classList.contains("hidden"), true);
  assert.equal(ui.get("playerStatus").classList.contains("sr-only"), false);
  assert.match(ui.get("playerStatus").textContent, /終極回合/);
});

test("master panels follow the requested order and removed controls are absent from real markup and wiring", async () => {
  const html = await readFile(new URL("../master-somethings-missing.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../js/somethings-missing-master.js", import.meta.url), "utf8");
  assert.deepEqual(Array.from(html.matchAll(/<section id="([^"]+)"/g), match => match[1]),
    ["roundControls", "gameSettings", "moneyControls", "playerReleaseControls", "masterStatePanel"]);
  assert.doesNotMatch(html + script, /revealAnswer|undoAnswer/);
  assert.match(html, /<div id="r4WinnerControls"/);
  assert.match(html, /<div id="finalControls"/);
  assert.match(html, /id="masterStatus"[^>]*aria-live="polite"/);
  assert.match(html, /<label>主持人密碼/);
  assert.doesNotMatch(html, /進行題目期間不能釋放位置|确认後|確認後會重設|為作答隊伍使用/);
  const ui = await page("master");
  assert.equal(ui.get("revealAnswer"), null);
  assert.equal(ui.get("undoAnswer"), null);
  const state = engine.createInitialState({}, "engine");
  ui.render(state);
  assert.match(ui.get("masterStatus").textContent, /輸入密碼/);
  assert.equal(ui.get("startRound").disabled, true);
});

test("master shows wrong and steal controls only for relevant answer phases", async () => {
  const ui = await page("master");
  const state = engine.createInitialState({}, "engine");
  state.masterPinHash = "pin";
  state.stage = "question";
  for (const round of [1, 2, 3]) {
    state.round = round;
    state.lifeline = null;
    ui.render(state, true);
    assert.equal(ui.get("wrongAnswer").classList.contains("hidden"), true);
    assert.equal(ui.get("wrongAnswer").disabled, true);
    assert.equal(ui.get("startSteal").classList.contains("hidden"), true);
    assert.equal(ui.get("nextQuestion").classList.contains("hidden"), false);
    assert.equal(ui.get("nextQuestion").disabled, true);
    for (const type of ["S", "I", "M"]) {
      state.lifeline = { type, deadline: type === "M" ? null : 5000 };
      ui.render(state, true);
      assert.equal(ui.get("wrongAnswer").classList.contains("hidden"), false);
      assert.equal(ui.get("wrongAnswer").disabled, false);
    }
  }
  state.round = 4;
  state.lifeline = null;
  for (const phase of ["armed", "answer", "stealPending", "steal"]) {
    state.r4 = { phase };
    ui.render(state, true);
    assert.equal(ui.get("wrongAnswer").classList.contains("hidden"), !["answer", "steal"].includes(phase));
    assert.equal(ui.get("startSteal").classList.contains("hidden"), phase !== "stealPending");
    if (phase === "stealPending") {
      assert.equal(ui.get("startSteal").disabled, false);
      state.paused = true;
      ui.render(state, true);
      assert.equal(ui.get("startSteal").disabled, true);
      state.paused = false;
    }
  }
  state.stage = "resolved";
  ui.render(state, true);
  assert.equal(ui.get("wrongAnswer").classList.contains("hidden"), true);
  assert.equal(ui.get("startSteal").classList.contains("hidden"), true);
  assert.equal(ui.get("nextQuestion").disabled, false);
  assert.equal(ui.get("pauseClocks").disabled, true);
  assert.equal(ui.get("resumeClocks"), null);
});

test("reordered master preserves setup, money, release, confirmation and round controls", async () => {
  const ui = await page("master");
  const state = engine.createInitialState({}, "engine");
  state.masterPinHash = "pin";
  state.playerSlots.A = { uid: "phone", tokenHash: "token" };
  ui.get("pinInput").value = "1234";
  ui.get("teamAInput").value = "Mixed Case 隊";
  ui.get("teamBInput").value = "藍隊";
  ui.get("startingTeamInput").value = "B";
  ui.get("adjustTeam").value = "B";
  ui.get("adjustAmount").value = "3";
  ui.render(state, true);
  await ui.get("saveSetup").click();
  assert.equal(ui.commands.at(-1).type, "setup");
  assert.equal(ui.commands.at(-1).teamNames.A, "Mixed Case 隊");
  assert.equal(ui.commands.at(-1).startingTeam, "B");
  await ui.get("addMoney").click();
  assert.equal(ui.commands.at(-1).amount, 300);
  await ui.get("subtractMoney").click();
  assert.equal(ui.commands.at(-1).amount, -300);
  await ui.get("releaseSlotA").click();
  assert.equal(ui.commands.at(-1).type, "releasePlayerSlot");
  assert.equal(ui.commands.at(-1).team, "A");
  await ui.get("newGame").click();
  assert.match(ui.confirmations[0], /分數、回合及求助錦囊將會重設/);
  assert.equal(ui.commands.at(-1).type, "newGame");
  await new Promise(resolve => setImmediate(resolve));
  state.stage = "question";
  state.round1Started = true;
  ui.render(state, true);
  assert.equal(ui.get("releaseSlotA").disabled, true);
  assert.equal(ui.get("addMoney").disabled, true);
  assert.equal(ui.get("correctAnswer").disabled, false);
  await ui.get("correctAnswer").click();
  assert.equal(ui.commands.at(-1).type, "judgeCorrect");
  state.lifeline = { type: "M", deadline: null };
  ui.render(state, true);
  await ui.get("wrongAnswer").click();
  assert.equal(ui.commands.at(-1).type, "judgeWrong");
  await ui.get("pauseClocks").click();
  assert.equal(ui.commands.at(-1).type, "pause");
  state.paused = true;
  ui.render(state, true);
  assert.equal(ui.get("pauseClocks").textContent, "繼續計時");
  assert.equal(ui.get("pauseClocks").attributes["aria-pressed"], "true");
  await ui.get("pauseClocks").click();
  assert.equal(ui.commands.at(-1).type, "resume");
  state.paused = false;
  state.lifeline = null;
  ui.render(state, true);
  assert.equal(ui.get("pauseClocks").textContent, "暫停計時");
  assert.equal(ui.get("pauseClocks").attributes["aria-pressed"], "false");
  state.round = 4;
  state.r4 = { phase: "stealPending", questionKey: "r4" };
  ui.render(state, true);
  assert.equal(ui.get("startSteal").disabled, false);
  await ui.get("startSteal").click();
  assert.equal(ui.commands.at(-1).r4Phase, "stealPending");
  state.stage = "r4PickWinner";
  ui.render(state, true);
  assert.equal(ui.get("r4WinnerControls").classList.contains("hidden"), false);
  await ui.get("pickWinnerB").click();
  assert.equal(ui.commands.at(-1).type, "pickR4Winner");
  state.round = 5;
  state.stage = "finalReady";
  state.currentQuestion = { items: ["one", "two", "three", "four", "five", "six"] };
  state.final = { jackpot: 500, solved: [] };
  ui.render(state, true);
  assert.equal(ui.get("finalControls").classList.contains("hidden"), false);
  await ui.get("startFinal").click();
  assert.equal(ui.commands.at(-1).type, "startFinal");
  state.stage = "finalCountdown";
  ui.render(state, true);
  await ui.items[0].click();
  assert.equal(ui.commands.at(-1).type, "solveFinalItem");
  assert.equal(ui.commands.at(-1).index, 0);
});
