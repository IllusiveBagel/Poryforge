import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { EmulatorConfig, TestWarp } from "../types";
import {
    Monitor,
    Play,
    Search,
    FolderOpen,
    CheckCircle,
    XCircle,
    AlertCircle,
    Cpu,
    Crosshair,
    Trash2,
    Copy,
    RefreshCw,
} from "lucide-react";

// ─── Types ─────────────────────────────────────────────────────────────────────

interface Props {
    projectPath: string;
    /** Warp set by MapEditor via "Set as Test Warp" */
    pendingTestWarp: TestWarp | null;
    onPendingConsumed: () => void;
}

type Status =
    | { kind: "idle" }
    | { kind: "ok"; msg: string }
    | { kind: "err"; msg: string }
    | { kind: "busy"; msg: string };

// ─── Helpers ──────────────────────────────────────────────────────────────────

function displayMap(name: string) {
    return name.replace(/^MAP_/, "");
}

function StatusBadge({ s }: { s: Status }) {
    if (s.kind === "idle") return null;
    const [icon, color] =
        s.kind === "ok"
            ? [<CheckCircle size={14} />, "text-green-400"]
            : s.kind === "err"
              ? [<XCircle size={14} />, "text-red-400"]
              : [
                    <RefreshCw size={14} className="animate-spin" />,
                    "text-yellow-400",
                ];
    return (
        <div className={`flex items-center gap-1.5 text-xs ${color}`}>
            {icon}
            <span>{s.msg}</span>
        </div>
    );
}

// ─── Main component ────────────────────────────────────────────────────────────

