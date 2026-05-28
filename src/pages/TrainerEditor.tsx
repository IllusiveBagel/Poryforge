/**
 * TrainerEditor — Phase 5 Trainer editor.
 *
 * Layout:
 *   ┌──────────────┬────────────────────────────────────────────────────────┐
 *   │ Trainer list │  Trainer info (name, class, AI, double)                │
 *   │  (256px)     │  Party table: species, level, IV, held item, 4 moves   │
 *   └──────────────┴────────────────────────────────────────────────────────┘
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    AlertCircle,
    Loader2,
    Plus,
    Save,
    Search,
    Users,
    Trash2,
} from "lucide-react";
import { TrainerData, TrainerEntry, TrainerMon } from "../types";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

// ─── AI flag presets ──────────────────────────────────────────────────────────

const AI_FLAGS = [
    "AI_SCRIPT_CHECK_BAD_MOVE",
    "AI_SCRIPT_TRY_TO_FAINT",
    "AI_SCRIPT_CHECK_VIABILITY",
    "AI_SCRIPT_SETUP_FIRST_TURN",
    "AI_SCRIPT_RISKY",
    "AI_SCRIPT_PREFER_STRONGEST_MOVE",
    "AI_SCRIPT_PREFER_BATON_PASS",
    "AI_SCRIPT_DOUBLE_BATTLE",
];

const PARTY_TYPES = [
    { value: "NO_ITEM_DEFAULT_MOVES", label: "No Item, Default Moves" },
    { value: "NO_ITEM_CUSTOM_MOVES", label: "No Item, Custom Moves" },
    { value: "ITEM_DEFAULT_MOVES", label: "Item, Default Moves" },
    { value: "ITEM_CUSTOM_MOVES", label: "Item, Custom Moves" },
];

const MOVE_NONE = "MOVE_NONE";
const ITEM_NONE = "ITEM_NONE";

/** Convert TRAINER_PIC_LEADER_BROCK → graphics/trainers/front_pics/leader_brock_front_pic.png */
function trainerPicToPath(picConst: string): string {
    const name = picConst.replace(/^TRAINER_PIC_/, "").toLowerCase();
    return `graphics/trainers/front_pics/${name}_front_pic.png`;
}

/** Convert TRAINER_PIC_LEADER_BROCK → graphics/trainers/back_pics/leader_brock_back_pic.png */
function trainerPicToBackPath(picConst: string): string {
    const name = picConst.replace(/^TRAINER_PIC_/, "").toLowerCase();
    return `graphics/trainers/back_pics/${name}_back_pic.png`;
}

function hasCustomMoves(partyType: string) {
    return (
        partyType === "NO_ITEM_CUSTOM_MOVES" ||
        partyType === "ITEM_CUSTOM_MOVES"
    );
}

