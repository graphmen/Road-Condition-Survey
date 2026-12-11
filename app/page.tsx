"use client";

import React, { useState, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { RefreshCw, CheckCircle, AlertTriangle, Info, X, ChevronLeft, ChevronRight, LogOut, ShieldCheck, User } from "lucide-react";
import LeftNav, { type NavModule } from "@/components/panels/LeftNav";
import InnerPanel from "@/components/panels/InnerPanel";
import RightPanel from "@/components/panels/RightPanel";
import FullPageModule from "@/components/panels/FullPageModule";
import { readSettingsSectionFromUrl } from "@/components/panels/SettingsPage";
import LoginModal from "@/components/LoginModal";
import FeatureDetailModal from "@/components/FeatureDetailModal";
import MapErrorBoundary from "@/components/MapErrorBoundary";
import { useInactivityTimeout, clearInactivityTimestamp } from "@/hooks/useInactivityTimeout";
import { validateStoredSession, clearAuthSession, authFetch } from "@/lib/authClient";
import {
  enrichRecordGeo,
  buildMapGoto,
  fireMapGoto,
  getAssetName,
  getCategoryKey,
  normalizePhotos,
  recordHasPhotos,
  mergePhotoLists,
  type MapGotoDetail,
  type UserProfile,
  ROLE_LABELS,
  filterRecordsByRoleScope,
  canManageUsers,
  canReviewDeletions,
  canAccessSystemObservability,
} from "@/components/helpers";
import { INITIAL_VISIBLE_LAYERS, ALL_OVERLAY_KEYS } from "@/lib/mapLayers";

const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", background: "#f0f2f1" }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ width: 36, height: 36, border: "3px solid rgba(0,102,51,0.15)", borderTop: "3px solid #006633", borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto 8px" }} />
        <div style={{ fontSize: 11, color: "#6b8072" }}>Loading map...</div>
      </div>
    </div>
  ),
});

// Full-page overlay modules
const FULLPAGE_MODULES: NavModule[] = ["dashboard", "highways", "analytics", "survey", "database", "gallery", "reports", "documents", "export", "users", "approvals", "settings", "system"];
const NAV_STORAGE_KEY = "roads_active_module";
const ALL_NAV_MODULES: NavModule[] = [
  "dashboard", "assets", "highways", "analytics", "survey",
  "database", "gallery", "reports", "documents", "export",
  "users", "approvals", "settings", "system",
];

function canonicalizeNavModule(m: NavModule): NavModule {
  return m === "database" ? "survey" : m;
}

function parseStoredNavModule(value: string | null): NavModule | null {
  if (!value) return null;
  if (!ALL_NAV_MODULES.includes(value as NavModule)) return null;
  return canonicalizeNavModule(value as NavModule);
}

const EMPTY_USER: UserProfile = {
  id: "",
  email: "",
  full_name: "",
  role: "data_collector",
  is_active: false,
};

