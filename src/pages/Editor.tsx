import {
    Gamepad2,
    Map,
    BookOpen,
    Code2,
    Users,
    Sword,
    Package,
    Hammer,
    Home,
    Loader2,
    MessageSquare,
    GitFork,
    Monitor,
    Activity,
    Music,
    GitCommit,
    ChevronDown,
    ChevronRight,
    ChevronLeft,
    Plus,
    Globe,
    Database,
    Palette,
    Terminal,
    Wrench,
    Pen,
    type LucideIcon,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useProjectStore } from "../store/project";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { useNavigate } from "react-router-dom";
import { cn } from "../lib/utils";
import MapEditor from "./MapEditor";
import SpeciesEditor from "./SpeciesEditor";
import ScriptEditor from "./ScriptEditor";
import MoveEditor from "./MoveEditor";
import ItemEditor from "./ItemEditor";
import TrainerEditor from "./TrainerEditor";
import TextEditor from "./TextEditor";
import CrossRefBrowser from "./CrossRefBrowser";
import SoundBrowser from "./SoundBrowser";
import DiffViewer from "./DiffViewer";
import MenuEditor from "./MenuEditor";
import PixelEditor from "./PixelEditor";
import type { PixelEditorTarget } from "./PixelEditor";
import BuildPanel from "../components/BuildPanel";

type ActiveEditor =
    | "map"
    | "species"
    | "scripts"
    | "trainers"
    | "moves"
    | "items"
    | "text"
    | "xref"
    | "emulator"
    | "analysis"
    | "sound"
    | "diff"
    | "menus"
    | "pixel_editor"
    | null;

// ─── Navigation structure ─────────────────────────────────────────────────────

type NavEntry = {
    id: ActiveEditor;
    icon: LucideIcon;
    label: string;
    isNew?: boolean; // placeholder — creation logic deferred to a future phase
};

type NavGroup = {
    id: string;
    label: string;
    icon: LucideIcon;
    entries: NavEntry[];
};

const NAV_GROUPS: NavGroup[] = [
    {
        id: "menus",
        label: "Menus & Intro",
        icon: Gamepad2,
        entries: [{ id: "menus", icon: Monitor, label: "Menu Editor" }],
    },
    {
        id: "world",
        label: "World",
        icon: Globe,
        entries: [
            { id: "map", icon: Map, label: "Map Editor" },
            { id: "text", icon: MessageSquare, label: "Text & Dialog" },
        ],
    },
    {
        id: "gamedata",
        label: "Pokémon & Data",
        icon: Database,
        entries: [
            { id: "species", icon: BookOpen, label: "Pokédex" },
            { id: "moves", icon: Sword, label: "Moves" },
            { id: "items", icon: Package, label: "Items" },
            { id: "trainers", icon: Users, label: "Trainers" },
        ],
    },
    {
        id: "media",
        label: "Media & Graphics",
        icon: Palette,
        entries: [
            { id: "pixel_editor", icon: Pen, label: "Sprite Editor" },
            { id: "sound", icon: Music, label: "Sound Browser" },
        ],
    },
    {
        id: "code",
        label: "Code",
        icon: Terminal,
        entries: [
            { id: "scripts", icon: Code2, label: "Scripts" },
            { id: "xref", icon: GitFork, label: "Cross-Reference" },
        ],
    },
    {
        id: "dev",
        label: "Dev Tools",
        icon: Wrench,
        entries: [
            { id: "emulator", icon: Monitor, label: "Emulator" },
            { id: "analysis", icon: Activity, label: "Balance Analyzer" },
            { id: "diff", icon: GitCommit, label: "Diff / Changelog" },
        ],
    },
];