function hasItems(partyType: string) {
    return (
        partyType === "ITEM_DEFAULT_MOVES" || partyType === "ITEM_CUSTOM_MOVES"
    );
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function TrainerEditor({
    projectPath,
}: {
    projectPath: string;
}) {
    const [trainerList, setTrainerList] = useState<TrainerEntry[]>([]);
    const [filter, setFilter] = useState("");
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [trainer, setTrainer] = useState<TrainerData | null>(null);
    const [dirty, setDirty] = useState(false);
    const [listLoading, setListLoading] = useState(true);
    const [detailLoading, setDetailLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // ── Trainer sprites ─────────────────────────────────────────────────────────
    const [spriteB64, setSpriteB64] = useState<string | null>(null);
    const [backSpriteB64, setBackSpriteB64] = useState<string | null>(null);
    const spriteAbortRef = useRef<AbortController | null>(null);
    const backSpriteAbortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        if (!trainer?.trainer_pic) {
            setSpriteB64(null);
            return;
        }
        spriteAbortRef.current?.abort();
        const ctrl = new AbortController();
        spriteAbortRef.current = ctrl;
        const relPath = trainerPicToPath(trainer.trainer_pic);
        invoke<string>("read_sprite_png", { projectPath, relPath })
            .then((b64) => {
                if (!ctrl.signal.aborted) setSpriteB64(b64);
            })
            .catch(() => {
                if (!ctrl.signal.aborted) setSpriteB64(null);
            });
        return () => ctrl.abort();
    }, [trainer?.trainer_pic, projectPath]);

    useEffect(() => {
        if (!trainer?.trainer_pic) {
            setBackSpriteB64(null);
            return;
        }
        backSpriteAbortRef.current?.abort();
        const ctrl = new AbortController();
        backSpriteAbortRef.current = ctrl;
        const relPath = trainerPicToBackPath(trainer.trainer_pic);
        invoke<string>("read_sprite_png", { projectPath, relPath })
            .then((b64) => {
                if (!ctrl.signal.aborted) setBackSpriteB64(b64);
            })
            .catch(() => {
                if (!ctrl.signal.aborted) setBackSpriteB64(null);
            });
        return () => ctrl.abort();
    }, [trainer?.trainer_pic, projectPath]);

    // ── Sprite replacement file input ────────────────────────────────────────
    const fileInputRef = useRef<HTMLInputElement>(null);
    const pendingSpriteTypeRef = useRef<string>("");
    const trainerPicRef = useRef<string>("");
    const projectPathRef = useRef(projectPath);
    projectPathRef.current = projectPath;
    trainerPicRef.current = trainer?.trainer_pic ?? "";

    useEffect(() => {
        const el = fileInputRef.current;
        if (!el) return;
        const handler = () => {
            const file = el.files?.[0];
            if (!file || !trainerPicRef.current) return;
            const reader = new FileReader();
            reader.onload = async () => {
                const b64 = (reader.result as string).split(",")[1];
                const type = pendingSpriteTypeRef.current;
                try {
                    await invoke("write_trainer_sprite", {
                        projectPath: projectPathRef.current,
                        trainerPic: trainerPicRef.current,
                        spriteType: type,
                        pngB64: b64,
                    });
                    if (type === "front") setSpriteB64(b64);
                    else if (type === "back") setBackSpriteB64(b64);
                } catch (err) {
                    setError(String(err));
                }
                el.value = "";
            };
            reader.readAsDataURL(file);
        };
        el.addEventListener("change", handler);
        return () => el.removeEventListener("change", handler);
    }, []);

    // ── New trainer form ──────────────────────────────────────────────────────
    const [showNewForm, setShowNewForm] = useState(false);
    const [newKeyInput, setNewKeyInput] = useState("");
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState<string | null>(null);

    async function createTrainer() {
        const key = newKeyInput.trim().toUpperCase().replace(/\s+/g, "_");
        if (!key) return;
        setCreating(true);
        setCreateError(null);
        try {
            await invoke<string>("add_trainer", { projectPath, keyName: key });
            const updated = await invoke<TrainerEntry[]>("read_trainer_list", {
                projectPath,
            });
            setTrainerList(updated);
            setSelectedKey(`TRAINER_${key}`);
            setShowNewForm(false);
            setNewKeyInput("");
        } catch (e) {
            setCreateError(String(e));
        } finally {
            setCreating(false);
        }
    }

    // Load trainer list
    useEffect(() => {
        setListLoading(true);
        invoke<TrainerEntry[]>("read_trainer_list", { projectPath })
            .then(setTrainerList)
            .catch((e) => setError(String(e)))
            .finally(() => setListLoading(false));
    }, [projectPath]);

    // Load trainer detail
    const loadTrainer = useCallback(
        (key: string) => {
            setDetailLoading(true);
            setError(null);
            invoke<TrainerData>("read_trainer", { projectPath, key })
                .then((t) => {
                    setTrainer(t);
                    setDirty(false);
                })
                .catch((e) => setError(String(e)))
                .finally(() => setDetailLoading(false));
        },
        [projectPath],
    );

    useEffect(() => {
        if (selectedKey) loadTrainer(selectedKey);
    }, [selectedKey, loadTrainer]);

    const save = useCallback(async () => {
        if (!trainer) return;
        setSaving(true);
        setError(null);
        try {
            await invoke("write_trainer", {
                projectPath,
                key: trainer.key,
                data: trainer,
            });
            setDirty(false);
        } catch (e) {
            setError(String(e));
        } finally {
            setSaving(false);
        }
    }, [trainer, projectPath]);

    function patchTrainer<K extends keyof TrainerData>(
        key: K,
        val: TrainerData[K],
    ) {
        setTrainer((prev) => (prev ? { ...prev, [key]: val } : prev));
        setDirty(true);
    }

    function toggleAI(flag: string) {
        if (!trainer) return;
        const has = trainer.ai_flags.includes(flag);
        patchTrainer(
            "ai_flags",
            has
                ? trainer.ai_flags.filter((f) => f !== flag)
                : [...trainer.ai_flags, flag],
        );
    }

    function patchMon(idx: number, field: keyof TrainerMon, value: unknown) {
        if (!trainer) return;
        const party = trainer.party.map((mon, i) =>
            i === idx ? { ...mon, [field]: value } : mon,
        );
        patchTrainer("party", party);
    }

    function patchMove(monIdx: number, moveIdx: number, value: string) {
        if (!trainer) return;
        const party = trainer.party.map((mon, i) => {
            if (i !== monIdx) return mon;
            const moves: [string, string, string, string] = mon.moves
                ? [...mon.moves]
                : [MOVE_NONE, MOVE_NONE, MOVE_NONE, MOVE_NONE];
            moves[moveIdx] = value;
            return { ...mon, moves };
        });
        patchTrainer("party", party);
    }

    function addMon() {
        if (!trainer) return;
        const newMon: TrainerMon = {
            species: "SPECIES_NONE",
            level: 1,
            iv: 0,
            held_item: hasItems(trainer.party_type) ? ITEM_NONE : null,
            moves: hasCustomMoves(trainer.party_type)
                ? [MOVE_NONE, MOVE_NONE, MOVE_NONE, MOVE_NONE]
                : null,
        };
        patchTrainer("party", [...trainer.party, newMon]);
    }

    function removeMon(idx: number) {
        if (!trainer) return;
        patchTrainer(
            "party",
            trainer.party.filter((_, i) => i !== idx),
        );
    }

    // When party_type changes, normalize party to have/remove moves/items
    function changePartyType(newType: string) {
        if (!trainer) return;
        const needsMoves = hasCustomMoves(newType);
        const needsItem = hasItems(newType);
        const party = trainer.party.map((mon) => ({
            ...mon,
            moves: needsMoves
                ? (mon.moves ?? [MOVE_NONE, MOVE_NONE, MOVE_NONE, MOVE_NONE])
                : null,
            held_item: needsItem ? (mon.held_item ?? ITEM_NONE) : null,
        }));
        setTrainer((prev) =>
            prev ? { ...prev, party_type: newType, party } : prev,
        );
        setDirty(true);
    }

    const filtered = filter.trim()
        ? trainerList.filter(
              (t) =>
                  t.name.toLowerCase().includes(filter.toLowerCase()) ||
                  t.key.toLowerCase().includes(filter.toLowerCase()),
          )
        : trainerList;

    return (
        <div className="flex flex-1 overflow-hidden">
            {/* ── Trainer list ──────────────────────────────────── */}
            <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col overflow-hidden">
                <div className="p-2 border-b border-slate-800">
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500" />
                            <Input
                                className="pl-7 h-7 text-xs bg-slate-900 border-slate-700"
                                placeholder="Search trainers…"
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
                            title="Add new trainer"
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
                                    Trainer Key (after TRAINER_)
                                </label>
                                <input
                                    type="text"
                                    autoFocus
                                    placeholder="e.g. BUG_CATCHER_RICK"
                                    value={newKeyInput}
                                    onChange={(e) =>
                                        setNewKeyInput(
                                            e.target.value
                                                .toUpperCase()
                                                .replace(/[^A-Z0-9_]/g, ""),
                                        )
                                    }
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") createTrainer();
                                        if (e.key === "Escape") {
                                            setShowNewForm(false);
                                            setNewKeyInput("");
                                        }
                                    }}
                                    className="w-full bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 font-mono focus:outline-none focus:ring-1 focus:ring-violet-500 placeholder:text-slate-600"
                                />
                                {newKeyInput && (
                                    <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                                        TRAINER_{newKeyInput}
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
                                    onClick={createTrainer}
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
                        {filtered.map((t) => (
                            <button
                                key={t.key}
                                onClick={() => setSelectedKey(t.key)}
                                className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                                    selectedKey === t.key
                                        ? "bg-violet-600 text-white"
                                        : "text-slate-300 hover:bg-slate-800"
                                }`}
                            >
                                <div className="font-medium truncate">
                                    {t.name ||
                                        t.key
                                            .replace("TRAINER_", "")
                                            .replace(/_/g, " ")}
                                </div>
                                <div
                                    className={`text-[10px] mt-0.5 font-mono truncate ${
                                        selectedKey === t.key
                                            ? "text-violet-200"
                                            : "text-slate-600"
                                    }`}
                                >
                                    {t.key}
                                </div>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Detail pane ───────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto p-6">
                {!selectedKey && (
                    <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-600">
                        <Users className="h-12 w-12" />
                        <p className="text-sm">Select a trainer to edit</p>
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

                {trainer && !detailLoading && (
                    <div className="max-w-3xl space-y-6">
                        {/* Header */}
                        <div className="flex items-center gap-4">
                            {/* Trainer sprite */}
                            <div
                                className="w-16 h-16 shrink-0 bg-slate-800 rounded border border-slate-700 flex items-center justify-center"
                                style={{ imageRendering: "pixelated" }}
                            >
                                {spriteB64 ? (
                                    <img
                                        src={`data:image/png;base64,${spriteB64}`}
                                        alt="trainer sprite"
                                        style={{
                                            imageRendering: "pixelated",
                                            maxWidth: "56px",
                                            maxHeight: "56px",
                                            objectFit: "contain",
                                        }}
                                    />
                                ) : (
                                    <Users className="w-6 h-6 text-slate-600" />
                                )}
                            </div>

                            <div className="flex-1 flex items-center gap-3">
                                <h2 className="text-xl font-bold text-slate-100">
                                    {trainer.name ||
                                        trainer.key
                                            .replace("TRAINER_", "")
                                            .replace(/_/g, " ")}
                                </h2>
                                <span className="text-xs font-mono text-slate-500">
                                    {trainer.key}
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
                        </div>

                        {/* Trainer info */}
                        <div className="grid grid-cols-2 gap-4">
                            <div className="flex flex-col gap-0.5">
                                <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                                    Trainer Name
                                </label>
                                <Input
                                    className="bg-slate-800 border-slate-700 text-slate-200 text-xs h-7 uppercase"
                                    value={trainer.name}
                                    onChange={(e) =>
                                        patchTrainer(
                                            "name",
                                            e.target.value.toUpperCase(),
                                        )
                                    }
                                />
                            </div>
                            <div className="flex flex-col gap-0.5">
                                <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                                    Trainer Class
                                </label>
                                <Input
                                    className="bg-slate-800 border-slate-700 text-slate-200 text-xs h-7 font-mono"
                                    value={trainer.trainer_class}
                                    onChange={(e) =>
                                        patchTrainer(
                                            "trainer_class",
                                            e.target.value,
                                        )
                                    }
                                />
                            </div>
                        </div>

                        {/* Sprites */}
                        <div>
                            <p className="text-[10px] text-slate-500 uppercase tracking-wide mb-3">
                                Sprites
                            </p>
                            <div className="flex gap-6">
                                <SpriteSlot
                                    label="Front"
                                    b64={spriteB64}
                                    onChangeClick={() => {
                                        pendingSpriteTypeRef.current = "front";
                                        fileInputRef.current?.click();
                                    }}
                                />
                                <SpriteSlot
                                    label="Back"
                                    b64={backSpriteB64}
                                    onChangeClick={() => {
                                        pendingSpriteTypeRef.current = "back";
                                        fileInputRef.current?.click();
                                    }}
                                />
                            </div>
                        </div>

                        {/* Double battle + party type */}
                        <div className="flex gap-6 items-center">
                            <label className="flex items-center gap-2 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={trainer.double_battle}
                                    onChange={(e) =>
                                        patchTrainer(
                                            "double_battle",
                                            e.target.checked,
                                        )
                                    }
                                    className="accent-violet-500"
                                />
                                <span className="text-xs text-slate-300">
                                    Double Battle
                                </span>
                            </label>
                            <div className="flex flex-col gap-0.5">
                                <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                                    Party Type
                                </label>
                                <select
                                    className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                                    value={trainer.party_type}
                                    onChange={(e) =>
                                        changePartyType(e.target.value)
                                    }
                                >
                                    {PARTY_TYPES.map((pt) => (
                                        <option key={pt.value} value={pt.value}>
                                            {pt.label}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {/* AI Flags */}
                        <div>
                            <label className="block text-[10px] text-slate-500 uppercase tracking-wide mb-1.5">
                                AI Flags
                            </label>
                            <div className="flex flex-wrap gap-2">
                                {AI_FLAGS.map((flag) => {
                                    const active =
                                        trainer.ai_flags.includes(flag);
                                    return (
                                        <button
                                            key={flag}
                                            onClick={() => toggleAI(flag)}
                                            className={`text-xs px-2 py-0.5 rounded-full border transition-colors ${
                                                active
                                                    ? "bg-violet-600 border-violet-500 text-white"
                                                    : "bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-500"
                                            }`}
                                        >
                                            {flag
                                                .replace("AI_SCRIPT_", "")
                                                .replace(/_/g, " ")}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Party */}
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <label className="text-[10px] text-slate-500 uppercase tracking-wide">
                                    Party ({trainer.party.length}/6)
                                </label>
                                {trainer.party.length < 6 && (
                                    <button
                                        onClick={addMon}
                                        className="flex items-center gap-1 text-xs text-violet-400 hover:text-violet-300"
                                    >
                                        <Plus className="h-3.5 w-3.5" />
                                        Add
                                    </button>
                                )}
                            </div>

                            <div className="space-y-2">
                                {trainer.party.map((mon, idx) => (
                                    <PartyMonRow
                                        key={idx}
                                        mon={mon}
                                        index={idx}
                                        hasCustomMoves={hasCustomMoves(
                                            trainer.party_type,
                                        )}
                                        hasItems={hasItems(trainer.party_type)}
                                        onPatch={(field, val) =>
                                            patchMon(idx, field, val)
                                        }
                                        onPatchMove={(mi, val) =>
                                            patchMove(idx, mi, val)
                                        }
                                        onRemove={() => removeMon(idx)}
                                    />
                                ))}
                                {trainer.party.length === 0 && (
                                    <p className="text-xs text-slate-600 italic">
                                        No party members.
                                    </p>
                                )}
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
            />
        </div>
    );
}

// ─── SpriteSlot ────────────────────────────────────────────────────────────────────────

function SpriteSlot({
    label,
    b64,
    onChangeClick,
}: {
    label: string;
    b64: string | null;
    onChangeClick: () => void;
}) {
    return (
        <div className="flex flex-col items-center gap-1.5">
            <span className="text-[10px] text-slate-500 uppercase tracking-wide">
                {label}
            </span>
            <div
                className="w-24 h-24 flex items-center justify-center bg-slate-800 rounded border border-slate-700"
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
            <button
                onClick={onChangeClick}
                className="text-[10px] text-violet-400 hover:text-violet-300 transition-colors px-2 py-0.5 rounded hover:bg-violet-500/10"
            >
                Change…
            </button>
        </div>
    );
}

// ─── PartyMonRow ─────────────────────────────────────────────────────────────

function PartyMonRow({
    mon,
    index,
    hasCustomMoves: showMoves,
    hasItems: showItem,
    onPatch,
    onPatchMove,
    onRemove,
}: {
    mon: TrainerMon;
    index: number;
    hasCustomMoves: boolean;
    hasItems: boolean;
    onPatch: (field: keyof TrainerMon, val: unknown) => void;
    onPatchMove: (moveIdx: number, val: string) => void;
    onRemove: () => void;
}) {
    return (
        <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-3 space-y-2">
            <div className="flex items-center gap-2">
                <span className="text-[10px] text-slate-600 w-4 shrink-0">
                    #{index + 1}
                </span>

                {/* Species */}
                <div className="flex flex-col flex-1 gap-0.5">
                    <label className="text-[10px] text-slate-500">
                        Species
                    </label>
                    <Input
                        className="bg-slate-900 border-slate-700 text-slate-200 text-xs h-6 font-mono"
                        value={mon.species}
                        onChange={(e) =>
                            onPatch("species", e.target.value.toUpperCase())
                        }
                    />
                </div>

                {/* Level */}
                <div className="flex flex-col w-16 gap-0.5">
                    <label className="text-[10px] text-slate-500">Level</label>
                    <input
                        type="number"
                        min={1}
                        max={100}
                        value={mon.level}
                        onChange={(e) =>
                            onPatch("level", parseInt(e.target.value, 10) || 1)
                        }
                        className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-0.5 font-mono w-full focus:outline-none focus:ring-1 focus:ring-violet-500"
                    />
                </div>

                {/* IV */}
                <div className="flex flex-col w-16 gap-0.5">
                    <label className="text-[10px] text-slate-500">IV</label>
                    <input
                        type="number"
                        min={0}
                        max={31}
                        value={mon.iv}
                        onChange={(e) =>
                            onPatch("iv", parseInt(e.target.value, 10) || 0)
                        }
                        className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-0.5 font-mono w-full focus:outline-none focus:ring-1 focus:ring-violet-500"
                    />
                </div>

                {/* Remove */}
                <button
                    onClick={onRemove}
                    className="text-slate-600 hover:text-red-400 transition-colors mt-4"
                >
                    <Trash2 className="h-3.5 w-3.5" />
                </button>
            </div>

            {/* Held item */}
            {showItem && (
                <div className="flex flex-col gap-0.5">
                    <label className="text-[10px] text-slate-500">
                        Held Item
                    </label>
                    <Input
                        className="bg-slate-900 border-slate-700 text-slate-200 text-xs h-6 font-mono"
                        value={mon.held_item ?? ITEM_NONE}
                        onChange={(e) =>
                            onPatch("held_item", e.target.value.toUpperCase())
                        }
                    />
                </div>
            )}

            {/* Moves */}
            {showMoves && (
                <div className="grid grid-cols-4 gap-1.5">
                    {([0, 1, 2, 3] as const).map((mi) => (
                        <div key={mi} className="flex flex-col gap-0.5">
                            <label className="text-[10px] text-slate-500">
                                Move {mi + 1}
                            </label>
                            <Input
                                className="bg-slate-900 border-slate-700 text-slate-200 text-[10px] h-6 font-mono px-1.5"
                                value={mon.moves?.[mi] ?? MOVE_NONE}
                                onChange={(e) =>
                                    onPatchMove(
                                        mi,
                                        e.target.value.toUpperCase(),
                                    )
                                }
                            />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
