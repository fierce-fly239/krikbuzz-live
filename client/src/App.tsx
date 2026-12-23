import { useEffect, useState } from "react";
import { api, getToken, setToken, type User } from "./api";
import { AuthForm } from "./AuthForm";
import { MatchCentre } from "./MatchCentre";

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [showAuth, setShowAuth] = useState(false);

  useEffect(() => {
    if (!getToken()) return;
    api<{ user: User }>("/api/auth/me")
      .then(({ user }) => setUser(user))
      .catch(() => setToken(null));
  }, []);

  function logout() {
    setToken(null);
    setUser(null);
  }

  function openLogin() {
    setShowAuth(true);
    window.scrollTo({ top: 0 });
  }

  return (
    <>
      <header className="topbar">
        <h1>Krikbuzz <span>Live</span></h1>
        <div className="who">
          {user ? (
            <>
              <span>{user.name}{user.role === "admin" && " (admin)"}</span>
              <button className="link" onClick={logout}>Log out</button>
            </>
          ) : (
            <button className="link" onClick={() => setShowAuth((v) => !v)} aria-expanded={showAuth}>
              {showAuth ? "Close" : "Log in"}
            </button>
          )}
        </div>
      </header>
      <main>
        {!user && showAuth && (
          <AuthForm
            onDone={(u) => {
              setUser(u);
              setShowAuth(false);
            }}
          />
        )}
        {/* Everyone can watch; predicting and chatting need a login. */}
        <MatchCentre matchId="demo" user={user} onLogin={openLogin} />
      </main>
    </>
  );
}
