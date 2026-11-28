import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { signIn, signUp } from "../lib/auth";

export function AuthPage({ mode }: { mode: "signin" | "signup" }) {
  const nav = useNavigate();
  const config = useQuery({ queryKey: ["config"], queryFn: () => fetch("/api/config").then((r) => r.json() as Promise<{ google: boolean }>) });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = mode === "signup" ? await signUp.email({ name: name || email.split("@")[0]!, email, password }) : await signIn.email({ email, password });
    setBusy(false);
    if (res.error) setError(res.error.message ?? "Something went wrong");
    else nav("/");
  };

  return (
    <div className="flex min-h-[80vh] items-center justify-center px-4">
      <div className="card w-full max-w-sm space-y-5 p-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold">{mode === "signup" ? "Create your account" : "Welcome back"}</h1>
          <p className="mt-1 text-sm text-slate-500">{mode === "signup" ? "Free. Your progress syncs across devices." : "Sign in to keep studying."}</p>
        </div>
        {config.data?.google && (
          <>
            <button className="btn btn-outline w-full py-2.5" onClick={() => signIn.social({ provider: "google", callbackURL: "/" })}>
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
              Continue with Google
            </button>
            <div className="flex items-center gap-3 text-xs text-slate-400"><div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />or<div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" /></div>
          </>
        )}
        <form onSubmit={submit} className="space-y-3">
          {mode === "signup" && <input className="input" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}
          <input className="input" type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          <input className="input" type="password" required minLength={8} placeholder="Password (8+ characters)" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button className="btn btn-primary w-full py-2.5" disabled={busy}>{busy ? "…" : mode === "signup" ? "Create account" : "Sign in"}</button>
        </form>
        <p className="text-center text-sm text-slate-500">
          {mode === "signup" ? <>Already have an account? <Link className="text-cyan-700 underline" to="/signin">Sign in</Link></> : <>New here? <Link className="text-cyan-700 underline" to="/signup">Create an account</Link></>}
        </p>
      </div>
    </div>
  );
}
