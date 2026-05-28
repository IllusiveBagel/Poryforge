/**
 * ScriptEditor — Phase 4 script / text editor.
 *
 * Layout:
 *   ┌──────────────────┬──────────────────────────────────────────────┐
 *   │  File tree       │  Monaco editor (full height)                  │
 *   │  (256px)         │                                               │
 *   │  ▸ Global Scripts│                                               │
 *   │  ▸ Map Scripts   │                                               │
 *   └──────────────────┴──────────────────────────────────────────────┘
 *
 * Language: custom "gbascript" tokeniser with keyword / label / string / comment rules.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Editor, { useMonaco } from "@monaco-editor/react";
import {
    AlertCircle,
    ChevronDown,
    ChevronRight,
    Loader2,
    Plus,
    Save,
    Search,
} from "lucide-react";
import { ScriptFolder } from "../types";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

// ─── GBA script language definition ──────────────────────────────────────────

const GBA_SCRIPT_KEYWORDS = [
    // flow
    "end",
    "return",
    "goto",
    "call",
    "goto_if",
    "call_if",
    "goto_if_eq",
    "goto_if_ne",
    "goto_if_lt",
    "goto_if_ge",
    "goto_if_gt",
    "goto_if_le",
    "goto_if_set",
    "goto_if_unset",
    "call_if_set",
    "call_if_unset",
    "call_if_eq",
    "call_if_ne",
    "call_if_lt",
    "call_if_ge",
    // dialogue
    "msgbox",
    "closemessage",
    "release",
    "lock",
    "lockall",
    "releaseall",
    "fadetoblack",
    "fadetowhite",
    "fadefromblack",
    "fadefromwhite",
    // events
    "setflag",
    "clearflag",
    "checkflag",
    "setvar",
    "copyvar",
    "checkval",
    "compare",
    "comparevars",
    "specialvar",
    "special",
    "waitstate",
    "pause",
    "waitmovement",
    "applymovement",
    "removeobject",
    "addobject",
    "setobjectxy",
    "setobjectxyperm",
    "setobjectmovementtype",
    "faceplayer",
    // map
    "warp",
    "warphole",
    "warpmuted",
    "warp_map_script_2",
    "bufferstring",
    "buffernumberstring",
    "bufferpartymonnick",
    "textcolor",
    // battle
    "trainerbattle",
    // misc
    "map_script",
    "map_script_2",
    "setworldmapflag",
    "copyvarifnotzero",
];

function registerGbaScript(monaco: ReturnType<typeof useMonaco>) {
    if (!monaco) return;

    // Only register once
    if (monaco.languages.getLanguages().find((l) => l.id === "gbascript"))
        return;

    monaco.languages.register({ id: "gbascript" });

    monaco.languages.setMonarchTokensProvider("gbascript", {
        keywords: GBA_SCRIPT_KEYWORDS,

        tokenizer: {
            root: [
                // Comments (@ prefix is GBA script comment, // also used)
                [/@.*$/, "comment"],
                [/\/\/.*$/, "comment"],

                // Labels (identifier followed by ::)
                [/[A-Za-z_]\w*(?=::)/, "type.identifier"],

                // Directives (.string .byte .2byte .equ etc.)
                [/\.[a-z]\w*/, "keyword.control"],

                // String literals
                [
                    /"/,
                    {
                        token: "string.quote",
                        bracket: "@open",
                        next: "@string",
                    },
                ],

                // Numbers
                [/0x[0-9a-fA-F]+/, "number.hex"],
                [/\d+/, "number"],

                // Keywords
                [
                    /[A-Za-z_]\w*/,
                    {
                        cases: {
                            "@keywords": "keyword",
                            "FLAG_[A-Z_]+": "variable.other",
                            "VAR_[A-Z_0-9]+": "variable.predefined",
                            "ITEM_[A-Z_]+": "variable.other",
                            "MOVE_[A-Z_]+": "variable.other",
                            "SPECIES_[A-Z_]+": "variable.other",
                            "LOCALID_[A-Z_]+": "variable.other",
                            "MOVEMENT_TYPE_[A-Z_]+": "variable.other",
                            "NPC_TEXT_COLOR_[A-Z_]+": "variable.other",
                            "MAP_SCRIPT_[A-Z_]+": "variable.other",
                            "STR_VAR_\\d": "variable.predefined",
                            "@default": "identifier",
                        },
                    },
                ],
            ],

            string: [
                [/[^"\\]+/, "string"],
                [/\\./, "string.escape"],
                [
                    /"/,
                    { token: "string.quote", bracket: "@close", next: "@pop" },
                ],
            ],
        },
    });

    monaco.editor.defineTheme("gbaDark", {
        base: "vs-dark",
        inherit: true,
        rules: [
            { token: "comment", foreground: "6a9955", fontStyle: "italic" },
            { token: "keyword", foreground: "569cd6", fontStyle: "bold" },
            { token: "keyword.control", foreground: "c586c0" },
            {
                token: "type.identifier",
                foreground: "dcdcaa",
                fontStyle: "bold",
            },
            { token: "string", foreground: "ce9178" },
            { token: "string.quote", foreground: "ce9178" },
            { token: "string.escape", foreground: "d7ba7d" },
            { token: "number", foreground: "b5cea8" },
            { token: "number.hex", foreground: "b5cea8" },
            { token: "variable.predefined", foreground: "9cdcfe" },
            { token: "variable.other", foreground: "4ec9b0" },
        ],
        colors: {
            "editor.background": "#0f0f14",
            "editor.lineHighlightBackground": "#1a1a24",
            "editorLineNumber.foreground": "#3a3a5a",
            "editorLineNumber.activeForeground": "#7a7aaa",
            "editor.selectionBackground": "#3a3a6a80",
        },
    });
}

