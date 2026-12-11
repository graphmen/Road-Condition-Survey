import React, { useState } from "react";
import { AlertCircle, Key, LogOut, ShieldCheck } from "lucide-react";
import { assetUrl } from "../lib/assets";
import type { MobileUserProfile } from "../lib/auth";
import { getMobileAuthToken, mobileAuthFetch, saveMobileAuth } from "../lib/auth";
import { resolveAuthApiBase } from "../lib/serverConfig";

interface ChangePasswordScreenProps {
  serverUrl: string;
  user: MobileUserProfile;
  initialCurrentPassword?: string;
  onPasswordChanged: (user: MobileUserProfile) => void;
  onSignOut: () => void;
}

export function ChangePasswordScreen({
  serverUrl,
  user,
  initialCurrentPassword = "",
  onPasswordChanged,
  onSignOut,
}: ChangePasswordScreenProps) {
  const [currentPassword, setCurrentPassword] = useState(initialCurrentPassword);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (!currentPassword) {
      setError("Enter your current password.");
      return;
    }
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const response = await mobileAuthFetch(resolveAuthApiBase(serverUrl), "/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        setError(data?.error || "Could not update password. Try again.");
        return;
      }

      const token = getMobileAuthToken();
      if (!token) {
        setError("Your session ended. Sign in again.");
        return;
      }
      const updatedUser = { ...user, must_change_password: false };
      saveMobileAuth(updatedUser, token);
      onPasswordChanged(updatedUser);
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mobile-app-shell" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <header className="mobile-header">
        <div className="mobile-logo-group">
          <img src={assetUrl("coat_of_arms.png")} alt="Coat of Arms" className="mobile-coat" />
          <div className="mobile-header-title-container">
            <h1 className="mobile-header-title">MOTID COLLECT</h1>
            <span className="mobile-header-subtitle">Secure Sign In</span>
          </div>
        </div>
      </header>

      <main className="mobile-content" style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
        <section style={{ width: "100%", maxWidth: 400, background: "var(--bg-card)", borderRadius: "var(--radius-lg)", border: "1px solid var(--border-color)", padding: 20 }}>
          <div style={{ textAlign: "center", marginBottom: 16 }}>
            <ShieldCheck size={28} color="var(--accent-emerald)" style={{ marginBottom: 8 }} aria-hidden />
            <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>Change your password</h2>
            <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 6, lineHeight: 1.45 }}>
              Signed in as <strong style={{ color: "var(--text-primary)" }}>{user.full_name || user.email || "your account"}</strong>.
              Choose a new password before continuing to the survey app.
            </p>
          </div>

          {error && (
            <div role="alert" style={{ background: "rgba(220,38,38,0.1)", border: "1px solid rgba(220,38,38,0.3)", color: "var(--accent-rose)", borderRadius: 8, padding: 10, fontSize: 11, marginBottom: 12, display: "flex", gap: 8, alignItems: "center" }}>
              <AlertCircle size={16} /> {error}
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="mobile-form-group">
              <label className="mobile-label" htmlFor="current-password">Current password</label>
              <input
                id="current-password"
                type="password"
                className="mobile-input"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
              />
            </div>
            <div className="mobile-form-group">
              <label className="mobile-label" htmlFor="new-password">New password</label>
              <input
                id="new-password"
                type="password"
                className="mobile-input"
                autoComplete="new-password"
                minLength={8}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </div>
            <div className="mobile-form-group">
              <label className="mobile-label" htmlFor="confirm-password">Confirm new password</label>
              <input
                id="confirm-password"
                type="password"
                className="mobile-input"
                autoComplete="new-password"
                minLength={8}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </div>
            <button type="submit" className="mobile-btn" disabled={loading} style={{ marginTop: 4 }}>
              <Key size={14} />
              <span>{loading ? "Updating..." : "Change password and continue"}</span>
            </button>
            <button type="button" className="mobile-btn secondary" disabled={loading} onClick={onSignOut}>
              <LogOut size={14} />
              <span>Sign out</span>
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}