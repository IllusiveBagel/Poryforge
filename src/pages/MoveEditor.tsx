/**
 * MoveEditor — Phase 5 Move editor.
 *
 * Layout:
 *   ┌──────────────┬──────────────────────────────────────────────────────┐
 *   │  Move list   │  Move details: power, accuracy, PP, type, effect,    │
 *   │  (256px)     │  priority, flags — plus Save button                  │
 *   └──────────────┴──────────────────────────────────────────────────────┘
 */

import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle, Loader2, Plus, Save, Search, Swords } from "lucide-react";
import { MoveData, MoveEntry } from "../types";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

// ─── Type lookups ─────────────────────────────────────────────────────────────

const TYPE_OPTIONS = [
    "TYPE_NORMAL",
    "TYPE_FIGHTING",
    "TYPE_FLYING",
    "TYPE_POISON",
    "TYPE_GROUND",
    "TYPE_ROCK",
    "TYPE_BUG",
    "TYPE_GHOST",
    "TYPE_STEEL",
    "TYPE_MYSTERY",
    "TYPE_FIRE",
    "TYPE_WATER",
    "TYPE_GRASS",
    "TYPE_ELECTRIC",
    "TYPE_PSYCHIC",
    "TYPE_ICE",
    "TYPE_DRAGON",
    "TYPE_DARK",
];

const TARGET_OPTIONS = [
    "MOVE_TARGET_SELECTED",
    "MOVE_TARGET_DEPENDS",
    "MOVE_TARGET_USER_OR_SELECTED",
    "MOVE_TARGET_RANDOM",
    "MOVE_TARGET_BOTH",
    "MOVE_TARGET_USER",
    "MOVE_TARGET_FOES_AND_ALLY",
    "MOVE_TARGET_OPPONENTS_FIELD",
    "MOVE_TARGET_USER_AND_ALLIES",
    "MOVE_TARGET_ALL_BATTLERS",
];

const FLAG_OPTIONS = [
    "FLAG_MAKES_CONTACT",
    "FLAG_PROTECT_AFFECTED",
    "FLAG_MAGICCOAT_AFFECTED",
    "FLAG_SNATCH_AFFECTED",
    "FLAG_MIRROR_MOVE_AFFECTED",
    "FLAG_KINGSROCK_AFFECTED",
    "FLAG_HIGH_CRIT_RATIO",
    "FLAG_DOUBLE_HIT",
    "FLAG_RECHARGE_IF_MISS",
    "FLAG_CHARGE",
    "FLAG_RECHARGE",
    "FLAG_BALLISTICS",
];

const TYPE_COLORS: Record<string, string> = {
    TYPE_NORMAL: "bg-slate-500",
    TYPE_FIRE: "bg-orange-500",
    TYPE_WATER: "bg-blue-500",
    TYPE_GRASS: "bg-green-500",
    TYPE_ELECTRIC: "bg-yellow-400",
    TYPE_ICE: "bg-cyan-300",
    TYPE_FIGHTING: "bg-red-700",
    TYPE_POISON: "bg-purple-500",
    TYPE_GROUND: "bg-amber-600",
    TYPE_FLYING: "bg-sky-400",
    TYPE_PSYCHIC: "bg-pink-500",
    TYPE_BUG: "bg-lime-500",
    TYPE_ROCK: "bg-stone-500",
    TYPE_GHOST: "bg-indigo-700",
    TYPE_DRAGON: "bg-violet-700",
    TYPE_DARK: "bg-zinc-700",
    TYPE_STEEL: "bg-slate-400",
    TYPE_MYSTERY: "bg-pink-700",
};

