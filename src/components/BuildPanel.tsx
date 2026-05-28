/**
 * BuildPanel — Phase 6 streaming build log panel.
 *
 * Listens for Tauri events:
 *   "make-log"     — stdout line (normal output)
 *   "make-log-err" — stderr line (warnings / errors)
 *   "make-done"    — exit code (number)
 *
 * Features:
 *   - Collapsible bottom panel (resizable via drag on the top border)
 *   - Color-coded lines: gcc errors = red, warnings = yellow, success = green
 *   - Auto-scroll to bottom while building
 *   - "Save ROM As…" button after a successful build
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
    save as saveDialog,
    open as openDialog,
} from "@tauri-apps/plugin-dialog";
import {
    ChevronDown,
    ChevronUp,
    CheckCircle2,
    XCircle,
    Loader2,
    Trash2,
    Download,
    Terminal,
    Share2,
    FileOutput,
} from "lucide-react";
import { Button } from "../components/ui/button";

// ─── Types ────────────────────────────────────────────────────────────────────

type LogKind = "stdout" | "stderr" | "info" | "success" | "error";

interface LogLine {
    id: number;
    text: string;
    kind: LogKind;
}

type BuildStatus = "idle" | "building" | "success" | "failed";

interface Props {
    projectPath: string;
    /** Called when user initiates a build — parent already called invoke("run_make") */
    building: boolean;
    onBuildStart: () => void;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Classify a stderr line. */
