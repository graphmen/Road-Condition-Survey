"use client";

import React, { useState, useEffect, useMemo } from "react";
import { UserProfile, UserRole, ROLE_LABELS, canAdministerUser, canDeleteUser, canProvisionRole, canResetUserPassword, isSuperAdmin } from "@/components/helpers";
import { authFetch } from "@/lib/authClient";
import { Users, UserPlus, Search } from "lucide-react";
import ListPager, { LIST_FILTER } from "./ListPager";
import UserProfileView, { roleBadgeStyle } from "./UserProfileView";

const PAGE_SIZE = 20;
const ALL_ROLES = Object.keys(ROLE_LABELS) as UserRole[];

interface UserManagementPanelProps {
  currentUser: UserProfile;
  onToast: (msg: string, type: "success" | "error" | "info") => void;
  records?: any[];
  onSelectRecord?: (record: any) => void;
}

const PROVINCES = [
  "Harare",
  "Bulawayo",
  "Manicaland",
  "Mashonaland Central",
  "Mashonaland East",
  "Mashonaland West",
  "Masvingo",
  "Matabeleland North",
  "Matabeleland South",
  "Midlands"
];

const DISTRICTS_BY_PROVINCE: Record<string, string[]> = {
  Harare: ["Harare", "Chitungwiza", "Epworth"],
  Bulawayo: ["Bulawayo"],
  Manicaland: ["Buhera", "Chimanimani", "Chipinge", "Makoni", "Mutare", "Mutasa", "Nyanga"],
  "Mashonaland West": ["Chegutu", "Hurungwe", "Kariba", "Makonde", "Mhondoro-Ngezi", "Sanyati", "Zvimba"],
  "Mashonaland East": ["Chikomba", "Goromonzi", "Marondera", "Mudzi", "Murehwa", "Mutoko", "Sekey", "Urumbo"],
  Masvingo: ["Bikita", "Chiredzi", "Chivi", "Gutu", "Masvingo", "Mwenezi", "Zaka"],
  Midlands: ["Chirumhanzu", "Gweru", "Gokwe North", "Gokwe South", "Kwekwe", "Mberengwa", "Shurugwi", "Zvishavane"],
  "Matabeleland South": ["Beitbridge", "Bulilima", "Gwanda", "Insiza", "Matobo", "Mangwe", "Umzingwane"]
};

