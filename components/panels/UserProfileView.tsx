"use client";

import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Copy,
  KeyRound,
  LogOut,
  MapPin,
  Pencil,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import {
  ROLE_LABELS,
  canProvisionRole,
  formatStatusLabel,
  getAssetName,
  getAssetType,
  getRecordStatus,
  getStatusColor,
  getSurveyId,
  isSuperAdmin,
  type UserProfile,
  type UserRole,
} from "@/components/helpers";
import { authFetch } from "@/lib/authClient";
import { useReferenceData } from "@/lib/referenceData";
import ListPager, { LIST_FILTER } from "./ListPager";

const SURVEY_PAGE_SIZE = 10;
const ALL_ROLES = Object.keys(ROLE_LABELS) as UserRole[];

export function roleBadgeStyle(role: UserRole) {
  switch (role) {
    case "master_admin": return { bg: "rgba(220,38,38,0.1)", color: "#dc2626", border: "1px solid rgba(220,38,38,0.2)" };
    case "ict_admin": return { bg: "rgba(190,24,93,0.1)", color: "#be185d", border: "1px solid rgba(190,24,93,0.2)" };
    case "developer": return { bg: "rgba(14,165,233,0.12)", color: "#0284c7", border: "1px solid rgba(14,165,233,0.25)" };
    case "national_coordinator": return { bg: "rgba(124,58,237,0.1)", color: "#7c3aed", border: "1px solid rgba(124,58,237,0.2)" };
    case "provincial_coordinator": return { bg: "rgba(37,99,235,0.1)", color: "#2563eb", border: "1px solid rgba(37,99,235,0.2)" };
    case "district_coordinator": return { bg: "rgba(217,119,6,0.1)", color: "#d97706", border: "1px solid rgba(217,119,6,0.2)" };
    default: return { bg: "rgba(0,102,51,0.1)", color: "#006633", border: "1px solid rgba(0,102,51,0.2)" };
  }
}

function surveyTime(record: any): number {
  const t = Date.parse(record.survey_date || "");
  return Number.isNaN(t) ? 0 : t;
}

function formatDate(time: number): string {
  return time ? new Date(time).toLocaleDateString() : "—";
}

function formatDateTime(iso: string | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? "—" : new Date(t).toLocaleString();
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
  whiteSpace: "nowrap",
};
const outlineButton: React.CSSProperties = { ...buttonBase, background: "var(--bg-card)", color: "var(--text-primary)", border: "1px solid var(--border)" };
const primaryButton: React.CSSProperties = { ...buttonBase, background: "var(--green)", color: "var(--text-white)", border: "1px solid var(--green)" };
const greyButton: React.CSSProperties = { ...buttonBase, background: "var(--bg-app)", color: "var(--text-secondary)", border: "1px solid var(--border)" };
const dangerButton: React.CSSProperties = { ...buttonBase, background: "var(--bg-card)", color: "var(--poor)", border: "1px solid rgba(220,38,38,0.35)" };
const linkButton: React.CSSProperties = { ...buttonBase, background: "none", color: "var(--green)", border: "1px solid transparent", padding: "6px 4px" };
const actionButton: React.CSSProperties = { ...outlineButton, justifyContent: "flex-start", width: "100%" };
const cardStyle: React.CSSProperties = { background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 8, padding: 16, minWidth: 0 };
const cardTitle: React.CSSProperties = { fontFamily: "var(--font-title)", fontSize: 14, fontWeight: 700, color: "var(--text-primary)", margin: 0 };
const inputStyle: React.CSSProperties = { ...LIST_FILTER, width: "100%", color: "var(--text-primary)", background: "var(--bg-card)", marginTop: 3 };

function Chip({ bg, color, border, children }: { bg: string; color: string; border?: string; children: React.ReactNode }) {
  return (
    <span style={{ background: bg, color, border: border ?? "1px solid transparent", padding: "2px 8px", borderRadius: 6, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>
      {children}
    </span>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", marginTop: 2, overflowWrap: "anywhere", display: "flex", alignItems: "center", gap: 4 }}>
        {children}
      </div>
    </div>
  );
}

function EditLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ fontSize: 11.5, color: "var(--text-muted)", minWidth: 0 }}>
      {label}
      {children}
    </label>
  );
}

