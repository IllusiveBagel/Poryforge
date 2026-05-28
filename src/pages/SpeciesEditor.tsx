/**
 * SpeciesEditor — Phase 3 Pokédex / Species editor.
 *
 * Layout:
 *   ┌────────────────┬────────────────────────────────────────────────────┐
 *   │ Species list   │  [Sprite + name] [Stats] [Types/Abilities/Misc]    │
 *   │   (256px)      │  ─────────────────────────────────────────────────│
 *   │                │  [Learnset table]  [Evolution display]             │
 *   └────────────────┴────────────────────────────────────────────────────┘
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, Loader2, Save, Search, Plus, Trash2 } from "lucide-react";
import {
    ConstantEntry,
    EvolutionEntry,
    LearnsetMove,
    SpeciesConstants,
    SpeciesData,
    SpeciesEntry,
} from "../types";
import type { PixelEditorTarget } from "./PixelEditor";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

// ─── Sub-components ──────────────────────────────────────────────────────────

/** A horizontal stat bar (0–255). */
function StatBar({
    label,
    value,
    max = 255,
    color,
    onChange,
}: {
    label: string;
    value: number;
    max?: number;
    color: string;
    onChange?: (v: number) => void;
}) {
    const pct = Math.min(100, (value / max) * 100);
    return (
        <div className="flex items-center gap-2 text-xs">
            <div className="relative flex-1 h-5 bg-slate-800 rounded overflow-hidden">
                <div
                    className={`h-full rounded transition-all ${color} opacity-60`}
                    style={{ width: `${pct}%` }}
                />
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-white/80 leading-none select-none pointer-events-none">
                    {label}
                </span>
            </div>
            {onChange ? (
                <input
                    type="number"
                    min={0}
                    max={255}
                    value={value}
                    onChange={(e) => {
                        const v = Math.max(
                            0,
                            Math.min(255, Number(e.target.value)),
                        );
                        onChange(v);
                    }}
                    className="w-14 bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-1.5 py-0.5 font-mono text-right focus:outline-none focus:ring-1 focus:ring-violet-500 shrink-0"
                />
            ) : (
                <span className="w-8 text-slate-300 text-right font-mono shrink-0">
                    {value}
                </span>
            )}
        </div>
    );
}

/** A labeled select dropdown pulling from a ConstantEntry list. */
function ConstSelect({
    label,
    value,
    options,
    onChange,
}: {
    label: string;
    value: string;
    options: ConstantEntry[];
    onChange: (v: string) => void;
}) {
    return (
        <div className="flex flex-col gap-0.5">
            <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                {label}
            </label>
            <select
                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                value={value}
                onChange={(e) => onChange(e.target.value)}
            >
                {options.map((o) => (
                    <option key={o.key} value={o.key}>
                        {o.name}
                    </option>
                ))}
                {/* Ensure the current raw value is shown even if unknown */}
                {!options.find((o) => o.key === value) && (
                    <option value={value}>{value}</option>
                )}
            </select>
        </div>
    );
}

/** A labeled number input. */
function NumField({
    label,
    value,
    min = 0,
    max = 255,
    onChange,
}: {
    label: string;
    value: number;
    min?: number;
    max?: number;
    onChange: (v: number) => void;
}) {
    return (
        <div className="flex flex-col gap-0.5">
            <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                {label}
            </label>
            <input
                type="number"
                min={min}
                max={max}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500 w-20"
            />
        </div>
    );
}

// ─── Type badge colours ───────────────────────────────────────────────────────
const TYPE_COLORS: Record<string, string> = {
    TYPE_NORMAL: "bg-slate-500",
    TYPE_FIGHTING: "bg-red-700",
    TYPE_FLYING: "bg-sky-500",
    TYPE_POISON: "bg-purple-600",
    TYPE_GROUND: "bg-yellow-700",
    TYPE_ROCK: "bg-yellow-800",
    TYPE_BUG: "bg-lime-600",
    TYPE_GHOST: "bg-indigo-800",
    TYPE_STEEL: "bg-slate-400",
    TYPE_FIRE: "bg-orange-500",
    TYPE_WATER: "bg-blue-500",
    TYPE_GRASS: "bg-green-600",
    TYPE_ELECTRIC: "bg-yellow-400",
    TYPE_PSYCHIC: "bg-pink-500",
    TYPE_ICE: "bg-cyan-400",
    TYPE_DRAGON: "bg-violet-700",
    TYPE_DARK: "bg-stone-700",
};

function TypeBadge({ typeKey }: { typeKey: string }) {
    const color = TYPE_COLORS[typeKey] ?? "bg-slate-600";
    const label = typeKey.replace("TYPE_", "");
    return (
        <span
            className={`px-2 py-0.5 rounded text-[10px] font-semibold text-white ${color}`}
        >
            {label}
        </span>
    );
}

