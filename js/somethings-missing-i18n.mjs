export const POINT_VALUE = 100;

export function formatPoints(amount) {
  return (amount / POINT_VALUE).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function formatJackpotCountdown(amount) {
  return Math.round(amount / POINT_VALUE).toLocaleString("en-US");
}

const errors = {
  "Command belongs to a previous game.": "指令屬於上一局遊戲。",
  "A master PIN must be set before using controls.": "使用控制台前須先設定主持人密碼。",
  "Master PIN rejected.": "主持人密碼不正確。",
  "That answer attempt is no longer active.": "該次作答已結束。",
  "Repeated command ignored.": "已忽略重複指令。",
  "This game has restarted. Scan the current QR code.": "遊戲已重新開始，請掃描目前的 QR 碼。",
  "Invalid team slot claim.": "無法認領此隊伍位置。",
  "This team slot is already claimed. Ask the master to release it.": "此隊伍位置已被佔用，請主持人釋放位置。",
  "This phone no longer owns the team slot. Scan the current QR code.": "此手機已不再佔用該隊伍位置，請掃描目前的 QR 碼。",
  "It is not this team's turn.": "現在未輪到此隊伍。",
  "That lifeline is unavailable right now.": "目前未能使用該求助錦囊。",
  "Player authentication is not ready.": "玩家驗證尚未完成。",
  "Unsupported question bank format": "題庫格式不受支援。",
  "Game state is missing": "找不到遊戲狀態。",
  "Engine claim failed; state or PIN changed.": "未能接管遊戲引擎，遊戲狀態或密碼已變更。"
};

export function displayError(error) {
  const message = typeof error === "string" ? error : error?.message;
  if (errors[message]) return errors[message];
  const loadFailure = /^Could not load question bank \((\d+)\)$/.exec(message || "");
  if (loadFailure) return `未能載入題庫（${loadFailure[1]}）。`;
  if (/^Command "[^"]+" is not valid in the current game state\.$/.test(message || "")) {
    return "目前的遊戲狀態不允許執行此指令。";
  }
  console.error("Something's Missing error details:", error);
  return "發生錯誤，請檢查連線並重試。";
}

export function lifelineLabel(type) {
  return { S: "S - SOS", I: "I - ICE", M: "M - MC" }[type] || type;
}

export function roundEndReason(reason) {
  return { clock: "時間到", manual: "主持人結束回合", questionsExhausted: "題庫已用完", winner: "已選出勝方" }[reason] || "回合已結束";
}
