export const THEME_ROULETTE_MS = 5000;
export const THEME_CYCLE_MS = 50;

const themes = {
  1: "飲品／食品",
  2: "表情符號",
  3: "經典廣東歌詞",
  4: "著名品牌",
  5: "經典兒時遊戲"
};
const dummyThemes = ["世界地標", "動物世界", "電影金句", "節日習俗", "旅遊熱點", "奇趣冷知識", "運動天地", "香港街道", "卡通人物", "生活小物", "太空探索", "電視經典"];

export function themeIntroActive(state, now) {
  const intro = state?.themeIntro;
  return !!intro && intro.round === state.round && Number.isFinite(intro.startedAt)
    && now < intro.startedAt + THEME_ROULETTE_MS
    && (state.stage === "finalReady" || state.stage === "ready" && state.questionIndex === 0 && !state.currentQuestion);
}

export function themePresentation(state, now, reducedMotion = false) {
  const beforeRound = state?.round === 5 ? state.stage === "finalReady"
    : state?.stage === "ready" && state.questionIndex === 0 && !state.currentQuestion;
  if (!beforeRound) return null;
  if (state.round === 1 && !state.round1Started && !state.themeIntro) {
    return { label: "準備開始", spinning: false };
  }
  if (!themeIntroActive(state, now)) return { label: themes[state.round], spinning: false };
  if (reducedMotion) return { label: themes[state.round], spinning: true };
  const step = Math.floor(Math.max(0, now - state.themeIntro.startedAt) / THEME_CYCLE_MS);
  const seed = state.themeIntro.seed || 0;
  const index = (seed + step * 7) % dummyThemes.length;
  return { label: dummyThemes[index], spinning: true };
}
