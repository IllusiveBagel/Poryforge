/**
 * ItemEditor — Phase 5 Item editor.
 *
 * Layout:
 *   ┌──────────────┬──────────────────────────────────────────────────────┐
 *   │  Item list   │  Item details: price, pocket, hold effect, desc …    │
 *   │  (256px)     │  Save button                                         │
 *   └──────────────┴──────────────────────────────────────────────────────┘
 */

import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    AlertCircle,
    Loader2,
    Plus,
    Save,
    Search,
    Package,
} from "lucide-react";
import { ItemEntry } from "../types";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

// ─── Pocket / Hold Effect constants ──────────────────────────────────────────

const POCKET_OPTIONS = [
    "POCKET_NONE",
    "POCKET_ITEMS",
    "POCKET_POKE_BALLS",
    "POCKET_TM_HM",
    "POCKET_BERRIES",
    "POCKET_KEY_ITEMS",
];

const HOLD_EFFECT_OPTIONS = [
    "HOLD_EFFECT_NONE",
    "HOLD_EFFECT_RESTORE_HP",
    "HOLD_EFFECT_CURE_PAR",
    "HOLD_EFFECT_CURE_SLP",
    "HOLD_EFFECT_CURE_PSN",
    "HOLD_EFFECT_CURE_BRN",
    "HOLD_EFFECT_CURE_FRZ",
    "HOLD_EFFECT_CURE_STATUS",
    "HOLD_EFFECT_CONFUSE",
    "HOLD_EFFECT_ATTACK_UP",
    "HOLD_EFFECT_DEFENSE_UP",
    "HOLD_EFFECT_SPEED_UP",
    "HOLD_EFFECT_SP_ATTACK_UP",
    "HOLD_EFFECT_SP_DEFENSE_UP",
    "HOLD_EFFECT_ACCURACY_UP",
    "HOLD_EFFECT_CRITICAL_UP",
    "HOLD_EFFECT_RANDOM_STAT_UP",
    "HOLD_EFFECT_FLINCH",
    "HOLD_EFFECT_PREVENT_ESCAPE",
    "HOLD_EFFECT_RESTORE_STATS",
    "HOLD_EFFECT_POWER_HERB",
    "HOLD_EFFECT_TOXIC_ORB",
    "HOLD_EFFECT_FLAME_ORB",
    "HOLD_EFFECT_WHITE_HERB",
    "HOLD_EFFECT_CHOICE_BAND",
    "HOLD_EFFECT_CHOICE_SCARF",
    "HOLD_EFFECT_CHOICE_SPECS",
    "HOLD_EFFECT_LEFTOVERS",
    "HOLD_EFFECT_SHELL_BELL",
];

