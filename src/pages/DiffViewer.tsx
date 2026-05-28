/**
 * DiffViewer.tsx — Phase 18 Diff / Changelog
 *
 * Tabs:
 *   History  — git log with commit stats
 *   Changes  — working-tree changes (git status + file diff)
 *   ROM Diff — binary diff between two .gba files
 */
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import React, { useCallback, useEffect, useState } from "react";
import {
    GitCommit as GitCommitIcon,
    FileDiff,
    HardDrive,
    RefreshCw,
    ChevronRight,
    ChevronDown,
    Plus,
    Minus,
    FolderOpen,
    AlertCircle,
} from "lucide-react";
import {
    GitCommit,
    GitFileChange,
    RomDiffResult,
    RomDiffRegion,
} from "../types";

interface Props {
    projectPath: string;
}

type Tab = "history" | "changes" | "rom";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function statusColor(s: string): string {
    if (s === "M" || s === "MM") return "text-amber-400";
    if (s === "A" || s === "AM") return "text-emerald-400";
    if (s === "D") return "text-red-400";
    if (s.includes("?")) return "text-zinc-500";
    return "text-blue-400";
}

function statusLabel(s: string): string {
    if (s.includes("M")) return "M";
    if (s.includes("A")) return "A";
    if (s.includes("D")) return "D";
    if (s.includes("?")) return "?";
    if (s.includes("R")) return "R";
    return s.trim().slice(0, 1) || "?";
}

// GBA memory map section name for a given ROM offset
function gbaSection(offset: number): string {
    if (offset < 0x20) return "Header";
    if (offset < 0x4000) return "Code/Data";
    if (offset < 0x800000) return "ROM Bank";
    return `0x${offset.toString(16).toUpperCase()}`;
}

// ─── Diff line renderer ───────────────────────────────────────────────────────

function DiffBlock({ raw }: { raw: string }) {
    if (!raw.trim())
        return <div className="text-zinc-600 text-xs p-3">No diff output.</div>;

    const lines = raw.split("\n");
    return (
        <div className="font-mono text-xs leading-5 overflow-x-auto">
            {lines.map((line, i) => {
                let bg = "",
                    fg = "text-zinc-300";
                if (line.startsWith("+++") || line.startsWith("---")) {
                    fg = "text-zinc-400";
                    bg = "bg-zinc-800/40";
                } else if (line.startsWith("@@")) {
                    fg = "text-blue-400";
                    bg = "bg-blue-950/30";
                } else if (line.startsWith("+")) {
                    fg = "text-emerald-300";
                    bg = "bg-emerald-950/30";
                } else if (line.startsWith("-")) {
                    fg = "text-red-300";
                    bg = "bg-red-950/30";
                } else if (
                    line.startsWith("diff ") ||
                    line.startsWith("index ")
                ) {
                    fg = "text-zinc-500";
                    bg = "";
                }
                return (
                    <div key={i} className={`px-3 whitespace-pre ${bg} ${fg}`}>
                        {line || " "}
                    </div>
                );
            })}
        </div>
    );
}

// ─── History tab ──────────────────────────────────────────────────────────────

