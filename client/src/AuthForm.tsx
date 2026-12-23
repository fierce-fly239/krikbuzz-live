import { useState, type FormEvent } from "react";
import { api, setToken, type User } from "./api";

export function AuthForm({ onDone }: { onDone: (user: User) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError("");
    try {
      const { token, user } = await api<{ token: string; user: User }>(`/api/auth/${mode}`, { body: form });
      setToken(token);
      onDone(user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card auth" onSubmit={submit} aria-labelledby="auth-title">
      <h2 id="auth-title">{mode === "login" ? "Log in" : "Create an account"}</h2>
      {mode === "signup" && (
        <label>
          Name
          <input name="name" required maxLength={50} autoComplete="name" />
        </label>
      )}
      <label>
        Email
        <input name="email" type="email" required autoFocus autoComplete="email" />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          required
          minLength={mode === "signup" ? 8 : 1}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
        />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? "Please wait…" : mode === "login" ? "Log in" : "Sign up"}
      </button>
      <button type="button" className="link" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
        {mode === "login" ? "New here? Create an account" : "Have an account? Log in"}
      </button>
    </form>
  );
}