function typeLabel(key: string) {
    return (
        key.replace("TYPE_", "").charAt(0) +
        key.replace("TYPE_", "").slice(1).toLowerCase()
    );
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function MoveEditor({ projectPath }: { projectPath: string }) {
    const [moveList, setMoveList] = useState<MoveEntry[]>([]);
    const [filter, setFilter] = useState("");
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [move, setMove] = useState<MoveData | null>(null);
    const [dirty, setDirty] = useState(false);
    const [listLoading, setListLoading] = useState(true);
    const [detailLoading, setDetailLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // ── New move form ─────────────────────────────────────────────────────────
    const [showNewForm, setShowNewForm] = useState(false);
    const [newKeyInput, setNewKeyInput] = useState("");
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    async function createMove() {
        const key = newKeyInput.trim().toUpperCase().replace(/\s+/g, "_");
        if (!key) return;
        setCreating(true);
        setCreateError(null);
        try {
            const newKey = await invoke<string>("add_move", {
                projectPath,
                keyName: key,
            });
            const updated = await invoke<MoveEntry[]>("read_move_list", {
                projectPath,
            });
            setMoveList(updated);
            setSelectedKey(newKey);
            setShowNewForm(false);
            setNewKeyInput("");
        } catch (e) {
            setCreateError(String(e));
        } finally {
            setCreating(false);
        }
    }

    // Load list
    useEffect(() => {
        setListLoading(true);
        invoke<MoveEntry[]>("read_move_list", { projectPath })
            .then(setMoveList)
            .catch((e) => setError(String(e)))
            .finally(() => setListLoading(false));
    }, [projectPath]);

    // Load detail
    const loadMove = useCallback(
        (key: string) => {
            setDetailLoading(true);
            setError(null);
            invoke<MoveData>("read_move", { projectPath, key })
                .then((m) => {
                    setMove(m);
                    setDirty(false);
                })
                .catch((e) => setError(String(e)))
                .finally(() => setDetailLoading(false));
        },
        [projectPath],
    );

    useEffect(() => {
        if (selectedKey) loadMove(selectedKey);
    }, [selectedKey, loadMove]);

    const save = useCallback(async () => {
        if (!move) return;
        setSaving(true);
        setError(null);
        try {
            await invoke("write_move", {
                projectPath,
                key: move.key,
                data: move,
            });
            setDirty(false);
        } catch (e) {
            setError(String(e));
        } finally {
            setSaving(false);
        }
    }, [move, projectPath]);

    function patch<K extends keyof MoveData>(key: K, val: MoveData[K]) {
        setMove((prev) => (prev ? { ...prev, [key]: val } : prev));
        setDirty(true);
    }

    function toggleFlag(flag: string) {
        if (!move) return;
        const has = move.flags.includes(flag);
        patch(
            "flags",
            has ? move.flags.filter((f) => f !== flag) : [...move.flags, flag],
        );
    }

    const filtered = filter.trim()
        ? moveList.filter(
              (m) =>
                  m.name.toLowerCase().includes(filter.toLowerCase()) ||
                  m.key.toLowerCase().includes(filter.toLowerCase()),
          )
        : moveList;

    return (
        <div className="flex flex-1 overflow-hidden">
            {/* ── Move list ─────────────────────────────────────── */}
            <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col overflow-hidden">
                <div className="p-2 border-b border-slate-800">
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                            <Input
                                className="pl-7 h-7 text-xs bg-slate-900 border-slate-700"
                                placeholder="Search moves…"
                                value={filter}
                                onChange={(e) => setFilter(e.target.value)}
                            />
                        </div>
                        <button
                            onClick={() => {
                                setShowNewForm((v) => !v);
                                setCreateError(null);
                                setNewKeyInput("");
                            }}
                            title="Add new move"
                            className={`shrink-0 w-7 h-7 flex items-center justify-center rounded border transition-colors ${
                                showNewForm
                                    ? "bg-violet-600/20 border-violet-500 text-violet-300"
                                    : "border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500"
                            }`}
                        >
                            <Plus className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    {showNewForm && (
                        <div className="mt-2 space-y-1.5">
                            <div>
                                <label className="text-[10px] text-slate-500 uppercase tracking-wide block mb-0.5">
                                    Move Key (after MOVE_)
                                </label>
                                <input
                                    type="text"
                                    autoFocus
                                    placeholder="e.g. HYPER_FANG"
                                    value={newKeyInput}
                                    onChange={(e) =>
                                        setNewKeyInput(
                                            e.target.value
                                                .toUpperCase()
                                                .replace(/[^A-Z0-9_]/g, ""),
                                        )
                                    }
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") createMove();
                                        if (e.key === "Escape") {
                                            setShowNewForm(false);
                                            setNewKeyInput("");
                                        }
                                    }}
                                    className="w-full bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono focus:outline-none focus:ring-1 focus:ring-violet-500 placeholder:text-slate-600"
                                />
                                {newKeyInput && (
                                    <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                        MOVE_{newKeyInput}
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
                                    onClick={createMove}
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
                {listLoading ? (
                    <div className="flex items-center justify-center flex-1">
                        <Loader2 className="h-5 w-5 animate-spin text-violet-400" />
                    </div>
                ) : (
                    <div className="flex-1 overflow-y-auto">
                        {filtered.map((m) => (
                            <button
                                key={m.key}
                                onClick={() => setSelectedKey(m.key)}
                                className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                                    selectedKey === m.key
                                        ? "bg-violet-600 text-white"
                                        : "text-slate-300 hover:bg-slate-800"
                                }`}
                            >
                                <span className="font-medium">{m.name}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Detail pane ───────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto p-6">
                {!selectedKey && (
                    <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-600">
                        <Swords className="h-12 w-12" />
                        <p className="text-sm">Select a move to edit</p>
                    </div>
                )}

                {selectedKey && detailLoading && (
                    <div className="flex items-center justify-center h-32">
                        <Loader2 className="h-6 w-6 animate-spin text-violet-400" />
                    </div>
                )}

                {error && (
                    <div className="mb-4 flex items-center gap-2 rounded-md border border-red-800 bg-red-900/30 px-3 py-2 text-xs text-red-300">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        {error}
                    </div>
                )}

                {move && !detailLoading && (
                    <div className="max-w-2xl space-y-6">
                        {/* Header */}
                        <div className="flex items-center gap-3">
                            <span
                                className={`px-3 py-1 rounded-full text-xs font-bold text-white ${
                                    TYPE_COLORS[move.move_type] ??
                                    "bg-slate-600"
                                }`}
                            >
                                {typeLabel(move.move_type)}
                            </span>
                            <h2 className="text-xl font-bold text-slate-100">
                                {move.name ||
                                    move.key
                                        .replace("MOVE_", "")
                                        .replace(/_/g, " ")}
                            </h2>
                            {dirty && (
                                <Button
                                    size="sm"
                                    onClick={save}
                                    disabled={saving}
                                    className="ml-auto"
                                >
                                    {saving ? (
                                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                        <Save className="mr-1.5 h-3.5 w-3.5" />
                                    )}
                                    Save
                                </Button>
                            )}
                        </div>

                        {/* Stats row */}
                        <div className="grid grid-cols-3 gap-4">
                            <NumField
                                label="Power"
                                value={move.power}
                                min={0}
                                max={250}
                                onChange={(v) =>
                                    patch("power", v as MoveData["power"])
                                }
                            />
                            <NumField
                                label="Accuracy"
                                value={move.accuracy}
                                min={0}
                                max={100}
                                onChange={(v) =>
                                    patch("accuracy", v as MoveData["accuracy"])
                                }
                            />
                            <NumField
                                label="PP"
                                value={move.pp}
                                min={1}
                                max={40}
                                onChange={(v) =>
                                    patch("pp", v as MoveData["pp"])
                                }
                            />
                            <NumField
                                label="Effect Chance %"
                                value={move.secondary_effect_chance}
                                min={0}
                                max={100}
                                onChange={(v) =>
                                    patch(
                                        "secondary_effect_chance",
                                        v as MoveData["secondary_effect_chance"],
                                    )
                                }
                            />
                            <NumField
                                label="Priority"
                                value={move.priority}
                                min={-7}
                                max={5}
                                onChange={(v) =>
                                    patch("priority", v as MoveData["priority"])
                                }
                            />
                        </div>

                        {/* Type */}
                        <FieldRow label="Type">
                            <select
                                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                                value={move.move_type}
                                onChange={(e) =>
                                    patch("move_type", e.target.value)
                                }
                            >
                                {TYPE_OPTIONS.map((t) => (
                                    <option key={t} value={t}>
                                        {typeLabel(t)}
                                    </option>
                                ))}
                            </select>
                        </FieldRow>

                        {/* Effect */}
                        <FieldRow label="Effect">
                            <Input
                                className="bg-slate-800 border-slate-700 text-slate-200 text-xs h-7 font-mono"
                                value={move.effect}
                                onChange={(e) =>
                                    patch("effect", e.target.value)
                                }
                            />
                        </FieldRow>

                        {/* Target */}
                        <FieldRow label="Target">
                            <select
                                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                                value={move.target}
                                onChange={(e) =>
                                    patch("target", e.target.value)
                                }
                            >
                                {TARGET_OPTIONS.map((t) => (
                                    <option key={t} value={t}>
                                        {t
                                            .replace("MOVE_TARGET_", "")
                                            .replace(/_/g, " ")}
                                    </option>
                                ))}
                            </select>
                        </FieldRow>

                        {/* Flags */}
                        <div>
                            <label className="block text-[10px] text-slate-500 uppercase tracking-wide mb-1.5">
                                Flags
                            </label>
                            <div className="flex flex-wrap gap-2">
                                {FLAG_OPTIONS.map((flag) => {
                                    const active = move.flags.includes(flag);
                                    return (
                                        <button
                                            key={flag}
                                            onClick={() => toggleFlag(flag)}
                                            className={`text-xs px-2 py-0.5 rounded-full border transition-colors ${
                                                active
                                                    ? "bg-violet-600 border-violet-500 text-white"
                                                    : "bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-500"
                                            }`}
                                        >
                                            {flag
                                                .replace("FLAG_", "")
                                                .replace(/_/g, " ")}
                                        </button>
                                    );
                                })}
                            </div>
                            {/* Custom flags not in the preset list */}
                            {move.flags
                                .filter((f) => !FLAG_OPTIONS.includes(f))
                                .map((f) => (
                                    <button
                                        key={f}
                                        onClick={() => toggleFlag(f)}
                                        className="mt-1 text-xs px-2 py-0.5 rounded-full border bg-violet-600 border-violet-500 text-white"
                                    >
                                        {f
                                            .replace("FLAG_", "")
                                            .replace(/_/g, " ")}
                                    </button>
                                ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

// ─── Tiny helpers ─────────────────────────────────────────────────────────────

function NumField({
    label,
    value,
    min,
    max,
    onChange,
}: {
    label: string;
    value: number;
    min: number;
    max: number;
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
                onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    if (!isNaN(n)) onChange(Math.min(max, Math.max(min, n)));
                }}
                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono w-full focus:outline-none focus:ring-1 focus:ring-violet-500"
            />
        </div>
    );
}

function FieldRow({
    label,
    children,
}: {
    label: string;
    children: React.ReactNode;
}) {
    return (
        <div className="flex flex-col gap-0.5">
            <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                {label}
            </label>
            {children}
        </div>
    );
}
