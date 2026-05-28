import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    XrefIndex,
    WarpEdge,
    ConnectionEdge,
    ScriptSymbol,
    MapScriptRef,
} from "../types";
import {
    Search,
    RefreshCw,
    ArrowRight,
    GitFork,
    Code2,
    Waypoints,
    Link,
} from "lucide-react";

// ─── Types ─────────────────────────────────────────────────────────────────────

type Tab = "warps" | "connections" | "symbols" | "refs";

interface Props {
    projectPath: string;
    onNavigateMap: (mapName: string) => void;
    onNavigateScript: (filePath: string) => void;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Strip the MAP_ prefix for display. */
function displayMap(name: string) {
    return name.replace(/^MAP_/, "");
}

/** Format a project-relative script path for display. */
function displayFile(file: string) {
    return file
        .replace(/^data\/(maps\/[^/]+|scripts)\//, "")
        .replace(/\.inc$/, "");
}

// ─── Sub-tables ───────────────────────────────────────────────────────────────

function WarpTable({
    warps,
    filter,
    onNavigateMap,
}: {
    warps: WarpEdge[];
    filter: string;
    onNavigateMap: (m: string) => void;
}) {
    const lc = filter.toLowerCase();
    const rows = warps.filter(
        (w) =>
            displayMap(w.src_map).toLowerCase().includes(lc) ||
            displayMap(w.dest_map).toLowerCase().includes(lc),
    );

    return (
        <div className="overflow-auto flex-1">
            <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-900 border-b border-slate-700">
                    <tr>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Source Map
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Pos
                        </th>
                        <th className="text-left px-2 py-2"></th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Destination
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Warp ID
                        </th>
                        <th className="px-3 py-2"></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((w, i) => (
                        <tr
                            key={i}
                            className="border-b border-slate-800 hover:bg-slate-800/50 group"
                        >
                            <td className="px-3 py-1.5 text-slate-200 font-mono">
                                {displayMap(w.src_map)}
                            </td>
                            <td className="px-3 py-1.5 text-slate-500 tabular-nums">
                                {w.src_x},{w.src_y}
                            </td>
                            <td className="px-2 py-1.5 text-slate-600">
                                <ArrowRight size={12} />
                            </td>
                            <td className="px-3 py-1.5 text-blue-300 font-mono">
                                {displayMap(w.dest_map)}
                            </td>
                            <td className="px-3 py-1.5 text-slate-500 tabular-nums">
                                #{w.dest_warp_id}
                            </td>
                            <td className="px-3 py-1.5">
                                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                        onClick={() => onNavigateMap(w.src_map)}
                                        title="Open source map"
                                        className="text-xs px-1.5 py-0.5 rounded bg-slate-700 hover:bg-violet-600 text-slate-300 hover:text-white"
                                    >
                                        src
                                    </button>
                                    <button
                                        onClick={() =>
                                            onNavigateMap(w.dest_map)
                                        }
                                        title="Jump to destination map"
                                        className="text-xs px-1.5 py-0.5 rounded bg-slate-700 hover:bg-blue-700 text-slate-300 hover:text-white"
                                    >
                                        dest
                                    </button>
                                </div>
                            </td>
                        </tr>
                    ))}
                    {rows.length === 0 && (
                        <tr>
                            <td
                                colSpan={6}
                                className="px-3 py-6 text-center text-slate-600"
                            >
                                No warps match "{filter}"
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}

function ConnectionTable({
    connections,
    filter,
    onNavigateMap,
}: {
    connections: ConnectionEdge[];
    filter: string;
    onNavigateMap: (m: string) => void;
}) {
    const lc = filter.toLowerCase();
    const rows = connections.filter(
        (c) =>
            displayMap(c.map_name).toLowerCase().includes(lc) ||
            displayMap(c.connected_map).toLowerCase().includes(lc) ||
            c.direction.toLowerCase().includes(lc),
    );

    const DIRECTION_COLOR: Record<string, string> = {
        north: "text-blue-400",
        up: "text-blue-400",
        south: "text-green-400",
        down: "text-green-400",
        east: "text-yellow-400",
        right: "text-yellow-400",
        west: "text-orange-400",
        left: "text-orange-400",
    };

    return (
        <div className="overflow-auto flex-1">
            <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-900 border-b border-slate-700">
                    <tr>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Map
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Direction
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Connects to
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Offset
                        </th>
                        <th className="px-3 py-2"></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((c, i) => (
                        <tr
                            key={i}
                            className="border-b border-slate-800 hover:bg-slate-800/50 group"
                        >
                            <td className="px-3 py-1.5 text-slate-200 font-mono">
                                {displayMap(c.map_name)}
                            </td>
                            <td
                                className={`px-3 py-1.5 font-semibold uppercase tracking-wide ${DIRECTION_COLOR[c.direction] ?? "text-slate-400"}`}
                            >
                                {c.direction}
                            </td>
                            <td className="px-3 py-1.5 text-blue-300 font-mono">
                                {displayMap(c.connected_map)}
                            </td>
                            <td className="px-3 py-1.5 text-slate-500 tabular-nums">
                                {c.offset}
                            </td>
                            <td className="px-3 py-1.5">
                                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                        onClick={() =>
                                            onNavigateMap(c.map_name)
                                        }
                                        className="text-xs px-1.5 py-0.5 rounded bg-slate-700 hover:bg-violet-600 text-slate-300 hover:text-white"
                                    >
                                        open
                                    </button>
                                    <button
                                        onClick={() =>
                                            onNavigateMap(c.connected_map)
                                        }
                                        className="text-xs px-1.5 py-0.5 rounded bg-slate-700 hover:bg-blue-700 text-slate-300 hover:text-white"
                                    >
                                        neighbor
                                    </button>
                                </div>
                            </td>
                        </tr>
                    ))}
                    {rows.length === 0 && (
                        <tr>
                            <td
                                colSpan={5}
                                className="px-3 py-6 text-center text-slate-600"
                            >
                                No connections match "{filter}"
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}

function SymbolTable({
    symbols,
    filter,
    onNavigateScript,
}: {
    symbols: ScriptSymbol[];
    filter: string;
    onNavigateScript: (f: string) => void;
}) {
    const lc = filter.toLowerCase();
    const rows = symbols.filter(
        (s) =>
            s.label.toLowerCase().includes(lc) ||
            displayFile(s.file).toLowerCase().includes(lc),
    );

    return (
        <div className="overflow-auto flex-1">
            <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-900 border-b border-slate-700">
                    <tr>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Label
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            File
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Line
                        </th>
                        <th className="px-3 py-2"></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.slice(0, 500).map((s, i) => (
                        <tr
                            key={i}
                            className="border-b border-slate-800 hover:bg-slate-800/50 group cursor-pointer"
                            onDoubleClick={() => onNavigateScript(s.file)}
                        >
                            <td className="px-3 py-1.5 text-green-300 font-mono">
                                {s.label}
                            </td>
                            <td
                                className="px-3 py-1.5 text-slate-400 font-mono truncate max-w-xs"
                                title={s.file}
                            >
                                {displayFile(s.file)}
                            </td>
                            <td className="px-3 py-1.5 text-slate-500 tabular-nums">
                                {s.line}
                            </td>
                            <td className="px-3 py-1.5">
                                <button
                                    onClick={() => onNavigateScript(s.file)}
                                    title="Open in Script Editor"
                                    className="text-xs px-1.5 py-0.5 rounded bg-slate-700 hover:bg-green-800 text-slate-300 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
                                >
                                    open
                                </button>
                            </td>
                        </tr>
                    ))}
                    {rows.length > 500 && (
                        <tr>
                            <td
                                colSpan={4}
                                className="px-3 py-2 text-center text-slate-600 italic"
                            >
                                Showing first 500 of {rows.length} — refine your
                                filter
                            </td>
                        </tr>
                    )}
                    {rows.length === 0 && (
                        <tr>
                            <td
                                colSpan={4}
                                className="px-3 py-6 text-center text-slate-600"
                            >
                                No symbols match "{filter}"
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}

function RefsTable({
    refs,
    filter,
    onNavigateMap,
    onNavigateScript,
    symbols,
}: {
    refs: MapScriptRef[];
    filter: string;
    onNavigateMap: (m: string) => void;
    onNavigateScript: (f: string) => void;
    symbols: ScriptSymbol[];
}) {
    const lc = filter.toLowerCase();
    const rows = refs.filter(
        (r) =>
            r.label.toLowerCase().includes(lc) ||
            displayMap(r.map_name).toLowerCase().includes(lc),
    );

    // Build label → file lookup
    const labelToFile = new Map<string, string>();
    symbols.forEach((s) => labelToFile.set(s.label, s.file));

    const KIND_LABEL: Record<string, string> = {
        object_event: "NPC",
        bg_event: "Sign",
        coord_event: "Trigger",
    };

    return (
        <div className="overflow-auto flex-1">
            <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-900 border-b border-slate-700">
                    <tr>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Map
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Type
                        </th>
                        <th className="text-left px-3 py-2 text-slate-400 font-medium">
                            Script Label
                        </th>
                        <th className="px-3 py-2"></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.slice(0, 500).map((r, i) => {
                        const scriptFile = labelToFile.get(r.label);
                        return (
                            <tr
                                key={i}
                                className="border-b border-slate-800 hover:bg-slate-800/50 group"
                            >
                                <td className="px-3 py-1.5 text-slate-200 font-mono">
                                    {displayMap(r.map_name)}
                                </td>
                                <td className="px-3 py-1.5 text-slate-500">
                                    {KIND_LABEL[r.kind] ?? r.kind}
                                </td>
                                <td className="px-3 py-1.5 text-yellow-300 font-mono">
                                    {r.label}
                                </td>
                                <td className="px-3 py-1.5">
                                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                        <button
                                            onClick={() =>
                                                onNavigateMap(r.map_name)
                                            }
                                            className="text-xs px-1.5 py-0.5 rounded bg-slate-700 hover:bg-violet-600 text-slate-300 hover:text-white"
                                        >
                                            map
                                        </button>
                                        {scriptFile && (
                                            <button
                                                onClick={() =>
                                                    onNavigateScript(scriptFile)
                                                }
                                                className="text-xs px-1.5 py-0.5 rounded bg-slate-700 hover:bg-green-800 text-slate-300 hover:text-white"
                                                title={scriptFile}
                                            >
                                                script
                                            </button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        );
                    })}
                    {rows.length === 0 && (
                        <tr>
                            <td
                                colSpan={4}
                                className="px-3 py-6 text-center text-slate-600"
                            >
                                No references match "{filter}"
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );
}

// ─── Main Component ───────────────────────────────────────────────────────────

const TABS: { id: Tab; label: string; icon: typeof GitFork }[] = [
    { id: "warps", label: "Warp Index", icon: Waypoints },
    { id: "connections", label: "Map Connections", icon: GitFork },
    { id: "symbols", label: "Symbol Browser", icon: Code2 },
    { id: "refs", label: "Script References", icon: Link },
];

export default function CrossRefBrowser({
    projectPath,
    onNavigateMap,
    onNavigateScript,
}: Props) {
    const [index, setIndex] = useState<XrefIndex | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>("warps");
    const [filter, setFilter] = useState("");

    const load = async () => {
        setLoading(true);
        setError(null);
        try {
            const idx = await invoke<XrefIndex>("build_xref_index", {
                projectPath,
            });
            setIndex(idx);
        } catch (e) {
            setError(String(e));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectPath]);

    const counts = index
        ? {
              warps: index.warp_edges.length,
              connections: index.connection_edges.length,
              symbols: index.script_symbols.length,
              refs: index.map_script_refs.length,
          }
        : null;

    return (
        <div className="flex flex-col h-full w-full overflow-hidden text-sm">
            {/* ── Toolbar ── */}
            <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-2 shrink-0">
                <div className="relative flex-1 max-w-xs">
                    <Search
                        size={13}
                        className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500"
                    />
                    <input
                        type="text"
                        placeholder="Filter…"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                        className="w-full pl-6 pr-2 py-1 bg-slate-800 border border-slate-700 rounded text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-violet-500"
                    />
                </div>
                <button
                    onClick={load}
                    disabled={loading}
                    className="flex items-center gap-1.5 text-xs px-2.5 py-1 rounded border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                >
                    <RefreshCw
                        size={12}
                        className={loading ? "animate-spin" : ""}
                    />
                    {loading ? "Scanning…" : "Refresh"}
                </button>
                {counts && (
                    <span className="text-xs text-slate-500">
                        {counts.warps} warps · {counts.connections} connections
                        · {counts.symbols} symbols · {counts.refs} refs
                    </span>
                )}
            </div>

            {/* ── Tab bar ── */}
            <div className="flex border-b border-slate-800 shrink-0">
                {TABS.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        onClick={() => setTab(id)}
                        className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium border-b-2 transition-colors ${
                            tab === id
                                ? "border-violet-500 text-violet-300"
                                : "border-transparent text-slate-400 hover:text-slate-200 hover:border-slate-600"
                        }`}
                    >
                        <Icon size={13} />
                        {label}
                        {counts && (
                            <span className="ml-1 text-slate-600 font-normal">
                                {counts[id].toLocaleString()}
                            </span>
                        )}
                    </button>
                ))}
            </div>

            {/* ── Content ── */}
            {error && <div className="p-4 text-red-400 text-sm">{error}</div>}
            {loading && !index && (
                <div className="flex flex-1 items-center justify-center text-slate-500 gap-2">
                    <RefreshCw size={16} className="animate-spin" />
                    Scanning project…
                </div>
            )}
            {index && (
                <>
                    {tab === "warps" && (
                        <WarpTable
                            warps={index.warp_edges}
                            filter={filter}
                            onNavigateMap={onNavigateMap}
                        />
                    )}
                    {tab === "connections" && (
                        <ConnectionTable
                            connections={index.connection_edges}
                            filter={filter}
                            onNavigateMap={onNavigateMap}
                        />
                    )}
                    {tab === "symbols" && (
                        <SymbolTable
                            symbols={index.script_symbols}
                            filter={filter}
                            onNavigateScript={onNavigateScript}
                        />
                    )}
                    {tab === "refs" && (
                        <RefsTable
                            refs={index.map_script_refs}
                            filter={filter}
                            onNavigateMap={onNavigateMap}
                            onNavigateScript={onNavigateScript}
                            symbols={index.script_symbols}
                        />
                    )}
                </>
            )}
        </div>
    );
}
