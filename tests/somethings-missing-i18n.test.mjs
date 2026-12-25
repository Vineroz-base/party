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
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: (name, force = !classes.has(name)) => force ? classes.add(name) : classes.delete(name),
      contains: name => classes.has(name)
    };
    this.parentElement = { clientWidth: 100, clientHeight: 100 };
  }
  addEventListener(name, listener) { this.listeners[name] = listener; }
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
  const get = id => {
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
    window: { innerWidth: 1920, location: { search: query, href: "https://example.test/" }, QRious: class {}, getComputedStyle: () => ({ fontSize: "100px" }), matchMedia: () => ({ matches: false }) },
    ResizeObserver: class { observe() {} },
    serverNow: () => 1000,
    submitMasterCommand: async (command, pinHash, queued) => { commands.push({ ...command, pinHash }); queued("test-command"); }
  });
  const setBank = script === "master" ? "questionBank = testBank;" : "";
  const unlock = script === "master" ? "if (unlock) currentPinHash = state.masterPinHash;" : "";
  vm.runInContext(`${source}\nglobalThis.testRender = (state, unlock = false) => { ${setBank} ${setState}; ${unlock} render(); };`, context);
  return { get, render: context.testRender, lifelines, commands };
}

test("page metadata, titles and lifeline buttons use the requested language and labels", async () => {
  for (const name of ["somethings-missing.html", "master-somethings-missing.html", "player-somethings-missing.html"]) {
    const html = await readFile(new URL(`../${name}`, import.meta.url), "utf8");
    assert.match(html, /<html lang="zh-Hant-HK">/);
    assert.match(html, /<h1>Something's Missing<\/h1>/);
    if (name !== "somethings-missing.html") {
      for (const [key, label] of [["S", "S - SOS"], ["I", "I - ICE"], ["M", "M - MC"]]) {
        assert.match(html, new RegExp(`data-lifeline="${key}"[^>]*>${label}</button>`));
      }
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
  assert.match(ui.get("questionStatus").textContent, /終極回合獎金 \$500/);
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
  assert.equal(ui.get("answerRow").classList.contains("hidden"), true);
  state.stage = "resolved";
  state.revealed = true;
  state.lastAnswerCorrect = true;
  ui.render(state);
  assert.equal(ui.get("questionTimer").classList.contains("hidden"), true);
  assert.equal(ui.get("questionJudgement").textContent, "✅");
  assert.equal(ui.get("answerReveal").classList.contains("hidden"), false);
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
  state.round = 5;
  state.final = { jackpot: 500, solved: [] };
  ui.render(state);
  assert.equal(ui.get("r4ScorePanel").classList.contains("hidden"), true);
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
  assert.equal(ui.get("answerRow").classList.contains("hidden"), true);
  state = engine.applyCommand(state, { type: "startRound", gameId: "new", pinHash: "pin", requestedAt: 1000 }, 1000, {});
  ui.render(JSON.parse(JSON.stringify(state)));
  assert.equal(ui.get("emptyQuestion").classList.contains("theme-spinning"), true);
  assert.equal(ui.get("questionJudgement").classList.contains("hidden"), true);
  state.round = 2;
  state.themeIntro = { round: 2, startedAt: 1000, seed: 7 };
  ui.render(state);
  assert.equal(ui.get("answerRow").classList.contains("hidden"), true);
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
  assert.match(host.get("finalSummary").textContent, /獎池：\$500/);
  assert.match(player.get("playerStatus").textContent, /終極回合/);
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