// ─── Sprite slot (shows one sprite with a Change button) ─────────────────────

function SpriteSlot({
    label,
    b64,
    onChangeClick,
    onEditClick,
}: {
    label: string;
    b64: string | null;
    isIcon?: boolean;
    onChangeClick: () => void;
    onEditClick?: () => void;
}) {
    return (
        <div className="flex flex-col items-center gap-1.5">
            <div
                className={`w-24 h-24 flex items-center justify-center bg-slate-800 rounded border border-slate-700`}
                style={{ imageRendering: "pixelated" }}
            >
                {b64 ? (
                    <img
                        src={`data:image/png;base64,${b64}`}
                        alt={label}
                        style={{
                            imageRendering: "pixelated",
                            maxWidth: "88px",
                            maxHeight: "88px",
                            objectFit: "contain",
                        }}
                    />
                ) : (
                    <span className="text-slate-600 text-[10px]">None</span>
                )}
            </div>
            <div className="flex gap-1">
                <button
                    onClick={onChangeClick}
                    className="text-[10px] text-violet-400 hover:text-violet-300 transition-colors px-2 py-0.5 rounded hover:bg-violet-500/10"
                >
                    Change…
                </button>
                {onEditClick && (
                    <button
                        onClick={onEditClick}
                        className="text-[10px] text-slate-400 hover:text-slate-200 transition-colors px-2 py-0.5 rounded hover:bg-slate-700"
                    >
                        Edit…
                    </button>
                )}
            </div>
        </div>
    );
}

// ─── Main SpeciesEditor ───────────────────────────────────────────────────────

/** Determine what kind of param an evo method uses. */
function evoParamType(method: string): "item" | "level" | "none" {
    if (method.includes("ITEM")) return "item";
    if (method.includes("LEVEL") || method === "EVO_BEAUTY") return "level";
    return "none"; // FRIENDSHIP, TRADE, etc. — param is always 0
}

/** A single editable evolution row. */
function EvoRow({
    evo,
    methods,
    items,
    speciesList,
    onChange,
    onDelete,
}: {
    evo: EvolutionEntry;
    methods: string[] | undefined;
    items: ConstantEntry[] | undefined;
    speciesList: SpeciesEntry[] | undefined;
    onChange: (patch: Partial<EvolutionEntry>) => void;
    onDelete: () => void;
}) {
    const paramKind = evoParamType(evo.method);

    return (
        <div className="flex items-end gap-2 bg-slate-800/60 rounded px-2 py-2">
            {/* Method */}
            <div className="flex flex-col gap-0.5 min-w-0">
                <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                    Method
                </label>
                <select
                    className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                    value={evo.method}
                    onChange={(e) => {
                        const newMethod = e.target.value;
                        const newKind = evoParamType(newMethod);
                        // Reset param when switching type
                        const newParam =
                            newKind === "none"
                                ? "0"
                                : newKind === "level"
                                  ? "1"
                                  : (items?.[0]?.key ?? "0");
                        onChange({ method: newMethod, param: newParam });
                    }}
                >
                    {methods?.map((m) => (
                        <option key={m} value={m}>
                            {m.replace("EVO_", "")}
                        </option>
                    ))}
                    {!methods?.includes(evo.method) && (
                        <option value={evo.method}>{evo.method}</option>
                    )}
                </select>
            </div>

            {/* Param */}
            <div className="flex flex-col gap-0.5 min-w-0">
                <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                    {paramKind === "item"
                        ? "Item"
                        : paramKind === "level"
                          ? "Level / Value"
                          : "Param"}
                </label>
                {paramKind === "item" ? (
                    <select
                        className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                        value={evo.param}
                        onChange={(e) => onChange({ param: e.target.value })}
                    >
                        {items?.map((it) => (
                            <option key={it.key} value={it.key}>
                                {it.name}
                            </option>
                        ))}
                        {!items?.find((it) => it.key === evo.param) && (
                            <option value={evo.param}>{evo.param}</option>
                        )}
                    </select>
                ) : paramKind === "level" ? (
                    <input
                        type="number"
                        min={1}
                        max={100}
                        value={evo.param}
                        onChange={(e) => onChange({ param: e.target.value })}
                        className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500 w-20"
                    />
                ) : (
                    <input
                        type="text"
                        disabled
                        value="0"
                        className="bg-slate-900/50 border border-slate-700 text-slate-500 text-xs rounded px-2 py-1 w-16"
                    />
                )}
            </div>

            {/* Target species */}
            <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                    Evolves Into
                </label>
                <select
                    className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500 w-full"
                    value={evo.target}
                    onChange={(e) => onChange({ target: e.target.value })}
                >
                    {speciesList?.map((s) => (
                        <option key={s.key} value={s.key}>
                            {s.name}
                        </option>
                    ))}
                    {!speciesList?.find((s) => s.key === evo.target) && (
                        <option value={evo.target}>{evo.target}</option>
                    )}
                </select>
            </div>

            {/* Delete */}
            <button
                onClick={onDelete}
                className="shrink-0 text-slate-500 hover:text-red-400 transition-colors p-1 rounded hover:bg-red-500/10"
                title="Remove evolution"
            >
                <Trash2 className="w-4 h-4" />
            </button>
        </div>
    );
}

