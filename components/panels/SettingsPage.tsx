"use client";

import { useEffect, useState } from "react";
import {
  Users,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  ExternalLink,
  LogOut,
  KeyRound,
  RefreshCw,
  UserRound,
  Lock,
  BadgeCheck,
  MapPinned,
  X,
} from "lucide-react";
import {
  ROLE_LABELS,
  canManageUsers,
  canReviewDeletions,
  hasNationalSurveyScope,
  type UserProfile,
} from "@/components/helpers";
import { authFetch } from "@/lib/authClient";
import type { NavModule } from "./LeftNav";
import UserManagementPanel from "./UserManagementPanel";
import DeletionApprovalsPanel from "./DeletionApprovalsPanel";

export type SettingsSection = "account" | "security" | "users" | "approvals" | "collector";

const SECTION_PARAM = "section";

const SECTIONS: { id: SettingsSection; label: string; description: string; icon: React.ReactNode }[] = [
  { id: "account", label: "Account", description: "Your profile, role and survey scope", icon: <UserRound size={16} /> },
  { id: "security", label: "Security", description: "Manage your password and dashboard session", icon: <Lock size={16} /> },
  { id: "users", label: "Users", description: "Provision accounts and assign province or district scope", icon: <Users size={16} /> },
  { id: "approvals", label: "Deletion approvals", description: "Review pending soft-delete requests on the supervisor chain", icon: <ShieldAlert size={16} /> },
  { id: "collector", label: "Collector App", description: "Install or preview the offline field collector", icon: <Smartphone size={16} /> },
];

function isSettingsSection(value: string | null): value is SettingsSection {
  return SECTIONS.some((s) => s.id === value);
}

/** The `?section=` value in the address bar, if it names a settings section. */
export function readSettingsSectionFromUrl(): SettingsSection | null {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get(SECTION_PARAM);
  return isSettingsSection(value) ? value : null;
}

/** Put a settings section in the address bar, or remove it with `null`. */
export function writeSettingsSectionToUrl(section: SettingsSection | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (section) url.searchParams.set(SECTION_PARAM, section);
  else url.searchParams.delete(SECTION_PARAM);
  window.history.replaceState(window.history.state, "", url.toString());
}

function canSeeSection(user: UserProfile, section: SettingsSection): boolean {
  // System Developer sees every Settings section (Account, Security, Users, Approvals, Collector).
  if (user.role === "developer") return true;
  if (section === "users") return canManageUsers(user);
  if (section === "approvals") return canReviewDeletions(user);
  return true;
}

function scopeLine(user: UserProfile): string {
  if (user.is_training_account) {
    return "Training login — this session can see all live survey records on the server.";
  }
  if (hasNationalSurveyScope(user)) {
    return user.role === "developer"
      ? "National scope — all provinces, users, approvals, and system internals."
      : "National scope — all provinces.";
  }
  if (user.role === "provincial_coordinator") {
    return user.province ? `Provincial scope — ${user.province}.` : "Provincial scope — province is not set on this account.";
  }
  if (user.role === "district_coordinator" || user.role === "data_collector") {
    const bits = [user.district, user.province].filter(Boolean);
    return bits.length
      ? `District scope — ${bits.join(", ")}.`
      : "District scope — jurisdiction is not set on this account.";
  }
  return "Survey access follows this account's role.";
}

function scopeValue(user: UserProfile): string {
  if (user.is_training_account) return "All records";
  if (hasNationalSurveyScope(user)) return "National";
  if (user.role === "provincial_coordinator") return user.province?.trim() || "Not set";
  if (user.role === "district_coordinator" || user.role === "data_collector") return user.district?.trim() || "Not set";
  return "By role";
}

