import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    AnalysisReport,
    EncounterMapStat,
    LevelCurvePoint,
    WildSpeciesFreq,
    TrainerCount,
} from "../types";
import {
    BarChart2,
    TrendingUp,
    Leaf,
    Users,
    RefreshCw,
    Search,
    ChevronDown,
    ChevronRight,
} from "lucide-react";

// ─── Types ─────────────────────────────────────────────────────────────────────

type Tab = "encounters" | "levelcurve" | "wildfreq" | "trainers";

interface Props {
    projectPath: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function pct(val: number, max: number) {
    if (max === 0) return 0;
    return Math.round((val / max) * 100);
}

// Pastel colour per map type keyword
function mapColor(map: string): string {
    const l = map.toLowerCase();
    if (l.includes("route")) return "bg-green-500";
    if (l.includes("cave") || l.includes("tunnel") || l.includes("dungeon"))
        return "bg-yellow-600";
    if (l.includes("sea") || l.includes("island") || l.includes("water"))
        return "bg-blue-500";
    if (l.includes("tower") || l.includes("mansion") || l.includes("gym"))
        return "bg-purple-500";
    return "bg-gray-500";
}

function levelColor(lvl: number): string {
    if (lvl <= 15) return "#4ade80"; // green
    if (lvl <= 30) return "#facc15"; // yellow
    if (lvl <= 45) return "#fb923c"; // orange
    return "#f87171"; // red
}

// ─── Tab: Encounter Heatmap ────────────────────────────────────────────────────

function EncounterTab({
    stats,
    filter,
}: {
    stats: EncounterMapStat[];
    filter: string;
}) {
    const filtered = stats.filter((s) =>
        s.map.toLowerCase().includes(filter.toLowerCase()),
    );
    const maxUnique = Math.max(...filtered.map((s) => s.unique_species), 1);
    const [expanded, setExpanded] = useState<string | null>(null);

    return (
        <div className="flex flex-col gap-0 overflow-y-auto flex-1">
            {filtered.length === 0 && (
                <p className="text-slate-500 text-xs p-4 text-center italic">
                    No encounter maps match "{filter}".
                </p>
            )}
            {filtered.map((s) => (
                <div key={s.map} className="border-b border-slate-800">
                    <button
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-slate-800/60 transition-colors group text-left"
                        onClick={() =>
                            setExpanded(expanded === s.map ? null : s.map)
                        }
                    >
                        {/* Expand icon */}
                        <span className="text-slate-600 group-hover:text-slate-400 w-3 shrink-0">
                            {expanded === s.map ? (
                                <ChevronDown size={11} />
                            ) : (
                                <ChevronRight size={11} />
                            )}
                        </span>
                        {/* Map type dot */}
                        <span
                            className={`w-2 h-2 rounded-full shrink-0 ${mapColor(s.map)}`}
                        />
                        {/* Map name */}
                        <span className="text-slate-200 w-44 truncate shrink-0">
                            {s.map.replace(/_/g, " ")}
                        </span>
                        {/* Level range */}
                        <span className="text-slate-500 w-16 shrink-0">
                            Lv {s.min_level}–{s.max_level}
                        </span>
                        {/* Encounter rate */}
                        {s.land_rate > 0 && (
                            <span className="text-blue-400 w-10 shrink-0">
                                {s.land_rate}%
                            </span>
                        )}
                        {s.land_rate === 0 && (
                            <span className="text-slate-600 w-10 shrink-0">
                                —
                            </span>
                        )}
                        {/* Species bar */}
                        <div className="flex-1 flex items-center gap-2">
                            <div className="flex-1 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                                <div
                                    className="h-full bg-emerald-500 rounded-full"
                                    style={{
                                        width: `${pct(s.unique_species, maxUnique)}%`,
                                    }}
                                />
                            </div>
                            <span className="text-emerald-400 w-8 text-right">
                                {s.unique_species}
                            </span>
                        </div>
                    </button>
                    {expanded === s.map && (
                        <div className="px-8 pb-2 flex flex-wrap gap-1">
                            {s.species.map((sp) => (
                                <span
                                    key={sp}
                                    className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 border border-slate-700"
                                >
                                    {sp.replace(/^SPECIES_/, "")}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}

// ─── Tab: Level Curve ─────────────────────────────────────────────────────────

function LevelCurveTab({ points }: { points: LevelCurvePoint[] }) {
    // Show a mini scatter chart: x = trainer index, y = level
    // Cap at 300 points to keep render fast
    const MAX_POINTS = 400;
    const capped =
        points.length > MAX_POINTS ? points.slice(0, MAX_POINTS) : points;
    const maxLevel = Math.max(...capped.map((p) => p.level), 1);
    const W = 620;
    const H = 180;
    const PAD = 24;

    return (
        <div className="flex flex-col gap-4 p-4 overflow-y-auto flex-1">
            {/* Summary */}
            <div className="flex gap-4 text-xs text-slate-400">
                <span>
                    Total trainer mons:{" "}
                    <span className="text-slate-100">{points.length}</span>
                </span>
                <span>
                    Max level: <span className="text-red-400">{maxLevel}</span>
                </span>
                {points.length > MAX_POINTS && (
                    <span className="text-yellow-500 italic">
                        Showing first {MAX_POINTS} of {points.length}
                    </span>
                )}
            </div>

            {/* SVG scatter plot */}
            <div className="bg-slate-900 rounded-lg border border-slate-700 overflow-hidden">
                <svg
                    width="100%"
                    viewBox={`0 0 ${W} ${H + PAD * 2}`}
                    className="block"
                >
                    {/* Y grid lines */}
                    {[0, 25, 50, 75, 100].map((pct) => {
                        const y = PAD + H - (pct / 100) * H;
                        const lv = Math.round((pct / 100) * maxLevel);
                        return (
                            <g key={pct}>
                                <line
                                    x1={PAD}
                                    x2={W - PAD}
                                    y1={y}
                                    y2={y}
                                    stroke="#334155"
                                    strokeWidth="0.5"
                                />
                                <text
                                    x={PAD - 3}
                                    y={y + 3}
                                    textAnchor="end"
                                    fill="#64748b"
                                    fontSize="8"
                                >
                                    {lv}
                                </text>
                            </g>
                        );
                    })}
                    {/* Data points */}
                    {capped.map((p, i) => {
                        const x =
                            PAD +
                            (i / Math.max(capped.length - 1, 1)) *
                                (W - PAD * 2);
                        const y = PAD + H - (p.level / maxLevel) * H;
                        return (
                            <circle
                                key={i}
                                cx={x}
                                cy={y}
                                r="2"
                                fill={levelColor(p.level)}
                                opacity="0.8"
                            >
                                <title>
                                    {p.trainer_name} — {p.species} Lv{p.level}
                                </title>
                            </circle>
                        );
                    })}
                    {/* Axes */}
                    <line
                        x1={PAD}
                        y1={PAD}
                        x2={PAD}
                        y2={PAD + H}
                        stroke="#475569"
                        strokeWidth="1"
                    />
                    <line
                        x1={PAD}
                        y1={PAD + H}
                        x2={W - PAD}
                        y2={PAD + H}
                        stroke="#475569"
                        strokeWidth="1"
                    />
                    {/* Labels */}
                    <text
                        x={8}
                        y={PAD + H / 2}
                        fill="#94a3b8"
                        fontSize="9"
                        transform={`rotate(-90, 8, ${PAD + H / 2})`}
                        textAnchor="middle"
                    >
                        Level
                    </text>
                    <text
                        x={W / 2}
                        y={PAD + H + 18}
                        fill="#94a3b8"
                        fontSize="9"
                        textAnchor="middle"
                    >
                        Trainer (encounter order)
                    </text>
                </svg>
            </div>

            {/* Legend */}
            <div className="flex flex-wrap gap-3 text-xs">
                {[
                    ["≤15", "#4ade80"],
                    ["16–30", "#facc15"],
                    ["31–45", "#fb923c"],
                    ["46+", "#f87171"],
                ].map(([label, color]) => (
                    <div key={label} className="flex items-center gap-1.5">
                        <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: color }}
                        />
                        <span className="text-slate-400">{label}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

// ─── Tab: Wild Species Frequency ─────────────────────────────────────────────

function WildFreqTab({
    data,
    filter,
}: {
    data: WildSpeciesFreq[];
    filter: string;
}) {
    const filtered = data.filter((d) =>
        d.species.toLowerCase().includes(filter.toLowerCase()),
    );
    const maxApp = Math.max(...filtered.map((d) => d.appearances), 1);
    const [expandedSpecies, setExpandedSpecies] = useState<string | null>(null);

    return (
        <div className="flex flex-col gap-0 overflow-y-auto flex-1">
            {filtered.length === 0 && (
                <p className="text-slate-500 text-xs p-4 text-center italic">
                    No species match "{filter}".
                </p>
            )}
            {filtered.slice(0, 200).map((d) => (
                <div key={d.species} className="border-b border-slate-800">
                    <button
                        onClick={() =>
                            setExpandedSpecies(
                                expandedSpecies === d.species
                                    ? null
                                    : d.species,
                            )
                        }
                        className="w-full flex items-center gap-3 px-3 py-2 text-xs hover:bg-slate-800/60 transition-colors text-left"
                    >
                        <span className="w-3 text-slate-600 shrink-0">
                            {expandedSpecies === d.species ? (
                                <ChevronDown size={11} />
                            ) : (
                                <ChevronRight size={11} />
                            )}
                        </span>
                        <span className="w-32 text-emerald-300 font-mono truncate shrink-0">
                            {d.species}
                        </span>
                        <div className="flex-1 flex items-center gap-2">
                            <div className="flex-1 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                                <div
                                    className="h-full bg-emerald-500 rounded-full"
                                    style={{
                                        width: `${pct(d.appearances, maxApp)}%`,
                                    }}
                                />
                            </div>
                            <span className="text-slate-300 w-6 text-right">
                                {d.appearances}
                            </span>
                        </div>
                        <span className="text-slate-500 w-16 text-right shrink-0">
                            {d.maps.length} map{d.maps.length !== 1 ? "s" : ""}
                        </span>
                    </button>
                    {expandedSpecies === d.species && (
                        <div className="px-8 pb-2 flex flex-wrap gap-1">
                            {d.maps.map((m) => (
                                <span
                                    key={m}
                                    className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 border border-slate-700"
                                >
                                    {m.replace(/^MAP_/, "").replace(/_/g, " ")}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            ))}
            {filtered.length > 200 && (
                <p className="text-slate-600 text-xs p-2 text-center italic">
                    Showing top 200 of {filtered.length}
                </p>
            )}
        </div>
    );
}

// ─── Tab: Trainer Counts ──────────────────────────────────────────────────────

function TrainersTab({
    data,
    filter,
}: {
    data: TrainerCount[];
    filter: string;
}) {
    const filtered = data.filter(
        (d) =>
            d.trainer_name.toLowerCase().includes(filter.toLowerCase()) ||
            d.trainer_key.toLowerCase().includes(filter.toLowerCase()),
    );
    const maxLevel = Math.max(...filtered.map((d) => d.avg_level), 1);

    return (
        <div className="flex flex-col overflow-y-auto flex-1">
            <div className="grid grid-cols-[1fr_auto_auto_8rem] gap-x-3 px-3 py-1.5 text-[10px] font-semibold text-slate-500 uppercase tracking-wider border-b border-slate-800 shrink-0">
                <span>Trainer</span>
                <span className="text-right">Party</span>
                <span className="text-right">Avg Lv</span>
                <span>Level bar</span>
            </div>
            {filtered.length === 0 && (
                <p className="text-slate-500 text-xs p-4 text-center italic">
                    No trainers match.
                </p>
            )}
            <div className="overflow-y-auto flex-1">
                {filtered.map((d) => (
                    <div
                        key={d.trainer_key}
                        className="grid grid-cols-[1fr_auto_auto_8rem] gap-x-3 items-center px-3 py-1.5 text-xs border-b border-slate-800/50 hover:bg-slate-800/40 transition-colors"
                    >
                        <div className="flex flex-col min-w-0">
                            <span className="text-slate-200 truncate">
                                {d.trainer_name}
                            </span>
                            <span className="text-slate-600 text-[10px] truncate">
                                {d.trainer_key}
                            </span>
                        </div>
                        <span className="text-center text-slate-400">
                            {d.party_size}
                        </span>
                        <span
                            className="text-right font-mono font-semibold"
                            style={{ color: levelColor(d.avg_level) }}
                        >
                            {d.avg_level}
                        </span>
                        <div className="h-1.5 bg-slate-700 rounded-full overflow-hidden">
                            <div
                                className="h-full rounded-full"
                                style={{
                                    width: `${pct(d.avg_level, maxLevel)}%`,
                                    backgroundColor: levelColor(d.avg_level),
                                }}
                            />
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function BalanceAnalyzer({ projectPath }: Props) {
    const [report, setReport] = useState<AnalysisReport | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>("encounters");
    const [filter, setFilter] = useState("");

    async function load() {
        if (!projectPath) return;
        setLoading(true);
        setError(null);
        try {
            const r = await invoke<AnalysisReport>("build_analysis_report", {
                projectPath,
            });
            setReport(r);
        } catch (e) {
            setError(String(e));
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        load();
    }, [projectPath]); // eslint-disable-line react-hooks/exhaustive-deps

    const TABS: {
        id: Tab;
        icon: typeof BarChart2;
        label: string;
        count?: number;
    }[] = [
        {
            id: "encounters",
            icon: Leaf,
            label: "Encounter Heatmap",
            count: report?.encounter_stats.length,
        },
        {
            id: "levelcurve",
            icon: TrendingUp,
            label: "Level Curve",
            count: report?.level_curve.length,
        },
        {
            id: "wildfreq",
            icon: BarChart2,
            label: "Wild Species",
            count: report?.wild_species_freq.length,
        },
        {
            id: "trainers",
            icon: Users,
            label: "Trainers",
            count: report?.trainer_counts.length,
        },
    ];

    return (
        <div className="flex flex-col h-full w-full text-slate-200">
            {/* Header */}
            <div className="flex items-center gap-3 px-4 py-2.5 border-b border-slate-800 shrink-0">
                <BarChart2 size={17} className="text-violet-400" />
                <h2 className="text-sm font-semibold text-slate-100 tracking-wide">
                    Balance Analyzer
                </h2>
                {report && (
                    <div className="flex gap-3 text-xs text-slate-400 ml-2">
                        <span>
                            {report.total_encounter_maps} encounter maps
                        </span>
                        <span>·</span>
                        <span>{report.total_trainers} trainers</span>
                    </div>
                )}
                <div className="ml-auto flex items-center gap-2">
                    {/* Filter */}
                    <div className="relative">
                        <Search
                            size={12}
                            className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500"
                        />
                        <input
                            className="bg-slate-800 border border-slate-700 rounded pl-6 pr-2 py-1 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-violet-500 w-44"
                            placeholder="Filter…"
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                        />
                    </div>
                    <button
                        onClick={load}
                        disabled={loading}
                        className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs text-slate-200 transition-colors"
                    >
                        <RefreshCw
                            size={12}
                            className={loading ? "animate-spin" : ""}
                        />
                        Refresh
                    </button>
                </div>
            </div>

            {/* Tab bar */}
            <div className="flex border-b border-slate-800 shrink-0 overflow-x-auto">
                {TABS.map(({ id, icon: Icon, label, count }) => (
                    <button
                        key={id}
                        onClick={() => {
                            setTab(id);
                            setFilter("");
                        }}
                        className={`flex items-center gap-1.5 px-4 py-2 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                            tab === id
                                ? "border-violet-500 text-violet-300"
                                : "border-transparent text-slate-500 hover:text-slate-300 hover:border-slate-600"
                        }`}
                    >
                        <Icon size={13} />
                        {label}
                        {count !== undefined && (
                            <span className="ml-1 text-[10px] text-slate-600">
                                ({count})
                            </span>
                        )}
                    </button>
                ))}
            </div>

            {/* Content */}
            {loading && (
                <div className="flex-1 flex items-center justify-center">
                    <div className="flex flex-col items-center gap-3 text-slate-400">
                        <RefreshCw
                            size={22}
                            className="animate-spin text-violet-400"
                        />
                        <span className="text-sm">
                            Building analysis report…
                        </span>
                    </div>
                </div>
            )}
            {error && !loading && (
                <div className="flex-1 flex items-center justify-center p-8">
                    <div className="bg-red-900/30 border border-red-700 rounded-lg p-4 text-sm text-red-300 max-w-md">
                        <p className="font-semibold mb-1">Analysis failed</p>
                        <p className="font-mono text-xs break-all">{error}</p>
                    </div>
                </div>
            )}
            {!loading && !error && report && (
                <>
                    {tab === "encounters" && (
                        <EncounterTab
                            stats={report.encounter_stats}
                            filter={filter}
                        />
                    )}
                    {tab === "levelcurve" && (
                        <LevelCurveTab points={report.level_curve} />
                    )}
                    {tab === "wildfreq" && (
                        <WildFreqTab
                            data={report.wild_species_freq}
                            filter={filter}
                        />
                    )}
                    {tab === "trainers" && (
                        <TrainersTab
                            data={report.trainer_counts}
                            filter={filter}
                        />
                    )}
                </>
            )}
        </div>
    );
}
