import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cn } from "@/lib/utils";
import { Save, Search, ChevronRight, ChevronDown } from "lucide-react";
import type { TextEntry, TextFileInfo } from "@/types";

// ── Special tokens ────────────────────────────────────────────────────────────

const SPECIAL_TOKENS = [
    {
        label: "\\n",
        title: "New line (continue box)",
        color: "bg-blue-700 text-blue-100",
    },
    {
        label: "\\l",
        title: "Scroll (new line, scroll up)",
        color: "bg-sky-700 text-sky-100",
    },
    {
        label: "\\p",
        title: "Paragraph break (clear box)",
        color: "bg-purple-700 text-purple-100",
    },
    { label: "$", title: "End of string", color: "bg-red-800 text-red-100" },
    {
        label: "{PLAYER}",
        title: "Player name",
        color: "bg-emerald-700 text-emerald-100",
    },
    {
        label: "{RIVAL}",
        title: "Rival name",
        color: "bg-orange-700 text-orange-100",
    },
    {
        label: "{STR_VAR_1}",
        title: "String variable 1",
        color: "bg-amber-700 text-amber-100",
    },
    {
        label: "{STR_VAR_2}",
        title: "String variable 2",
        color: "bg-amber-700 text-amber-100",
    },
    {
        label: "{STR_VAR_3}",
        title: "String variable 3",
        color: "bg-amber-700 text-amber-100",
    },
];

// Control tokens that break the rendered line
const LINE_BREAK_TOKENS = new Set(["\\n", "\\l", "\\p"]);

// ── GBA Preview canvas ────────────────────────────────────────────────────────

interface GbaPreviewProps {
    text: string; // full joined text of all segments
}

// GBA dialog box constants (at 2× scale)
const SCALE = 2;
const CHAR_W = 6 * SCALE; // ~6px wide per char at this scale
const CHAR_H = 14 * SCALE; // ~14px tall per line
const BOX_CHARS_W = 30;
const BOX_W = BOX_CHARS_W * CHAR_W + 24;
const BOX_LINES = 4;
const BOX_H = BOX_LINES * CHAR_H + 24;
const PAD_X = 12;
const PAD_Y = 8;

function GbaPreview({ text }: GbaPreviewProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // ── Dialog box background ────────────────────────────────────────────
        // Outer shadow
        ctx.fillStyle = "#2a2010";
        ctx.fillRect(3, 3, canvas.width - 3, canvas.height - 3);
        // Box body
        ctx.fillStyle = "#f0e8c8";
        ctx.fillRect(0, 0, canvas.width - 3, canvas.height - 3);
        // Inner border lines (GBA-style)
        ctx.strokeStyle = "#4a3c20";
        ctx.lineWidth = 2;
        ctx.strokeRect(2, 2, canvas.width - 7, canvas.height - 7);
        ctx.strokeStyle = "#8a7040";
        ctx.lineWidth = 1;
        ctx.strokeRect(4, 4, canvas.width - 11, canvas.height - 11);

        // ── Tokenise text ────────────────────────────────────────────────────
        type Run =
            | { kind: "text"; s: string }
            | { kind: "break"; tok: string }
            | { kind: "chip"; label: string; color: string };
        const SORTED_TOKS = [...SPECIAL_TOKENS].sort(
            (a, b) => b.label.length - a.label.length,
        );
        const runs: Run[] = [];
        let i = 0;
        let buf = "";

        while (i < text.length) {
            let matched = false;
            for (const tok of SORTED_TOKS) {
                if (text.startsWith(tok.label, i)) {
                    if (buf) {
                        runs.push({ kind: "text", s: buf });
                        buf = "";
                    }
                    if (LINE_BREAK_TOKENS.has(tok.label) || tok.label === "$") {
                        runs.push({ kind: "break", tok: tok.label });
                    } else {
                        // abbreviated display
                        const abbrev =
                            tok.label === "{PLAYER}"
                                ? "NAME"
                                : tok.label === "{RIVAL}"
                                  ? "RIVAL"
                                  : tok.label.replace(/[{}]/g, "");
                        runs.push({
                            kind: "chip",
                            label: abbrev,
                            color: chipHexColor(tok.label),
                        });
                    }
                    i += tok.label.length;
                    matched = true;
                    break;
                }
            }
            if (!matched) {
                buf += text[i];
                i++;
            }
        }
        if (buf) runs.push({ kind: "text", s: buf });

        // ── Render ───────────────────────────────────────────────────────────
        const fontSize = 10 * SCALE;
        ctx.font = `bold ${fontSize}px 'Courier New', monospace`;
        ctx.textBaseline = "top";

        let cx = PAD_X;
        let cy = PAD_Y;
        let lineChars = 0;
        const maxLineChars = BOX_CHARS_W;

        const newLine = () => {
            cx = PAD_X;
            cy += CHAR_H;
            lineChars = 0;
        };

        for (const run of runs) {
            if (cy >= PAD_Y + BOX_LINES * CHAR_H) break;

            if (run.kind === "break") {
                if (run.tok === "\\p") {
                    // Paragraph — show ▼ then new line
                    ctx.fillStyle = "#5b4a28";
                    ctx.font = `${fontSize}px monospace`;
                    ctx.fillText("▼", cx, cy + 2);
                    ctx.font = `bold ${fontSize}px 'Courier New', monospace`;
                }
                if (run.tok !== "$") newLine();
                continue;
            }

            if (run.kind === "chip") {
                const chipW = run.label.length * CHAR_W + 6;
                if (cx + chipW > BOX_W - PAD_X) newLine();
                ctx.fillStyle = run.color;
                ctx.fillRect(cx, cy + 2, chipW, CHAR_H - 4);
                ctx.fillStyle = "#ffffff";
                ctx.font = `bold ${fontSize - 2}px 'Courier New', monospace`;
                ctx.fillText(run.label, cx + 3, cy + 3);
                ctx.font = `bold ${fontSize}px 'Courier New', monospace`;
                cx += chipW + 2;
                lineChars += run.label.length;
                continue;
            }

            // Text — draw char by char to handle wrapping
            for (const ch of run.s) {
                if (cy >= PAD_Y + BOX_LINES * CHAR_H) break;
                if (lineChars >= maxLineChars) newLine();
                ctx.fillStyle = "#2a2010";
                ctx.fillText(ch, cx, cy);
                cx += CHAR_W;
                lineChars++;
            }
        }
    }, [text]);

    return (
        <div className="inline-block">
            <canvas
                ref={canvasRef}
                width={BOX_W}
                height={BOX_H}
                style={{ imageRendering: "pixelated", display: "block" }}
            />
        </div>
    );
}

