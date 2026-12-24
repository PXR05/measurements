const STORAGE_KEY = "measurements-snapshot";

export function isSnapshotBuild(): boolean {
  return import.meta.env.VITE_SNAPSHOT_MODE === "true";
}

export function isSnapshotMode(): boolean {
  if (isSnapshotBuild()) return true;
  if (typeof window === "undefined") return false;
  if (window.__MEASUREMENTS_SNAPSHOT__ === true) return true;
  try {
    const params = new URLSearchParams(window.location.search);
    const flag = params.get("snapshot");
    if (flag === "1") {
      sessionStorage.setItem(STORAGE_KEY, "1");
      return true;
    }
    if (flag === "0") {
      sessionStorage.removeItem(STORAGE_KEY);
      return false;
    }
    return sessionStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}