export default function EmulatorPanel({
    projectPath,
    pendingTestWarp,
    onPendingConsumed,
}: Props) {
    const [config, setConfig] = useState<EmulatorConfig>({
        mgba_path: null,
        test_warp: null,
    });
    const [mgbaStatus, setMgbaStatus] = useState<Status>({ kind: "idle" });
    const [launchStatus, setLaunchStatus] = useState<Status>({ kind: "idle" });
    const [romExists, setRomExists] = useState(false);
    const [manualPath, setManualPath] = useState("");
    const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Load config + ROM state on mount / project change
    useEffect(() => {
        if (!projectPath) return;
        invoke<EmulatorConfig>("get_emulator_config", { projectPath }).then(
            (cfg) => {
                setConfig(cfg);
                setManualPath(cfg.mgba_path ?? "");
            },
        );
        invoke<boolean>("rom_exists", { projectPath }).then(setRomExists);
    }, [projectPath]);

    // Consume pending test warp from MapEditor
    useEffect(() => {
        if (!pendingTestWarp || !projectPath) return;
        const next: EmulatorConfig = { ...config, test_warp: pendingTestWarp };
        setConfig(next);
        invoke("save_emulator_config", { projectPath, config: next }).catch(
            () => {},
        );
        onPendingConsumed();
    }, [pendingTestWarp]); // eslint-disable-line react-hooks/exhaustive-deps

    // Auto-save config whenever mgba_path changes (after manual edit)
    const persistConfig = useCallback(
        (next: EmulatorConfig) => {
            if (!projectPath) return;
            if (saveTimer.current) clearTimeout(saveTimer.current);
            saveTimer.current = setTimeout(() => {
                invoke("save_emulator_config", { projectPath, config: next })
                    .then(() =>
                        setMgbaStatus({ kind: "ok", msg: "Settings saved" }),
                    )
                    .catch((e: unknown) =>
                        setMgbaStatus({ kind: "err", msg: String(e) }),
                    );
            }, 600);
        },
        [projectPath],
    );

    // ── mGBA detection ──────────────────────────────────────────────────────────
    async function handleAutoDetect() {
        setMgbaStatus({ kind: "busy", msg: "Scanning…" });
        const found = await invoke<string | null>("detect_mgba").catch(
            () => null,
        );
        if (found) {
            const next: EmulatorConfig = { ...config, mgba_path: found };
            setConfig(next);
            setManualPath(found);
            persistConfig(next);
            setMgbaStatus({ kind: "ok", msg: "Found: " + found });
        } else {
            setMgbaStatus({
                kind: "err",
                msg: "mGBA not found. Enter path manually.",
            });
        }
    }

    // ── Manual browse ───────────────────────────────────────────────────────────
    async function handleBrowse() {
        const selected = await open({
            title: "Select mGBA executable",
            multiple: false,
            directory: false,
        }).catch(() => null);
        if (!selected) return;
        const path = typeof selected === "string" ? selected : selected[0];
        const next: EmulatorConfig = { ...config, mgba_path: path };
        setConfig(next);
        setManualPath(path);
        persistConfig(next);
    }

    // ── Manual path input ───────────────────────────────────────────────────────
    function handlePathChange(val: string) {
        setManualPath(val);
        const next: EmulatorConfig = { ...config, mgba_path: val || null };
        setConfig(next);
        persistConfig(next);
    }

    // ── Launch ──────────────────────────────────────────────────────────────────
    async function handleLaunch() {
        if (!config.mgba_path) return;
        setLaunchStatus({ kind: "busy", msg: "Launching…" });
        // Refresh ROM existence check
        const exists = await invoke<boolean>("rom_exists", {
            projectPath,
        }).catch(() => false);
        setRomExists(exists);
        if (!exists) {
            setLaunchStatus({
                kind: "err",
                msg: "ROM not found. Build first.",
            });
            return;
        }
        invoke("launch_mgba", { projectPath, mgbaPath: config.mgba_path })
            .then(() => setLaunchStatus({ kind: "ok", msg: "mGBA launched." }))
            .catch((e: unknown) =>
                setLaunchStatus({ kind: "err", msg: String(e) }),
            );
    }

    // ── Clear test warp ─────────────────────────────────────────────────────────
    function handleClearWarp() {
        const next: EmulatorConfig = { ...config, test_warp: null };
        setConfig(next);
        invoke("save_emulator_config", { projectPath, config: next }).catch(
            () => {},
        );
    }

    // ── Copy helper ─────────────────────────────────────────────────────────────
    function copyToClipboard(text: string) {
        navigator.clipboard.writeText(text).catch(() => {});
    }

    const canLaunch = !!config.mgba_path && romExists;
    const tw = config.test_warp;

    return (
        <div className="flex flex-col h-full bg-gray-900 text-gray-200 overflow-y-auto">
            {/* Header */}
            <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-700 bg-gray-800 shrink-0">
                <Monitor size={18} className="text-cyan-400" />
                <h2 className="text-sm font-semibold tracking-wide text-gray-100">
                    Emulator Integration
                </h2>
            </div>

            <div className="flex flex-col gap-5 p-4">
                {/* ── mGBA Setup ───────────────────────────────────────────── */}
                <section className="bg-gray-800 rounded-lg border border-gray-700 p-4 flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                        <Cpu size={15} className="text-cyan-400" />
                        <span className="text-xs font-semibold text-gray-300 uppercase tracking-wider">
                            mGBA Setup
                        </span>
                    </div>

                    {/* Path input row */}
                    <div className="flex items-center gap-2">
                        <input
                            className="flex-1 min-w-0 bg-gray-900 border border-gray-600 rounded px-3 py-1.5 text-xs text-gray-200 placeholder-gray-500 focus:outline-none focus:border-cyan-500"
                            placeholder="/usr/bin/mgba"
                            value={manualPath}
                            onChange={(e) => handlePathChange(e.target.value)}
                            spellCheck={false}
                        />
                        <button
                            onClick={handleBrowse}
                            title="Browse for mGBA executable"
                            className="p-1.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-300 transition-colors"
                        >
                            <FolderOpen size={15} />
                        </button>
                    </div>

                    {/* Auto-detect row */}
                    <div className="flex items-center gap-3">
                        <button
                            onClick={handleAutoDetect}
                            disabled={mgbaStatus.kind === "busy"}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 text-xs font-medium transition-colors"
                        >
                            <Search size={13} />
                            Auto-detect
                        </button>
                        <StatusBadge s={mgbaStatus} />
                    </div>

                    {/* Configured indicator */}
                    {config.mgba_path ? (
                        <div className="flex items-center gap-1.5 text-xs text-green-400">
                            <CheckCircle size={13} />
                            <span className="truncate">{config.mgba_path}</span>
                        </div>
                    ) : (
                        <div className="flex items-center gap-1.5 text-xs text-yellow-500">
                            <AlertCircle size={13} />
                            No mGBA path configured
                        </div>
                    )}
                </section>

                {/* ── Quick Test ───────────────────────────────────────────── */}
                <section className="bg-gray-800 rounded-lg border border-gray-700 p-4 flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                        <Play size={15} className="text-green-400" />
                        <span className="text-xs font-semibold text-gray-300 uppercase tracking-wider">
                            Quick Test
                        </span>
                    </div>

                    {/* ROM status */}
                    <div className="flex items-center gap-1.5 text-xs">
                        {romExists ? (
                            <>
                                <CheckCircle
                                    size={13}
                                    className="text-green-400"
                                />
                                <span className="text-green-400">
                                    ROM found — pokefirered.gba
                                </span>
                            </>
                        ) : (
                            <>
                                <XCircle
                                    size={13}
                                    className="text-yellow-500"
                                />
                                <span className="text-yellow-500">
                                    ROM not built yet
                                </span>
                            </>
                        )}
                    </div>

                    {/* Launch button */}
                    <div className="flex items-center gap-3">
                        <button
                            onClick={handleLaunch}
                            disabled={
                                !canLaunch || launchStatus.kind === "busy"
                            }
                            className="flex items-center gap-1.5 px-4 py-2 rounded bg-green-700 hover:bg-green-600 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold transition-colors"
                        >
                            <Play size={14} />
                            Launch in mGBA
                        </button>
                        <StatusBadge s={launchStatus} />
                    </div>

                    {!config.mgba_path && (
                        <p className="text-xs text-gray-500 italic">
                            Configure an mGBA path above to enable this button.
                        </p>
                    )}
                    {config.mgba_path && !romExists && (
                        <p className="text-xs text-gray-500 italic">
                            Use the Build panel to compile the ROM first.
                        </p>
                    )}
                </section>

                {/* ── Test from Warp ───────────────────────────────────────── */}
                <section className="bg-gray-800 rounded-lg border border-gray-700 p-4 flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                        <Crosshair size={15} className="text-yellow-400" />
                        <span className="text-xs font-semibold text-gray-300 uppercase tracking-wider">
                            Test from Warp
                        </span>
                    </div>

                    {tw ? (
                        <>
                            {/* Warp info */}
                            <div className="bg-gray-900 rounded p-3 flex flex-col gap-1.5 text-xs border border-gray-700">
                                <div className="flex justify-between">
                                    <span className="text-gray-400">Map</span>
                                    <span className="text-yellow-300 font-mono">
                                        {displayMap(tw.map_name)}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-400">
                                        Warp index
                                    </span>
                                    <span className="text-gray-200 font-mono">
                                        {tw.warp_idx}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-400">
                                        Position
                                    </span>
                                    <span className="text-gray-200 font-mono">
                                        ({tw.x}, {tw.y})
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-gray-400">
                                        Map constant
                                    </span>
                                    <span className="text-cyan-300 font-mono">
                                        {tw.map_name}
                                    </span>
                                </div>
                            </div>

                            {/* Copy buttons */}
                            <div className="flex gap-2">
                                <button
                                    onClick={() => copyToClipboard(tw.map_name)}
                                    className="flex items-center gap-1 px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-300 transition-colors"
                                >
                                    <Copy size={11} /> Copy constant
                                </button>
                                <button
                                    onClick={() =>
                                        copyToClipboard(`${tw.x}, ${tw.y}`)
                                    }
                                    className="flex items-center gap-1 px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 text-xs text-gray-300 transition-colors"
                                >
                                    <Copy size={11} /> Copy coords
                                </button>
                                <button
                                    onClick={handleClearWarp}
                                    className="flex items-center gap-1 px-2 py-1 rounded bg-red-900/60 hover:bg-red-800/60 text-xs text-red-300 transition-colors ml-auto"
                                >
                                    <Trash2 size={11} /> Clear
                                </button>
                            </div>
                        </>
                    ) : (
                        <div className="flex items-center gap-2 text-xs text-gray-500 italic py-1">
                            <Crosshair size={13} className="opacity-40" />
                            No warp selected. Open the Map Editor, select a
                            warp, and click "Set as Test Warp".
                        </div>
                    )}

                    {/* Integration guide */}
                    <details className="text-xs">
                        <summary className="cursor-pointer text-gray-400 hover:text-gray-200 select-none">
                            How to use Test from Warp
                        </summary>
                        <div className="mt-2 space-y-1.5 text-gray-400 pl-2 border-l border-gray-600 leading-relaxed">
                            <p>
                                1. Select a warp in the{" "}
                                <span className="text-gray-200">
                                    Map Editor → Warps
                                </span>{" "}
                                panel and click{" "}
                                <span className="text-yellow-300">
                                    Set as Test Warp
                                </span>
                                .
                            </p>
                            <p>
                                2. The target map constant and coordinates are
                                stored here for reference.
                            </p>
                            <p>
                                3. In your project, add a debug hook that reads
                                these coordinates to teleport the player on game
                                start. Example for pokefirered{" "}
                                <code className="text-cyan-300">
                                    src/main.c
                                </code>
                                :
                            </p>
                            <pre className="bg-gray-900 rounded p-2 overflow-x-auto text-gray-300 text-[11px] leading-snug">{`#ifdef PORYFORGE_TEST_WARP
#include "global.h"
#include "fieldmap.h"
// In NewGameInitData() or CB2_InitMainMenu():
SetPlayerCoordsAndSpeed(
    MAP_GROUP(PALLET_TOWN),
    MAP_NUM(PALLET_TOWN), 6, 8);
#endif`}</pre>
                            <p>
                                4. Build with{" "}
                                <code className="text-cyan-300">
                                    make CFLAGS=-DPORYFORGE_TEST_WARP
                                </code>{" "}
                                then click{" "}
                                <span className="text-green-400">
                                    Launch in mGBA
                                </span>
                                .
                            </p>
                        </div>
                    </details>
                </section>
            </div>
        </div>
    );
}