type ProfileDraft = {
  full_name: string;
  email: string;
  phone_number: string;
  role: UserRole;
  province: string;
  district: string;
};

function draftFrom(user: UserProfile): ProfileDraft {
  return {
    full_name: user.full_name,
    email: user.email,
    phone_number: user.phone_number || "",
    role: user.role,
    province: user.province || "",
    district: user.district || "",
  };
}

export default function UserProfileView({
  user,
  users,
  currentUser,
  records,
  canAdminister,
  canResetPassword,
  canDelete,
  resetting,
  tempPasswordNotice,
  onBack,
  onResetPassword,
  onUserUpdated,
  onUserDeleted,
  onSelectRecord,
  onToast,
}: {
  user: UserProfile;
  users: UserProfile[];
  currentUser: UserProfile;
  records: any[];
  canAdminister: boolean;
  canResetPassword: boolean;
  canDelete: boolean;
  resetting: boolean;
  tempPasswordNotice?: React.ReactNode;
  onBack: () => void;
  onResetPassword: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onUserDeleted: (id: string) => void;
  onSelectRecord?: (record: any) => void;
  onToast: (msg: string, type: "success" | "error" | "info") => void;
}) {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFrom(user));
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  // Surveys carry the collector's display name, not an account id
  const surveys = useMemo(() => {
    const name = user.full_name.trim().toLowerCase();
    return records
      .filter((r) => String(r.surveyor_name || "").trim().toLowerCase() === name)
      .sort((a, b) => surveyTime(b) - surveyTime(a));
  }, [records, user.full_name]);

  const assetTypes = useMemo(() => Array.from(new Set(surveys.map(getAssetType))).sort(), [surveys]);

  const filteredSurveys = useMemo(() => {
    const q = search.trim().toLowerCase();
    return surveys.filter((r) => {
      if (typeFilter !== "all" && getAssetType(r) !== typeFilter) return false;
      if (!q) return true;
      return [getAssetName(r), r.road_name, getSurveyId(r)].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [surveys, search, typeFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredSurveys.length / SURVEY_PAGE_SIZE));
  const pageSafe = Math.min(page, pageCount - 1);
  const pageSlice = filteredSurveys.slice(pageSafe * SURVEY_PAGE_SIZE, (pageSafe + 1) * SURVEY_PAGE_SIZE);

  const lastSurvey = surveys.length ? surveyTime(surveys[0]) : 0;
  const firstSurvey = surveys.length ? surveyTime(surveys[surveys.length - 1]) : 0;
  const provisionedBy = user.created_by ? users.find((u) => u.id === user.created_by)?.full_name : undefined;
  const badge = roleBadgeStyle(user.role);
  const jurisdiction = [user.district, user.province].filter(Boolean).join(", ") || "National";

  // Roles the caller may move this account to; the current role always stays selectable
  const roleChoices = ALL_ROLES.filter(
    (r) => r === user.role || (canProvisionRole(currentUser, r) && (r !== "master_admin" || isSuperAdmin(currentUser)))
  );
  const provinceLocked = currentUser.role === "provincial_coordinator" || currentUser.role === "district_coordinator";
  const districtLocked = currentUser.role === "district_coordinator";
  const reference = useReferenceData();
  const districtChoices = reference.districtsByProvince[draft.province] ?? [];

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(user.email);
      onToast("Email copied.", "success");
    } catch (err) {
      console.error("Clipboard write failed", err);
      onToast("Could not copy the email.", "error");
    }
  };

  /** PATCH this account and hand the saved copy back to the list. */
  const patchUser = async (action: string, body: Record<string, unknown>, successMessage: string) => {
    setBusyAction(action);
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(user.id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Update failed.");
      onUserUpdated(data.user);
      onToast(successMessage, "success");
      return true;
    } catch (err) {
      onToast((err as Error).message || "Update failed.", "error");
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const startEditing = () => {
    setDraft(draftFrom(user));
    setEditing(true);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const nationalRole =
      draft.role === "master_admin" ||
      draft.role === "ict_admin" ||
      draft.role === "developer" ||
      draft.role === "national_coordinator";
    const districtRole = draft.role === "district_coordinator" || draft.role === "data_collector";
    const saved = await patchUser(
      "edit",
      {
        full_name: draft.full_name,
        email: draft.email,
        phone_number: draft.phone_number,
        role: draft.role,
        province: nationalRole ? null : draft.province || null,
        district: districtRole ? draft.district || null : null,
      },
      "Profile updated."
    );
    if (saved) setEditing(false);
  };

  const toggleBlocked = () => {
    const blocking = user.is_active;
    const question = blocking
      ? `Block ${user.full_name}? They will be signed out and cannot sign in to the dashboard or the collector until unblocked.`
      : `Unblock ${user.full_name}? They will be able to sign in again.`;
    if (!window.confirm(question)) return;
    patchUser("block", { is_active: !blocking }, blocking ? "Account blocked." : "Account unblocked.");
  };

  const signOutEverywhere = () => {
    if (!window.confirm(`Sign ${user.full_name} out of every browser and phone?`)) return;
    patchUser("sessions", { revoke_sessions: true }, "Signed out of all devices.");
  };

  const toggleRequirePasswordChange = () => {
    const require = !user.must_change_password;
    patchUser(
      "password-change",
      { must_change_password: require },
      require ? "They must choose a new password at next sign-in." : "Password change no longer required."
    );
  };

  const deleteAccount = async () => {
    setBusyAction("delete");
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(user.id)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Delete failed.");
      onToast(`${user.full_name} was deleted.`, "success");
      onUserDeleted(user.id);
    } catch (err) {
      onToast((err as Error).message || "Delete failed.", "error");
      setBusyAction(null);
    }
  };

  const busy = busyAction !== null || resetting;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Header */}
      <div className="settings-section-head" style={{ marginBottom: 0 }}>
        <div style={{ minWidth: 0 }}>
          <nav aria-label="Breadcrumb" style={{ fontSize: 12.5, color: "var(--text-muted)", display: "flex", gap: 6, alignItems: "center" }}>
            <button type="button" onClick={onBack} style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "var(--text-muted)", cursor: "pointer" }}>Users</button>
            <span aria-hidden="true">/</span>
            <span aria-current="page" style={{ color: "var(--green)", fontWeight: 600 }}>{user.full_name}</span>
          </nav>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 8 }}>
            <div style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 8, background: "var(--bg-active)", color: "var(--green)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <UserRound size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ fontFamily: "var(--font-title)", fontSize: 18, fontWeight: 800, color: "var(--text-primary)", margin: 0 }}>{user.full_name}</h2>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                {user.email}
                <button type="button" onClick={copyEmail} aria-label="Copy email" title="Copy email" style={{ background: "none", border: "none", padding: 0, color: "var(--text-muted)", cursor: "pointer", display: "inline-flex" }}>
                  <Copy size={12} />
                </button>
                <span>· Last sign-in: {formatDateTime(user.last_login_at)}</span>
              </div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
            <Chip bg={badge.bg} color={badge.color} border={badge.border}>{ROLE_LABELS[user.role]}</Chip>
            <Chip bg="var(--bg-app)" color="var(--text-secondary)" border="1px solid var(--border)">{jurisdiction}</Chip>
            <Chip bg={user.is_active ? "rgba(0,102,51,0.1)" : "rgba(220,38,38,0.1)"} color={user.is_active ? "#006633" : "#dc2626"}>
              {user.is_active ? "Active" : "Blocked"}
            </Chip>
            {user.must_change_password && <Chip bg="rgba(217,119,6,0.1)" color="#d97706">Password change required</Chip>}
            {user.is_super_admin && <Chip bg="rgba(220,38,38,0.1)" color="#dc2626">Super admin</Chip>}
            {user.is_training_account && <Chip bg="var(--bg-app)" color="var(--text-secondary)" border="1px solid var(--border)">Training</Chip>}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" onClick={onBack} style={linkButton}>
            <ArrowLeft size={13} /> All users
          </button>
          {canAdminister && !editing && (
            <button type="button" onClick={startEditing} disabled={busy} style={outlineButton}>
              <Pencil size={13} /> Edit profile
            </button>
          )}
          {canResetPassword && (
            <button type="button" onClick={onResetPassword} disabled={busy} style={{ ...outlineButton, cursor: busy ? "wait" : "pointer" }}>
              <KeyRound size={13} /> {resetting ? "Resetting…" : "Reset password"}
            </button>
          )}
        </div>
      </div>

      {tempPasswordNotice}

      <div className="user-profile-grid">
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <div className="user-profile-cards">
            <section style={cardStyle} aria-labelledby="user-profile-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <h3 id="user-profile-card" style={cardTitle}>Profile</h3>
                {canAdminister && !editing && (
                  <button type="button" onClick={startEditing} disabled={busy} style={linkButton}>
                    <Pencil size={12} /> Edit
                  </button>
                )}
              </div>

              {editing ? (
                <form onSubmit={saveProfile}>
                  <div className="user-profile-fields">
                    <EditLabel label="Full name">
                      <input required minLength={2} maxLength={120} value={draft.full_name} onChange={(e) => setDraft({ ...draft, full_name: e.target.value })} style={inputStyle} />
                    </EditLabel>
                    <EditLabel label="Email">
                      <input required type="email" maxLength={160} value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} style={inputStyle} />
                    </EditLabel>
                    <EditLabel label="Role">
                      <select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as UserRole })} style={inputStyle}>
                        {roleChoices.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    </EditLabel>
                    <EditLabel label="Phone">
                      <input type="tel" maxLength={30} value={draft.phone_number} onChange={(e) => setDraft({ ...draft, phone_number: e.target.value })} style={inputStyle} />
                    </EditLabel>
                    <EditLabel label="Province">
                      <select
                        value={draft.province}
                        disabled={provinceLocked}
                        onChange={(e) => setDraft({ ...draft, province: e.target.value, district: "" })}
                        style={inputStyle}
                      >
                        <option value="">None (national)</option>
                        {reference.status === "loading" && <option value="">Loading provinces…</option>}
                        {reference.status === "error" && <option value="">{reference.error}</option>}
                        {draft.province && !reference.districtsByProvince[draft.province] && !reference.provinces.includes(draft.province) && <option value={draft.province}>{draft.province}</option>}
                        {reference.provinces.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </EditLabel>
                    <EditLabel label="District">
                      <select
                        value={draft.district}
                        disabled={districtLocked}
                        onChange={(e) => setDraft({ ...draft, district: e.target.value })}
                        style={inputStyle}
                      >
                        <option value="">None</option>
                        {draft.district && !districtChoices.includes(draft.district) && <option value={draft.district}>{draft.district}</option>}
                        {districtChoices.map((d) => <option key={d} value={d}>{d}</option>)}
                      </select>
                    </EditLabel>
                  </div>
                  <p style={{ fontSize: 11.5, color: "var(--text-muted)", margin: "10px 0 0" }}>
                    Changing the email or role signs this person out of every device.
                  </p>
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
                    <button type="button" onClick={() => setEditing(false)} disabled={busyAction === "edit"} style={greyButton}>Cancel</button>
                    <button type="submit" disabled={busyAction === "edit"} style={{ ...primaryButton, opacity: busyAction === "edit" ? 0.7 : 1 }}>
                      {busyAction === "edit" ? "Saving…" : "Save"}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="user-profile-fields">
                  <Field label="Full name">{user.full_name}</Field>
                  <Field label="Email">{user.email}</Field>
                  <Field label="Role">{ROLE_LABELS[user.role]}</Field>
                  <Field label="Phone">{user.phone_number || "—"}</Field>
                  <Field label="Province">{user.province || "—"}</Field>
                  <Field label="District">{user.district || "—"}</Field>
                </div>
              )}
            </section>

            <section style={cardStyle} aria-labelledby="user-activity-card">
              <h3 id="user-activity-card" style={cardTitle}>Account activity</h3>
              <div className="user-profile-fields">
                <Field label="Created">{formatDateTime(user.created_at)}</Field>
                <Field label="Last sign-in">{formatDateTime(user.last_login_at)}</Field>
                <Field label="Profile updated">{formatDateTime(user.updated_at)}</Field>
                <Field label="Status">{user.is_active ? "Can sign in" : "Blocked"}</Field>
                <Field label="Surveys submitted">{surveys.length.toLocaleString()}</Field>
                <Field label="Last survey">{formatDate(lastSurvey)}</Field>
              </div>
            </section>
          </div>

          <section style={cardStyle} aria-labelledby="user-surveys-card">
            <h3 id="user-surveys-card" style={cardTitle}>Submitted surveys ({surveys.length.toLocaleString()})</h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "4px 0 12px" }}>
              Survey records whose surveyor name matches this account, from the records loaded for your scope
              {firstSurvey ? `, since ${formatDate(firstSurvey)}` : ""}. Select one to open it on the map.
            </p>

            <div className="settings-filter-row settings-filter-row--1" style={{ marginBottom: 10 }}>
              <div style={{ position: "relative", minWidth: 0 }}>
                <Search size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
                <input
                  aria-label="Search submitted surveys"
                  placeholder="Search asset, road or survey ID…"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                  style={{ ...LIST_FILTER, width: "100%", padding: "8px 10px 8px 30px", color: "var(--text-primary)" }}
                />
              </div>
              <select aria-label="Asset type" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(0); }} style={LIST_FILTER}>
                <option value="all">All asset types</option>
                {assetTypes.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                {filteredSurveys.length} of {surveys.length}
              </span>
            </div>

            {records.length === 0 ? (
              <div style={{ padding: "28px 12px", textAlign: "center", fontSize: 12.5, color: "var(--text-muted)" }}>Survey records are still loading.</div>
            ) : surveys.length === 0 ? (
              <div style={{ padding: "28px 12px", textAlign: "center", fontSize: 12.5, color: "var(--text-muted)" }}>No surveys from this account in your scope yet.</div>
            ) : filteredSurveys.length === 0 ? (
              <div style={{ padding: "28px 12px", textAlign: "center", fontSize: 12.5, color: "var(--text-muted)" }}>No surveys match these filters.</div>
            ) : (
              <div style={{ border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden" }}>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", minWidth: 620, borderCollapse: "collapse", textAlign: "left", fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: "var(--bg-app)", color: "var(--text-secondary)", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.4px" }}>
                        <th style={{ padding: "9px 12px" }}>Asset</th>
                        <th style={{ padding: "9px 12px" }}>Type</th>
                        <th style={{ padding: "9px 12px" }}>Condition</th>
                        <th style={{ padding: "9px 12px" }}>Survey date</th>
                        <th style={{ padding: "9px 12px" }} aria-label="Map" />
                      </tr>
                    </thead>
                    <tbody>
                      {pageSlice.map((r) => {
                        const status = getRecordStatus(r);
                        const color = getStatusColor(status);
                        return (
                          <tr key={getSurveyId(r) || r.id} style={{ borderTop: "1px solid var(--border)" }}>
                            <td style={{ padding: "9px 12px" }}>
                              <div style={{ fontWeight: 700, color: "var(--text-primary)" }}>{getAssetName(r)}</div>
                              <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{getSurveyId(r)}</div>
                            </td>
                            <td style={{ padding: "9px 12px", color: "var(--text-secondary)" }}>{getAssetType(r)}</td>
                            <td style={{ padding: "9px 12px" }}>
                              <Chip bg={`${color}1a`} color={color}>{formatStatusLabel(status)}</Chip>
                            </td>
                            <td style={{ padding: "9px 12px", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{formatDate(surveyTime(r))}</td>
                            <td style={{ padding: "9px 12px", textAlign: "right" }}>
                              {onSelectRecord && (
                                <button type="button" onClick={() => onSelectRecord(r)} style={linkButton}>
                                  <MapPin size={13} /> View on map
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <ListPager page={pageSafe} pageSize={SURVEY_PAGE_SIZE} total={filteredSurveys.length} onPage={setPage} />
              </div>
            )}
          </section>
        </div>

        <aside style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <section style={cardStyle} aria-labelledby="user-actions-card">
            <h3 id="user-actions-card" style={{ ...cardTitle, display: "flex", alignItems: "center", gap: 6 }}>
              <ShieldCheck size={15} color="var(--green)" /> Actions
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
              {canAdminister && (
                <button type="button" onClick={startEditing} disabled={busy || editing} style={actionButton}>
                  <Pencil size={13} /> Edit profile
                </button>
              )}
              {canResetPassword && (
                <button type="button" onClick={onResetPassword} disabled={busy} style={actionButton}>
                  <KeyRound size={13} /> {resetting ? "Resetting…" : "Reset login password"}
                </button>
              )}
              {canAdminister && (
                <>
                  <button type="button" onClick={toggleRequirePasswordChange} disabled={busy} style={actionButton}>
                    <KeyRound size={13} />
                    {busyAction === "password-change" ? "Saving…" : user.must_change_password ? "Cancel password change" : "Require password change"}
                  </button>
                  <button type="button" onClick={signOutEverywhere} disabled={busy || !user.is_active} style={actionButton}>
                    <LogOut size={13} /> {busyAction === "sessions" ? "Signing out…" : "Sign out all devices"}
                  </button>
                  <button
                    type="button"
                    onClick={toggleBlocked}
                    disabled={busy}
                    style={user.is_active ? { ...dangerButton, justifyContent: "flex-start", width: "100%" } : actionButton}
                  >
                    {user.is_active ? <Ban size={13} /> : <CheckCircle2 size={13} />}
                    {busyAction === "block" ? "Saving…" : user.is_active ? "Block account" : "Unblock account"}
                  </button>
                </>
              )}
              <button type="button" onClick={copyEmail} style={actionButton}>
                <Copy size={13} /> Copy email
              </button>
              {!canAdminister && (
                <p style={{ fontSize: 11.5, color: "var(--text-muted)", margin: 0 }}>
                  {user.id === currentUser.id
                    ? "This is your account. Change your password under Security."
                    : "This account is outside what your role can change."}
                </p>
              )}
            </div>
          </section>

          <section style={cardStyle} aria-labelledby="user-account-card">
            <h3 id="user-account-card" style={cardTitle}>Account</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12 }}>
              <Field label="Account type">{user.is_training_account ? "Training login" : user.is_super_admin ? "Super admin" : "Staff"}</Field>
              <Field label="Password">{user.must_change_password ? "Temporary — change at next sign-in" : "Set by user"}</Field>
              <Field label="Provisioned by">{provisionedBy || "—"}</Field>
              <Field label="Account ID">{user.id}</Field>
            </div>
          </section>

          {canDelete && (
            <section style={{ ...cardStyle, borderColor: "rgba(220,38,38,0.35)" }} aria-labelledby="user-danger-card">
              <h3 id="user-danger-card" style={{ ...cardTitle, color: "var(--poor)", fontSize: 12, letterSpacing: "0.4px", textTransform: "uppercase" }}>Danger zone</h3>
              {confirmingDelete ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
                  <label style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    Type <strong>{user.email}</strong> to delete this account permanently.
                    <input value={deleteConfirmText} onChange={(e) => setDeleteConfirmText(e.target.value)} style={inputStyle} autoComplete="off" />
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" onClick={() => { setConfirmingDelete(false); setDeleteConfirmText(""); }} disabled={busyAction === "delete"} style={greyButton}>Cancel</button>
                    <button
                      type="button"
                      onClick={deleteAccount}
                      disabled={busyAction === "delete" || deleteConfirmText.trim().toLowerCase() !== user.email.toLowerCase()}
                      style={{ ...buttonBase, background: "var(--poor)", color: "var(--text-white)", border: "1px solid var(--poor)", opacity: deleteConfirmText.trim().toLowerCase() === user.email.toLowerCase() ? 1 : 0.5 }}
                    >
                      <Trash2 size={13} /> {busyAction === "delete" ? "Deleting…" : "Delete permanently"}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button type="button" onClick={() => setConfirmingDelete(true)} disabled={busy} style={{ ...dangerButton, justifyContent: "flex-start", width: "100%", marginTop: 10 }}>
                    <Trash2 size={13} /> Delete account
                  </button>
                  <p style={{ fontSize: 11.5, color: "var(--text-muted)", margin: "8px 0 0" }}>
                    Prefer blocking unless the account must be removed. Their submitted surveys stay.
                  </p>
                </>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