export default function Home() {
  const [records, setRecords]       = useState<any[]>([]);
  const [isLoading, setIsLoading]   = useState(true);
  const [isSyncing, setIsSyncing]   = useState(false);
  const [sourceInfo, setSourceInfo] = useState("Loading...");

  // Active user session state
  const [currentUser, setCurrentUser] = useState<UserProfile>(EMPTY_USER);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [restoredPasswordChangeUser, setRestoredPasswordChangeUser] = useState<UserProfile | null>(null);

  const [activeModule, setActiveModule]       = useState<NavModule>("assets");
  const [fullPageModule, setFullPageModule]   = useState<NavModule | null>(null);
  const [navHydrated, setNavHydrated]         = useState(false);
  const [selectedRecord, setSelectedRecord]   = useState<any | null>(null);
  const [featureModalOpen, setFeatureModalOpen] = useState(false);
  const [mapFocus, setMapFocus]               = useState<MapGotoDetail | null>(null);
  const [selectedRoad, setSelectedRoad]       = useState("all");
  const [lastSynced, setLastSynced]           = useState<Date | null>(null);
  const [visibleLayers, setVisibleLayers]     = useState<Record<string, boolean>>(INITIAL_VISIBLE_LAYERS);

  const [innerOpen, setInnerOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  // Once the map has mounted, never unmount it (Leaflet crashes on remount)
  const [mapUnlocked, setMapUnlocked] = useState(false);
  const fullDatasetStarted = useRef(false);

  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);

  // Validate saved session on mount
  useEffect(() => {
    validateStoredSession().then((user) => {
      if (user) {
        setCurrentUser(user);
        setRestoredPasswordChangeUser(user.must_change_password ? user : null);
        setIsAuthenticated(!user.must_change_password);
      } else {
        setRestoredPasswordChangeUser(null);
        setIsAuthenticated(false);
      }
    });
  }, []);

  const handleSignOut = () => {
    clearAuthSession();
    clearInactivityTimestamp();
    setCurrentUser(EMPTY_USER);
    setIsAuthenticated(false);
    setRestoredPasswordChangeUser(null);
    setToast({ message: "You have been signed out.", type: "info" });
  };

  // Settings refresh: reload role and scope from the server; a rejected token signs out
  const handleRefreshProfile = async () => {
    const user = await validateStoredSession();
    if (!user) {
      handleSignOut();
      return;
    }
    setCurrentUser(user);
    setToast({ message: "Account details reloaded.", type: "success" });
  };

  // Automatic 15-minute inactivity session timeout
  useInactivityTimeout({
    enabled: isAuthenticated === true,
    timeoutMs: 15 * 60 * 1000, // 15 minutes
    onTimeout: () => {
      clearAuthSession();
      clearInactivityTimestamp();
      setCurrentUser(EMPTY_USER);
      setIsAuthenticated(false);
      setToast({
        message: "Session expired due to 15 minutes of inactivity. Please log in again.",
        type: "error",
      });
    },
  });

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!isLoading || records.length > 0) setMapUnlocked(true);
  }, [isLoading, records.length]);

  const enrichRecordsWithPhotos = (rows: any[]) =>
    (rows || []).map((r) => {
      const photos = normalizePhotos(r);
      if (photos.length === 0) {
        return { ...r, has_photo: r.has_photo ?? false, photo_count: r.photo_count ?? 0 };
      }
      return { ...r, photos, photo: photos[0], _allPhotos: photos, has_photo: true, photo_count: photos.length };
    });

  const fetchRecords = async (silent = false, force = false) => {
    if (!silent) setIsLoading(true);
    try {
      const url = force ? "/api/roads?refresh=1" : "/api/roads";
      const res = await authFetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`Could not load surveys (HTTP ${res.status}). Try Refresh Data again.`);
      const data = await res.json();
      setRecords(enrichRecordsWithPhotos(data.records || []));
      setLastSynced(new Date());
      let src = "Local Cache";
      if (data.source === "backend")  src = "Server Cache";
      if (data.source === "server")   src = data.cached ? "Server (Cached)" : "Server Live";
      if (data.source === "supabase") src = "Server Live";
      if (data.fallback)              src = "Offline Cache";
      setSourceInfo(`${src} · ${data.records?.length || 0} records`);
    } catch (e: any) {
      setToast({ message: e.message, type: "error" });
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  // Remember the last page so a reload does not dump the user back on Layers
  useEffect(() => {
    if (isAuthenticated !== true) return;
    if (navHydrated) return;

    // A ?section= link opens Settings even in a fresh tab
    const stored = readSettingsSectionFromUrl()
      ? "settings"
      : parseStoredNavModule(sessionStorage.getItem(NAV_STORAGE_KEY));
    let next: NavModule | null = stored;
    if (next === "users" && !canManageUsers(currentUser)) next = null;
    if (next === "approvals" && !canReviewDeletions(currentUser)) next = null;
    if (next === "system" && !canAccessSystemObservability(currentUser)) next = null;

    if (next) {
      setActiveModule(next);
      if (FULLPAGE_MODULES.includes(next)) {
        setFullPageModule(next);
        setInnerOpen(false);
      } else {
        setFullPageModule(null);
        setInnerOpen(true);
      }
    }
    setNavHydrated(true);
  }, [isAuthenticated, currentUser, navHydrated]);

  useEffect(() => {
    if (!navHydrated) return;
    sessionStorage.setItem(NAV_STORAGE_KEY, activeModule);
  }, [navHydrated, activeModule]);

  useEffect(() => {
    if (isAuthenticated !== true || canAccessSystemObservability(currentUser) || fullPageModule !== "system") return;
    setFullPageModule(null);
    setActiveModule("assets");
    setInnerOpen(true);
  }, [isAuthenticated, currentUser, fullPageModule]);

  // Survey / Database / Gallery page from the API. Skip the full 2k-record dump until the map needs it.
  useEffect(() => {
    if (isAuthenticated !== true) return;
    if (!navHydrated) return;

    const browseOnly =
      activeModule === "survey" || activeModule === "database" || activeModule === "gallery";
    if (browseOnly) {
      setIsLoading(false);
      setSourceInfo((prev) => (prev === "Loading..." ? "Server · paged browse" : prev));
      return;
    }

    if (fullDatasetStarted.current) return;
    fullDatasetStarted.current = true;

    let alive = true;
    const load = async () => {
      if (!alive) return;
      await fetchRecords(false, true);
    };
    load();
    const interval = window.setInterval(() => {
      if (alive) fetchRecords(true, true);
    }, 90_000);
    return () => {
      alive = false;
      window.clearInterval(interval);
    };
  }, [isAuthenticated, navHydrated, activeModule]);

  // Keep selected asset in sync when fresh records arrive (photos load after list refresh)
  useEffect(() => {
    if (!selectedRecord) return;
    const id = String(selectedRecord.id || selectedRecord._id || selectedRecord.survey_id || "").trim();
    if (!id) return;
    const updated = records.find(
      (r) => String(r.id || r._id || r.survey_id || "").trim() === id
    );
    if (!updated) return;
    const mergedPhotos = mergePhotoLists(normalizePhotos(selectedRecord), normalizePhotos(updated));
    const prevCount = normalizePhotos(selectedRecord).length;
    if (mergedPhotos.length === prevCount && !recordHasPhotos(updated)) return;
    setSelectedRecord((prev) =>
      prev
        ? {
            ...prev,
            ...updated,
            photos: mergedPhotos,
            photo: mergedPhotos[0] || null,
            _allPhotos: mergedPhotos,
            has_photo: mergedPhotos.length > 0 || recordHasPhotos(updated),
            photo_count: mergedPhotos.length || updated.photo_count || 0,
          }
        : prev
    );
  }, [records]);

  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "development") {
        // Unregister stale SW without reloading — reload was resetting map state mid-click
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          for (const registration of registrations) {
            registration.unregister();
          }
        });
      } else {
        navigator.serviceWorker.register("/sw.js").then(
          (reg) => console.log("SW registered:", reg.scope),
          (err) => console.error("SW failed:", err)
        );
      }
    }
  }, []);

  const handleSync = async () => {
    setIsSyncing(true);
    setToast({ message: "Refreshing data from server...", type: "info" });
    try {
      await fetchRecords(true, true); // silent=true, force=true — bypass server cache
      setToast({ message: "Data refreshed successfully!", type: "success" });
    } catch (e: any) {
      setToast({ message: e.message, type: "error" });
    } finally {
      setIsSyncing(false);
    }
  };

  /** Select an asset and jump to THAT record's coordinates only. */
  const handleSelectRecord = (r: any) => {
    const enriched = enrichRecordGeo(r);
    const label = getAssetName(enriched);
    const focusBase = buildMapGoto(enriched);

    // 1) Leave Database / Survey overlay so the map is visible
    if (fullPageModule) {
      setFullPageModule(null);
      setActiveModule("assets");
      setInnerOpen(true);
    } else if (activeModule !== "assets") {
      setActiveModule("assets");
      setInnerOpen(true);
    }

    if (selectedRoad !== "all" && enriched?.road_name && enriched.road_name !== selectedRoad) {
      setSelectedRoad("all");
    }

    setSelectedRecord(enriched);
    setFeatureModalOpen(true);

    const cat = getCategoryKey(enriched);
    if (cat && visibleLayers[cat] === false) {
      setVisibleLayers((prev) => ({ ...prev, [cat]: true }));
    }

    if (!focusBase) {
      setMapFocus(null);
      setToast({ message: "This asset has no map location (missing GPS).", type: "info" });
      return;
    }

    const focus: MapGotoDetail = { ...focusBase, label, preserveZoom: true };

    setMapFocus(focus);
    fireMapGoto(focus);
  };

  // Clicking a nav module:
  // - "assets" → show inner panel (map mode)
  // - everything else → open full-page overlay, hide inner panel
  const handleNavSelect = (m: NavModule) => {
    m = canonicalizeNavModule(m);
    if (m === "users" && !canManageUsers(currentUser)) {
      setToast({ message: "You do not have permission to manage users.", type: "error" });
      return;
    }
    if (m === "approvals" && !canReviewDeletions(currentUser)) {
      setToast({ message: "You do not have permission to review deletions.", type: "error" });
      return;
    }
    if (m === "system" && !canAccessSystemObservability(currentUser)) {
      setToast({ message: "You do not have permission to view system health.", type: "error" });
      return;
    }
    setActiveModule(m);
    if (FULLPAGE_MODULES.includes(m)) {
      setFullPageModule(m);
      setInnerOpen(false);
      setFeatureModalOpen(false);
    } else {
      setFullPageModule(null);
      setInnerOpen(true);
    }
  };

  const handleCloseFull = () => {
    setFullPageModule(null);
    setActiveModule("assets");
    setInnerOpen(true);
  };

  const roleScopedRecords = filterRecordsByRoleScope(records, currentUser);

  const visibleRecords = selectedRoad === "all"
    ? roleScopedRecords
    : roleScopedRecords.filter(r => r.road_name === selectedRoad);

  return (
    <div className="app-shell">

      {/* --- Toast ------------------------------------------------------------- */}
      {toast && (
        <div className="toast-container">
          <div className="toast-item" style={{ borderColor: toast.type === "success" ? "#006633" : toast.type === "error" ? "#dc2626" : "#1d6fa4" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {toast.type === "success" && <CheckCircle size={15} color="#006633" />}
              {toast.type === "error"   && <AlertTriangle size={15} color="#dc2626" />}
              {toast.type === "info"    && <Info size={15} color="#1d6fa4" />}
              <span>{toast.message}</span>
            </div>
            <button className="toast-close" onClick={() => setToast(null)}><X size={13} /></button>
          </div>
        </div>
      )}

      {/* --- Header (authenticated only) ---------------------------------------- */}
      {isAuthenticated === true && (
      <header className="app-header">
        <div className="header-logo-zone">
          <img src="/coat_of_arms.png" alt="Zimbabwe Coat of Arms" className="header-coat" />
        </div>
        <div className="header-title-zone">
          <div className="header-title-main">ROADS DEPARTMENT — ROADS CONDITION DASHBOARD</div>
          <div className="header-title-sub">Ministry of Transport &amp; Infrastructural Development · Republic of Zimbabwe</div>
        </div>
        <div className="header-actions">
          <div style={{ fontSize: 10, color: "rgba(255,255,255,0.65)", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 1 }}>
            <span style={{ color: "rgba(255,255,255,0.5)", textTransform: "uppercase", fontSize: 8.5, letterSpacing: "0.6px" }}>Data Source</span>
            <span style={{ fontWeight: 600, color: "#fff" }}>{isLoading ? "Loading..." : sourceInfo}</span>
            {lastSynced && <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 8 }}>Last update: {lastSynced.toLocaleTimeString()}</span>}
          </div>
          <button className="btn-sync" onClick={handleSync} disabled={isSyncing}>
            <RefreshCw size={13} className={isSyncing ? "spin-icon" : ""} />
            {isSyncing ? "Refreshing..." : "Refresh Data"}
          </button>
          
          {/* Unified Authentication User Profile Chip & Sign Out */}
          <div className="user-chip" style={{ display: "flex", alignItems: "center", gap: 10, background: "rgba(0,0,0,0.25)", padding: "5px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.15)" }}>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontWeight: 700, fontSize: 11, color: "#fff" }}>{currentUser.full_name}</div>
              <div style={{ fontSize: 9.5, fontWeight: 700, color: "#FFD100", marginTop: 2 }}>
                {ROLE_LABELS[currentUser.role]}
                {currentUser.is_super_admin ? " · Super Controller" : ""}
              </div>
            </div>
            <div className="user-avatar" style={{ background: "#FFD100", color: "#003d1f", fontWeight: 800 }}>
              {currentUser.full_name.charAt(5) || "A"}
            </div>
            
            <button
              onClick={handleSignOut}
              title="Sign Out / Lock Portal Session"
              style={{
                background: "rgba(220, 38, 38, 0.25)",
                color: "#ff8888",
                border: "1px solid rgba(220, 38, 38, 0.4)",
                borderRadius: 6,
                padding: "4px 8px",
                fontSize: 10,
                fontWeight: 700,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                marginLeft: 4
              }}
            >
              <LogOut size={12} /> Sign Out
            </button>
          </div>
        </div>
      </header>
      )}

      {isAuthenticated === true && currentUser?.is_training_account && (
        <div
          style={{
            background: "linear-gradient(90deg, #004d26, #006633)",
            color: "#fff",
            textAlign: "center",
            padding: "8px 16px",
            fontSize: 11,
            fontWeight: 600,
            borderBottom: "2px solid #ffd100",
          }}
        >
          Training mode — viewing all live survey data on the server so trainees can explore the full dashboard (map, analytics & records).
        </div>
      )}

      {/* Render Login Screen Overlay when unauthenticated */}
      {isAuthenticated === false && (
        <LoginModal
          forcedPasswordChangeUser={restoredPasswordChangeUser}
          onLoginSuccess={(user) => {
            setCurrentUser(user);
            setIsAuthenticated(true);
            setRestoredPasswordChangeUser(null);
            setToast({ message: `Welcome back, ${user.full_name}!`, type: "success" });
          }}
        />
      )}

      {isAuthenticated === null && (
        <div style={{ position: "fixed", inset: 0, background: "#f0f2f1", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9998 }}>
          <div style={{ width: 36, height: 36, border: "3px solid rgba(0,102,51,0.15)", borderTop: "3px solid #006633", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
        </div>
      )}

      {isAuthenticated === true && (
      <>
      {/* --- Body -------------------------------------------------------------- */}
      <div className={`app-body${fullPageModule ? " fullpage-active" : ""}`}>

        {/* Left icon nav rail */}
        <LeftNav
          active={activeModule}
          onSelect={handleNavSelect}
          currentUser={currentUser}
        />

        {/* Inner panel — map layers only, hidden during full-page overlays */}
        {!fullPageModule && (
          <div className={`inner-panel${innerOpen ? "" : " collapsed"}`}>
            {isLoading ? (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "var(--text-muted)", fontSize: 12, flexDirection: "column", gap: 10 }}>
                <div style={{ width: 28, height: 28, border: "3px solid rgba(0,102,51,0.15)", borderTop: "3px solid #006633", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
                Loading data...
              </div>
            ) : (
              <InnerPanel
                module={activeModule}
                records={roleScopedRecords}
                selectedRecord={selectedRecord}
                onSelectRecord={handleSelectRecord}
                selectedRoad={selectedRoad}
                onRoadFilter={setSelectedRoad}
                visibleLayers={visibleLayers}
                onToggleLayer={(key) => setVisibleLayers((prev) => ({ ...prev, [key]: prev[key] === false }))}
                onSetGroupVisible={(keys, visible) =>
                  setVisibleLayers((prev) => {
                    const next = { ...prev };
                    keys.forEach((key) => { next[key] = visible; });
                    return next;
                  })
                }
                onSetAllVisible={(visible) =>
                  setVisibleLayers((prev) => {
                    const next = { ...prev };
                    ALL_OVERLAY_KEYS.forEach((key) => { next[key] = visible; });
                    return next;
                  })
                }
              />
            )}
          </div>
        )}

        {/* Inner panel edge toggle â€” only when no full-page module */}
        {!fullPageModule && (
          <button
            className="panel-toggle-btn"
            style={{ left: innerOpen ? `calc(var(--nav-w) + var(--inner-w))` : `var(--nav-w)` }}
            onClick={() => setInnerOpen(o => !o)}
            title={innerOpen ? "Collapse left panel" : "Expand left panel"}
          >
            {innerOpen ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
          </button>
        )}

        {/* Map zone (keep MapView mounted â€” remounting Leaflet causes container reuse errors) */}
        <div className="map-zone" style={{ position: "relative" }}>
          {!mapUnlocked ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", background: "#f0f2f1", flexDirection: "column", gap: 10 }}>
              <div style={{ width: 36, height: 36, border: "3px solid rgba(0,102,51,0.15)", borderTop: "3px solid #006633", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
              <div style={{ fontSize: 11, color: "#6b8072" }}>Loading telemetry data...</div>
            </div>
          ) : (
            <MapErrorBoundary>
              <MapView
                records={visibleRecords}
                selectedRecord={selectedRecord}
                mapFocus={mapFocus}
                onSelectRecord={handleSelectRecord}
                visibleLayers={visibleLayers}
              />
            </MapErrorBoundary>
          )}

          {/* Full-page overlay â€” covers the map when a module is selected */}
          {fullPageModule && (
            <FullPageModule
              module={fullPageModule}
              records={roleScopedRecords}
              onSelectRecord={handleSelectRecord}
              onClose={handleCloseFull}
              onRefresh={() => fetchRecords(true)}
              onToast={(msg, type) => setToast({ message: msg, type })}
              lastSynced={lastSynced}
              currentUser={currentUser}
              onNavSelect={handleNavSelect}
              onSignOut={handleSignOut}
              onRefreshProfile={handleRefreshProfile}
            />
          )}
        </div>

        {/* Right panel edge toggle */}
        <button
          className="panel-toggle-btn right-toggle"
          style={{ right: rightOpen ? `var(--right-w)` : 0 }}
          onClick={() => setRightOpen(o => !o)}
          title={rightOpen ? "Collapse right panel" : "Expand right panel"}
        >
          {rightOpen ? <ChevronRight size={12} /> : <ChevronLeft size={12} />}
        </button>

        {/* Right analytics panel */}
        <div className={`right-panel${rightOpen ? "" : " collapsed"}`}>
          <RightPanel
            records={visibleRecords}
            onSelectRecord={handleSelectRecord}
          />
        </div>

      </div>

      {featureModalOpen && selectedRecord && (
        <FeatureDetailModal
          record={selectedRecord}
          onClose={() => setFeatureModalOpen(false)}
        />
      )}

      {/* --- Footer ------------------------------------------------------------ */}
      <footer className="app-footer">
        <div className="footer-left">
          <img src="/coat_of_arms.png" alt="Zimbabwe Coat of Arms" className="footer-logo" />
          <div>
            <div className="footer-brand-name">Roads Department — Roads Condition Dashboard</div>
            <div className="footer-brand-sub">Ministry of Transport &amp; Infrastructural Development · Republic of Zimbabwe</div>
          </div>
        </div>
        <div className="footer-center">
          <span>Field Telemetry System v2.0</span>
          <div className="footer-divider" />
          <span>Survey Year: 2026</span>
          <div className="footer-divider" />
          <span>Highways: A1 · A2 · A3 · A4 · A5</span>
          <div className="footer-divider" />
          <span>{records.length} Records</span>
        </div>
        <div className="footer-right">
          <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <span className="footer-status-dot" />
            System Operational
          </span>
          <div className="footer-divider" />
          <span>&copy; {new Date().getFullYear()} Roads Department, Zimbabwe. All rights reserved.</span>
        </div>
      </footer>
      </>
      )}

    </div>
  );
}