// ─── File tree component ─────────────────────────────────────────────────────

function FileTree({
    folders,
    selectedPath,
    onSelect,
    dirtyPaths,
    filter,
}: {
    folders: ScriptFolder[];
    selectedPath: string | null;
    onSelect: (rel_path: string) => void;
    dirtyPaths: Set<string>;
    filter: string;
}) {
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
    const q = filter.trim().toLowerCase();

    return (
        <div className="text-xs space-y-0.5">
            {folders.map((folder) => {
                const visibleFiles = q
                    ? folder.files.filter((f) =>
                          f.name.toLowerCase().includes(q),
                      )
                    : folder.files;
                if (visibleFiles.length === 0 && q) return null;
                const isCollapsed = collapsed[folder.label] ?? false;
                return (
                    <div key={folder.label}>
                        <button
                            className="flex items-center gap-1 w-full px-2 py-1 text-slate-400 hover:text-slate-200 font-semibold text-[11px] uppercase tracking-wide"
                            onClick={() =>
                                setCollapsed((c) => ({
                                    ...c,
                                    [folder.label]: !isCollapsed,
                                }))
                            }
                        >
                            {isCollapsed ? (
                                <ChevronRight className="h-3 w-3 shrink-0" />
                            ) : (
                                <ChevronDown className="h-3 w-3 shrink-0" />
                            )}
                            {folder.label}
                            <span className="ml-auto text-slate-600 font-normal">
                                {visibleFiles.length}
                            </span>
                        </button>
                        {!isCollapsed &&
                            visibleFiles.map((file) => (
                                <button
                                    key={file.rel_path}
                                    onClick={() => onSelect(file.rel_path)}
                                    className={`w-full text-left pl-5 pr-2 py-0.5 truncate transition-colors flex items-center gap-1 ${
                                        selectedPath === file.rel_path
                                            ? "bg-violet-600/20 text-violet-300"
                                            : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                    }`}
                                    title={file.name}
                                >
                                    {dirtyPaths.has(file.rel_path) && (
                                        <span className="text-amber-400 shrink-0">
                                            ●
                                        </span>
                                    )}
                                    <span className="truncate">
                                        {file.name}
                                    </span>
                                </button>
                            ))}
                    </div>
                );
            })}
        </div>
    );
}

// ─── Main ScriptEditor ──────────────────────────────────────────────────────

interface Props {
    projectPath: string;
    jumpFile?: string | null;
    onJumpConsumed?: () => void;
}

