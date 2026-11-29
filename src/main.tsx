import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import { useSession } from "./lib/auth";
import { useCatalog, useWorld } from "./lib/data";
import { Dashboard } from "./pages/Dashboard";
import { Study } from "./pages/Study";
import { Explore } from "./pages/Explore";
import { Settings } from "./pages/Settings";
import { AuthPage } from "./pages/Auth";
import { WorldMap } from "./components/WorldMap";
import { UpdatePrompt } from "./components/UpdatePrompt";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function App() {
  const { data: session, isPending } = useSession();
  const signedIn = !!session;
  if (isPending) return null;
  const guard = (el: React.ReactNode) => (signedIn ? el : <Navigate to="/signin" replace />);

  return (
    <div className="min-h-full">
      <Header signedIn={signedIn} />
      <Routes>
        <Route path="/" element={signedIn ? <Dashboard name={session.user.name} /> : <Landing />} />
        <Route path="/study" element={guard(<Study />)} />
        <Route path="/explore" element={<Explore signedIn={signedIn} />} />
        <Route path="/settings" element={guard(<Settings email={session?.user.email} />)} />
        <Route path="/signin" element={signedIn ? <Navigate to="/" replace /> : <AuthPage mode="signin" />} />
        <Route path="/signup" element={signedIn ? <Navigate to="/" replace /> : <AuthPage mode="signup" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <UpdatePrompt />
    </div>
  );
}

function Header({ signedIn }: { signedIn: boolean }) {
  const link = ({ isActive }: { isActive: boolean }) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium ${isActive ? "bg-slate-200 text-slate-900 dark:bg-slate-800 dark:text-white" : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"}`;
  return (
    <header className="sticky top-0 z-30 border-b pt-[env(safe-area-inset-top)] border-slate-200 bg-white/85 backdrop-blur dark:border-slate-800 dark:bg-slate-950/85">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:px-4">
        <Link to="/" className="mr-2 flex items-center gap-2 font-bold">
          <img src="/favicon.svg" alt="" className="h-7 w-7" /> <span className="hidden sm:inline">Geo</span>
        </Link>
        {signedIn ? (
          <>
            <NavLink to="/" end className={link}>Home</NavLink>
            <NavLink to="/study" className={link}>Study</NavLink>
            <NavLink to="/explore" className={link}>Explore</NavLink>
            <div className="flex-1" />
            <NavLink to="/settings" className={link}>Settings</NavLink>
          </>
        ) : (
          <>
            <NavLink to="/explore" className={link}>Explore</NavLink>
            <div className="flex-1" />
            <NavLink to="/signin" className={link}>Sign in</NavLink>
            <Link to="/signup" className="btn btn-primary py-1.5">Get started</Link>
          </>
        )}
      </div>
    </header>
  );
}

function Landing() {
  const { data: world } = useWorld();
  const { data: catalog } = useCatalog();
  const features = [
    ["Click, don't flip", "Find countries on a real, zoomable map, so tiny island nations finally make sense."],
    ["Flags that stop blurring together", "Pick the right flag from its actual look-alikes: Chad or Romania? Indonesia or Monaco?"],
    ["Spaced repetition (FSRS)", "The same algorithm modern Anki uses schedules every card at the moment you're about to forget it."],
    ["Memory hooks", "Curated mnemonics, plus your own, appear right when you miss a card."],
    ["Bring your Anki history", "Import Ultimate Geography and pick up exactly where you left off."],
    ["Always current", "Built from Wikidata, Natural Earth, GeoNames, CLDR and the World Bank, refreshed regularly."],
  ];
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div>
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">Learn every country. <span className="text-cyan-700 dark:text-cyan-400">For good.</span></h1>
          <p className="mt-4 text-lg text-slate-600 dark:text-slate-400">
            Locations, capitals, flags and languages of all {catalog?.countries.filter((c) => c.pack === "core").length ?? 197} countries, with spaced repetition that remembers what you forget.
          </p>
          <div className="mt-6 flex gap-3">
            <Link to="/signup" className="btn btn-primary px-6 py-3 text-base">Start learning, free</Link>
            <Link to="/explore" className="btn btn-outline px-6 py-3 text-base">Explore the map</Link>
          </div>
        </div>
        {world && <WorldMap world={world} interactive={false} className="aspect-[96/50] w-full shadow-xl" unitClass={(p) => (["BRA", "KAZ", "AUS", "EGY", "CAN", "IDN", "FRA"].includes(p.e ?? "") ? "learned-2" : undefined)} />}
      </div>
      <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {features.map(([t, d]) => (
          <div key={t} className="card p-5">
            <h3 className="font-semibold">{t}</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{d}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