interface Props {
    projectPath: string;
    openPixelEditor?: (target: PixelEditorTarget) => void;
}

export default function SpeciesEditor({ projectPath, openPixelEditor }: Props) {
    const [search, setSearch] = useState("");
    const [speciesList, setSpeciesList] = useState<SpeciesEntry[]>([]);
    const [listLoading, setListLoading] = useState(false);

    const [constants, setConstants] = useState<SpeciesConstants | null>(null);

    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [speciesData, setSpeciesData] = useState<SpeciesData | null>(null);
    const [dataLoading, setDataLoading] = useState(false);
    const [dataError, setDataError] = useState<string | null>(null);

    const [isDirty, setIsDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);

    // ── New species form ──────────────────────────────────────────────────────
    const [showNewForm, setShowNewForm] = useState(false);
    const [newKeyInput, setNewKeyInput] = useState("");
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    // ── Sprite replacement ────────────────────────────────────────────────────
    const fileInputRef = useRef<HTMLInputElement>(null);
    const pendingSpriteTypeRef = useRef<string>("");
    // Stable refs so the native file-input handler reads the latest values
    // without needing to rebuild the effect on every render.
    const selectedKeyRef = useRef(selectedKey);
    selectedKeyRef.current = selectedKey;
    const projectPathRef = useRef(projectPath);
    projectPathRef.current = projectPath;

    // Attach via native DOM listener — avoids React synthetic event quirks
    // in Tauri's WebKitGTK on Linux.
    useEffect(() => {
        const el = fileInputRef.current;
        if (!el) return;
        const handler = () => {
            const file = el.files?.[0];
            if (!file || !selectedKeyRef.current) return;
            const reader = new FileReader();
            reader.onload = async () => {
                const b64 = (reader.result as string).split(",")[1];
                const type = pendingSpriteTypeRef.current;
                const key = selectedKeyRef.current!;
                try {
                    await invoke("write_species_sprite", {
                        projectPath: projectPathRef.current,
                        speciesKey: key,
                        spriteType: type,
                        pngB64: b64,
                    });
                    if (type === "front") {
                        setSpeciesData((d) =>
                            d ? { ...d, front_b64: b64 } : d,
                        );
                    } else if (type === "back") {
                        setSpeciesData((d) =>
                            d ? { ...d, back_b64: b64 } : d,
                        );
                    } else if (type === "icon") {
                        setSpeciesData((d) =>
                            d ? { ...d, icon_b64: b64 } : d,
                        );
                        setSpeciesList((list) =>
                            list.map((s) =>
                                s.key === key ? { ...s, icon_b64: b64 } : s,
                            ),
                        );
                    }
                } catch (err) {
                    setDataError(String(err));
                }
                el.value = ""; // reset so the same file can be re-selected
            };
            reader.readAsDataURL(file);
        };
        el.addEventListener("change", handler);
        return () => el.removeEventListener("change", handler);
    }, []); // empty deps — all mutable values read via refs

    // Load species list + constants on mount
    useEffect(() => {
        setListLoading(true);
        invoke<SpeciesEntry[]>("read_species_list", { projectPath })
            .then(setSpeciesList)
            .catch(console.error)
            .finally(() => setListLoading(false));

        invoke<SpeciesConstants>("read_species_constants", { projectPath })
            .then(setConstants)
            .catch(console.error);
    }, [projectPath]);

    // Load species data when selection changes
    useEffect(() => {
        if (!selectedKey) return;
        setDataLoading(true);
        setDataError(null);
        setIsDirty(false);
        invoke<SpeciesData>("read_species", {
            projectPath,
            speciesKey: selectedKey,
        })
            .then(setSpeciesData)
            .catch((e) => setDataError(String(e)))
            .finally(() => setDataLoading(false));
    }, [selectedKey, projectPath]);

    // Ctrl+S to save
    useEffect(() => {
        function onKeyDown(e: KeyboardEvent) {
            if (e.key === "s" && (e.ctrlKey || e.metaKey) && isDirty) {
                e.preventDefault();
                saveSpecies();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    });

    const saveSpecies = useCallback(async () => {
        if (!speciesData || !selectedKey) return;
        setSaving(true);
        setSaveError(null);
        try {
            await invoke("write_species", {
                projectPath,
                speciesKey: selectedKey,
                data: speciesData,
            });
            setIsDirty(false);
        } catch (e) {
            setSaveError(String(e));
        } finally {
            setSaving(false);
        }
    }, [speciesData, selectedKey, projectPath]);

    function update(patch: Partial<SpeciesData>) {
        setSpeciesData((d) => (d ? { ...d, ...patch } : d));
        setIsDirty(true);
    }

    async function createSpecies() {
        const key = newKeyInput.trim().toUpperCase().replace(/\s+/g, "_");
        if (!key) return;
        setCreating(true);
        setCreateError(null);
        try {
            const newKey = await invoke<string>("add_species", {
                projectPath,
                keyName: key,
            });
            // Reload the species list and auto-select the new entry
            const updated = await invoke<SpeciesEntry[]>("read_species_list", {
                projectPath,
            });
            setSpeciesList(updated);
            setSelectedKey(newKey);
            setShowNewForm(false);
            setNewKeyInput("");
        } catch (e) {
            setCreateError(String(e));
        } finally {
            setCreating(false);
        }
    }

    const filtered = speciesList.filter(
        (s) =>
            s.name.toLowerCase().includes(search.toLowerCase()) ||
            s.key.toLowerCase().includes(search.toLowerCase()),
    );

    return (
        <div className="flex h-full w-full overflow-hidden">
            {/* ── Species list sidebar ──────────────────────────────────────── */}
            <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col">
                <div className="px-3 py-2 border-b border-slate-800 shrink-0">
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                            <Input
                                className="pl-7 h-7 text-xs bg-slate-900 border-slate-700"
                                placeholder="Search species…"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                        </div>
                        <button
                            onClick={() => {
                                setShowNewForm((v) => !v);
                                setCreateError(null);
                                setNewKeyInput("");
                            }}
                            title="Add new species"
                            className={`shrink-0 w-7 h-7 flex items-center justify-center rounded border transition-colors ${
                                showNewForm
                                    ? "bg-violet-600/20 border-violet-500 text-violet-300"
                                    : "border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500"
                            }`}
                        >
                            <Plus className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    {/* New species inline form */}
                    {showNewForm && (
                        <div className="mt-2 space-y-1.5">
                            <div>
                                <label className="text-[10px] text-slate-500 uppercase tracking-wide block mb-0.5">
                                    Species Key (after SPECIES_)
                                </label>
                                <input
                                    type="text"
                                    autoFocus
                                    placeholder="e.g. GARBODOR"
                                    value={newKeyInput}
                                    onChange={(e) =>
                                        setNewKeyInput(
                                            e.target.value
                                                .toUpperCase()
                                                .replace(/[^A-Z0-9_]/g, ""),
                                        )
                                    }
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") createSpecies();
                                        if (e.key === "Escape") {
                                            setShowNewForm(false);
                                            setNewKeyInput("");
                                        }
                                    }}
                                    className="w-full bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono focus:outline-none focus:ring-1 focus:ring-violet-500 placeholder:text-slate-600"
                                />
                                {newKeyInput && (
                                    <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                        SPECIES_{newKeyInput}
                                    </p>
                                )}
                            </div>
                            {createError && (
                                <p className="text-[10px] text-red-400 leading-tight">
                                    {createError}
                                </p>
                            )}
                            <div className="flex gap-1.5">
                                <button
                                    onClick={createSpecies}
                                    disabled={creating || !newKeyInput}
                                    className="flex-1 flex items-center justify-center gap-1 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs rounded py-1 transition-colors"
                                >
                                    {creating ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                        <Plus className="w-3 h-3" />
                                    )}
                                    Create
                                </button>
                                <button
                                    onClick={() => {
                                        setShowNewForm(false);
                                        setNewKeyInput("");
                                        setCreateError(null);
                                    }}
                                    className="px-2 text-xs text-slate-400 hover:text-slate-200 rounded border border-slate-700 hover:border-slate-500 transition-colors"
                                >
                                    Cancel
                                </button>
                            </div>
                        </div>
                    )}
                </div>
                <div className="flex-1 overflow-y-auto text-xs">
                    {listLoading && (
                        <div className="flex items-center gap-2 p-3 text-slate-500">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Loading…
                        </div>
                    )}
                    {filtered.map((s) => (
                        <button
                            key={s.key}
                            onClick={() => setSelectedKey(s.key)}
                            className={`w-full text-left px-2 py-1 flex items-center gap-2 transition-colors ${
                                selectedKey === s.key
                                    ? "bg-violet-600/20 text-violet-300"
                                    : "text-slate-300 hover:bg-slate-800"
                            }`}
                        >
                            <span className="text-slate-600 font-mono text-[15px] shrink-0 w-5 text-right">
                                {s.index}
                            </span>
                            {/* Icon thumbnail — first 32×32 frame of the 32×64 icon.png */}
                            {s.icon_b64 ? (
                                <div
                                    className="w-7 h-7 shrink-0 overflow-hidden"
                                    style={{ imageRendering: "pixelated" }}
                                >
                                    <img
                                        src={`data:image/png;base64,${s.icon_b64}`}
                                        alt=""
                                        style={{
                                            width: "38px",
                                            imageRendering: "pixelated",
                                        }}
                                    />
                                </div>
                            ) : (
                                <div className="w-7 h-7 shrink-0 bg-slate-700/40 rounded" />
                            )}
                            <span className="truncate flex-1 text-sm">
                                {s.name}
                            </span>
                        </button>
                    ))}
                </div>
            </div>

            {/* ── Detail area ───────────────────────────────────────────────── */}
            <div className="flex flex-col flex-1 overflow-hidden">
                {/* Toolbar */}
                <div className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-800 shrink-0">
                    {speciesData && (
                        <span className="text-xs text-slate-400 font-mono">
                            #{speciesData.key.replace("SPECIES_", "")}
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
                            disabled={!isDirty || saving || !speciesData}
                            onClick={saveSpecies}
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

                {/* Error banners */}
                {(dataError || saveError) && (
                    <div className="flex items-center gap-2 bg-red-950/30 border-b border-red-800/40 px-3 py-2 text-xs text-red-400 shrink-0">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        {dataError ?? saveError}
                    </div>
                )}

                {/* Loading overlay */}
                {dataLoading && (
                    <div className="flex-1 flex items-center justify-center text-slate-500">
                        <Loader2 className="h-5 w-5 animate-spin mr-2 text-violet-400" />
                        Loading species data…
                    </div>
                )}

                {/* Empty state */}
                {!selectedKey && !dataLoading && (
                    <div className="flex-1 flex items-center justify-center text-slate-600 text-sm">
                        Select a species from the list
                    </div>
                )}

                {/* Content */}
                {speciesData && !dataLoading && (
                    <div className="flex-1 flex flex-col overflow-hidden p-4 gap-5 min-h-0">
                        {/* Header row: icon + name + types + BST + sprites */}
                        <div className="flex items-start gap-6 shrink-0">
                            <div className="flex items-center gap-3">
                                {speciesData.icon_b64 && (
                                    <div
                                        className="w-24 h-24 shrink-0 overflow-hidden"
                                        style={{ imageRendering: "pixelated" }}
                                    >
                                        <img
                                            src={`data:image/png;base64,${speciesData.front_b64}`}
                                            alt=""
                                            style={{
                                                width: "96px",
                                                imageRendering: "pixelated",
                                                objectFit: "contain",
                                            }}
                                        />
                                    </div>
                                )}
                                <div>
                                    <h2 className="text-xl font-bold text-slate-100 mb-1">
                                        {speciesData.name}
                                    </h2>
                                    <div className="flex gap-1.5 mb-1">
                                        <TypeBadge
                                            typeKey={speciesData.type1}
                                        />
                                        {speciesData.type2 !==
                                            speciesData.type1 && (
                                            <TypeBadge
                                                typeKey={speciesData.type2}
                                            />
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500">
                                        BST:{" "}
                                        <span className="text-slate-300 font-mono">
                                            {speciesData.base_hp +
                                                speciesData.base_attack +
                                                speciesData.base_defense +
                                                speciesData.base_speed +
                                                speciesData.base_sp_attack +
                                                speciesData.base_sp_defense}
                                        </span>
                                    </p>
                                </div>
                            </div>

                            {/* Sprites */}
                            <div className="flex gap-6 flex-wrap">
                                <SpriteSlot
                                    label="Front"
                                    b64={speciesData.front_b64}
                                    onChangeClick={() => {
                                        pendingSpriteTypeRef.current = "front";
                                        fileInputRef.current?.click();
                                    }}
                                    onEditClick={
                                        openPixelEditor && selectedKey
                                            ? () => {
                                                  const dir = selectedKey
                                                      .replace(/^SPECIES_/i, "")
                                                      .toLowerCase();
                                                  openPixelEditor({
                                                      relPath: `graphics/pokemon/${dir}/front.png`,
                                                      assetType: "species",
                                                      saveMetadata: {
                                                          speciesKey:
                                                              selectedKey,
                                                          spriteType: "front",
                                                      },
                                                  });
                                              }
                                            : undefined
                                    }
                                />
                                <SpriteSlot
                                    label="Back"
                                    b64={speciesData.back_b64}
                                    onChangeClick={() => {
                                        pendingSpriteTypeRef.current = "back";
                                        fileInputRef.current?.click();
                                    }}
                                    onEditClick={
                                        openPixelEditor && selectedKey
                                            ? () => {
                                                  const dir = selectedKey
                                                      .replace(/^SPECIES_/i, "")
                                                      .toLowerCase();
                                                  openPixelEditor({
                                                      relPath: `graphics/pokemon/${dir}/back.png`,
                                                      assetType: "species",
                                                      saveMetadata: {
                                                          speciesKey:
                                                              selectedKey,
                                                          spriteType: "back",
                                                      },
                                                  });
                                              }
                                            : undefined
                                    }
                                />
                                <SpriteSlot
                                    label="Icon"
                                    b64={speciesData.icon_b64}
                                    onChangeClick={() => {
                                        pendingSpriteTypeRef.current = "icon";
                                        fileInputRef.current?.click();
                                    }}
                                    onEditClick={
                                        openPixelEditor && selectedKey
                                            ? () => {
                                                  const dir = selectedKey
                                                      .replace(/^SPECIES_/i, "")
                                                      .toLowerCase();
                                                  openPixelEditor({
                                                      relPath: `graphics/pokemon/${dir}/icon.png`,
                                                      assetType: "species",
                                                      saveMetadata: {
                                                          speciesKey:
                                                              selectedKey,
                                                          spriteType: "icon",
                                                      },
                                                  });
                                              }
                                            : undefined
                                    }
                                />
                            </div>
                        </div>

                        {/* Two-column layout */}
                        <div className="flex-1 min-h-0 grid grid-cols-[1fr_320px] gap-5 overflow-hidden">
                            {/* Left column */}
                            <div className="flex flex-col gap-5 min-h-0 overflow-hidden">
                                {/* Base stats */}
                                <Section title="Base Stats">
                                    <div className="space-y-2">
                                        <StatBar
                                            label="HP"
                                            value={speciesData.base_hp}
                                            color="bg-green-500"
                                            onChange={(v) =>
                                                update({ base_hp: v })
                                            }
                                        />
                                        <StatBar
                                            label="Attack"
                                            value={speciesData.base_attack}
                                            color="bg-red-500"
                                            onChange={(v) =>
                                                update({ base_attack: v })
                                            }
                                        />
                                        <StatBar
                                            label="Defense"
                                            value={speciesData.base_defense}
                                            color="bg-orange-400"
                                            onChange={(v) =>
                                                update({ base_defense: v })
                                            }
                                        />
                                        <StatBar
                                            label="Sp. Atk"
                                            value={speciesData.base_sp_attack}
                                            color="bg-blue-500"
                                            onChange={(v) =>
                                                update({ base_sp_attack: v })
                                            }
                                        />
                                        <StatBar
                                            label="Sp. Def"
                                            value={speciesData.base_sp_defense}
                                            color="bg-cyan-400"
                                            onChange={(v) =>
                                                update({ base_sp_defense: v })
                                            }
                                        />
                                        <StatBar
                                            label="Speed"
                                            value={speciesData.base_speed}
                                            color="bg-pink-500"
                                            onChange={(v) =>
                                                update({ base_speed: v })
                                            }
                                        />
                                    </div>
                                </Section>

                                {/* Learnset */}
                                <Section
                                    title="Learnset"
                                    className="flex flex-col flex-1 min-h-0"
                                >
                                    <LearnsetTable
                                        moves={speciesData.learnset}
                                        moveOptions={constants?.moves ?? []}
                                        onChange={(learnset) =>
                                            update({ learnset })
                                        }
                                    />
                                </Section>
                            </div>

                            {/* Right column */}
                            <div className="space-y-4 overflow-y-auto">
                                {/* Types */}
                                <Section title="Types">
                                    <div className="grid grid-cols-2 gap-2">
                                        {constants && (
                                            <>
                                                <ConstSelect
                                                    label="Type 1"
                                                    value={speciesData.type1}
                                                    options={constants.types}
                                                    onChange={(v) =>
                                                        update({ type1: v })
                                                    }
                                                />
                                                <ConstSelect
                                                    label="Type 2"
                                                    value={speciesData.type2}
                                                    options={constants.types}
                                                    onChange={(v) =>
                                                        update({ type2: v })
                                                    }
                                                />
                                            </>
                                        )}
                                    </div>
                                </Section>

                                {/* Abilities */}
                                <Section title="Abilities">
                                    <div className="grid grid-cols-2 gap-2">
                                        {constants && (
                                            <>
                                                <ConstSelect
                                                    label="Ability 1"
                                                    value={speciesData.ability1}
                                                    options={
                                                        constants.abilities
                                                    }
                                                    onChange={(v) =>
                                                        update({ ability1: v })
                                                    }
                                                />
                                                <ConstSelect
                                                    label="Ability 2"
                                                    value={speciesData.ability2}
                                                    options={
                                                        constants.abilities
                                                    }
                                                    onChange={(v) =>
                                                        update({ ability2: v })
                                                    }
                                                />
                                            </>
                                        )}
                                    </div>
                                </Section>

                                {/* Breeding */}
                                <Section title="Breeding">
                                    <div className="grid grid-cols-2 gap-2">
                                        {constants && (
                                            <>
                                                <ConstSelect
                                                    label="Egg Group 1"
                                                    value={
                                                        speciesData.egg_group1
                                                    }
                                                    options={
                                                        constants.egg_groups
                                                    }
                                                    onChange={(v) =>
                                                        update({
                                                            egg_group1: v,
                                                        })
                                                    }
                                                />
                                                <ConstSelect
                                                    label="Egg Group 2"
                                                    value={
                                                        speciesData.egg_group2
                                                    }
                                                    options={
                                                        constants.egg_groups
                                                    }
                                                    onChange={(v) =>
                                                        update({
                                                            egg_group2: v,
                                                        })
                                                    }
                                                />
                                                <ConstSelect
                                                    label="Growth Rate"
                                                    value={
                                                        speciesData.growth_rate
                                                    }
                                                    options={
                                                        constants.growth_rates
                                                    }
                                                    onChange={(v) =>
                                                        update({
                                                            growth_rate: v,
                                                        })
                                                    }
                                                />
                                            </>
                                        )}
                                        <NumField
                                            label="Egg Cycles"
                                            value={speciesData.egg_cycles}
                                            onChange={(v) =>
                                                update({ egg_cycles: v })
                                            }
                                        />
                                        <NumField
                                            label="Friendship"
                                            value={speciesData.friendship}
                                            onChange={(v) =>
                                                update({ friendship: v })
                                            }
                                        />
                                    </div>
                                    <div className="mt-2">
                                        <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                                            Gender Ratio (raw)
                                        </label>
                                        <input
                                            className="mt-0.5 block w-full bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500 font-mono"
                                            value={speciesData.gender_ratio}
                                            onChange={(e) =>
                                                update({
                                                    gender_ratio:
                                                        e.target.value,
                                                })
                                            }
                                        />
                                    </div>
                                </Section>

                                {/* Catch / Exp */}
                                <Section title="Encounter">
                                    <div className="grid grid-cols-2 gap-2">
                                        <NumField
                                            label="Catch Rate"
                                            value={speciesData.catch_rate}
                                            onChange={(v) =>
                                                update({ catch_rate: v })
                                            }
                                        />
                                        <NumField
                                            label="Exp. Yield"
                                            value={speciesData.exp_yield}
                                            max={9999}
                                            onChange={(v) =>
                                                update({ exp_yield: v })
                                            }
                                        />
                                    </div>
                                </Section>

                                {/* EV Yields */}
                                <Section title="EV Yields">
                                    <div className="grid grid-cols-3 gap-2">
                                        <NumField
                                            label="HP"
                                            value={speciesData.ev_hp}
                                            max={3}
                                            onChange={(v) =>
                                                update({ ev_hp: v })
                                            }
                                        />
                                        <NumField
                                            label="Attack"
                                            value={speciesData.ev_attack}
                                            max={3}
                                            onChange={(v) =>
                                                update({ ev_attack: v })
                                            }
                                        />
                                        <NumField
                                            label="Defense"
                                            value={speciesData.ev_defense}
                                            max={3}
                                            onChange={(v) =>
                                                update({ ev_defense: v })
                                            }
                                        />
                                        <NumField
                                            label="Sp. Atk"
                                            value={speciesData.ev_sp_attack}
                                            max={3}
                                            onChange={(v) =>
                                                update({ ev_sp_attack: v })
                                            }
                                        />
                                        <NumField
                                            label="Sp. Def"
                                            value={speciesData.ev_sp_defense}
                                            max={3}
                                            onChange={(v) =>
                                                update({ ev_sp_defense: v })
                                            }
                                        />
                                        <NumField
                                            label="Speed"
                                            value={speciesData.ev_speed}
                                            max={3}
                                            onChange={(v) =>
                                                update({ ev_speed: v })
                                            }
                                        />
                                    </div>
                                </Section>

                                {/* Held items */}
                                {constants && (
                                    <Section title="Held Items">
                                        <div className="grid grid-cols-2 gap-2">
                                            <ConstSelect
                                                label="Common"
                                                value={speciesData.item_common}
                                                options={constants.items}
                                                onChange={(v) =>
                                                    update({ item_common: v })
                                                }
                                            />
                                            <ConstSelect
                                                label="Rare"
                                                value={speciesData.item_rare}
                                                options={constants.items}
                                                onChange={(v) =>
                                                    update({ item_rare: v })
                                                }
                                            />
                                        </div>
                                    </Section>
                                )}

                                {/* Evolutions */}
                                <Section title="Evolutions">
                                    <div className="space-y-2">
                                        {speciesData.evolutions.map(
                                            (evo, i) => (
                                                <EvoRow
                                                    key={i}
                                                    evo={evo}
                                                    methods={
                                                        constants?.evo_methods
                                                    }
                                                    items={constants?.items}
                                                    speciesList={speciesList}
                                                    onChange={(patch) => {
                                                        const next =
                                                            speciesData.evolutions.map(
                                                                (e, idx) =>
                                                                    idx === i
                                                                        ? {
                                                                              ...e,
                                                                              ...patch,
                                                                          }
                                                                        : e,
                                                            );
                                                        update({
                                                            evolutions: next,
                                                        });
                                                    }}
                                                    onDelete={() => {
                                                        const next =
                                                            speciesData.evolutions.filter(
                                                                (_, idx) =>
                                                                    idx !== i,
                                                            );
                                                        update({
                                                            evolutions: next,
                                                        });
                                                    }}
                                                />
                                            ),
                                        )}
                                        <button
                                            onClick={() =>
                                                update({
                                                    evolutions: [
                                                        ...speciesData.evolutions,
                                                        {
                                                            method:
                                                                constants
                                                                    ?.evo_methods[3] ??
                                                                "EVO_LEVEL",
                                                            param: "1",
                                                            target:
                                                                speciesList[0]
                                                                    ?.key ?? "",
                                                        },
                                                    ],
                                                })
                                            }
                                            className="flex items-center gap-1 text-xs text-violet-400 hover:text-violet-300 mt-1"
                                        >
                                            <Plus className="w-3 h-3" />
                                            Add Evolution
                                        </button>
                                    </div>
                                </Section>
                            </div>
                        </div>
                    </div>
                )}
            </div>
            {/* Hidden file input for sprite replacement */}
            <input
                ref={fileInputRef}
                type="file"
                accept="image/png"
                className="hidden"
                tabIndex={-1}
                aria-hidden
            />
        </div>
    );
}

// ─── Section wrapper ─────────────────────────────────────────────────────────

function Section({
    title,
    children,
    className,
}: {
    title: string;
    children: React.ReactNode;
    className?: string;
}) {
    return (
        <div className={className}>
            <h3 className="text-[10px] font-semibold text-slate-500 uppercase tracking-widest mb-2">
                {title}
            </h3>
            {children}
        </div>
    );
}

// ─── Learnset table ─────────────────────────────────────────────────────────

function LearnsetTable({
    moves,
    moveOptions,
    onChange,
}: {
    moves: LearnsetMove[];
    moveOptions: ConstantEntry[];
    onChange: (moves: LearnsetMove[]) => void;
}) {
    const addRow = () => {
        onChange([
            ...moves,
            { level: 1, move_key: "MOVE_NONE", move_name: "None" },
        ]);
    };

    const updateRow = (i: number, patch: Partial<LearnsetMove>) => {
        const updated = moves.map((m, idx) => {
            if (idx !== i) return m;
            const merged = { ...m, ...patch };
            if (patch.move_key) {
                const opt = moveOptions.find((o) => o.key === patch.move_key);
                merged.move_name = opt ? opt.name : patch.move_key;
            }
            return merged;
        });
        onChange(updated);
    };

    const removeRow = (i: number) => {
        onChange(moves.filter((_, idx) => idx !== i));
    };

    return (
        <div className="flex flex-col flex-1 min-h-0 gap-1">
            <div className="grid grid-cols-[48px_1fr_28px] gap-1 text-[10px] text-slate-600 uppercase tracking-wide px-1 shrink-0">
                <span>Lv</span>
                <span>Move</span>
                <span />
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto space-y-0.5">
                {moves.map((m, i) => (
                    <div
                        key={i}
                        className="grid grid-cols-[48px_1fr_28px] gap-1 items-center"
                    >
                        <input
                            type="number"
                            min={1}
                            max={100}
                            value={m.level}
                            onChange={(e) =>
                                updateRow(i, { level: Number(e.target.value) })
                            }
                            className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-violet-500 w-full font-mono"
                        />
                        <select
                            className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-violet-500 w-full"
                            value={m.move_key}
                            onChange={(e) =>
                                updateRow(i, { move_key: e.target.value })
                            }
                        >
                            {moveOptions.map((o) => (
                                <option key={o.key} value={o.key}>
                                    {o.name}
                                </option>
                            ))}
                            {!moveOptions.find((o) => o.key === m.move_key) && (
                                <option value={m.move_key}>{m.move_key}</option>
                            )}
                        </select>
                        <button
                            onClick={() => removeRow(i)}
                            className="flex items-center justify-center text-slate-600 hover:text-red-400 transition-colors"
                        >
                            <Trash2 className="h-3 w-3" />
                        </button>
                    </div>
                ))}
                <Button
                    size="sm"
                    variant="ghost"
                    className="mt-1 h-6 text-xs text-slate-500"
                    onClick={addRow}
                >
                    <Plus className="h-3 w-3 mr-1" /> Add move
                </Button>
            </div>
        </div>
    );
}