export default function ScriptEditor({
    projectPath,
    jumpFile,
    onJumpConsumed,
}: Props) {
    const monaco = useMonaco();

    const [folders, setFolders] = useState<ScriptFolder[]>([]);
    const [treeLoading, setTreeLoading] = useState(false);

    const [selectedPath, setSelectedPath] = useState<string | null>(null);
    const [content, setContent] = useState<string>("");
    const [fileLoading, setFileLoading] = useState(false);
    const [fileError, setFileError] = useState<string | null>(null);

    // Track dirty state per-file
    const [dirtyFiles, setDirtyFiles] = useState<Record<string, string>>({}); // rel_path → modified content
    const dirtyPaths = new Set(Object.keys(dirtyFiles));

    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);

    // Search / filter
    const [search, setSearch] = useState("");

    // Add script form
    const [showAddForm, setShowAddForm] = useState(false);
    const [newScriptName, setNewScriptName] = useState("");
    const [addError, setAddError] = useState<string | null>(null);
    const [addLoading, setAddLoading] = useState(false);
    const addInputRef = useRef<HTMLInputElement>(null);

    // Register language once Monaco is available
    useEffect(() => {
        registerGbaScript(monaco);
    }, [monaco]);

    // Load file tree on mount
    useEffect(() => {
        setTreeLoading(true);
        invoke<ScriptFolder[]>("read_script_tree", { projectPath })
            .then(setFolders)
            .catch(console.error)
            .finally(() => setTreeLoading(false));
    }, [projectPath]);

    // Jump navigation from CrossRefBrowser
    useEffect(() => {
        if (jumpFile) {
            handleSelect(jumpFile);
            onJumpConsumed?.();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [jumpFile]);
    const handleSelect = useCallback(
        async (relPath: string) => {
            if (selectedPath === relPath) return;

            setSelectedPath(relPath);
            setFileError(null);

            // If we have unsaved edits for this file, show those
            if (dirtyFiles[relPath] !== undefined) {
                setContent(dirtyFiles[relPath]);
                return;
            }

            setFileLoading(true);
            try {
                const text = await invoke<string>("read_script_file", {
                    projectPath,
                    relPath,
                });
                setContent(text);
            } catch (e) {
                setFileError(String(e));
                setContent("");
            } finally {
                setFileLoading(false);
            }
        },
        [selectedPath, dirtyFiles, projectPath],
    );

    const handleAddScript = useCallback(async () => {
        const name = newScriptName.trim();
        if (!name) return;
        setAddLoading(true);
        setAddError(null);
        try {
            const relPath = await invoke<string>("create_script_file", {
                projectPath,
                name,
            });
            // Reload tree then open the new file
            const updated = await invoke<ScriptFolder[]>("read_script_tree", {
                projectPath,
            });
            setFolders(updated);
            setNewScriptName("");
            setShowAddForm(false);
            handleSelect(relPath);
        } catch (e) {
            setAddError(String(e));
        } finally {
            setAddLoading(false);
        }
    }, [newScriptName, projectPath, handleSelect]);

    // Track edits
    const handleEditorChange = useCallback(
        (value: string | undefined) => {
            if (!selectedPath || value === undefined) return;
            setDirtyFiles((d) => ({ ...d, [selectedPath]: value }));
            setContent(value);
        },
        [selectedPath],
    );

    const saveFile = useCallback(async () => {
        if (!selectedPath || dirtyFiles[selectedPath] === undefined) return;
        setSaving(true);
        setSaveError(null);
        try {
            await invoke("write_script_file", {
                projectPath,
                relPath: selectedPath,
                content: dirtyFiles[selectedPath],
            });
            setDirtyFiles((d) => {
                const next = { ...d };
                delete next[selectedPath];
                return next;
            });
        } catch (e) {
            setSaveError(String(e));
        } finally {
            setSaving(false);
        }
    }, [selectedPath, dirtyFiles, projectPath]);

    // Ctrl+S
    const saveRef = useRef(saveFile);
    saveRef.current = saveFile;
    useEffect(() => {
        function onKeyDown(e: KeyboardEvent) {
            if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                saveRef.current();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);

    const isDirty = selectedPath ? dirtyPaths.has(selectedPath) : false;

    return (
        <div className="flex h-full w-full overflow-hidden">
            {/* ── File tree sidebar ─────────────────────────────────────────── */}
            <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-800 shrink-0">
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                            <Input
                                className="pl-7 h-7 text-xs bg-slate-900 border-slate-700"
                                placeholder="Filter files…"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                        </div>
                        <button
                            onClick={() => {
                                setShowAddForm((v) => !v);
                                setAddError(null);
                                setNewScriptName("");
                                setTimeout(
                                    () => addInputRef.current?.focus(),
                                    50,
                                );
                            }}
                            title="New global script"
                            className={`shrink-0 w-7 h-7 flex items-center justify-center rounded border transition-colors ${
                                showAddForm
                                    ? "bg-violet-600/20 border-violet-500 text-violet-300"
                                    : "border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500"
                            }`}
                        >
                            <Plus className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    {/* Add Script inline form */}
                    {showAddForm && (
                        <div className="mt-2 space-y-1.5">
                            <div>
                                <label className="text-[10px] text-slate-500 uppercase tracking-wide block mb-0.5">
                                    Filename
                                </label>
                                <input
                                    ref={addInputRef}
                                    type="text"
                                    autoFocus
                                    placeholder="e.g. pallet_scripts"
                                    value={newScriptName}
                                    onChange={(e) => {
                                        setNewScriptName(e.target.value);
                                        setAddError(null);
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter")
                                            handleAddScript();
                                        if (e.key === "Escape") {
                                            setShowAddForm(false);
                                            setNewScriptName("");
                                            setAddError(null);
                                        }
                                    }}
                                    className="w-full bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono focus:outline-none focus:ring-1 focus:ring-violet-500 placeholder:text-slate-600"
                                />
                                {newScriptName && (
                                    <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                        {newScriptName
                                            .trim()
                                            .replace(/\.inc$/i, "")}
                                        .inc
                                    </p>
                                )}
                            </div>
                            {addError && (
                                <p className="text-[10px] text-red-400 leading-tight">
                                    {addError}
                                </p>
                            )}
                            <div className="flex gap-1.5">
                                <button
                                    onClick={handleAddScript}
                                    disabled={
                                        addLoading || !newScriptName.trim()
                                    }
                                    className="flex-1 flex items-center justify-center gap-1 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs rounded py-1 transition-colors"
                                >
                                    {addLoading ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                        <Plus className="w-3 h-3" />
                                    )}
                                    Create
                                </button>
                                <button
                                    onClick={() => {
                                        setShowAddForm(false);
                                        setNewScriptName("");
                                        setAddError(null);
                                    }}
                                    className="px-2 text-xs text-slate-400 hover:text-slate-200 rounded border border-slate-700 hover:border-slate-500 transition-colors"
                                >
                                    Cancel
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                <div className="flex-1 overflow-y-auto py-1">
                    {treeLoading ? (
                        <div className="flex items-center gap-2 p-3 text-slate-500 text-xs">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Loading…
                        </div>
                    ) : (
                        <FileTree
                            folders={folders}
                            selectedPath={selectedPath}
                            onSelect={handleSelect}
                            dirtyPaths={dirtyPaths}
                            filter={search}
                        />
                    )}
                </div>
            </div>

            {/* ── Editor area ───────────────────────────────────────────────── */}
            <div className="flex flex-col flex-1 overflow-hidden">
                {/* Toolbar */}
                <div className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-800 shrink-0">
                    {selectedPath ? (
                        <span className="text-xs text-slate-400 font-mono truncate max-w-sm">
                            {selectedPath}
                        </span>
                    ) : (
                        <span className="text-xs text-slate-600">
                            No file open
                        </span>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                        {isDirty && (
                            <span className="text-xs text-amber-400">
                                ● unsaved
                            </span>
                        )}
                        <Button
                            size="sm"
                            variant="secondary"
                            disabled={!isDirty || saving}
                            onClick={saveFile}
                        >
                            {saving ? (
                                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <Save className="mr-1.5 h-3.5 w-3.5" />
                            )}
                            Save
                        </Button>
                    </div>
                </div>

                {/* Error banner */}
                {(fileError || saveError) && (
                    <div className="flex items-center gap-2 bg-red-950/30 border-b border-red-800/40 px-3 py-2 text-xs text-red-400 shrink-0">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        {fileError ?? saveError}
                    </div>
                )}

                {/* Editor */}
                {fileLoading ? (
                    <div className="flex-1 flex items-center justify-center text-slate-500">
                        <Loader2 className="h-5 w-5 animate-spin mr-2 text-violet-400" />
                        Loading file…
                    </div>
                ) : !selectedPath ? (
                    <div className="flex-1 flex items-center justify-center text-slate-600 text-sm">
                        Select a script file from the tree
                    </div>
                ) : (
                    <div className="flex-1 overflow-hidden">
                        <Editor
                            height="100%"
                            language="gbascript"
                            theme="gbaDark"
                            value={content}
                            onChange={handleEditorChange}
                            options={{
                                fontSize: 13,
                                fontFamily:
                                    "'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace",
                                fontLigatures: true,
                                minimap: { enabled: true },
                                lineNumbers: "on",
                                wordWrap: "off",
                                scrollBeyondLastLine: false,
                                renderWhitespace: "none",
                                tabSize: 8,
                                insertSpaces: false,
                                automaticLayout: true,
                                bracketPairColorization: { enabled: true },
                                smoothScrolling: true,
                            }}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}