function HistoryTab({ projectPath }: { projectPath: string }) {
    const [commits, setCommits] = useState<GitCommit[]>([]);
    const [loading, setLoading] = useState(false);
    const [limit, setLimit] = useState(50);

    const load = useCallback(() => {
        setLoading(true);
        invoke<GitCommit[]>("git_log", { projectPath, limit })
            .then(setCommits)
            .finally(() => setLoading(false));
    }, [projectPath, limit]);

    useEffect(() => {
        load();
    }, [load]);

    return (
        <div className="flex flex-col h-full overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-2 border-b border-zinc-800 shrink-0">
                <span className="text-zinc-400 text-xs">
                    {commits.length} commits
                </span>
                <div className="flex-1" />
                <select
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                    className="bg-zinc-800 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-200 focus:outline-none"
                >
                    {[20, 50, 100, 200].map((n) => (
                        <option key={n} value={n}>
                            Last {n}
                        </option>
                    ))}
                </select>
                <button
                    onClick={load}
                    disabled={loading}
                    className="flex items-center gap-1 bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 text-zinc-200 text-xs px-2 py-1 rounded transition-colors"
                >
                    <RefreshCw
                        size={12}
                        className={loading ? "animate-spin" : ""}
                    />
                    Refresh
                </button>
            </div>

            <div className="flex-1 overflow-y-auto">
                {loading && commits.length === 0 ? (
                    <div className="flex items-center justify-center h-20 text-zinc-500 text-sm gap-2">
                        <RefreshCw size={14} className="animate-spin" />
                        Loading…
                    </div>
                ) : commits.length === 0 ? (
                    <div className="px-4 py-6 text-zinc-600 text-sm">
                        No commits found.
                    </div>
                ) : (
                    commits.map((c) => (
                        <div
                            key={c.hash}
                            className="border-b border-zinc-800/60 px-4 py-3 hover:bg-zinc-800/30 transition-colors"
                        >
                            <div className="flex items-start gap-3">
                                <GitCommitIcon
                                    size={14}
                                    className="text-zinc-600 shrink-0 mt-0.5"
                                />
                                <div className="flex-1 min-w-0">
                                    <div className="text-zinc-200 text-sm truncate">
                                        {c.message}
                                    </div>
                                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                                        <span className="font-mono text-xs text-zinc-500 bg-zinc-800 px-1.5 py-0.5 rounded">
                                            {c.short_hash}
                                        </span>
                                        <span className="text-zinc-500 text-xs">
                                            {c.author}
                                        </span>
                                        <span className="text-zinc-600 text-xs">
                                            ·
                                        </span>
                                        <span className="text-zinc-600 text-xs">
                                            {c.relative_date}
                                        </span>
                                        {c.files_changed > 0 && (
                                            <>
                                                <span className="text-zinc-700 text-xs">
                                                    ·
                                                </span>
                                                <span className="text-zinc-500 text-xs">
                                                    {c.files_changed} file
                                                    {c.files_changed !== 1
                                                        ? "s"
                                                        : ""}
                                                </span>
                                                {c.insertions > 0 && (
                                                    <span className="text-emerald-600 text-xs">
                                                        +{c.insertions}
                                                    </span>
                                                )}
                                                {c.deletions > 0 && (
                                                    <span className="text-red-600 text-xs">
                                                        −{c.deletions}
                                                    </span>
                                                )}
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}

// ─── Changes tab ─────────────────────────────────────────────────────────────

function ChangesTab({ projectPath }: { projectPath: string }) {
    const [changes, setChanges] = useState<GitFileChange[]>([]);
    const [loading, setLoading] = useState(false);
    const [expanded, setExpanded] = useState<string | null>(null);
    const [diffText, setDiffText] = useState<Record<string, string>>({});
    const [loadingDiff, setLoadingDiff] = useState<string | null>(null);

    const load = useCallback(() => {
        setLoading(true);
        invoke<GitFileChange[]>("git_status", { projectPath })
            .then(setChanges)
            .finally(() => setLoading(false));
    }, [projectPath]);

    useEffect(() => {
        load();
    }, [load]);

    const toggle = useCallback(
        (path: string) => {
            if (expanded === path) {
                setExpanded(null);
                return;
            }
            setExpanded(path);
            if (diffText[path] !== undefined) return;
            setLoadingDiff(path);
            invoke<string>("git_file_diff", { projectPath, filePath: path })
                .then((d) => setDiffText((prev) => ({ ...prev, [path]: d })))
                .finally(() => setLoadingDiff(null));
        },
        [expanded, diffText, projectPath],
    );

    return (
        <div className="flex flex-col h-full overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-2 border-b border-zinc-800 shrink-0">
                <span className="text-zinc-400 text-xs">
                    {changes.length} changed file
                    {changes.length !== 1 ? "s" : ""}
                </span>
                <div className="flex-1" />
                <button
                    onClick={load}
                    disabled={loading}
                    className="flex items-center gap-1 bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 text-zinc-200 text-xs px-2 py-1 rounded transition-colors"
                >
                    <RefreshCw
                        size={12}
                        className={loading ? "animate-spin" : ""}
                    />
                    Refresh
                </button>
            </div>

            <div className="flex-1 overflow-y-auto">
                {loading && changes.length === 0 ? (
                    <div className="flex items-center justify-center h-20 text-zinc-500 text-sm gap-2">
                        <RefreshCw size={14} className="animate-spin" />
                        Loading…
                    </div>
                ) : changes.length === 0 ? (
                    <div className="px-4 py-6 text-zinc-500 text-sm">
                        Working tree is clean.
                    </div>
                ) : (
                    changes.map((f) => (
                        <div
                            key={f.path}
                            className="border-b border-zinc-800/50"
                        >
                            <button
                                onClick={() => toggle(f.path)}
                                className="w-full text-left px-4 py-2.5 flex items-center gap-2 hover:bg-zinc-800/40 transition-colors"
                            >
                                {expanded === f.path ? (
                                    <ChevronDown
                                        size={12}
                                        className="text-zinc-500 shrink-0"
                                    />
                                ) : (
                                    <ChevronRight
                                        size={12}
                                        className="text-zinc-500 shrink-0"
                                    />
                                )}
                                <span
                                    className={`text-xs font-mono font-bold shrink-0 w-4 ${statusColor(f.status)}`}
                                >
                                    {statusLabel(f.status)}
                                </span>
                                <span className="text-zinc-300 text-xs font-mono truncate flex-1">
                                    {f.path}
                                </span>
                                {f.old_path && (
                                    <span className="text-zinc-600 text-xs font-mono truncate">
                                        (from {f.old_path})
                                    </span>
                                )}
                            </button>
                            {expanded === f.path && (
                                <div className="border-t border-zinc-800/60 bg-zinc-950/60">
                                    {loadingDiff === f.path ? (
                                        <div className="px-4 py-3 text-zinc-500 text-xs flex items-center gap-2">
                                            <RefreshCw
                                                size={11}
                                                className="animate-spin"
                                            />
                                            Loading diff…
                                        </div>
                                    ) : (
                                        <DiffBlock
                                            raw={diffText[f.path] ?? ""}
                                        />
                                    )}
                                </div>
                            )}
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}

// ─── ROM Diff tab ─────────────────────────────────────────────────────────────

const ROM_VIZ_WIDTH = 800;
const ROM_VIZ_HEIGHT = 48;

function RomViz({ result }: { result: RomDiffResult }) {
    const canvasRef = React.useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const c = canvasRef.current;
        if (!c) return;
        const ctx = c.getContext("2d")!;
        const totalSize = Math.max(result.size_a, result.size_b);
        ctx.fillStyle = "#18181b";
        ctx.fillRect(0, 0, ROM_VIZ_WIDTH, ROM_VIZ_HEIGHT);
        if (totalSize === 0) return;
        for (const region of result.changed_regions) {
            const x = Math.floor((region.offset / totalSize) * ROM_VIZ_WIDTH);
            const w = Math.max(
                1,
                Math.ceil((region.length / totalSize) * ROM_VIZ_WIDTH),
            );
            ctx.fillStyle = "#f59e0b";
            ctx.fillRect(x, 4, w, ROM_VIZ_HEIGHT - 8);
        }
    }, [result]);

    return (
        <div className="flex flex-col gap-1">
            <div className="text-zinc-500 text-[10px]">
                Changed regions (amber) across full ROM address space
            </div>
            <canvas
                ref={canvasRef}
                width={ROM_VIZ_WIDTH}
                height={ROM_VIZ_HEIGHT}
                className="w-full rounded border border-zinc-800"
                style={{ imageRendering: "pixelated" }}
            />
            <div className="flex justify-between text-zinc-700 text-[10px] font-mono">
                <span>0x00000000</span>
                <span>
                    0x
                    {Math.max(result.size_a, result.size_b)
                        .toString(16)
                        .toUpperCase()
                        .padStart(8, "0")}
                </span>
            </div>
        </div>
    );
}

function RegionTable({
    regions,
    totalSize,
}: {
    regions: RomDiffRegion[];
    totalSize: number;
}) {
    const [showAll, setShowAll] = useState(false);
    const displayed = showAll ? regions : regions.slice(0, 100);

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
                <span className="text-zinc-400 text-xs font-medium">
                    Changed Regions
                </span>
                <span className="text-zinc-600 text-xs">
                    {regions.length} region{regions.length !== 1 ? "s" : ""}
                </span>
            </div>
            <div className="overflow-auto max-h-64 border border-zinc-800 rounded">
                <table className="w-full text-xs font-mono">
                    <thead className="sticky top-0 bg-zinc-900 text-zinc-400">
                        <tr>
                            <th className="text-left px-3 py-1.5">Offset</th>
                            <th className="text-left px-3 py-1.5">Length</th>
                            <th className="text-left px-3 py-1.5">End</th>
                            <th className="text-left px-3 py-1.5">Section</th>
                        </tr>
                    </thead>
                    <tbody>
                        {displayed.map((r, i) => (
                            <tr
                                key={i}
                                className="border-t border-zinc-800 hover:bg-zinc-800/40"
                            >
                                <td className="px-3 py-0.5 text-amber-400">
                                    0x
                                    {r.offset
                                        .toString(16)
                                        .toUpperCase()
                                        .padStart(8, "0")}
                                </td>
                                <td className="px-3 py-0.5 text-zinc-300">
                                    {fmtBytes(r.length)}
                                </td>
                                <td className="px-3 py-0.5 text-zinc-500">
                                    0x
                                    {(r.offset + r.length)
                                        .toString(16)
                                        .toUpperCase()
                                        .padStart(8, "0")}
                                </td>
                                <td className="px-3 py-0.5 text-zinc-500">
                                    {gbaSection(r.offset)}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {regions.length > 100 && !showAll && (
                <button
                    onClick={() => setShowAll(true)}
                    className="text-zinc-500 hover:text-zinc-300 text-xs text-center py-1 border border-zinc-700 rounded transition-colors"
                >
                    Show all {regions.length} regions…
                </button>
            )}
        </div>
    );
}

function RomDiffTab() {
    const [pathA, setPathA] = useState("");
    const [pathB, setPathB] = useState("");
    const [result, setResult] = useState<RomDiffResult | null>(null);
    const [running, setRunning] = useState(false);

    const pickFile = async (setter: (p: string) => void) => {
        const path = await open({
            filters: [{ name: "GBA ROM", extensions: ["gba", "bin"] }],
        });
        if (typeof path === "string") setter(path);
    };

    const runDiff = async () => {
        if (!pathA || !pathB) return;
        setRunning(true);
        try {
            const r = await invoke<RomDiffResult>("diff_rom_files", {
                pathA,
                pathB,
            });
            setResult(r);
        } finally {
            setRunning(false);
        }
    };

    return (
        <div className="flex flex-col gap-5 p-5 overflow-y-auto h-full">
            <div className="grid grid-cols-2 gap-4">
                {(
                    [
                        ["ROM A (reference)", pathA, setPathA],
                        ["ROM B (modified)", pathB, setPathB],
                    ] as const
                ).map(([label, val, set]) => (
                    <div key={label} className="flex flex-col gap-1.5">
                        <label className="text-zinc-400 text-xs">{label}</label>
                        <div className="flex items-center gap-2">
                            <input
                                readOnly
                                value={val}
                                placeholder="Select .gba file…"
                                className="flex-1 bg-zinc-800 border border-zinc-700 rounded px-2 py-1.5 text-xs text-zinc-200 font-mono focus:outline-none truncate min-w-0"
                            />
                            <button
                                onClick={() => pickFile(set)}
                                className="shrink-0 flex items-center gap-1 bg-zinc-700 hover:bg-zinc-600 text-zinc-200 text-xs px-2 py-1.5 rounded transition-colors"
                            >
                                <FolderOpen size={12} />
                                Browse
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            <button
                onClick={runDiff}
                disabled={!pathA || !pathB || running}
                className="self-start flex items-center gap-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-sm px-4 py-2 rounded transition-colors font-medium"
            >
                {running ? (
                    <RefreshCw size={14} className="animate-spin" />
                ) : (
                    <FileDiff size={14} />
                )}
                {running ? "Comparing…" : "Run Diff"}
            </button>

            {result && (
                <>
                    {result.error ? (
                        <div className="flex items-center gap-2 bg-red-950/40 border border-red-800/60 rounded p-3 text-red-300 text-sm">
                            <AlertCircle size={14} className="shrink-0" />
                            {result.error}
                        </div>
                    ) : (
                        <div className="flex flex-col gap-5">
                            {/* Summary cards */}
                            <div className="grid grid-cols-4 gap-3">
                                <StatCard
                                    label="ROM A"
                                    value={fmtBytes(result.size_a)}
                                />
                                <StatCard
                                    label="ROM B"
                                    value={fmtBytes(result.size_b)}
                                />
                                <StatCard
                                    label="Changed Bytes"
                                    value={fmtBytes(result.changed_bytes)}
                                    accent="amber"
                                />
                                <StatCard
                                    label="% Changed"
                                    value={`${result.percent_changed}%`}
                                    accent={
                                        result.percent_changed > 10
                                            ? "red"
                                            : "emerald"
                                    }
                                />
                            </div>

                            {/* Visual map */}
                            <RomViz result={result} />

                            {/* Region table */}
                            <RegionTable
                                regions={result.changed_regions}
                                totalSize={Math.max(
                                    result.size_a,
                                    result.size_b,
                                )}
                            />
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

function StatCard({
    label,
    value,
    accent,
}: {
    label: string;
    value: string;
    accent?: "amber" | "red" | "emerald";
}) {
    const valueColor =
        accent === "amber"
            ? "text-amber-300"
            : accent === "red"
              ? "text-red-300"
              : accent === "emerald"
                ? "text-emerald-300"
                : "text-zinc-200";
    return (
        <div className="bg-zinc-800/50 border border-zinc-700/50 rounded p-2.5 flex flex-col gap-1">
            <span className="text-zinc-500 text-[10px] uppercase tracking-wide">
                {label}
            </span>
            <span className={`text-sm font-semibold ${valueColor}`}>
                {value}
            </span>
        </div>
    );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

const TABS: { id: Tab; icon: typeof GitCommitIcon; label: string }[] = [
    { id: "history", icon: GitCommitIcon, label: "History" },
    { id: "changes", icon: FileDiff, label: "Changes" },
    { id: "rom", icon: HardDrive, label: "ROM Diff" },
];

export default function DiffViewer({ projectPath }: Props) {
    const [tab, setTab] = useState<Tab>("changes");

    return (
        <div className="flex flex-col h-full overflow-hidden text-zinc-200">
            {/* Tab bar */}
            <div className="flex gap-1 px-4 py-2 border-b border-zinc-800 shrink-0">
                {TABS.map((t) => (
                    <button
                        key={t.id}
                        onClick={() => setTab(t.id)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded transition-colors ${tab === t.id ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}
                    >
                        <t.icon size={13} />
                        {t.label}
                    </button>
                ))}
            </div>

            {/* Content */}
            <div className="flex-1 min-h-0 overflow-hidden">
                {tab === "history" && <HistoryTab projectPath={projectPath} />}
                {tab === "changes" && <ChangesTab projectPath={projectPath} />}
                {tab === "rom" && <RomDiffTab />}
            </div>
        </div>
    );
}