const buttonBase: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  borderRadius: 8,
  padding: "6px 12px",
  fontSize: 12,
  fontWeight: 700,
  cursor: "pointer",
  fontFamily: "var(--font-body)",
  textDecoration: "none",
  whiteSpace: "nowrap",
};
const primaryButton: React.CSSProperties = { ...buttonBase, background: "var(--green)", color: "var(--text-white)", border: "1px solid var(--green)" };
const outlineButton: React.CSSProperties = { ...buttonBase, background: "var(--bg-card)", color: "var(--green)", border: "1px solid var(--green)" };
const greyButton: React.CSSProperties = { ...buttonBase, background: "var(--bg-app)", color: "var(--text-secondary)", border: "1px solid var(--border)" };
const dangerButton: React.CSSProperties = { ...buttonBase, background: "var(--bg-card)", color: "var(--poor)", border: "1px solid rgba(220,38,38,0.35)" };

function StatusChip({ tone, children }: { tone: "success" | "neutral"; children: React.ReactNode }) {
  const success = tone === "success";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "2px 7px",
        borderRadius: 6,
        fontSize: 10.5,
        fontWeight: 700,
        background: success ? "var(--bg-active)" : "var(--bg-app)",
        color: success ? "var(--green)" : "var(--text-muted)",
        border: "1px solid var(--border)",
      }}
    >
      {success && <BadgeCheck size={12} />}
      {children}
    </span>
  );
}

function SettingCard({ title, description, children, below }: {
  title: string;
  description: React.ReactNode;
  children?: React.ReactNode;
  below?: React.ReactNode;
}) {
  return (
    <div className="settings-card">
      <div className="settings-card-row">
        <div style={{ minWidth: 0, flex: "1 1 260px" }}>
          <div style={{ fontFamily: "var(--font-title)", fontSize: 13.5, fontWeight: 700, color: "var(--text-primary)" }}>{title}</div>
          <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.4, marginTop: 1 }}>{description}</div>
        </div>
        {children && <div className="settings-card-actions">{children}</div>}
      </div>
      {below}
    </div>
  );
}

function StatCard({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 8, padding: "10px 12px", boxShadow: "var(--shadow-sm)", minWidth: 0, display: "flex", alignItems: "center", gap: 10 }}>
      <div style={{ width: 30, height: 30, flexShrink: 0, borderRadius: "50%", background: "var(--bg-active)", color: "var(--green)", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {icon}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontFamily: "var(--font-title)", fontSize: 15, fontWeight: 800, color: "var(--text-primary)", lineHeight: 1.2, overflowWrap: "anywhere" }}>
          {value}
        </div>
        <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 1 }}>{label}</div>
      </div>
    </div>
  );
}

function CardValue({ children }: { children: React.ReactNode }) {
  return <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)", overflowWrap: "anywhere" }}>{children}</span>;
}

