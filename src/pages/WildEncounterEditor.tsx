import { useEffect, useState, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cn } from "@/lib/utils";
import { Save, Search, Plus, Trash2, Loader2 } from "lucide-react";
import type {
    EncounterEntry,
    EncounterListEntry,
    MapEntry,
    SpeciesEntry,
    WildMon,
    WildTable,
} from "@/types";

const TABLE_LABELS: Record<string, string> = {
    land_mons: "🌿 Grass / Cave",
    water_mons: "🌊 Surfing",
    rock_smash_mons: "🪨 Rock Smash",
    fishing_mons: "🎣 Fishing",
};

const DEFAULT_MON: WildMon = {
    min_level: 1,
    max_level: 5,
    species: "SPECIES_NONE",
};

// Default per-slot spawn rates used as initial values when adding new slots
const LAND_RATES = [20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1];
const WATER_RATES = [60, 30, 5, 4, 1];
const ROCK_RATES = [60, 30, 5, 4, 1];
const FISH_RATES = [70, 30, 60, 20, 20, 40, 40, 15, 4, 1];

function slotRates(type: string): number[] {
    if (type === "land_mons") return LAND_RATES;
    if (type === "water_mons") return WATER_RATES;
    if (type === "rock_smash_mons") return ROCK_RATES;
    if (type === "fishing_mons") return FISH_RATES;
    return [];
}

function makeDefaultTable(): WildTable {
    return { encounter_rate: 10, mons: [], rates: [] };
}

// ── Slot row ─────────────────────────────────────────────────────────────────

interface SlotRowProps {
    index: number;
    mon: WildMon;
    rate: number;
    speciesList: SpeciesEntry[];
    onChange: (mon: WildMon) => void;
    onRateChange: (rate: number) => void;
    onRemove: () => void;
}

function SlotRow({
    index,
    mon,
    rate,
    speciesList,
    onChange,
    onRateChange,
    onRemove,
}: SlotRowProps) {
    const inp =
        "bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono focus:outline-none focus:border-violet-500 text-xs";
    return (
        <tr className="border-b border-slate-800 hover:bg-slate-800/40">
            <td className="px-2 py-1 text-slate-500 text-xs font-mono w-8 text-right">
                {index}
            </td>
            <td className="px-2 py-1 w-16">
                <input
                    type="number"
                    className={cn(inp, "w-full text-center")}
                    value={rate}
                    min={0}
                    max={100}
                    onChange={(e) =>
                        onRateChange(
                            Math.max(
                                0,
                                Math.min(100, parseInt(e.target.value) || 0),
                            ),
                        )
                    }
                />
            </td>
            <td className="px-2 py-1">
                <select
                    className={cn(inp, "w-full")}
                    value={mon.species}
                    onChange={(e) =>
                        onChange({ ...mon, species: e.target.value })
                    }
                >
                    <option value="SPECIES_NONE">— None —</option>
                    {speciesList.map((s) => (
                        <option key={s.key} value={s.key}>
                            #{s.index} {s.name}
                        </option>
                    ))}
                </select>
            </td>
            <td className="px-2 py-1 w-16">
                <input
                    type="number"
                    className={cn(inp, "w-full text-center")}
                    value={mon.min_level}
                    min={1}
                    max={100}
                    onChange={(e) =>
                        onChange({
                            ...mon,
                            min_level: Math.max(
                                1,
                                Math.min(100, parseInt(e.target.value) || 1),
                            ),
                        })
                    }
                />
            </td>
            <td className="px-2 py-1 w-16">
                <input
                    type="number"
                    className={cn(inp, "w-full text-center")}
                    value={mon.max_level}
                    min={1}
                    max={100}
                    onChange={(e) =>
                        onChange({
                            ...mon,
                            max_level: Math.max(
                                1,
                                Math.min(100, parseInt(e.target.value) || 1),
                            ),
                        })
                    }
                />
            </td>
            <td className="px-2 py-1 w-8">
                <button
                    onClick={onRemove}
                    className="p-1 rounded hover:bg-red-900/40 text-slate-600 hover:text-red-400"
                    title="Remove slot"
                >
                    <Trash2 className="h-3 w-3" />
                </button>
            </td>
        </tr>
    );
}