function pocketLabel(p: string) {
    return p.replace("POCKET_", "").replace(/_/g, " ");
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function ItemEditor({ projectPath }: { projectPath: string }) {
    const [itemList, setItemList] = useState<ItemEntry[]>([]);
    const [filter, setFilter] = useState("");
    const [selected, setSelected] = useState<ItemEntry | null>(null);
    const [dirty, setDirty] = useState(false);
    const [listLoading, setListLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // ── New item form ─────────────────────────────────────────────────────────
    const [showNewForm, setShowNewForm] = useState(false);
    const [newKeyInput, setNewKeyInput] = useState("");
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    async function createItem() {
        const key = newKeyInput.trim().toUpperCase().replace(/\s+/g, "_");
        if (!key) return;
        setCreating(true);
        setCreateError(null);
        try {
            await invoke<string>("add_item", { projectPath, keyName: key });
            const updated = await invoke<ItemEntry[]>("read_item_list", {
                projectPath,
            });
            setItemList(updated);
            const newItem =
                updated.find((i) => i.item_id === `ITEM_${key}`) ?? null;
            if (newItem) select(newItem);
            setShowNewForm(false);
            setNewKeyInput("");
        } catch (e) {
            setCreateError(String(e));
        } finally {
            setCreating(false);
        }
    }

    // Load full list (items.json is flat, so no separate "read_item" call needed)
    useEffect(() => {
        setListLoading(true);
        invoke<ItemEntry[]>("read_item_list", { projectPath })
            .then(setItemList)
            .catch((e) => setError(String(e)))
            .finally(() => setListLoading(false));
    }, [projectPath]);

    const select = useCallback((item: ItemEntry) => {
        setSelected({ ...item });
        setDirty(false);
    }, []);

    const save = useCallback(async () => {
        if (!selected) return;
        setSaving(true);
        setError(null);
        try {
            await invoke("write_item", { projectPath, data: selected });
            // Update list in-place
            setItemList((prev) =>
                prev.map((i) =>
                    i.item_id === selected.item_id ? { ...selected } : i,
                ),
            );
            setDirty(false);
        } catch (e) {
            setError(String(e));
        } finally {
            setSaving(false);
        }
    }, [selected, projectPath]);

    function patch<K extends keyof ItemEntry>(key: K, val: ItemEntry[K]) {
        setSelected((prev) => (prev ? { ...prev, [key]: val } : prev));
        setDirty(true);
    }

    const filtered = filter.trim()
        ? itemList.filter(
              (i) =>
                  i.name.toLowerCase().includes(filter.toLowerCase()) ||
                  i.item_id.toLowerCase().includes(filter.toLowerCase()),
          )
        : itemList;

    return (
        <div className="flex flex-1 overflow-hidden">
            {/* ── Item list ─────────────────────────────────────── */}
            <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col overflow-hidden">
                <div className="p-2 border-b border-slate-800">
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                            <Input
                                className="pl-7 h-7 text-xs bg-slate-900 border-slate-700"
                                placeholder="Search items…"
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
                            title="Add new item"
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
                                    Item Key (after ITEM_)
                                </label>
                                <input
                                    type="text"
                                    autoFocus
                                    placeholder="e.g. SUPER_ELIXIR"
                                    value={newKeyInput}
                                    onChange={(e) =>
                                        setNewKeyInput(
                                            e.target.value
                                                .toUpperCase()
                                                .replace(/[^A-Z0-9_]/g, ""),
                                        )
                                    }
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") createItem();
                                        if (e.key === "Escape") {
                                            setShowNewForm(false);
                                            setNewKeyInput("");
                                        }
                                    }}
                                    className="w-full bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono focus:outline-none focus:ring-1 focus:ring-violet-500 placeholder:text-slate-600"
                                />
                                {newKeyInput && (
                                    <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                        ITEM_{newKeyInput}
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
                                    onClick={createItem}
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
                        {filtered.map((item) => (
                            <button
                                key={item.item_id}
                                onClick={() => select(item)}
                                className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                                    selected?.item_id === item.item_id
                                        ? "bg-violet-600 text-white"
                                        : "text-slate-300 hover:bg-slate-800"
                                }`}
                            >
                                <div className="font-medium truncate">
                                    {item.name}
                                </div>
                                <div
                                    className={`text-[10px] mt-0.5 ${
                                        selected?.item_id === item.item_id
                                            ? "text-violet-200"
                                            : "text-slate-500"
                                    }`}
                                >
                                    {pocketLabel(item.pocket)}
                                </div>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Detail pane ───────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto p-6">
                {!selected && (
                    <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-600">
                        <Package className="h-12 w-12" />
                        <p className="text-sm">Select an item to edit</p>
                    </div>
                )}

                {error && (
                    <div className="mb-4 flex items-center gap-2 rounded-md border border-red-800 bg-red-900/30 px-3 py-2 text-xs text-red-300">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        {error}
                    </div>
                )}

                {selected && (
                    <div className="max-w-xl space-y-5">
                        {/* Header */}
                        <div className="flex items-center gap-3">
                            <h2 className="text-xl font-bold text-slate-100">
                                {selected.name}
                            </h2>
                            <span className="text-xs text-slate-500 font-mono mt-1">
                                {selected.item_id}
                            </span>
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

                        {/* Name */}
                        <LabeledField label="Display Name">
                            <Input
                                className="bg-slate-800 border-slate-700 text-slate-200 text-xs h-7"
                                value={selected.name}
                                onChange={(e) => patch("name", e.target.value)}
                            />
                        </LabeledField>

                        {/* Description */}
                        <LabeledField label="Description">
                            <textarea
                                rows={3}
                                className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1.5 resize-none focus:outline-none focus:ring-1 focus:ring-violet-500"
                                value={selected.description}
                                onChange={(e) =>
                                    patch("description", e.target.value)
                                }
                            />
                        </LabeledField>

                        {/* Price */}
                        <LabeledField label="Price (₽)">
                            <input
                                type="number"
                                min={0}
                                max={999999}
                                value={selected.price}
                                onChange={(e) =>
                                    patch(
                                        "price",
                                        parseInt(e.target.value, 10) || 0,
                                    )
                                }
                                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono w-32 focus:outline-none focus:ring-1 focus:ring-violet-500"
                            />
                        </LabeledField>

                        {/* Pocket */}
                        <LabeledField label="Pocket">
                            <select
                                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                                value={selected.pocket}
                                onChange={(e) =>
                                    patch("pocket", e.target.value)
                                }
                            >
                                {POCKET_OPTIONS.map((p) => (
                                    <option key={p} value={p}>
                                        {pocketLabel(p)}
                                    </option>
                                ))}
                            </select>
                        </LabeledField>

                        {/* Hold effect */}
                        <div className="flex gap-4 items-end">
                            <LabeledField
                                label="Hold Effect"
                                className="flex-1"
                            >
                                <select
                                    className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                                    value={selected.hold_effect}
                                    onChange={(e) =>
                                        patch("hold_effect", e.target.value)
                                    }
                                >
                                    {HOLD_EFFECT_OPTIONS.map((h) => (
                                        <option key={h} value={h}>
                                            {h
                                                .replace("HOLD_EFFECT_", "")
                                                .replace(/_/g, " ")}
                                        </option>
                                    ))}
                                    {/* Show current even if not in list */}
                                    {!HOLD_EFFECT_OPTIONS.includes(
                                        selected.hold_effect,
                                    ) && (
                                        <option value={selected.hold_effect}>
                                            {selected.hold_effect}
                                        </option>
                                    )}
                                </select>
                            </LabeledField>
                            <LabeledField label="Param">
                                <input
                                    type="number"
                                    min={0}
                                    max={255}
                                    value={selected.hold_effect_param}
                                    onChange={(e) =>
                                        patch(
                                            "hold_effect_param",
                                            parseInt(e.target.value, 10) || 0,
                                        )
                                    }
                                    className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono w-20 focus:outline-none focus:ring-1 focus:ring-violet-500"
                                />
                            </LabeledField>
                        </div>

                        {/* Battle usage */}
                        <LabeledField label="Battle Usage">
                            <input
                                type="number"
                                min={0}
                                max={255}
                                value={selected.battle_usage}
                                onChange={(e) =>
                                    patch(
                                        "battle_usage",
                                        parseInt(e.target.value, 10) || 0,
                                    )
                                }
                                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono w-20 focus:outline-none focus:ring-1 focus:ring-violet-500"
                            />
                        </LabeledField>

                        {/* Importance */}
                        <LabeledField label="Importance (1 = key item)">
                            <input
                                type="number"
                                min={0}
                                max={1}
                                value={selected.importance}
                                onChange={(e) =>
                                    patch(
                                        "importance",
                                        parseInt(e.target.value, 10) || 0,
                                    )
                                }
                                className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono w-20 focus:outline-none focus:ring-1 focus:ring-violet-500"
                            />
                        </LabeledField>
                    </div>
                )}
            </div>
        </div>
    );
}

// ─── Helper ───────────────────────────────────────────────────────────────────

function LabeledField({
    label,
    children,
    className,
}: {
    label: string;
    children: React.ReactNode;
    className?: string;
}) {
    return (
        <div className={`flex flex-col gap-0.5 ${className ?? ""}`}>
            <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                {label}
            </label>
            {children}
        </div>
    );
}