function chipHexColor(token: string): string {
    const info = SPECIAL_TOKENS.find((t) => t.label === token);
    if (!info) return "#555555";
    // Map tailwind color class → hex
    const map: Record<string, string> = {
        "bg-blue-700": "#1d4ed8",
        "bg-sky-700": "#0369a1",
        "bg-purple-700": "#7e22ce",
        "bg-red-800": "#991b1b",
        "bg-emerald-700": "#15803d",
        "bg-orange-700": "#c2410c",
        "bg-amber-700": "#b45309",
    };
    const cls = info.color.split(" ")[0];
    return map[cls] ?? "#555555";
}

// ── File tree ───────────────────────────────────────────────────────────────

interface FileTreeProps {
    files: TextFileInfo[];
    selected: string | null;
    filter: string;
    onSelect: (relPath: string) => void;
}

function FileTree({ files, selected, filter, onSelect }: FileTreeProps) {
    const [globalOpen, setGlobalOpen] = useState(true);
    const [mapsOpen, setMapsOpen] = useState(true);

    const filtered = filter
        ? files.filter((f) =>
              f.display_name.toLowerCase().includes(filter.toLowerCase()),
          )
        : files;

    const globals = filtered.filter((f) => f.kind === "global");
    const maps = filtered.filter((f) => f.kind === "map");

    const itemCls = (f: TextFileInfo) =>
        cn(
            "w-full text-left px-3 py-1.5 text-xs transition-colors truncate",
            selected === f.rel_path
                ? "bg-violet-600/20 text-violet-200 border-l-2 border-l-violet-500"
                : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
        );

    const Section = ({
        label,
        open,
        toggle,
        items,
    }: {
        label: string;
        open: boolean;
        toggle: () => void;
        items: TextFileInfo[];
    }) => (
        <>
            <button
                onClick={toggle}
                className="w-full flex items-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-300 transition-colors"
            >
                {open ? (
                    <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                    <ChevronRight className="h-3 w-3 shrink-0" />
                )}
                {label} ({items.length})
            </button>
            {open &&
                items.map((f) => (
                    <button
                        key={f.rel_path}
                        className={itemCls(f)}
                        onClick={() => onSelect(f.rel_path)}
                        title={f.rel_path}
                    >
                        {f.display_name}
                    </button>
                ))}
        </>
    );

    return (
        <div className="flex-1 overflow-y-auto">
            <Section
                label="Global Text"
                open={globalOpen}
                toggle={() => setGlobalOpen((o) => !o)}
                items={globals}
            />
            <Section
                label="Map Text"
                open={mapsOpen}
                toggle={() => setMapsOpen((o) => !o)}
                items={maps}
            />
        </div>
    );
}