// ── Table panel ──────────────────────────────────────────────────────────────

interface TablePanelProps {
    type: string;
    table: WildTable;
    speciesList: SpeciesEntry[];
    onChange: (table: WildTable) => void;
    onRemove: () => void;
}

function TablePanel({
    type,
    table,
    speciesList,
    onChange,
    onRemove,
}: TablePanelProps) {
    function getRate(i: number): number {
        return table.rates?.[i] ?? slotRates(type)[i] ?? 1;
    }

    function setMon(i: number, mon: WildMon) {
        const mons = [...table.mons];
        mons[i] = mon;
        onChange({ ...table, mons });
    }

    function setRate(i: number, rate: number) {
        const currentRates = table.mons.map((_, idx) => getRate(idx));
        currentRates[i] = rate;
        onChange({ ...table, rates: currentRates });
    }

    function removeSlot(i: number) {
        const newMons = table.mons.filter((_, idx) => idx !== i);
        const newRates = table.mons
            .map((_, idx) => getRate(idx))
            .filter((_, idx) => idx !== i);
        onChange({ ...table, mons: newMons, rates: newRates });
    }

    function addSlot() {
        const i = table.mons.length;
        const defaultRate = slotRates(type)[i] ?? 1;
        const currentRates = table.mons.map((_, idx) => getRate(idx));
        onChange({
            ...table,
            mons: [...table.mons, { ...DEFAULT_MON }],
            rates: [...currentRates, defaultRate],
        });
    }

    const inp =
        "bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono focus:outline-none focus:border-violet-500 text-xs w-20";

    return (
        <div className="rounded-lg border border-slate-700 overflow-hidden mb-4">
            <div className="flex items-center justify-between px-3 py-2 bg-slate-800/60 border-b border-slate-700">
                <span className="text-sm font-semibold text-slate-200">
                    {TABLE_LABELS[type]}
                </span>
                <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs text-slate-400">
                        Enc. Rate
                        <input
                            type="number"
                            className={inp}
                            value={table.encounter_rate}
                            min={0}
                            max={255}
                            onChange={(e) =>
                                onChange({
                                    ...table,
                                    encounter_rate:
                                        parseInt(e.target.value) || 0,
                                })
                            }
                        />
                    </label>
                    <button
                        onClick={onRemove}
                        className="p-1 rounded hover:bg-red-900/40 text-slate-500 hover:text-red-400"
                        title="Remove table"
                    >
                        <Trash2 className="h-3.5 w-3.5" />
                    </button>
                </div>
            </div>

            {table.mons.length === 0 ? (
                <p className="text-slate-600 text-xs text-center py-4 italic">
                    No slots yet — click Add Slot below.
                </p>
            ) : (
                <table className="w-full">
                    <thead>
                        <tr className="text-[10px] uppercase tracking-wide text-slate-500 border-b border-slate-800">
                            <th className="px-2 py-1 text-right w-8">#</th>
                            <th className="px-2 py-1 w-16">%</th>
                            <th className="px-2 py-1 text-left">Species</th>
                            <th className="px-2 py-1 w-16">Min Lv</th>
                            <th className="px-2 py-1 w-16">Max Lv</th>
                            <th className="w-8" />
                        </tr>
                    </thead>
                    <tbody>
                        {table.mons.map((mon, i) => (
                            <SlotRow
                                key={i}
                                index={i}
                                mon={mon}
                                rate={getRate(i)}
                                speciesList={speciesList}
                                onChange={(m) => setMon(i, m)}
                                onRateChange={(r) => setRate(i, r)}
                                onRemove={() => removeSlot(i)}
                            />
                        ))}
                    </tbody>
                </table>
            )}
            <div className="px-3 py-2 border-t border-slate-800">
                <button
                    onClick={addSlot}
                    className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 transition-colors"
                >
                    <Plus className="h-3 w-3" />
                    Add Slot
                </button>
            </div>
        </div>
    );
}