export default function Editor() {
    const navigate = useNavigate();
    const { currentProject, clearCurrentProject } = useProjectStore();
    const [activeEditor, setActiveEditor] = useState<ActiveEditor>(null);
    const [openNew, setOpenNew] = useState(false);
    const [building, setBuilding] = useState(false);
    const [groupsExpanded, setGroupsExpanded] = useState<
        Record<string, boolean>
    >(() => Object.fromEntries(NAV_GROUPS.map((g) => [g.id, true])));
    const toggleGroup = useCallback((id: string) => {
        setGroupsExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
    }, []);
    const [jumpMap, setJumpMap] = useState<string | null>(null);
    const [jumpScript, setJumpScript] = useState<string | null>(null);
    const [pendingTestWarp, setPendingTestWarp] = useState<
        import("../types").TestWarp | null
    >(null);
    const [pixelEditorTarget, setPixelEditorTarget] = useState<
        PixelEditorTarget | undefined
    >(undefined);

    const openPixelEditor = useCallback((target: PixelEditorTarget) => {
        setPixelEditorTarget(target);
        setActiveEditor("pixel_editor");
    }, []);

    // ── Sidebar collapse + popout ────────────────────────────────────────────
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [popout, setPopout] = useState<{
        groupId: string;
        top: number;
        left: number;
    } | null>(null);
    const popoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showPopout = useCallback((groupId: string, el: HTMLElement) => {
        if (popoutTimerRef.current) clearTimeout(popoutTimerRef.current);
        const rect = el.getBoundingClientRect();
        setPopout({ groupId, top: rect.top, left: rect.right + 4 });
    }, []);

    const hidePopoutDelayed = useCallback(() => {
        popoutTimerRef.current = setTimeout(() => setPopout(null), 120);
    }, []);

    const cancelHidePopout = useCallback(() => {
        if (popoutTimerRef.current) clearTimeout(popoutTimerRef.current);
    }, []);
    // ── Unsaved-changes guard ────────────────────────────────────────────────
    const [mapEditorDirty, setMapEditorDirty] = useState(false);
    const [pendingNav, setPendingNav] = useState<ActiveEditor | null>(null);

    // Navigate away from map editor — guards unsaved changes
    const tryNavigate = useCallback(
        (target: ActiveEditor, opts?: { openNew?: boolean }) => {
            if (activeEditor === "map" && mapEditorDirty && target !== "map") {
                setPendingNav(target);
                if (opts?.openNew) setOpenNew(true); // remember for after confirm
                return;
            }
            setActiveEditor(target);
            if (opts?.openNew) setOpenNew(true);
        },
        [activeEditor, mapEditorDirty],
    );

    const navigateToMap = useCallback((mapName: string) => {
        setJumpMap(mapName);
        setActiveEditor("map");
    }, []);

    const navigateToScript = useCallback((filePath: string) => {
        setJumpScript(filePath);
        setActiveEditor("scripts");
    }, []);

    const projectName =
        currentProject?.project_path.split("/").filter(Boolean).pop() ??
        "Project";

    const startBuild = useCallback(async () => {
        if (!currentProject || building) return;
        setBuilding(true);
        try {
            await invoke("run_make", {
                projectPath: currentProject.project_path,
            });
        } finally {
            setBuilding(false);
        }
    }, [currentProject, building]);

    return (
        <div className="flex h-screen flex-col bg-[#0f0f14] text-slate-100">
            {/* ── Top bar ── */}
            <header className="flex items-center gap-3 border-b border-slate-800 px-4 py-2.5 shrink-0">
                <button
                    onClick={() => setActiveEditor(null)}
                    className="flex items-center gap-2 hover:text-violet-300 transition-colors"
                >
                    <Gamepad2 className="h-5 w-5 text-violet-400" />
                    <span className="font-bold tracking-tight">PoryForge</span>
                </button>
                <span className="text-slate-700">/</span>
                <span className="text-sm text-slate-300">{projectName}</span>
                {currentProject && (
                    <Badge variant="secondary" className="ml-1 text-xs">
                        {currentProject.game_code}
                    </Badge>
                )}
                {activeEditor &&
                    (() => {
                        const group = NAV_GROUPS.find((g) =>
                            g.entries.some(
                                (e) => e.id === activeEditor && !e.isNew,
                            ),
                        );
                        const entry = group?.entries.find(
                            (e) => e.id === activeEditor && !e.isNew,
                        );
                        return (
                            <>
                                <span className="text-slate-700">/</span>
                                <span className="text-xs text-slate-600">
                                    {group?.label}
                                </span>
                                <span className="text-slate-700">/</span>
                                <span className="text-sm text-slate-400">
                                    {entry?.label}
                                </span>
                            </>
                        );
                    })()}
                <div className="ml-auto flex gap-2">
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                            clearCurrentProject();
                            navigate("/");
                        }}
                    >
                        <Home className="mr-1.5 h-3.5 w-3.5" />
                        Close
                    </Button>
                    <Button
                        size="sm"
                        onClick={startBuild}
                        disabled={building || !currentProject}
                    >
                        {building ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                            <Hammer className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        {building ? "Building…" : "Build ROM"}
                    </Button>
                </div>
            </header>

            <div className="flex flex-1 overflow-hidden">
                {/* ── Grouped sidebar ── */}
                <aside
                    className={cn(
                        "shrink-0 border-r border-slate-800 flex flex-col overflow-y-auto transition-[width] duration-200",
                        sidebarCollapsed ? "w-12" : "w-56",
                    )}
                >
                    {/* Collapse toggle */}
                    <div
                        className={cn(
                            "flex py-2 px-2 shrink-0",
                            sidebarCollapsed ? "justify-center" : "justify-end",
                        )}
                    >
                        <button
                            onClick={() => {
                                setSidebarCollapsed((s) => !s);
                                setPopout(null);
                            }}
                            title={
                                sidebarCollapsed
                                    ? "Expand sidebar"
                                    : "Collapse sidebar"
                            }
                            className="p-1 rounded hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
                        >
                            {sidebarCollapsed ? (
                                <ChevronRight className="h-3.5 w-3.5" />
                            ) : (
                                <ChevronLeft className="h-3.5 w-3.5" />
                            )}
                        </button>
                    </div>

                    {sidebarCollapsed ? (
                        /* ── Collapsed: one icon per group ── */
                        <div className="flex flex-col gap-0.5 px-1 pb-2">
                            {NAV_GROUPS.map((group) => {
                                const groupActive = group.entries.some(
                                    (e) => !e.isNew && e.id === activeEditor,
                                );
                                return (
                                    <button
                                        key={group.id}
                                        title={group.label}
                                        onMouseEnter={(e) =>
                                            showPopout(
                                                group.id,
                                                e.currentTarget,
                                            )
                                        }
                                        onMouseLeave={hidePopoutDelayed}
                                        className={cn(
                                            "w-full flex items-center justify-center py-2 rounded-md transition-colors hover:bg-slate-800/60",
                                            groupActive
                                                ? "text-violet-400"
                                                : "text-slate-500 hover:text-slate-300",
                                        )}
                                    >
                                        <group.icon className="h-4 w-4 shrink-0" />
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        /* ── Expanded: full nav ── */
                        <div className="py-2">
                            {NAV_GROUPS.map((group) => (
                                <div key={group.id}>
                                    {/* Group header */}
                                    <button
                                        onClick={() => toggleGroup(group.id)}
                                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-800/50 transition-colors group"
                                    >
                                        <group.icon className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                        <span className="flex-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500 group-hover:text-slate-400">
                                            {group.label}
                                        </span>
                                        {groupsExpanded[group.id] ? (
                                            <ChevronDown className="h-3 w-3 text-slate-600" />
                                        ) : (
                                            <ChevronRight className="h-3 w-3 text-slate-600" />
                                        )}
                                    </button>
                                    {/* Group entries */}
                                    {groupsExpanded[group.id] && (
                                        <div className="mb-1">
                                            {group.entries.map((entry, i) => {
                                                const isActive =
                                                    activeEditor === entry.id &&
                                                    !entry.isNew;
                                                return entry.isNew ? (
                                                    <button
                                                        key={`${entry.id}-new-${i}`}
                                                        title={
                                                            entry.id === "map"
                                                                ? "Create a new map"
                                                                : "Coming soon — creation not yet implemented"
                                                        }
                                                        onClick={() => {
                                                            tryNavigate(
                                                                entry.id,
                                                                {
                                                                    openNew: true,
                                                                },
                                                            );
                                                        }}
                                                        className="w-full flex items-center gap-2 pl-7 pr-3 py-1 text-left transition-colors text-zinc-600 hover:text-emerald-400 hover:bg-slate-800/30"
                                                    >
                                                        <Plus className="h-3 w-3 shrink-0" />
                                                        <span className="text-xs">
                                                            {entry.label}
                                                        </span>
                                                    </button>
                                                ) : (
                                                    <button
                                                        key={`${entry.id}-${i}`}
                                                        onClick={() =>
                                                            tryNavigate(
                                                                entry.id,
                                                            )
                                                        }
                                                        className={cn(
                                                            "w-full flex items-center gap-2 pl-7 pr-3 py-1.5 text-left transition-colors border-l-2",
                                                            isActive
                                                                ? "border-violet-500 bg-violet-600/15 text-violet-300"
                                                                : "border-transparent text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                                        )}
                                                    >
                                                        <entry.icon className="h-3.5 w-3.5 shrink-0" />
                                                        <span className="text-sm truncate">
                                                            {entry.label}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </aside>

                {/* ── Content area ── */}
                <main className="flex flex-1 overflow-hidden">
                    {activeEditor === "map" && currentProject ? (
                        <MapEditor
                            projectPath={currentProject.project_path}
                            jumpMap={jumpMap}
                            onJumpConsumed={() => setJumpMap(null)}
                            openNew={openNew}
                            onOpenNewConsumed={() => setOpenNew(false)}
                            onSetTestWarp={(w) => {
                                setPendingTestWarp(w);
                                setActiveEditor("emulator");
                            }}
                            onDirtyChange={setMapEditorDirty}
                        />
                    ) : activeEditor === "species" && currentProject ? (
                        <SpeciesEditor
                            projectPath={currentProject.project_path}
                            openPixelEditor={openPixelEditor}
                        />
                    ) : activeEditor === "scripts" && currentProject ? (
                        <ScriptEditor
                            projectPath={currentProject.project_path}
                            jumpFile={jumpScript}
                            onJumpConsumed={() => setJumpScript(null)}
                        />
                    ) : activeEditor === "trainers" && currentProject ? (
                        <TrainerEditor
                            projectPath={currentProject.project_path}
                        />
                    ) : activeEditor === "moves" && currentProject ? (
                        <MoveEditor projectPath={currentProject.project_path} />
                    ) : activeEditor === "items" && currentProject ? (
                        <ItemEditor projectPath={currentProject.project_path} />
                    ) : activeEditor === "text" && currentProject ? (
                        <TextEditor projectPath={currentProject.project_path} />
                    ) : activeEditor === "xref" && currentProject ? (
                        <CrossRefBrowser
                            projectPath={currentProject.project_path}
                            onNavigateMap={navigateToMap}
                            onNavigateScript={navigateToScript}
                        />
                    ) : activeEditor === "emulator" && currentProject ? (
                        <EmulatorPanel
                            projectPath={currentProject.project_path}
                            pendingTestWarp={pendingTestWarp}
                            onPendingConsumed={() => setPendingTestWarp(null)}
                        />
                    ) : activeEditor === "analysis" && currentProject ? (
                        <BalanceAnalyzer
                            projectPath={currentProject.project_path}
                        />
                    ) : activeEditor === "sound" && currentProject ? (
                        <SoundBrowser
                            projectPath={currentProject.project_path}
                        />
                    ) : activeEditor === "diff" && currentProject ? (
                        <DiffViewer projectPath={currentProject.project_path} />
                    ) : activeEditor === "menus" && currentProject ? (
                        <MenuEditor projectPath={currentProject.project_path} />
                    ) : activeEditor === "pixel_editor" && currentProject ? (
                        <PixelEditor
                            projectPath={currentProject.project_path}
                            initialTarget={pixelEditorTarget}
                        />
                    ) : (
                        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
                            <Gamepad2 className="h-16 w-16 text-slate-700" />
                            <h2 className="text-xl font-bold text-slate-300">
                                Project Ready
                            </h2>
                            <p className="max-w-sm text-center text-sm text-slate-500">
                                Select an editor from the sidebar to get
                                started.
                            </p>
                            {currentProject && (
                                <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4 text-xs font-mono text-slate-300 w-full max-w-sm">
                                    <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                                        <span className="text-slate-500">
                                            Path
                                        </span>
                                        <span className="truncate">
                                            {currentProject.project_path}
                                        </span>
                                        <span className="text-slate-500">
                                            Game
                                        </span>
                                        <span>{currentProject.game_code}</span>
                                        <span className="text-slate-500">
                                            SHA1
                                        </span>
                                        <span className="truncate">
                                            {currentProject.rom_sha1.slice(
                                                0,
                                                20,
                                            )}
                                            …
                                        </span>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </main>
            </div>

            {/* ── Build panel ── */}
            {currentProject && (
                <BuildPanel
                    projectPath={currentProject.project_path}
                    building={building}
                    onBuildStart={() => {}}
                />
            )}

            {/* ── Collapsed sidebar popout ── */}
            {sidebarCollapsed &&
                popout &&
                (() => {
                    const group = NAV_GROUPS.find(
                        (g) => g.id === popout.groupId,
                    );
                    if (!group) return null;
                    return (
                        <div
                            className="fixed z-100 w-48 rounded-lg border border-slate-700 bg-[#0f0f14] shadow-xl py-1 overflow-hidden"
                            style={{ top: popout.top, left: popout.left }}
                            onMouseEnter={cancelHidePopout}
                            onMouseLeave={hidePopoutDelayed}
                        >
                            <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500 border-b border-slate-800 mb-1">
                                {group.label}
                            </div>
                            {group.entries.map((entry, i) => {
                                const isActive =
                                    activeEditor === entry.id && !entry.isNew;
                                return entry.isNew ? (
                                    <button
                                        key={`${entry.id}-new-${i}`}
                                        onClick={() => {
                                            tryNavigate(entry.id, {
                                                openNew: true,
                                            });
                                            setPopout(null);
                                        }}
                                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-zinc-600 hover:text-emerald-400 hover:bg-slate-800/30"
                                    >
                                        <Plus className="h-3 w-3 shrink-0" />
                                        <span className="text-xs">
                                            {entry.label}
                                        </span>
                                    </button>
                                ) : (
                                    <button
                                        key={`${entry.id}-${i}`}
                                        onClick={() => {
                                            tryNavigate(entry.id);
                                            setPopout(null);
                                        }}
                                        className={cn(
                                            "w-full flex items-center gap-2 px-3 py-1.5 text-left transition-colors",
                                            isActive
                                                ? "bg-violet-600/15 text-violet-300"
                                                : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                        )}
                                    >
                                        <entry.icon className="h-3.5 w-3.5 shrink-0" />
                                        <span className="text-sm truncate">
                                            {entry.label}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    );
                })()}

            {/* ── Unsaved-changes dialog ── */}
            {pendingNav !== null && (
                <div className="fixed inset-0 z-50 flex items-center justify-center">
                    <div
                        className="absolute inset-0 bg-black/60"
                        onClick={() => setPendingNav(null)}
                    />
                    <div className="relative z-10 w-80 rounded-lg border border-slate-700 bg-slate-900 p-6 shadow-xl">
                        <h2 className="text-sm font-semibold text-slate-100 mb-2">
                            Unsaved changes
                        </h2>
                        <p className="text-xs text-slate-400 mb-5">
                            Your map has unsaved changes. If you navigate away
                            now they will be lost.
                        </p>
                        <div className="flex justify-end gap-2">
                            <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setPendingNav(null)}
                            >
                                Cancel
                            </Button>
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                    setActiveEditor(pendingNav);
                                    setPendingNav(null);
                                }}
                            >
                                Discard &amp; Continue
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