// ── Main editor ── ────────────────────────────────────────────────────────────

export default function TextEditor({ projectPath }: { projectPath: string }) {
    const [files, setFiles] = useState<TextFileInfo[]>([]);
    const [filter, setFilter] = useState("");
    const [selectedFile, setSelectedFile] = useState<string | null>(null);
    const [entries, setEntries] = useState<TextEntry[]>([]);
    const [selectedEntryIdx, setSelectedEntryIdx] = useState<number | null>(
        null,
    );
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [fileLoading, setFileLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    // Load tree once
    useEffect(() => {
        if (!projectPath) return;
        invoke<TextFileInfo[]>("read_text_tree", { projectPath })
            .then(setFiles)
            .catch((e) => setError(String(e)));
    }, [projectPath]);

    // Load file entries when selection changes
    const loadFile = useCallback(
        (relPath: string) => {
            setFileLoading(true);
            setSelectedEntryIdx(null);
            setError(null);
            invoke<TextEntry[]>("read_text_file", { projectPath, relPath })
                .then((data) => {
                    setEntries(data);
                    setDirty(false);
                })
                .catch((e) => setError(String(e)))
                .finally(() => setFileLoading(false));
        },
        [projectPath],
    );

    useEffect(() => {
        if (selectedFile) loadFile(selectedFile);
    }, [selectedFile, loadFile]);

    async function save() {
        if (!selectedFile) return;
        setSaving(true);
        setError(null);
        try {
            await invoke("write_text_file", {
                projectPath,
                relPath: selectedFile,
                entries,
            });
            setDirty(false);
        } catch (e) {
            setError(String(e));
        } finally {
            setSaving(false);
        }
    }

    function updateEntry(idx: number, segments: string[]) {
        setEntries((prev) => {
            const next = [...prev];
            next[idx] = { ...next[idx], segments };
            return next;
        });
        setDirty(true);
    }

    function insertToken(token: string) {
        const ta = textareaRef.current;
        if (!ta || selectedEntryIdx === null) return;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        const current = joinedText(entries[selectedEntryIdx]);
        const next = current.slice(0, start) + token + current.slice(end);
        splitAndUpdate(selectedEntryIdx, next);
        // Restore cursor after token
        requestAnimationFrame(() => {
            ta.focus();
            ta.setSelectionRange(start + token.length, start + token.length);
        });
    }

    // Join segments (without $ from last segment) for display in textarea
    function joinedText(entry: TextEntry): string {
        return entry.segments
            .map((s, i) =>
                i === entry.segments.length - 1 ? s.replace(/\$$/, "") : s,
            )
            .join("");
    }

    // Split textarea value back into segments — split on \n \l \p keeping delimiters
    function splitAndUpdate(idx: number, value: string) {
        const raw = value;
        // Split into segments on \n, \l, \p — keep them at end of each segment
        const parts: string[] = [];
        let cur = "";
        let i = 0;
        while (i < raw.length) {
            if (
                raw.startsWith("\\n", i) ||
                raw.startsWith("\\l", i) ||
                raw.startsWith("\\p", i)
            ) {
                cur += raw.slice(i, i + 2);
                parts.push(cur);
                cur = "";
                i += 2;
            } else {
                cur += raw[i];
                i++;
            }
        }
        if (cur || parts.length === 0) parts.push(cur);
        // Add $ to last segment
        const last = parts.length - 1;
        if (!parts[last].endsWith("$")) parts[last] += "$";
        updateEntry(idx, parts);
    }

    const selectedEntry =
        selectedEntryIdx !== null ? entries[selectedEntryIdx] : null;
    const previewText = selectedEntry ? joinedText(selectedEntry) + "$" : "";

    return (
        <div className="flex flex-1 overflow-hidden">
            {/* ── Left: file tree ─────────────────────────────────────────── */}
            <div className="w-60 shrink-0 border-r border-slate-800 flex flex-col overflow-hidden">
                <div className="p-3 border-b border-slate-800">
                    <div className="relative">
                        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                        <input
                            className="w-full bg-slate-800 border border-slate-700 rounded pl-7 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-violet-500"
                            placeholder="Filter files…"
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                        />
                    </div>
                </div>
                <FileTree
                    files={files}
                    selected={selectedFile}
                    filter={filter}
                    onSelect={setSelectedFile}
                />
            </div>

            {/* ── Center: entry list ───────────────────────────────────────── */}
            <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col overflow-hidden">
                {/* File header + save */}
                {selectedFile && (
                    <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 shrink-0">
                        <p
                            className="text-xs text-slate-400 truncate font-mono"
                            title={selectedFile}
                        >
                            {selectedFile.split("/").pop()}
                        </p>
                        <button
                            onClick={save}
                            disabled={!dirty || saving}
                            className={cn(
                                "flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold transition-colors shrink-0",
                                dirty
                                    ? "bg-violet-600 hover:bg-violet-500 text-white"
                                    : "bg-slate-700 text-slate-500 cursor-not-allowed",
                            )}
                        >
                            <Save className="h-3 w-3" />
                            {saving ? "…" : "Save"}
                        </button>
                    </div>
                )}
                <div className="flex-1 overflow-y-auto text-xs">
                    {!selectedFile && (
                        <p className="text-slate-600 p-3 text-center">
                            Select a file
                        </p>
                    )}
                    {fileLoading && (
                        <p className="text-slate-500 p-3 text-center">
                            Loading…
                        </p>
                    )}
                    {!fileLoading &&
                        entries.map((e, i) => (
                            <button
                                key={i}
                                onClick={() =>
                                    setSelectedEntryIdx(
                                        i === selectedEntryIdx ? null : i,
                                    )
                                }
                                className={cn(
                                    "w-full text-left px-3 py-2 border-b border-slate-800/50 transition-colors",
                                    selectedEntryIdx === i
                                        ? "bg-violet-600/20 text-violet-200 border-l-2 border-l-violet-500"
                                        : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                )}
                            >
                                <div className="font-mono text-[10px] text-slate-500 truncate">
                                    {e.label}
                                </div>
                                <div className="truncate text-slate-300 mt-0.5">
                                    {joinedText(e)
                                        .replace(/\\[nlp]/g, " ")
                                        .replace(/\{[^}]+\}/g, "…")}
                                </div>
                            </button>
                        ))}
                </div>
            </div>

            {/* ── Right: entry editor ─────────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-4">
                {error && (
                    <div className="rounded border border-red-800 bg-red-900/30 px-4 py-3 text-red-300 text-sm">
                        {error}
                    </div>
                )}

                {!selectedEntry && (
                    <div className="flex items-center justify-center flex-1 text-slate-600 text-sm">
                        Select a string entry to edit
                    </div>
                )}

                {selectedEntry && (
                    <>
                        {/* Label */}
                        <div>
                            <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                                Label
                            </p>
                            <p className="font-mono text-sm text-violet-300">
                                {selectedEntry.label}
                            </p>
                        </div>

                        {/* Special char toolbar */}
                        <div>
                            <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-1.5">
                                Insert
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                                {SPECIAL_TOKENS.map((tok) => (
                                    <button
                                        key={tok.label}
                                        title={tok.title}
                                        onClick={() => insertToken(tok.label)}
                                        className={cn(
                                            "px-2 py-0.5 rounded text-[10px] font-mono font-semibold transition-opacity hover:opacity-80",
                                            tok.color,
                                        )}
                                    >
                                        {tok.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Textarea */}
                        <div>
                            <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                                Text
                            </p>
                            <textarea
                                ref={textareaRef}
                                rows={6}
                                className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-slate-200 font-mono text-sm placeholder-slate-600 focus:outline-none focus:border-violet-500 resize-none"
                                value={joinedText(selectedEntry)}
                                onChange={(e) =>
                                    splitAndUpdate(
                                        selectedEntryIdx!,
                                        e.target.value,
                                    )
                                }
                                spellCheck={false}
                            />
                            <p className="text-[10px] text-slate-600 mt-1">
                                Use{" "}
                                <span className="text-blue-400 font-mono">
                                    \n
                                </span>{" "}
                                new line ·{" "}
                                <span className="text-sky-400 font-mono">
                                    \l
                                </span>{" "}
                                scroll ·{" "}
                                <span className="text-purple-400 font-mono">
                                    \p
                                </span>{" "}
                                new box ·{" "}
                                <span className="text-red-400 font-mono">
                                    $
                                </span>{" "}
                                end (auto-added)
                            </p>
                        </div>

                        {/* GBA Preview — always shown when entry is selected */}
                        <div>
                            <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-2">
                                In-Game Preview
                            </p>
                            <GbaPreview text={previewText} />
                            <p className="text-[10px] text-slate-600 mt-1">
                                2× scale · GBA dialog box
                            </p>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