// ── Main editor ───────────────────────────────────────────────────────────────

export default function WildEncounterEditor({
    projectPath,
}: {
    projectPath: string;
}) {
    const [list, setList] = useState<EncounterListEntry[]>([]);
    const [search, setSearch] = useState("");
    const searchRef = useRef<HTMLInputElement>(null);
    const [selectedMap, setSelectedMap] = useState<string | null>(null);
    const [entry, setEntry] = useState<EncounterEntry | null>(null);
    const [dirty, setDirty] = useState(false);
    const [listLoading, setListLoading] = useState(false);
    const [detailLoading, setDetailLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // All maps (for the add-map dropdown)
    const [allMaps, setAllMaps] = useState<MapEntry[]>([]);
    const [showAddPanel, setShowAddPanel] = useState(false);
    const [pendingAdd, setPendingAdd] = useState<string>("");
    const [adding, setAdding] = useState(false);
    const [speciesList, setSpeciesList] = useState<SpeciesEntry[]>([]);

    // Load list + maps (species loaded separately so a failure there doesn't block the list)
    useEffect(() => {
        if (!projectPath) return;
        setListLoading(true);
        setError(null);
        Promise.all([
            invoke<EncounterListEntry[]>("read_encounter_list", {
                projectPath,
            }),
            invoke<MapEntry[]>("read_map_list", { projectPath }),
        ])
            .then(([encounters, maps]) => {
                const sorted = [...encounters].sort((a, b) =>
                    a.map.localeCompare(b.map),
                );
                setList(sorted);
                setAllMaps(maps);
            })
            .catch((e) => setError(String(e)))
            .finally(() => setListLoading(false));
    }, [projectPath]);

    // Load species list independently so a missing species file doesn't break the sidebar
    useEffect(() => {
        if (!projectPath) return;
        invoke<SpeciesEntry[]>("read_species_list", { projectPath })
            .then(setSpeciesList)
            .catch(() => {
                /* species dropdown will just be empty */
            });
    }, [projectPath]);

    // Load entry
    const loadEntry = useCallback(
        (map: string) => {
            setDetailLoading(true);
            setError(null);
            invoke<EncounterEntry>("read_encounter", { projectPath, map })
                .then((data) => {
                    setEntry(data);
                    setDirty(false);
                })
                .catch((e) => setError(String(e)))
                .finally(() => setDetailLoading(false));
        },
        [projectPath],
    );

    useEffect(() => {
        if (selectedMap) loadEntry(selectedMap);
    }, [selectedMap, loadEntry]);

    function patch(updated: EncounterEntry) {
        setEntry(updated);
        setDirty(true);
    }

    function setTable(
        type: keyof EncounterEntry,
        table: WildTable | undefined,
    ) {
        if (!entry) return;
        const updated = { ...entry };
        if (table === undefined) {
            delete updated[
                type as
                    | "land_mons"
                    | "water_mons"
                    | "rock_smash_mons"
                    | "fishing_mons"
            ];
        } else {
            (updated as Record<string, unknown>)[type] = table;
        }
        patch(updated);
    }

    function addTable(type: string) {
        if (!entry) return;
        if ((entry as Record<string, unknown>)[type]) return;
        patch({ ...entry, [type]: makeDefaultTable() });
    }

    async function save() {
        if (!entry) return;
        setSaving(true);
        setError(null);
        try {
            await invoke("write_encounter", { projectPath, entry });
            setDirty(false);
        } catch (e) {
            setError(String(e));
        } finally {
            setSaving(false);
        }
    }

    // Attach a native DOM input listener so filtering works in WebKitGTK
    // (Tauri on Linux) where React's synthetic onChange may not fire reliably.
    useEffect(() => {
        const el = searchRef.current;
        if (!el) return;
        const handler = () => setSearch(el.value);
        el.addEventListener("input", handler);
        return () => el.removeEventListener("input", handler);
    }, []);

    const filtered = list.filter((e) => {
        if (!search) return true;
        const name = e.map.replace(/^MAP_/i, "");
        return name.toLowerCase().includes(search.toLowerCase());
    });

    const TABLE_TYPES = [
        "land_mons",
        "water_mons",
        "rock_smash_mons",
        "fishing_mons",
    ] as const;

    return (
        <div className="flex flex-1 overflow-hidden">
            {/* ── Left: map list ──────────────────────────────────────────── */}
            <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col overflow-hidden">
                <div className="p-3 border-b border-slate-800 flex gap-1.5 items-center">
                    <div className="relative flex-1">
                        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                        <input
                            ref={searchRef}
                            className="w-full bg-slate-800 border border-slate-700 rounded pl-7 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-violet-500"
                            placeholder="Filter maps…"
                        />
                    </div>
                    <button
                        title="Add map to encounters"
                        onClick={() => {
                            setShowAddPanel((v) => !v);
                            setPendingAdd("");
                        }}
                        className={cn(
                            "shrink-0 w-7 h-7 flex items-center justify-center rounded-md border transition-colors",
                            showAddPanel
                                ? "border-violet-500 bg-violet-600/20 text-violet-300"
                                : "border-slate-700 text-slate-500 hover:border-slate-500 hover:text-slate-300",
                        )}
                    >
                        <Plus className="h-3.5 w-3.5" />
                    </button>
                </div>

                {/* Add-map panel */}
                {showAddPanel &&
                    (() => {
                        const encounterMapIds = new Set(list.map((e) => e.map));
                        const unmapped = allMaps.filter(
                            (m) => !encounterMapIds.has(m.id),
                        );
                        return (
                            <div className="border-b border-slate-800 p-2 flex flex-col gap-1.5 bg-slate-900/60 text-xs">
                                <p className="text-slate-500 font-semibold uppercase tracking-wide text-[10px]">
                                    Add map to encounters
                                </p>
                                {unmapped.length === 0 ? (
                                    <p className="text-slate-600 italic">
                                        All maps already have entries.
                                    </p>
                                ) : (
                                    <>
                                        <select
                                            className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono focus:outline-none focus:border-violet-500 text-xs"
                                            value={pendingAdd}
                                            onChange={(e) =>
                                                setPendingAdd(e.target.value)
                                            }
                                        >
                                            <option value="">
                                                — select map —
                                            </option>
                                            {unmapped.map((m) => (
                                                <option key={m.id} value={m.id}>
                                                    {m.id.replace("MAP_", "")}
                                                </option>
                                            ))}
                                        </select>
                                        <button
                                            disabled={!pendingAdd || adding}
                                            onClick={async () => {
                                                if (!pendingAdd) return;
                                                const m = allMaps.find(
                                                    (x) => x.id === pendingAdd,
                                                );
                                                if (!m) return;
                                                const baseLabel = `gWildMonHeaders_${m.name}`;
                                                setAdding(true);
                                                try {
                                                    await invoke(
                                                        "create_encounter",
                                                        {
                                                            projectPath,
                                                            mapId: pendingAdd,
                                                            baseLabel,
                                                        },
                                                    );
                                                    // Reload list
                                                    const updated =
                                                        await invoke<
                                                            EncounterListEntry[]
                                                        >(
                                                            "read_encounter_list",
                                                            { projectPath },
                                                        );
                                                    setList(
                                                        [...updated].sort(
                                                            (a, b) =>
                                                                a.map.localeCompare(
                                                                    b.map,
                                                                ),
                                                        ),
                                                    );
                                                    setSelectedMap(pendingAdd);
                                                    setShowAddPanel(false);
                                                    setPendingAdd("");
                                                } catch (e) {
                                                    setError(String(e));
                                                }
                                                setAdding(false);
                                            }}
                                            className="flex items-center justify-center gap-1 px-3 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                        >
                                            {adding && (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                            )}
                                            Add
                                        </button>
                                    </>
                                )}
                            </div>
                        );
                    })()}

                <div className="flex-1 overflow-y-auto text-xs">
                    {listLoading && (
                        <p className="text-slate-500 p-3 text-center">
                            Loading…
                        </p>
                    )}
                    {!listLoading && filtered.length === 0 && (
                        <p className="text-slate-600 p-3 text-center">
                            No matches
                        </p>
                    )}
                    {filtered.map((e) => (
                        <button
                            key={e.map}
                            onClick={() => setSelectedMap(e.map)}
                            className={cn(
                                "w-full text-left px-3 py-2 transition-colors border-b border-slate-800/50",
                                selectedMap === e.map
                                    ? "bg-violet-600/20 text-violet-200 border-l-2 border-l-violet-500"
                                    : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                            )}
                        >
                            <div className="font-mono">
                                {e.map.replace("MAP_", "")}
                            </div>
                            <div className="text-slate-600 text-[10px] truncate">
                                {e.base_label}
                            </div>
                        </button>
                    ))}
                </div>
            </div>

            {/* ── Right: detail panel ─────────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto">
                {!selectedMap && (
                    <div className="flex items-center justify-center h-full text-slate-600 text-sm">
                        Select a map to edit its wild encounters
                    </div>
                )}

                {selectedMap && detailLoading && (
                    <div className="flex items-center justify-center h-full text-slate-500 text-sm">
                        Loading…
                    </div>
                )}

                {error && (
                    <div className="m-4 rounded border border-red-800 bg-red-900/30 px-4 py-3 text-red-300 text-sm">
                        {error}
                    </div>
                )}

                {entry && !detailLoading && (
                    <div className="p-6 max-w-3xl">
                        {/* Header */}
                        <div className="flex items-center justify-between mb-6">
                            <div>
                                <h2 className="text-lg font-bold text-slate-100 font-mono">
                                    {entry.map}
                                </h2>
                                <p className="text-xs text-slate-500">
                                    {entry.base_label}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                {/* Add table buttons */}
                                {TABLE_TYPES.filter(
                                    (t) =>
                                        !(entry as Record<string, unknown>)[t],
                                ).map((t) => (
                                    <button
                                        key={t}
                                        onClick={() => addTable(t)}
                                        className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200 text-xs"
                                    >
                                        <Plus className="h-3 w-3" />
                                        {TABLE_LABELS[t]
                                            .split(" ")
                                            .slice(1)
                                            .join(" ")}
                                    </button>
                                ))}
                                <button
                                    onClick={save}
                                    disabled={!dirty || saving}
                                    className={cn(
                                        "flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold transition-colors",
                                        dirty
                                            ? "bg-violet-600 hover:bg-violet-500 text-white"
                                            : "bg-slate-700 text-slate-500 cursor-not-allowed",
                                    )}
                                >
                                    <Save className="h-3.5 w-3.5" />
                                    {saving ? "Saving…" : "Save"}
                                </button>
                            </div>
                        </div>

                        {/* No tables message */}
                        {TABLE_TYPES.every(
                            (t) => !(entry as Record<string, unknown>)[t],
                        ) && (
                            <p className="text-slate-600 text-sm text-center py-12">
                                No encounter tables. Click an Add button above
                                to create one.
                            </p>
                        )}

                        {/* Render each present table */}
                        {TABLE_TYPES.map((t) => {
                            const table = (
                                entry as Record<string, WildTable | undefined>
                            )[t];
                            if (!table) return null;
                            return (
                                <TablePanel
                                    key={t}
                                    type={t}
                                    table={table}
                                    speciesList={speciesList}
                                    onChange={(tbl) => setTable(t, tbl)}
                                    onRemove={() => setTable(t, undefined)}
                                />
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
