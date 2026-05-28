/**
 * EncounterMapPanel — encounter editor for a single map.
 * Used as a tab inside MapEditor so the user edits the right encounters
 * for whichever map is currently open.
 */

import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cn } from "@/lib/utils";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import type { EncounterEntry, SpeciesEntry, WildMon, WildTable } from "@/types";

// ── Constants ─────────────────────────────────────────────────────────────────

const TABLE_LABELS: Record<string, string> = {
    land_mons: "🌿 Grass / Cave",
    water_mons: "🌊 Surfing",
    rock_smash_mons: "🪨 Rock Smash",
    fishing_mons: "🎣 Fishing",
};

const TABLE_TYPES = [
    "land_mons",
    "water_mons",
    "rock_smash_mons",
    "fishing_mons",
] as const;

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

const DEFAULT_MON: WildMon = {
    min_level: 1,
    max_level: 5,
    species: "SPECIES_NONE",
};

function makeDefaultTable(): WildTable {
    return { encounter_rate: 10, mons: [], rates: [] };
}

// ── SlotRow ───────────────────────────────────────────────────────────────────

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

// ── TablePanel ────────────────────────────────────────────────────────────────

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
    function setRate(i: number, r: number) {
        const current = table.mons.map((_, idx) => getRate(idx));
        current[i] = r;
        onChange({ ...table, rates: current });
    }
    function removeSlot(i: number) {
        onChange({
            ...table,
            mons: table.mons.filter((_, idx) => idx !== i),
            rates: table.mons
                .map((_, idx) => getRate(idx))
                .filter((_, idx) => idx !== i),
        });
    }
    function addSlot() {
        const i = table.mons.length;
        onChange({
            ...table,
            mons: [...table.mons, { ...DEFAULT_MON }],
            rates: [
                ...table.mons.map((_, idx) => getRate(idx)),
                slotRates(type)[i] ?? 1,
            ],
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

// ── EncounterMapPanel ─────────────────────────────────────────────────────────

interface Props {
    projectPath: string;
    /** Full map identifier, e.g. MAP_CeladonCity */
    mapId: string;
    /** Short map name used to generate the base label, e.g. CeladonCity */
    mapName: string;
}

export default function EncounterMapPanel({
    projectPath,
    mapId,
    mapName,
}: Props) {
    const [entry, setEntry] = useState<EncounterEntry | null>(null);
    const [notFound, setNotFound] = useState(false);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [creating, setCreating] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [speciesList, setSpeciesList] = useState<SpeciesEntry[]>([]);

    // Load species list
    useEffect(() => {
        if (!projectPath) return;
        invoke<SpeciesEntry[]>("read_species_list", { projectPath })
            .then(setSpeciesList)
            .catch(() => {
                /* empty dropdown is fine */
            });
    }, [projectPath]);

    // Load encounter entry for this map
    const load = useCallback(() => {
        setLoading(true);
        setError(null);
        setNotFound(false);
        invoke<EncounterEntry>("read_encounter", { projectPath, map: mapId })
            .then((data) => {
                setEntry(data);
                setDirty(false);
                setNotFound(false);
            })
            .catch((e) => {
                const msg = String(e);
                if (
                    msg.toLowerCase().includes("not found") ||
                    msg.toLowerCase().includes("no encounter")
                ) {
                    setNotFound(true);
                    setEntry(null);
                } else {
                    setError(msg);
                }
            })
            .finally(() => setLoading(false));
    }, [projectPath, mapId]);

    useEffect(() => {
        load();
    }, [load]);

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
            delete (updated as Record<string, unknown>)[type as string];
        } else {
            (updated as Record<string, unknown>)[type as string] = table;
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

    async function createEncounters() {
        setCreating(true);
        setError(null);
        try {
            const baseLabel = `gWildMonHeaders_${mapName}`;
            await invoke("create_encounter", { projectPath, mapId, baseLabel });
            load();
        } catch (e) {
            setError(String(e));
        } finally {
            setCreating(false);
        }
    }

    if (loading) {
        return (
            <div className="flex flex-1 items-center justify-center text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin mr-2" />
                Loading encounters…
            </div>
        );
    }

    if (error) {
        return (
            <div className="m-6 rounded border border-red-800 bg-red-900/30 px-4 py-3 text-red-300 text-sm">
                {error}
            </div>
        );
    }

    if (notFound || !entry) {
        return (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 text-slate-500">
                <p className="text-sm">
                    No wild encounters configured for this map.
                </p>
                <button
                    onClick={createEncounters}
                    disabled={creating}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-medium transition-colors disabled:opacity-50"
                >
                    {creating ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                        <Plus className="h-4 w-4" />
                    )}
                    Enable Encounters
                </button>
            </div>
        );
    }

    return (
        <div className="flex-1 overflow-y-auto">
            <div className="p-6 max-w-3xl">
                {/* Header */}
                <div className="flex items-center justify-between mb-6">
                    <div>
                        <h2 className="text-base font-bold text-slate-100 font-mono">
                            {entry.map}
                        </h2>
                        <p className="text-xs text-slate-500">
                            {entry.base_label}
                        </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap justify-end">
                        {TABLE_TYPES.filter(
                            (t) => !(entry as Record<string, unknown>)[t],
                        ).map((t) => (
                            <button
                                key={t}
                                onClick={() => addTable(t)}
                                className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200 text-xs"
                            >
                                <Plus className="h-3 w-3" />
                                {TABLE_LABELS[t].split(" ").slice(1).join(" ")}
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
                            {saving ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <Save className="h-3.5 w-3.5" />
                            )}
                            {saving ? "Saving…" : "Save"}
                        </button>
                    </div>
                </div>

                {TABLE_TYPES.every(
                    (t) => !(entry as Record<string, unknown>)[t],
                ) && (
                    <p className="text-slate-600 text-sm text-center py-12">
                        No encounter tables. Click an Add button above to create
                        one.
                    </p>
                )}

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
        </div>
    );
}
