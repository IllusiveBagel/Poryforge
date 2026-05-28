import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SpriteEntry, PaletteColor } from "../types";
import type { PixelEditorTarget } from "./PixelEditor";
import {
    Search,
    Upload,
    Save,
    ChevronRight,
    ChevronDown,
    Palette,
} from "lucide-react";

// ─── Constants ────────────────────────────────────────────────────────────────

const CATEGORIES = ["people", "misc", "pokemon"] as const;
type Category = (typeof CATEGORIES)[number];

const ZOOM = 3;

// ─── Sub-components ───────────────────────────────────────────────────────────

function ColorSwatch({
    color,
    index,
    selected,
    onClick,
}: {
    color: PaletteColor;
    index: number;
    selected: boolean;
    onClick: () => void;
}) {
    const hex = `#${color.r.toString(16).padStart(2, "0")}${color.g
        .toString(16)
        .padStart(2, "0")}${color.b.toString(16).padStart(2, "0")}`;
    return (
        <button
            title={`Color ${index}: ${hex}`}
            onClick={onClick}
            className="w-8 h-8 rounded border-2 transition-all"
            style={{
                backgroundColor: hex,
                borderColor: selected ? "#60a5fa" : "#4b5563",
                outline: selected ? "2px solid #93c5fd" : "none",
                outlineOffset: "1px",
            }}
        />
    );
}

function PaletteEditor({
    paletteName,
    colors,
    onChange,
}: {
    paletteName: string;
    colors: PaletteColor[];
    onChange: (colors: PaletteColor[]) => void;
}) {
    const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
    const pickerRef = useRef<HTMLInputElement>(null);

    const selectedColor = selectedIdx !== null ? colors[selectedIdx] : null;
    const selectedHex = selectedColor
        ? `#${selectedColor.r.toString(16).padStart(2, "0")}${selectedColor.g
              .toString(16)
              .padStart(
                  2,
                  "0",
              )}${selectedColor.b.toString(16).padStart(2, "0")}`
        : "#000000";

    const handlePickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (selectedIdx === null) return;
        const hex = e.target.value;
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        const next = colors.map((c, i) =>
            i === selectedIdx ? { r, g, b } : c,
        );
        onChange(next);
    };

    return (
        <div className="space-y-3">
            <div className="text-xs font-semibold text-neutral-400 uppercase tracking-wide flex items-center gap-1">
                <Palette size={13} />
                {paletteName || "Palette"}
            </div>
            <div className="grid grid-cols-8 gap-1">
                {colors.map((c, i) => (
                    <ColorSwatch
                        key={i}
                        color={c}
                        index={i}
                        selected={selectedIdx === i}
                        onClick={() => {
                            setSelectedIdx(i);
                            // open picker on next tick after state update
                            setTimeout(() => pickerRef.current?.click(), 0);
                        }}
                    />
                ))}
            </div>
            {selectedIdx !== null && (
                <div className="flex items-center gap-2">
                    <span className="text-xs text-neutral-400">
                        Color #{selectedIdx}:
                    </span>
                    <code className="text-xs text-blue-300">{selectedHex}</code>
                    <input
                        ref={pickerRef}
                        type="color"
                        value={selectedHex}
                        onChange={handlePickerChange}
                        className="w-0 h-0 opacity-0 absolute"
                    />
                </div>
            )}
        </div>
    );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface Props {
    projectPath: string;
    openPixelEditor?: (target: PixelEditorTarget) => void;
}

