export function enableWakeLock() {
  let lock = null;
  let requesting = false;
  async function acquire() {
    if (!navigator.wakeLock || document.visibilityState !== "visible" || lock || requesting) return;
    requesting = true;
    try {
      lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => { lock = null; });
    } catch {
      // Wake locks are optional and may be denied by the browser or device.
    } finally {
      requesting = false;
    }
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void acquire(); });
  document.addEventListener("pointerdown", () => { void acquire(); });
  void acquire();
}
