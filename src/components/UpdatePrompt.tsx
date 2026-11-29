import { useRegisterSW } from "virtual:pwa-register/react";

/** After a deploy, the installed app offers to reload into the new version instead of switching mid-review. */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      // Home-screen apps stay open for days and iOS only checks on a cold launch,
      // so also check hourly and whenever the app comes back to the foreground.
      let last = 0;
      const check = () => {
        if (Date.now() - last < 10e3 || !navigator.onLine) return;
        last = Date.now();
        reg.update().catch(() => {});
      };
      setInterval(check, 3600e3);
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
    },
  });
  if (!needRefresh) return null;
  return (
    <div role="status" className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-sm items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white shadow-xl dark:bg-slate-800">
      <span className="flex-1">A new version is available.</span>
      <button className="btn btn-primary px-3 py-1" onClick={() => updateServiceWorker(true)}>Reload</button>
      <button className="text-slate-400 hover:text-white" onClick={() => setNeedRefresh(false)} aria-label="Dismiss">✕</button>
    </div>
  );
}
