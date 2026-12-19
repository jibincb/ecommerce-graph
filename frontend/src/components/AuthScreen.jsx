import { useState } from "react";
import { ArrowLeft, KeyRound, Loader2, User } from "lucide-react";
import { ENV_API_URL } from "../api/client";
import { cleanUrl } from "../utils/format";

export default function AuthScreen({
  apiUrl,
  urlInput,
  onUrlInputChange,
  onApiUrlSave,
  initialNotice,
  initialResetToken,
  onResetComplete,
  onLoggedIn,
}) {
  const [mode, setMode] = useState(initialResetToken ? "reset" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("merchant");
  const [claimStore, setClaimStore] = useState("");
  const [resetToken, setResetToken] = useState(initialResetToken || "");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [notice, setNotice] = useState(
    initialResetToken
      ? "Enter a new password for your account below."
      : initialNotice || ""
  );
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [showApiConfig, setShowApiConfig] = useState(false);

  const switchMode = (nextMode, nextNotice = "") => {
    setMode(nextMode);
    setErr("");
    setNotice(nextNotice);
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setNotice("");
    const activeUrl = cleanUrl(urlInput || apiUrl);
    onApiUrlSave(activeUrl);

    try {
      if (mode === "forgot") {
        const res = await fetch(`${activeUrl}/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);

        if (data.dev_reset_token) {
          setResetToken(data.dev_reset_token);
          setMode("reset");
          setNotice(
            "Local dev mode: email is not configured, so your reset code has been pre-filled below."
          );
          return;
        }

        setNotice(
          data.message ||
            "If an account exists for that email, we've sent a password reset link."
        );
        return;
      }

      if (mode === "reset") {
        if (newPassword.length < 6) {
          throw new Error("New password must be at least 6 characters.");
        }
        if (newPassword !== confirmPassword) {
          throw new Error("Passwords do not match.");
        }
        const res = await fetch(`${activeUrl}/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token: resetToken.trim(),
            new_password: newPassword,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);

        setResetToken("");
        setNewPassword("");
        setConfirmPassword("");
        setPassword("");
        onResetComplete?.();
        setMode("login");
        setNotice(
          data.message || "Your password has been updated. Sign in with your new password."
        );
        return;
      }

      if (mode === "register") {
        const res = await fetch(`${activeUrl}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            password,
            name,
            role,
            store_id: claimStore.trim() || null,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);

        const assignedStore = data.stores?.[0] || "your new store";
        setPassword("");
        setMode("login");
        setNotice(
          `Account created for ${data.user.email} (workspace: "${assignedStore}"). Sign in to upload your orders.`
        );
        return;
      }

      const res = await fetch(`${activeUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      onLoggedIn(data.access_token, data.user, data.stores);
    } catch (error) {
      setErr(error.message);
    } finally {
      setBusy(false);
    }
  };

  const isRecoveryMode = mode === "forgot" || mode === "reset";

  return (
    <div className="flex min-h-screen flex-col justify-center bg-page px-4 py-10 font-sans antialiased">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-mint px-3 py-1 text-xs font-semibold text-pine-dark">
            <User className="h-3.5 w-3.5" />
            D2C Repeat-Revenue Analytics
          </span>
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink">Blutrix Store Insights</h1>
          <p className="mt-1 text-sm text-muted">
            See what to sell first, next, and together from your store's order history.
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-white p-6 shadow-sm">
          {!isRecoveryMode ? (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 rounded-xl border border-line bg-page p-1"
            >
              {[
                ["login", "Sign in"],
                ["register", "Create account"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mode === id}
                  onClick={() => switchMode(id)}
                  className={`rounded-lg py-2 text-sm font-semibold ${
                    mode === id ? "bg-pine text-white" : "text-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-pine" />
                <h2 className="text-sm font-bold text-ink">
                  {mode === "forgot" ? "Reset your password" : "Set a new password"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => switchMode("login")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-pine hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </button>
            </div>
          )}

          {notice && (
            <p className="mt-4 rounded-xl bg-mint px-3.5 py-2.5 text-xs font-medium text-pine-dark">
              {notice}
            </p>
          )}

          {err && (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              {err}
            </p>
          )}

          <form onSubmit={submit} className="mt-5 space-y-4">
            {mode === "forgot" && (
              <>
                <p className="text-xs text-muted">
                  Enter your account email and we'll send you a password reset link and code (valid for 30 minutes).
                </p>
                <label className="block text-xs font-semibold text-muted">
                  Work email
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@brand.com"
                    className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-pine px-4 py-2.5 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
                  {busy ? "Sending..." : "Send reset link"}
                </button>

                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => switchMode("reset")}
                    className="text-xs font-semibold text-pine hover:underline"
                  >
                    Already have a reset code?
                  </button>
                </div>
              </>
            )}

            {mode === "reset" && (
              <>
                <label className="block text-xs font-semibold text-muted">
                  Reset code
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste reset code from your email"
                    className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 font-mono text-xs text-ink"
                  />
                </label>

                <label className="block text-xs font-semibold text-muted">
                  New password
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                  />
                </label>

                <label className="block text-xs font-semibold text-muted">
                  Confirm new password
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-pine px-4 py-2.5 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
                  {busy ? "Updating password..." : "Update password"}
                </button>
              </>
            )}

            {!isRecoveryMode && (
              <>
                {mode === "register" && (
                  <>
                    <label className="block text-xs font-semibold text-muted">
                      Your name
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Alex Rivera"
                        className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="block text-xs font-semibold text-muted">
                        Account type
                        <select
                          value={role}
                          onChange={(e) => setRole(e.target.value)}
                          className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                        >
                          <option value="merchant">Brand / Merchant</option>
                          <option value="agency">Agency</option>
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-muted">
                        Store name (optional)
                        <input
                          type="text"
                          value={claimStore}
                          onChange={(e) => setClaimStore(e.target.value)}
                          placeholder="Auto-create blank store"
                          className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                        />
                      </label>
                    </div>
                  </>
                )}

                <label className="block text-xs font-semibold text-muted">
                  Work email
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@brand.com"
                    className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                  />
                </label>

                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="auth-password"
                      className="text-xs font-semibold text-muted"
                    >
                      Password
                    </label>
                    {mode === "login" && (
                      <button
                        type="button"
                        onClick={() => switchMode("forgot")}
                        className="text-xs font-semibold text-pine hover:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-pine px-4 py-2.5 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
                  {busy
                    ? "Please wait..."
                    : mode === "register"
                      ? "Create free account"
                      : "Sign in"}
                </button>
              </>
            )}
          </form>

          {!ENV_API_URL && (
            <div className="mt-5 border-t border-line pt-3 text-center">
              <button
                type="button"
                onClick={() => setShowApiConfig((v) => !v)}
                className="text-xs font-medium text-muted hover:text-ink"
              >
                {showApiConfig ? "Hide connection settings" : "Advanced connection"}
              </button>
              {showApiConfig && (
                <div className="mt-2 flex gap-2">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => onUrlInputChange(e.target.value)}
                    placeholder="http://127.0.0.1:8000"
                    className="min-w-0 flex-1 rounded-lg border border-line bg-page px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => onApiUrlSave(urlInput)}
                    className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-pine"
                  >
                    Save
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
