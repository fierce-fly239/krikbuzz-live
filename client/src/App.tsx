import { useEffect, useState } from "react";
import { api, getToken, setToken, type User } from "./api";
import { AuthForm } from "./AuthForm";

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(Boolean(getToken()));

  useEffect(() => {
    if (!getToken()) return;
    api<{ user: User }>("/api/auth/me")
      .then(({ user }) => setUser(user))
      .catch(() => setToken(null))
      .finally(() => setChecking(false));
  }, []);

  function logout() {
    setToken(null);
    setUser(null);
  }

  return (
    <>
      <header className="topbar">
        <h1>Krikbuzz <span>Live</span></h1>
        {user && (
          <div className="who">
            <span>{user.name}{user.role === "admin" && " (admin)"}</span>
            <button className="link" onClick={logout}>Log out</button>
          </div>
        )}
      </header>
      <main>
        {checking ? (
          <p className="muted" role="status">Loading…</p>
        ) : user ? (
          <section className="card">
            <h2>Welcome, {user.name}</h2>
            <p className="muted">The live match centre is coming next.</p>
          </section>
        ) : (
          <AuthForm onDone={setUser} />
        )}
      </main>
    </>
  );
}
