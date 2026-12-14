import {
  LayoutDashboard,
  BookOpen,
  Trophy,
  Gift,
  ClipboardCheck,
  GraduationCap,
  Users,
  Mic,
  Megaphone,
  FolderGit2,
  UserCog,
  Bot,
  LogOut,
  Sun,
  Moon,
  Eye,
} from "lucide-react";
import type { PreviewRoleOption, SessionUser, TabId } from "../types";

interface SidebarProps {
  user: SessionUser;
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onLogout: () => void;
  openMobile: boolean;
  onCloseMobile: () => void;
  dark: boolean;
  onToggleTheme: () => void;
  previewOptions?: PreviewRoleOption[];
  switchingRole?: boolean;
  onSwitchRole?: (mode: "superadmin" | "dosen" | "santri", targetKey?: string) => void;
}

interface NavGroup {
  heading: string;
  items: Array<{
    id: TabId;
    label: string;
    icon: typeof LayoutDashboard;
    superOnly?: boolean;
    staffOnly?: boolean;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: "Ringkasan",
    items: [
      { id: "overview", label: "Dashboard & Statistik", icon: LayoutDashboard },
      { id: "ai-agent", label: "AI Agent & Error Log", icon: Bot, staffOnly: true },
    ],
  },
  {
    heading: "Akademik & Poin",
    items: [
      { id: "nilai", label: "Nilai & Matkulku", icon: BookOpen },
      { id: "poin", label: "Poin & Leaderboard", icon: Trophy },
      { id: "klaim", label: "Klaim & Hadiah", icon: Gift, staffOnly: true },
    ],
  },
  {
    heading: "Operasional Kelas",
    items: [
      { id: "presensi", label: "Presensi Harian", icon: ClipboardCheck, staffOnly: true },
      { id: "ajar", label: "Mengajar Teman", icon: GraduationCap, staffOnly: true },
      { id: "kelompok", label: "Kelompok & Peer", icon: Users },
      { id: "assesmen", label: "Assesmen & Antrian", icon: Mic },
    ],
  },
  {
    heading: "Komunikasi & Akses",
    items: [
      { id: "broadcast", label: "Broadcast Telegram", icon: Megaphone, superOnly: true },
      { id: "directory", label: "Santri, Admin & Jadwal", icon: UserCog, staffOnly: true },
      { id: "deploy", label: "Integrasi VPS & CI/CD", icon: FolderGit2, staffOnly: true },
    ],
  },
];

export function Sidebar({
  user,
  activeTab,
  onSelectTab,
  onLogout,
  openMobile,
  onCloseMobile,
  dark,
  onToggleTheme,
  previewOptions = [],
  switchingRole = false,
  onSwitchRole,
}: SidebarProps) {
  const currentPreviewMode: "superadmin" | "dosen" | "santri" = !user.isPreviewMode
    ? "superadmin"
    : user.isSantri
      ? "santri"
      : "dosen";
  const roleScopedOptions = previewOptions.filter(
    (o) => o.role === (currentPreviewMode === "santri" ? "santri" : "dosen"),
  );
  return (
    <>
      {openMobile && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-150 lg:static lg:translate-x-0 dark:border-slate-800 dark:bg-slate-900 ${
          openMobile ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap dark:text-slate-100">
            PeTIK Bot {user.isSantri ? "Portal" : "Admin"}
          </span>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((i) => {
              if (i.superOnly && !user.isSuperAdmin) return false;
              if (i.staffOnly && user.isSantri) return false;
              return true;
            });
            if (!visibleItems.length) return null;
            return (
              <div key={group.heading}>
                <div className="mb-1.5 px-3 text-xs font-medium text-slate-400 dark:text-slate-500">
                  {group.heading}
                </div>
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectTab(item.id);
                          onCloseMobile();
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? "bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 dark:border-slate-800">
          <div className="mb-3">
            <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
              {user.displayName || user.username}
            </div>
            <div className="truncate text-xs text-slate-500 dark:text-slate-400">
              {user.username.startsWith("ptk_") || user.username.startsWith("user_")
                ? user.username
                : `@${user.username}`}{" "}
              · {user.levelLabel}
              {user.isPreviewMode && " (Pratinjau)"}
            </div>
          </div>

          {user.canPreviewRoles && onSwitchRole && (
            <div className="mb-3 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Eye className="h-3.5 w-3.5 shrink-0" />
                <span>Pratinjau Peran</span>
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-950">
                {(
                  [
                    { id: "superadmin", label: "Admin" },
                    { id: "dosen", label: "Dosen" },
                    { id: "santri", label: "Santri" },
                  ] as const
                ).map((tab) => {
                  const active = currentPreviewMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      disabled={switchingRole}
                      onClick={() => {
                        if (tab.id === "superadmin") onSwitchRole("superadmin");
                        else if (tab.id === "dosen") onSwitchRole("dosen", "dosen_sandbox");
                        else onSwitchRole("santri", "sandbox");
                        onCloseMobile();
                      }}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        active
                          ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100"
                          : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {user.isPreviewMode && roleScopedOptions.length > 0 && (
                <select
                  aria-label="Pilih target akun pratinjau"
                  disabled={switchingRole}
                  value={user.previewTargetKey || roleScopedOptions[0].key}
                  onChange={(e) => {
                    onSwitchRole(currentPreviewMode === "santri" ? "santri" : "dosen", e.target.value);
                    onCloseMobile();
                  }}
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  {roleScopedOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              title="Ubah tema tampilan"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{dark ? "Terang" : "Gelap"}</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