export default function SettingsPage({
  currentUser,
  initialSection = "account",
  onNavSelect,
  onClose,
  onRefreshRecords,
  records,
  onSelectRecord,
  onRefreshProfile,
  onSignOut,
  onToast,
}: {
  currentUser: UserProfile;
  initialSection?: SettingsSection;
  onNavSelect?: (m: NavModule) => void;
  onClose?: () => void;
  onRefreshRecords?: () => void;
  records?: any[];
  onSelectRecord?: (record: any) => void;
  onRefreshProfile?: () => Promise<void>;
  onSignOut?: () => void;
  onToast?: (msg: string, type: "success" | "error" | "info") => void;
}) {
  const visibleSections = SECTIONS.filter((s) => canSeeSection(currentUser, s.id));
  const [section, setSection] = useState<SettingsSection>(() => readSettingsSectionFromUrl() ?? initialSection);
  const activeSection = visibleSections.find((s) => s.id === section) ?? visibleSections[0];

  const [editingPassword, setEditingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Keep ?section= in step with the sub-nav; drop it when Settings closes.
  useEffect(() => {
    writeSettingsSectionToUrl(activeSection.id);
    return () => writeSettingsSectionToUrl(null);
  }, [activeSection.id]);

  const resetPasswordForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirm("");
    setEditingPassword(false);
  };

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      onToast?.("New password must be at least 8 characters.", "error");
      return;
    }
    if (newPassword !== confirm) {
      onToast?.("New password and confirmation do not match.", "error");
      return;
    }
    setSaving(true);
    try {
      const res = await authFetch("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Password change failed.");
      resetPasswordForm();
      onToast?.(data.message || "Password updated.", "success");
    } catch (err: any) {
      onToast?.(err.message || "Password change failed.", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    if (!onRefreshProfile) return;
    setRefreshing(true);
    try {
      await onRefreshProfile();
    } finally {
      setRefreshing(false);
    }
  };

  const selectSection = (id: SettingsSection) => {
    if (id !== "security") resetPasswordForm();
    setSection(id);
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "8px 10px",
    border: "1px solid var(--border)",
    borderRadius: 8,
    fontSize: 13,
    fontFamily: "var(--font-body)",
    color: "var(--text-primary)",
    background: "var(--bg-card)",
    marginTop: 4,
  };
  const labelStyle: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: "var(--text-muted)" };

  const breadcrumbButton: React.CSSProperties = {
    background: "none",
    border: "none",
    padding: 0,
    font: "inherit",
    color: "var(--text-muted)",
    cursor: "pointer",
  };

  return (
    <div className="settings-page">
      <header className="settings-header">
        <div style={{ minWidth: 0 }}>
          <h1 style={{ fontFamily: "var(--font-title)", fontSize: 19, fontWeight: 800, color: "var(--text-primary)", margin: 0 }}>General Settings</h1>
          <nav aria-label="Breadcrumb" style={{ fontSize: 12.5, marginTop: 2, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, color: "var(--text-muted)" }}>
            <button type="button" style={breadcrumbButton} onClick={() => onNavSelect?.("dashboard")}>Dashboard</button>
            <span aria-hidden="true">/</span>
            <button type="button" style={breadcrumbButton} onClick={() => selectSection(visibleSections[0].id)}>Settings</button>
            <span aria-hidden="true">/</span>
            <span aria-current="page" style={{ color: "var(--text-primary)", fontWeight: 600 }}>{activeSection.label}</span>
          </nav>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {onRefreshProfile && (
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Reload account details"
              title="Reload account details"
              style={{ ...greyButton, background: "var(--bg-card)", padding: 7, cursor: refreshing ? "wait" : "pointer" }}
            >
              <RefreshCw size={14} className={refreshing ? "spin-icon" : ""} />
            </button>
          )}
          {onClose && (
            <button type="button" onClick={onClose} style={{ ...greyButton, background: "var(--bg-card)" }}>
              Back to map <X size={13} />
            </button>
          )}
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-subnav" aria-label="Settings sections">
          {visibleSections.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`settings-subnav-item${s.id === activeSection.id ? " active" : ""}`}
              aria-current={s.id === activeSection.id ? "page" : undefined}
              onClick={() => selectSection(s.id)}
            >
              {s.icon}
              {s.label}
            </button>
          ))}
        </nav>

        <section className="settings-content" aria-labelledby="settings-section-title">
          {/* Users and approvals bring their own heading and toolbar */}
          {activeSection.id !== "users" && activeSection.id !== "approvals" && (
          <div className="settings-section-head">
            <div style={{ minWidth: 0 }}>
              <h2 id="settings-section-title" style={{ fontFamily: "var(--font-title)", fontSize: 15, fontWeight: 700, color: "var(--text-primary)", margin: 0 }}>
                {activeSection.label}
              </h2>
              <p style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: "2px 0 0" }}>{activeSection.description}</p>
            </div>
            {activeSection.id === "security" && editingPassword && (
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" onClick={resetPasswordForm} style={greyButton}>Cancel</button>
                <button
                  type="submit"
                  form="settings-password-form"
                  disabled={saving}
                  style={{ ...primaryButton, cursor: saving ? "not-allowed" : "pointer", opacity: saving ? 0.7 : 1 }}
                >
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            )}
          </div>
          )}

          {activeSection.id === "account" && (
            <>
              <div className="settings-stats">
                <StatCard icon={<ShieldCheck size={15} />} value={ROLE_LABELS[currentUser.role] || currentUser.role} label="Role" />
                <StatCard icon={<MapPinned size={15} />} value={scopeValue(currentUser)} label="Survey scope" />
                <StatCard icon={<BadgeCheck size={15} />} value={currentUser.is_active ? "Active" : "Inactive"} label="Account status" />
              </div>
              <div className="settings-card-list">
                <SettingCard title="Full name" description="The name shown on surveys and approvals">
                  <CardValue>{currentUser.full_name || "—"}</CardValue>
                </SettingCard>
                <SettingCard title="Email address" description="The sign-in address for the web dashboard and the collector app">
                  <CardValue>{currentUser.email || "—"}</CardValue>
                  <StatusChip tone={currentUser.email ? "success" : "neutral"}>{currentUser.email ? "Set" : "Not set"}</StatusChip>
                </SettingCard>
                <SettingCard title="Province" description="The province assigned to this account">
                  <CardValue>{currentUser.province?.trim() || "—"}</CardValue>
                </SettingCard>
                <SettingCard title="District" description="The district assigned to this account">
                  <CardValue>{currentUser.district?.trim() || "—"}</CardValue>
                </SettingCard>
                <SettingCard title="Survey access" description={scopeLine(currentUser)} />
                {currentUser.is_training_account && (
                  <SettingCard title="Account type" description="A shared login for training sessions">
                    <StatusChip tone="neutral">Training</StatusChip>
                  </SettingCard>
                )}
                {currentUser.is_super_admin && (
                  <SettingCard title="Controller" description="This account has full control of the dashboard">
                    <StatusChip tone="success">Super admin</StatusChip>
                  </SettingCard>
                )}
              </div>
            </>
          )}

          {activeSection.id === "security" && (
            <div className="settings-card-list">
              {currentUser.is_training_account ? (
                <SettingCard title="Password" description="The training login does not change its password from this page.">
                  <StatusChip tone="neutral">Locked</StatusChip>
                </SettingCard>
              ) : (
                <SettingCard
                  title="Password"
                  description="Set a unique password of at least 8 characters to protect the account"
                  below={editingPassword && (
                    <form id="settings-password-form" onSubmit={handlePassword} style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 360, marginTop: 16 }}>
                      <label style={labelStyle}>
                        Current password
                        <input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required style={inputStyle} />
                      </label>
                      <label style={labelStyle}>
                        New password
                        <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} style={inputStyle} />
                      </label>
                      <label style={labelStyle}>
                        Confirm new password
                        <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={8} style={inputStyle} />
                      </label>
                    </form>
                  )}
                >
                  {!editingPassword && (
                    <button type="button" onClick={() => setEditingPassword(true)} style={outlineButton}>
                      <KeyRound size={14} /> Change Password
                    </button>
                  )}
                </SettingCard>
              )}
              <SettingCard title="Inactivity sign-out" description="The dashboard signs out after 15 minutes of inactivity.">
                <CardValue>15 minutes</CardValue>
                <StatusChip tone="success">Always On</StatusChip>
              </SettingCard>
              {onSignOut && (
                <SettingCard title="Sign out" description="End this session now to lock the workstation.">
                  <button type="button" onClick={onSignOut} style={dangerButton}>
                    <LogOut size={14} /> Sign out
                  </button>
                </SettingCard>
              )}
            </div>
          )}

          {activeSection.id === "users" && (
            <div id="settings-section-title" aria-label="Users">
              <UserManagementPanel currentUser={currentUser} onToast={(msg, type) => onToast?.(msg, type)} records={records} onSelectRecord={onSelectRecord} />
            </div>
          )}

          {activeSection.id === "approvals" && (
            <div id="settings-section-title" aria-label="Deletion approvals">
              <DeletionApprovalsPanel currentUser={currentUser} onToast={(msg, type) => onToast?.(msg, type)} onRefreshRecords={onRefreshRecords} />
            </div>
          )}

          {activeSection.id === "collector" && (
            <div className="settings-card-list">
              <SettingCard title="Android APK" description="Download the collector for offline survey collection.">
                <a href="/download" target="_blank" rel="noopener noreferrer" style={primaryButton}>
                  <ExternalLink size={13} /> Download page
                </a>
              </SettingCard>
              <SettingCard title="Browser preview" description="Preview the collector forms in a browser before installing.">
                <a href="/collector" target="_blank" rel="noopener noreferrer" style={outlineButton}>
                  <Smartphone size={13} /> Preview in browser
                </a>
              </SettingCard>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