export default function UserManagementPanel({ currentUser, onToast, records = [], onSelectRecord }: UserManagementPanelProps) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Form State
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [targetRole, setTargetRole] = useState<UserRole>("data_collector");
  const [province, setProvince] = useState(currentUser.province || "Harare");
  const [district, setDistrict] = useState(currentUser.district || "Harare");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lastTempPassword, setLastTempPassword] = useState<{ email: string; password: string } | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | UserRole>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [provinceFilter, setProvinceFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  // Auto-lock location fields based on supervisor scope
  useEffect(() => {
    if (currentUser.role === "provincial_coordinator" && currentUser.province) {
      setProvince(currentUser.province);
      setTargetRole("district_coordinator");
    } else if (currentUser.role === "district_coordinator") {
      if (currentUser.province) setProvince(currentUser.province);
      if (currentUser.district) setDistrict(currentUser.district);
      setTargetRole("data_collector");
    } else if (currentUser.role === "national_coordinator") {
      setTargetRole("provincial_coordinator");
    } else if (isSuperAdmin(currentUser) || currentUser.role === "master_admin") {
      setTargetRole("ict_admin");
    }
  }, [currentUser]);

  const fetchUsers = async () => {
    setIsLoading(true);
    try {
      const res = await authFetch("/api/users");
      const data = await res.json();
      if (data.success) {
        setUsers(data.users || []);
      } else if (res.status === 401) {
        onToast("Session expired. Please sign in again.", "error");
      }
    } catch (e) {
      console.error("Error loading users:", e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, [currentUser]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !email.trim()) {
      onToast("Please enter Full Name and Email Address", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await authFetch("/api/users", {
        method: "POST",
        body: JSON.stringify({
          full_name: fullName,
          email,
          phone_number: phone,
          role: targetRole,
          province: targetRole === "master_admin" || targetRole === "ict_admin" || targetRole === "national_coordinator" ? null : province,
          district: targetRole === "district_coordinator" || targetRole === "data_collector" ? district : null,
        }),
      });
      const data = await res.json();
      if (data.success) {
        if (data.temporary_password) {
          setLastTempPassword({ email, password: data.temporary_password });
        }
        onToast(`Account created for ${email}. Copy the temporary password shown below.`, "success");
        setShowCreateModal(false);
        setFullName("");
        setEmail("");
        setPhone("");
        fetchUsers();
      } else {
        onToast(data.error || "Failed to create account", "error");
      }
    } catch (e: any) {
      onToast(e.message || "Failed to create account", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPassword = async (userId: string, email: string) => {
    if (!window.confirm(`Reset password for ${email}? A new temporary password will be generated.`)) return;
    setResettingId(userId);
    try {
      const res = await authFetch("/api/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ user_id: userId }),
      });
      const data = await res.json();
      if (data.success && data.temporary_password) {
        setLastTempPassword({ email, password: data.temporary_password });
        if (data.user) setUsers((prev) => prev.map((u) => (u.id === data.user.id ? data.user : u)));
        onToast(`Password reset for ${email}`, "success");
      } else {
        onToast(data.error || "Reset failed", "error");
      }
    } catch (e: unknown) {
      onToast((e as Error).message || "Reset failed", "error");
    } finally {
      setResettingId(null);
    }
  };

  const roleOptions: UserRole[] = [];
  if (isSuperAdmin(currentUser)) roleOptions.push("master_admin", "ict_admin");
  else if (currentUser.role === "master_admin") roleOptions.push("ict_admin");
  if (canProvisionRole(currentUser, "national_coordinator")) roleOptions.push("national_coordinator");
  if (canProvisionRole(currentUser, "provincial_coordinator")) roleOptions.push("provincial_coordinator");
  if (canProvisionRole(currentUser, "district_coordinator")) roleOptions.push("district_coordinator");
  if (canProvisionRole(currentUser, "data_collector")) roleOptions.push("data_collector");

  const provinceOptions = useMemo(() => {
    const set = new Set<string>();
    users.forEach((u) => {
      const p = u.province?.trim();
      if (p) set.add(p);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== "all" && u.role !== roleFilter) return false;
      if (statusFilter === "active" && !u.is_active) return false;
      if (statusFilter === "disabled" && u.is_active) return false;
      if (provinceFilter !== "all") {
        const p = u.province?.trim() || "";
        if (provinceFilter === "__none__") {
          if (p) return false;
        } else if (p.toLowerCase() !== provinceFilter.toLowerCase()) {
          return false;
        }
      }
      if (!q) return true;
      const hay = [u.full_name, u.email, u.phone_number, u.province, u.district, ROLE_LABELS[u.role]]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [users, search, roleFilter, statusFilter, provinceFilter]);

  const pages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE) || 1);
  const pageSafe = Math.min(page, pages - 1);
  const pageSlice = filteredUsers.slice(pageSafe * PAGE_SIZE, (pageSafe + 1) * PAGE_SIZE);

  useEffect(() => {
    if (page > pages - 1) setPage(Math.max(0, pages - 1));
  }, [page, pages]);


  const tempPasswordNotice = lastTempPassword && (
    <div style={{ padding: 12, background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: 8, fontSize: 11 }}>
      <strong>Temporary password for {lastTempPassword.email}:</strong>
      <code style={{ display: "block", marginTop: 6, fontSize: 13, fontWeight: 800, color: "#92400e" }}>{lastTempPassword.password}</code>
      <span style={{ color: "#78716c", fontSize: 10 }}>Share securely. User must change password on first login.</span>
      <button type="button" onClick={() => setLastTempPassword(null)} style={{ marginTop: 8, fontSize: 10, cursor: "pointer" }}>Dismiss</button>
    </div>
  );

  const selectedUser = selectedUserId ? users.find((u) => u.id === selectedUserId) : undefined;
  if (selectedUser) {
    return (
      <UserProfileView
        user={selectedUser}
        users={users}
        currentUser={currentUser}
        records={records}
        canAdminister={canAdministerUser(currentUser, selectedUser)}
        canResetPassword={canResetUserPassword(currentUser, selectedUser)}
        canDelete={canDeleteUser(currentUser, selectedUser)}
        resetting={resettingId === selectedUser.id}
        tempPasswordNotice={tempPasswordNotice}
        onBack={() => setSelectedUserId(null)}
        onResetPassword={() => handleResetPassword(selectedUser.id, selectedUser.email)}
        onUserUpdated={(updated) => setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)))}
        onUserDeleted={(id) => {
          setUsers((prev) => prev.filter((u) => u.id !== id));
          setSelectedUserId(null);
        }}
        onSelectRecord={onSelectRecord}
        onToast={onToast}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>

      {/* Header — matches the other Settings sections */}
      <div className="settings-section-head" style={{ marginBottom: 2 }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ fontFamily: "var(--font-title)", fontSize: 15, fontWeight: 700, color: "var(--text-primary)", margin: 0 }}>Users</h2>
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: "2px 0 0" }}>
            Provision team accounts, assign jurisdiction scope, and manage access. Credentials work on web and mobile.
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid var(--green)", background: "var(--green)", color: "var(--text-white)", fontSize: 12, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 6, fontFamily: "var(--font-body)" }}
          >
            <UserPlus size={13} /> New account
          </button>
        </div>
      </div>

      {tempPasswordNotice}

      {/* Filters */}
      <div className="settings-filter-row">
        <div style={{ position: "relative", minWidth: 0 }}>
          <Search size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            placeholder="Search name, email, phone…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
            style={{ ...LIST_FILTER, width: "100%", padding: "8px 10px 8px 30px", color: "var(--text-primary)" }}
          />
        </div>
        <select value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value as "all" | UserRole); setPage(0); }} style={LIST_FILTER}>
          <option value="all">All roles</option>
          {ALL_ROLES.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as "all" | "active" | "disabled"); setPage(0); }} style={LIST_FILTER}>
          <option value="all">All status</option>
          <option value="active">Active</option>
          <option value="disabled">Blocked</option>
        </select>
        <select value={provinceFilter} onChange={(e) => { setProvinceFilter(e.target.value); setPage(0); }} style={LIST_FILTER}>
          <option value="all">All provinces</option>
          <option value="__none__">No province (national)</option>
          {provinceOptions.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
        <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
          {isLoading ? "Loading…" : `${filteredUsers.length} of ${users.length} accounts`}
        </span>
      </div>

      {/* User table */}
      <div>
        {isLoading ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 240, color: "var(--text-muted)", fontSize: 12, flexDirection: "column", gap: 10 }}>
            <div style={{ width: 28, height: 28, border: "3px solid rgba(0,102,51,0.15)", borderTop: "3px solid #006633", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
            Loading accounts...
          </div>
        ) : users.length === 0 ? (
          <div style={{ textAlign: "center", padding: "60px 20px", color: "var(--text-muted)", background: "#fff", borderRadius: 12, border: "1px solid var(--border)" }}>
            <Users size={48} style={{ opacity: 0.2, marginBottom: 12 }} />
            <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>No sub-accounts provisioned yet</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>Click "Provision New Account" above to invite users within your scope.</div>
          </div>
        ) : filteredUsers.length === 0 ? (
          <div style={{ textAlign: "center", padding: "60px 20px", color: "var(--text-muted)", background: "#fff", borderRadius: 12, border: "1px solid var(--border)" }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>No accounts match these filters</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>Clear search or change role, status, or province.</div>
          </div>
        ) : (
          <div style={{ background: "var(--bg-card)", borderRadius: 8, border: "1px solid var(--border)", overflow: "hidden" }}>
            <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", minWidth: 760, borderCollapse: "collapse", textAlign: "left", fontSize: 11.5 }}>
              <thead>
                <tr style={{ background: "var(--bg-app)", borderBottom: "1px solid var(--border)", color: "var(--text-secondary)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.5px" }}>
                  <th style={{ padding: "12px 16px" }}>#</th>
                  <th style={{ padding: "12px 16px" }}>Full Name &amp; Email</th>
                  <th style={{ padding: "12px 16px" }}>Role Level</th>
                  <th style={{ padding: "12px 16px" }}>Assigned Jurisdiction</th>
                  <th style={{ padding: "12px 16px" }}>Contact</th>
                  <th style={{ padding: "12px 16px" }}>Status</th>
                  {(currentUser.role === "master_admin" || currentUser.role === "ict_admin") && (
                    <th style={{ padding: "12px 16px" }}>Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {pageSlice.map((u, i) => {
                  const b = roleBadgeStyle(u.role);
                  return (
                    <tr key={u.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "14px 16px", color: "var(--text-muted)", fontWeight: 700, width: 40 }}>{pageSafe * PAGE_SIZE + i + 1}</td>
                      <td style={{ padding: "14px 16px" }}>
                        <button
                          type="button"
                          onClick={() => setSelectedUserId(u.id)}
                          style={{ background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 800, color: "var(--green)", cursor: "pointer", textAlign: "left" }}
                        >
                          {u.full_name}
                        </button>
                        <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 2 }}>{u.email}</div>
                      </td>
                      <td style={{ padding: "14px 16px" }}>
                        <span style={{ background: b.bg, color: b.color, border: b.border, padding: "3px 10px", borderRadius: 6, fontSize: 10, fontWeight: 800, whiteSpace: "nowrap" }}>
                          {ROLE_LABELS[u.role]}
                        </span>
                      </td>
                      <td style={{ padding: "14px 16px" }}>
                        {u.province || u.district ? (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {u.province && <span style={{ background: "var(--bg-app)", padding: "2px 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 10, fontWeight: 700 }}>Province: {u.province}</span>}
                            {u.district && <span style={{ background: "var(--bg-app)", padding: "2px 8px", borderRadius: 6, border: "1px solid var(--border)", fontSize: 10, fontWeight: 700 }}>District: {u.district}</span>}
                          </div>
                        ) : (
                          <span style={{ color: "var(--text-muted)", fontSize: 10, fontWeight: 700 }}>Global (Entire Nation)</span>
                        )}
                      </td>
                      <td style={{ padding: "14px 16px", color: "var(--text-secondary)", fontWeight: 600 }}>
                        {u.phone_number || "—"}
                      </td>
                      <td style={{ padding: "14px 16px" }}>
                        <span style={{ background: u.is_active ? "rgba(0,102,51,0.1)" : "rgba(220,38,38,0.1)", color: u.is_active ? "#006633" : "#dc2626", padding: "3px 8px", borderRadius: 6, fontSize: 10, fontWeight: 800 }}>
                          {u.is_active ? "Active" : "Blocked"}
                        </span>
                        {u.is_super_admin && <span style={{ marginLeft: 6, fontSize: 9, fontWeight: 800, color: "#dc2626" }}>SUPER</span>}
                      </td>
                      {(currentUser.role === "master_admin" || currentUser.role === "ict_admin") && (
                        <td style={{ padding: "14px 16px" }}>
                          {canResetUserPassword(currentUser, u) && (
                            <button
                              type="button"
                              disabled={resettingId === u.id}
                              onClick={() => handleResetPassword(u.id, u.email)}
                              style={{ fontSize: 10, fontWeight: 700, padding: "4px 8px", borderRadius: 6, border: "1px solid var(--border)", background: "#fff", cursor: "pointer" }}
                            >
                              {resettingId === u.id ? "..." : "Reset pwd"}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            <ListPager page={pageSafe} pageSize={PAGE_SIZE} total={filteredUsers.length} onPage={setPage} />
          </div>
        )}
      </div>

      {/* Account Provisioning Modal */}
      {showCreateModal && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ background: "#fff", borderRadius: 14, maxWidth: 500, width: "100%", padding: 24, boxShadow: "0 20px 50px rgba(0,0,0,0.3)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
              <h3 style={{ fontSize: 15, fontWeight: 800, color: "var(--text-primary)", margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                <UserPlus size={18} color="#006633" /> Provision New User Account
              </h3>
              <button onClick={() => setShowCreateModal(false)} style={{ border: "none", background: "none", cursor: "pointer", fontSize: 16 }}>✕</button>
            </div>

            <form onSubmit={handleCreateUser} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Eng. T. Mutasa"
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 11.5, boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Official Email Address</label>
                <input
                  type="email"
                  required
                  placeholder="name@transport.gov.zw"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 11.5, boxSizing: "border-box" }}
                />
              </div>

              <div>
                <label style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Phone Number</label>
                <input
                  type="text"
                  placeholder="+263 77 ..."
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 11.5, boxSizing: "border-box" }}
                />
              </div>

              {/* Target Role Selector */}
              <div>
                <label style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>Role Level</label>
                <select
                  value={targetRole}
                  onChange={e => setTargetRole(e.target.value as UserRole)}
                  style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 11.5, background: "#fff", fontWeight: 700, boxSizing: "border-box" }}
                >
                  {roleOptions.map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                  ))}
                </select>
              </div>

              {/* Province Selector / Lock */}
              {targetRole !== "master_admin" && targetRole !== "ict_admin" && targetRole !== "national_coordinator" && (
                <div>
                  <label style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>
                    Assigned Province {currentUser.role === "provincial_coordinator" || currentUser.role === "district_coordinator" ? "(Locked to Your Province)" : ""}
                  </label>
                  <select
                    disabled={currentUser.role === "provincial_coordinator" || currentUser.role === "district_coordinator"}
                    value={province}
                    onChange={e => {
                      setProvince(e.target.value);
                      if (DISTRICTS_BY_PROVINCE[e.target.value]) {
                        setDistrict(DISTRICTS_BY_PROVINCE[e.target.value][0]);
                      }
                    }}
                    style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 11.5, background: "#fff", fontWeight: 700, boxSizing: "border-box" }}
                  >
                    {PROVINCES.map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
              )}

              {/* District Selector / Lock */}
              {(targetRole === "district_coordinator" || targetRole === "data_collector") && (
                <div>
                  <label style={{ fontSize: 10.5, fontWeight: 800, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>
                    Assigned District {currentUser.role === "district_coordinator" ? "(Locked to Your District)" : ""}
                  </label>
                  <select
                    disabled={currentUser.role === "district_coordinator"}
                    value={district}
                    onChange={e => setDistrict(e.target.value)}
                    style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 11.5, background: "#fff", fontWeight: 700, boxSizing: "border-box" }}
                  >
                    {(DISTRICTS_BY_PROVINCE[province] || [province]).map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
              )}

              <div style={{ background: "rgba(0,102,51,0.06)", border: "1px solid rgba(0,102,51,0.12)", padding: 12, borderRadius: 8, fontSize: 10.5, color: "var(--text-secondary)" }}>
                <strong>Security:</strong> A temporary password will be shown once after provisioning. The user must change it on first login (web or mobile).
              </div>

              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 8 }}>
                <button type="button" onClick={() => setShowCreateModal(false)} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid var(--border)", background: "#fff", fontSize: 11.5, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
                <button type="submit" disabled={isSubmitting} style={{ padding: "8px 20px", borderRadius: 8, border: "none", background: "#006633", color: "#fff", fontSize: 11.5, fontWeight: 800, cursor: "pointer" }}>
                  {isSubmitting ? "Provisioning..." : "Create Account"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