export default function GraphicsWorkbench({
    projectPath,
    openPixelEditor,
}: Props) {
    // Sprite browser state
    const [sprites, setSprites] = useState<SpriteEntry[]>([]);
    const [filter, setFilter] = useState("");
    const [expanded, setExpanded] = useState<Record<Category, boolean>>({
        people: true,
        misc: false,
        pokemon: false,
    });
    const [selectedSprite, setSelectedSprite] = useState<SpriteEntry | null>(
        null,
    );
    const [spriteB64, setSpriteB64] = useState<string | null>(null);

    // Palette state
    const [paletteNames, setPaletteNames] = useState<string[]>([]);
    const [selectedPalName, setSelectedPalName] = useState<string>("");
    const [palette, setPalette] = useState<PaletteColor[]>([]);
    const [palDirty, setPalDirty] = useState(false);
    const [palSaving, setPalSaving] = useState(false);

    // Import state
    const importRef = useRef<HTMLInputElement>(null);
    const [importing, setImporting] = useState(false);
    const [importError, setImportError] = useState<string | null>(null);
    const [importCategory, setImportCategory] = useState<Category>("people");
    const [importName, setImportName] = useState("");

    // Load sprite list
    useEffect(() => {
        invoke<SpriteEntry[]>("list_sprites", { projectPath }).then(setSprites);
        invoke<string[]>("list_palettes", { projectPath }).then((names) => {
            setPaletteNames(names);
            if (names.length > 0) {
                const first = names[0];
                setSelectedPalName(first);
                invoke<PaletteColor[]>("read_palette", {
                    projectPath,
                    palName: first,
                }).then(setPalette);
            }
        });
    }, [projectPath]);

    // Load selected sprite PNG
    useEffect(() => {
        if (!selectedSprite) {
            setSpriteB64(null);
            return;
        }
        invoke<string>("read_sprite_png", {
            projectPath,
            relPath: selectedSprite.rel_path,
        }).then(setSpriteB64);
    }, [selectedSprite, projectPath]);

    // Load palette on selection change
    const handlePaletteSelect = (name: string) => {
        if (palDirty) {
            if (!confirm("Discard unsaved palette changes?")) return;
        }
        setSelectedPalName(name);
        setPalDirty(false);
        invoke<PaletteColor[]>("read_palette", {
            projectPath,
            palName: name,
        }).then(setPalette);
    };

    const handlePaletteChange = (colors: PaletteColor[]) => {
        setPalette(colors);
        setPalDirty(true);
    };

    const handleSavePalette = async () => {
        if (!selectedPalName) return;
        setPalSaving(true);
        try {
            await invoke("write_palette", {
                projectPath,
                palName: selectedPalName,
                colors: palette,
            });
            setPalDirty(false);
        } finally {
            setPalSaving(false);
        }
    };

    // PNG import
    const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!importName.trim()) {
            setImportError("Enter a sprite name before importing.");
            return;
        }

        setImporting(true);
        setImportError(null);

        try {
            const arrayBuffer = await file.arrayBuffer();
            const uint8 = new Uint8Array(arrayBuffer);
            let binary = "";
            uint8.forEach((b) => (binary += String.fromCharCode(b)));
            const b64 = btoa(binary);

            const newPalette = await invoke<PaletteColor[]>(
                "import_png_sprite",
                {
                    projectPath,
                    sourcePngB64: b64,
                    category: importCategory,
                    spriteName: importName.trim(),
                },
            );

            // Reload sprite list
            const newList = await invoke<SpriteEntry[]>("list_sprites", {
                projectPath,
            });
            setSprites(newList);

            // Show the newly imported sprite
            const created = newList.find(
                (s) =>
                    s.name === importName.trim() &&
                    s.category === importCategory,
            );
            if (created) {
                setSelectedSprite(created);
                setExpanded((prev) => ({ ...prev, [importCategory]: true }));
            }

            // Show imported palette
            setPalette(newPalette);
            const newPalName = importName.trim();
            if (!paletteNames.includes(newPalName)) {
                setPaletteNames((prev) => [...prev, newPalName].sort());
            }
            setSelectedPalName(newPalName);
            setPalDirty(false);
        } catch (err) {
            setImportError(String(err));
        } finally {
            setImporting(false);
            // reset file input
            if (importRef.current) importRef.current.value = "";
        }
    };

    // Filtered sprites per category
    const filteredByCategory = (cat: Category) => {
        const lc = filter.toLowerCase();
        return sprites.filter(
            (s) => s.category === cat && s.name.toLowerCase().includes(lc),
        );
    };

    return (
        <div className="flex h-full overflow-hidden text-sm">
            {/* ── Left: Sprite Browser ── */}
            <div className="w-56 shrink-0 border-r border-neutral-700 flex flex-col bg-neutral-900">
                <div className="p-2 border-b border-neutral-700">
                    <div className="relative">
                        <Search
                            size={13}
                            className="absolute left-2 top-1/2 -translate-y-1/2 text-neutral-500"
                        />
                        <input
                            type="text"
                            placeholder="Filter sprites…"
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                            className="w-full pl-6 pr-2 py-1 bg-neutral-800 rounded text-xs text-neutral-200 placeholder-neutral-500 border border-neutral-700 focus:outline-none focus:border-blue-500"
                        />
                    </div>
                </div>

                <div className="overflow-y-auto flex-1 py-1">
                    {CATEGORIES.map((cat) => {
                        const items = filteredByCategory(cat);
                        const isExpanded = expanded[cat];
                        return (
                            <div key={cat}>
                                <button
                                    onClick={() =>
                                        setExpanded((prev) => ({
                                            ...prev,
                                            [cat]: !prev[cat],
                                        }))
                                    }
                                    className="w-full flex items-center gap-1 px-3 py-1 text-xs font-semibold text-neutral-400 uppercase tracking-wide hover:bg-neutral-800"
                                >
                                    {isExpanded ? (
                                        <ChevronDown size={12} />
                                    ) : (
                                        <ChevronRight size={12} />
                                    )}
                                    {cat}{" "}
                                    <span className="ml-auto font-normal normal-case text-neutral-500">
                                        {items.length}
                                    </span>
                                </button>
                                {isExpanded &&
                                    items.map((sprite) => (
                                        <button
                                            key={sprite.rel_path}
                                            onClick={() =>
                                                setSelectedSprite(sprite)
                                            }
                                            className={`w-full text-left px-5 py-0.5 text-xs truncate ${
                                                selectedSprite?.rel_path ===
                                                sprite.rel_path
                                                    ? "bg-blue-600 text-white"
                                                    : "text-neutral-300 hover:bg-neutral-800"
                                            }`}
                                        >
                                            {sprite.name}
                                        </button>
                                    ))}
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* ── Center: Preview ── */}
            <div className="flex-1 flex flex-col overflow-hidden">
                {selectedSprite ? (
                    <>
                        <div className="border-b border-neutral-700 px-4 py-2 flex items-center gap-3">
                            <span className="font-semibold text-neutral-200">
                                {selectedSprite.name}
                            </span>
                            <span className="text-xs text-neutral-500">
                                {selectedSprite.category} —{" "}
                                {selectedSprite.width}×{selectedSprite.height}px
                            </span>
                            {openPixelEditor && (
                                <button
                                    onClick={() =>
                                        openPixelEditor({
                                            relPath: selectedSprite.rel_path,
                                            assetType: "overworld",
                                            frameWidth: selectedSprite.width,
                                        })
                                    }
                                    className="ml-auto text-xs px-2 py-0.5 rounded border border-slate-600 text-slate-300 hover:bg-slate-700 transition-colors"
                                >
                                    Edit in Sprite Editor
                                </button>
                            )}
                        </div>

                        <div className="flex-1 flex items-center justify-center bg-neutral-950 overflow-auto p-8">
                            {spriteB64 ? (
                                <img
                                    src={`data:image/png;base64,${spriteB64}`}
                                    alt={selectedSprite.name}
                                    style={{
                                        imageRendering: "pixelated",
                                        width: selectedSprite.width * ZOOM,
                                        height: selectedSprite.height * ZOOM,
                                    }}
                                />
                            ) : (
                                <div className="text-neutral-600 text-sm">
                                    Loading…
                                </div>
                            )}
                        </div>
                    </>
                ) : (
                    <div className="flex-1 flex items-center justify-center text-neutral-600">
                        Select a sprite to preview
                    </div>
                )}
            </div>

            {/* ── Right: Palette + Import ── */}
            <div className="w-64 shrink-0 border-l border-neutral-700 bg-neutral-900 flex flex-col overflow-y-auto">
                {/* Palette section */}
                <div className="p-3 border-b border-neutral-700 space-y-3">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-neutral-300">
                            Palette Editor
                        </span>
                        {palDirty && (
                            <button
                                onClick={handleSavePalette}
                                disabled={palSaving}
                                className="flex items-center gap-1 text-xs px-2 py-0.5 bg-green-700 hover:bg-green-600 disabled:opacity-50 rounded text-white"
                            >
                                <Save size={11} />
                                {palSaving ? "Saving…" : "Save"}
                            </button>
                        )}
                    </div>

                    <select
                        value={selectedPalName}
                        onChange={(e) => handlePaletteSelect(e.target.value)}
                        className="w-full bg-neutral-800 border border-neutral-700 rounded px-2 py-1 text-xs text-neutral-200 focus:outline-none focus:border-blue-500"
                    >
                        {paletteNames.map((n) => (
                            <option key={n} value={n}>
                                {n}
                            </option>
                        ))}
                    </select>

                    {palette.length > 0 && (
                        <PaletteEditor
                            paletteName={selectedPalName}
                            colors={palette}
                            onChange={handlePaletteChange}
                        />
                    )}
                </div>

                {/* Import section */}
                <div className="p-3 space-y-3">
                    <span className="text-xs font-semibold text-neutral-300 block">
                        Import PNG Sprite
                    </span>

                    <div className="space-y-2">
                        <label className="text-xs text-neutral-400 block">
                            Category
                        </label>
                        <select
                            value={importCategory}
                            onChange={(e) =>
                                setImportCategory(e.target.value as Category)
                            }
                            className="w-full bg-neutral-800 border border-neutral-700 rounded px-2 py-1 text-xs text-neutral-200 focus:outline-none focus:border-blue-500"
                        >
                            {CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                    {c}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="space-y-2">
                        <label className="text-xs text-neutral-400 block">
                            Sprite name (no extension)
                        </label>
                        <input
                            type="text"
                            placeholder="e.g. my_nurse"
                            value={importName}
                            onChange={(e) => setImportName(e.target.value)}
                            className="w-full bg-neutral-800 border border-neutral-700 rounded px-2 py-1 text-xs text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-blue-500"
                        />
                    </div>

                    <button
                        onClick={() => {
                            setImportError(null);
                            importRef.current?.click();
                        }}
                        disabled={importing || !importName.trim()}
                        className="w-full flex items-center justify-center gap-2 px-3 py-1.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed rounded text-xs text-white"
                    >
                        <Upload size={12} />
                        {importing ? "Importing…" : "Choose PNG…"}
                    </button>

                    <input
                        ref={importRef}
                        type="file"
                        accept="image/png"
                        onChange={handleImportFile}
                        className="hidden"
                    />

                    {importError && (
                        <p className="text-xs text-red-400 wrap-break-word">
                            {importError}
                        </p>
                    )}

                    <p className="text-xs text-neutral-500 leading-relaxed">
                        PNG must have ≤ 16 unique colors. The image is saved as{" "}
                        <code className="text-neutral-400">.4bpp</code> +{" "}
                        <code className="text-neutral-400">.png</code> +{" "}
                        <code className="text-neutral-400">.pal</code>.
                    </p>
                </div>
            </div>
        </div>
    );
}