function classifyLine(text: string): LogKind {
    const t = text.toLowerCase();
    if (
        /\berror\b/.test(t) ||
        t.includes("undefined reference") ||
        t.includes("fatal:")
    ) {
        return "error";
    }
    if (t.includes("warning:") || t.includes("note:")) {
        return "stderr";
    }
    return "stderr";
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function BuildPanel({
    projectPath,
    building,
    onBuildStart,
}: Props) {
    const [lines, setLines] = useState<LogLine[]>([]);
    const [status, setStatus] = useState<BuildStatus>("idle");
    const [open, setOpen] = useState(false);
    const [panelHeight, setPanelHeight] = useState(260);
    const [exitCode, setExitCode] = useState<number | null>(null);
    const [exporting, setExporting] = useState(false);
    const [exportError, setExportError] = useState<string | null>(null);

    // ── Distribute state ───────────────────────────────────────────────────
    const [distributeOpen, setDistributeOpen] = useState(false);
    const [patchFormat, setPatchFormat] = useState<"ips" | "bps">("ips");
    const [baseRomPath, setBaseRomPath] = useState("");
    const [distributing, setDistributing] = useState(false);
    const [distributeResult, setDistributeResult] = useState<string | null>(
        null,
    );
    const [distributeError, setDistributeError] = useState<string | null>(null);
    const lineId = useRef(0);
    const logEndRef = useRef<HTMLDivElement>(null);
    const dragStartY = useRef<number | null>(null);
    const dragStartH = useRef(260);
    const autoScroll = useRef(true);

    // ── Subscribe to Tauri events ──────────────────────────────────────────
    useEffect(() => {
        const unsubs: UnlistenFn[] = [];

        listen<string>("make-log", (ev) => {
            setLines((prev) => [
                ...prev,
                { id: lineId.current++, text: ev.payload, kind: "stdout" },
            ]);
        }).then((u) => unsubs.push(u));

        listen<string>("make-log-err", (ev) => {
            setLines((prev) => [
                ...prev,
                {
                    id: lineId.current++,
                    text: ev.payload,
                    kind: classifyLine(ev.payload),
                },
            ]);
        }).then((u) => unsubs.push(u));

        listen<number>("make-done", (ev) => {
            const code = ev.payload;
            setExitCode(code);
            setStatus(code === 0 ? "success" : "failed");
            const summaryLine: LogLine = {
                id: lineId.current++,
                text:
                    code === 0
                        ? "─── Build succeeded ───"
                        : `─── Build failed (exit ${code}) ───`,
                kind: code === 0 ? "success" : "error",
            };
            setLines((prev) => [...prev, summaryLine]);
        }).then((u) => unsubs.push(u));

        return () => unsubs.forEach((u) => u());
    }, []);

    // ── Sync building prop → status ────────────────────────────────────────
    useEffect(() => {
        if (building) {
            setStatus("building");
            setOpen(true);
            autoScroll.current = true;
        }
    }, [building]);

    // ── Auto-scroll ────────────────────────────────────────────────────────
    useEffect(() => {
        if (autoScroll.current) {
            logEndRef.current?.scrollIntoView({ behavior: "smooth" });
        }
    }, [lines]);

    // ── Drag-to-resize ─────────────────────────────────────────────────────
    const onDragStart = useCallback(
        (e: React.MouseEvent) => {
            dragStartY.current = e.clientY;
            dragStartH.current = panelHeight;

            const onMove = (me: MouseEvent) => {
                if (dragStartY.current === null) return;
                const delta = dragStartY.current - me.clientY;
                setPanelHeight(
                    Math.max(120, Math.min(600, dragStartH.current + delta)),
                );
            };
            const onUp = () => {
                dragStartY.current = null;
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
        },
        [panelHeight],
    );

    // ── ROM export ─────────────────────────────────────────────────────────
    const exportRom = useCallback(async () => {
        setExporting(true);
        setExportError(null);
        try {
            const dest = await saveDialog({
                title: "Save ROM As",
                defaultPath: "pokefirered.gba",
                filters: [{ name: "GBA ROM", extensions: ["gba"] }],
            });
            if (dest) {
                await invoke("export_rom", {
                    projectPath,
                    destPath: dest,
                });
            }
        } catch (e) {
            setExportError(String(e));
        } finally {
            setExporting(false);
        }
    }, [projectPath]);

    // ── Patch distribution ─────────────────────────────────────────────────
    const pickBaseRom = useCallback(async () => {
        const path = await openDialog({
            title: "Select base (clean) ROM",
            filters: [{ name: "GBA ROM", extensions: ["gba"] }],
            multiple: false,
        });
        if (typeof path === "string") setBaseRomPath(path);
    }, []);

    const distribute = useCallback(async () => {
        if (!baseRomPath) return;
        setDistributing(true);
        setDistributeResult(null);
        setDistributeError(null);
        try {
            const ext = patchFormat;
            const dest = await saveDialog({
                title: "Save Patch As",
                defaultPath: `patch.${ext}`,
                filters: [
                    ext === "ips"
                        ? { name: "IPS Patch", extensions: ["ips"] }
                        : { name: "BPS Patch", extensions: ["bps"] },
                ],
            });
            if (!dest) return;
            const info = await invoke<{
                format: string;
                patch_size: number;
                modified_bytes: number;
            }>("create_patch", {
                projectPath,
                baseRomPath,
                format: patchFormat,
                destPath: dest,
            });
            const kb = (info.patch_size / 1024).toFixed(1);
            setDistributeResult(
                `${ext.toUpperCase()} patch saved — ${kb} KB, ${info.modified_bytes.toLocaleString()} bytes modified`,
            );
        } catch (e) {
            setDistributeError(String(e));
        } finally {
            setDistributing(false);
        }
    }, [projectPath, baseRomPath, patchFormat]);
    const startBuild = useCallback(async () => {
        setLines([]);
        setExitCode(null);
        setStatus("building");
        setOpen(true);
        autoScroll.current = true;
        onBuildStart();
        try {
            await invoke("run_make", { projectPath });
        } catch (e) {
            setLines((prev) => [
                ...prev,
                { id: lineId.current++, text: String(e), kind: "error" },
            ]);
            setStatus("failed");
        }
    }, [projectPath, onBuildStart]);

    // ── Status icon ────────────────────────────────────────────────────────
    const StatusIcon =
        status === "building" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
        ) : status === "success" ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-green-400" />
        ) : status === "failed" ? (
            <XCircle className="h-3.5 w-3.5 text-red-400" />
        ) : (
            <Terminal className="h-3.5 w-3.5 text-slate-500" />
        );

    return (
        <div className="flex flex-col border-t border-slate-800 shrink-0 bg-[#0a0a0f]">
            {/* ── Drag handle + header ─────────────────────────────────────── */}
            <div
                className="h-1 cursor-row-resize bg-slate-800 hover:bg-violet-700 transition-colors"
                onMouseDown={onDragStart}
            />
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-800">
                {StatusIcon}
                <span className="text-xs font-medium text-slate-400 flex-1">
                    {status === "building"
                        ? "Building…"
                        : status === "success"
                          ? `Build succeeded (exit 0)`
                          : status === "failed"
                            ? `Build failed (exit ${exitCode ?? "?"})`
                            : "Build Output"}
                </span>

                {status === "success" && exitCode === 0 && (
                    <>
                        <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 text-xs text-green-400 hover:text-green-300 gap-1 px-2"
                            onClick={exportRom}
                            disabled={exporting}
                        >
                            {exporting ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                                <Download className="h-3 w-3" />
                            )}
                            Save ROM As…
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 text-xs text-violet-400 hover:text-violet-300 gap-1 px-2"
                            onClick={() => {
                                setDistributeOpen((v) => !v);
                                setDistributeResult(null);
                                setDistributeError(null);
                            }}
                        >
                            <Share2 className="h-3 w-3" />
                            Distribute…
                        </Button>
                    </>
                )}

                <button
                    title="Clear log"
                    onClick={() => setLines([])}
                    className="p-1 text-slate-600 hover:text-slate-400 transition-colors"
                >
                    <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                    title={open ? "Collapse" : "Expand"}
                    onClick={() => setOpen((v) => !v)}
                    className="p-1 text-slate-600 hover:text-slate-400 transition-colors"
                >
                    {open ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                        <ChevronUp className="h-3.5 w-3.5" />
                    )}
                </button>
            </div>

            {/* ── Distribute drawer ─────────────────────────────────────────── */}
            {distributeOpen && status === "success" && (
                <div className="border-b border-slate-800 bg-[#0d0d14] px-4 py-3 flex flex-col gap-3">
                    <span className="text-xs font-semibold text-violet-300 flex items-center gap-1.5">
                        <FileOutput className="h-3.5 w-3.5" />
                        Export Patch
                    </span>

                    <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-400 w-16">
                            Format
                        </span>
                        <div className="flex gap-2">
                            {(["ips", "bps"] as const).map((fmt) => (
                                <button
                                    key={fmt}
                                    onClick={() => setPatchFormat(fmt)}
                                    className={`px-3 py-0.5 rounded text-xs font-mono border transition-colors ${
                                        patchFormat === fmt
                                            ? "bg-violet-700 border-violet-500 text-white"
                                            : "bg-transparent border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-300"
                                    }`}
                                >
                                    {fmt.toUpperCase()}
                                </button>
                            ))}
                        </div>
                        <span className="text-xs text-slate-600">
                            {patchFormat === "ips"
                                ? "≤ 16 MiB ROMs"
                                : "any size, CRC‑verified"}
                        </span>
                    </div>

                    <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-400 w-16">
                            Base ROM
                        </span>
                        <button
                            onClick={pickBaseRom}
                            className="text-xs px-2 py-0.5 rounded border border-slate-700 text-slate-300 hover:border-slate-500 bg-transparent"
                        >
                            {baseRomPath
                                ? baseRomPath.split(/[/\\]/).pop()
                                : "Choose…"}
                        </button>
                        {baseRomPath && (
                            <span
                                className="text-xs text-slate-600 truncate max-w-xs"
                                title={baseRomPath}
                            >
                                {baseRomPath}
                            </span>
                        )}
                    </div>

                    <div className="flex items-center gap-3">
                        <Button
                            size="sm"
                            onClick={distribute}
                            disabled={distributing || !baseRomPath}
                            className="h-6 text-xs gap-1"
                        >
                            {distributing ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                                <Download className="h-3 w-3" />
                            )}
                            {distributing ? "Generating…" : "Save Patch As…"}
                        </Button>
                        {distributeResult && (
                            <span className="text-xs text-green-400">
                                ✓ {distributeResult}
                            </span>
                        )}
                        {distributeError && (
                            <span className="text-xs text-red-400">
                                {distributeError}
                            </span>
                        )}
                    </div>
                </div>
            )}

            {/* ── Export error ──────────────────────────────────────────────── */}
            {exportError && (
                <div className="flex items-center gap-2 px-3 py-1.5 bg-red-900/40 border-b border-red-800 text-xs text-red-300">
                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                    <span className="flex-1">{exportError}</span>
                    <button
                        onClick={() => setExportError(null)}
                        className="text-red-500 hover:text-red-300"
                    >
                        ×
                    </button>
                </div>
            )}

            {/* ── Log body ──────────────────────────────────────────────────── */}
            {open && (
                <div
                    className="overflow-y-auto font-mono text-[11px] leading-relaxed px-3 py-2"
                    style={{ height: panelHeight }}
                    onScroll={(e) => {
                        const el = e.currentTarget;
                        autoScroll.current =
                            el.scrollTop + el.clientHeight >=
                            el.scrollHeight - 8;
                    }}
                >
                    {lines.length === 0 && status === "building" && (
                        <span className="text-slate-600 italic">
                            Waiting for output…
                        </span>
                    )}
                    {lines.map((line) => (
                        <div
                            key={line.id}
                            className={
                                line.kind === "error"
                                    ? "text-red-400"
                                    : line.kind === "success"
                                      ? "text-green-400 font-semibold"
                                      : line.kind === "stderr"
                                        ? "text-yellow-300/80"
                                        : "text-slate-300"
                            }
                        >
                            {line.text || "\u00A0"}
                        </div>
                    ))}
                    <div ref={logEndRef} />
                </div>
            )}

            {/* ── Build button exposed here too (bottom-right shortcut) ─────── */}
            <div className="hidden">
                <button id="__build-trigger__" onClick={startBuild} />
            </div>
        </div>
    );
}

/** Standalone trigger — call this ref from Editor to kick a build */
export { type BuildStatus };
