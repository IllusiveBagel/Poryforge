import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    Pen,
    Eraser,
    PaintBucket,
    Pipette,
    Grid3X3,
    Undo2,
    Redo2,
    Save,
    ZoomIn,
    ZoomOut,
    ChevronDown,
    ChevronRight,
    BookOpen,
    Users,
    ImageIcon,
    Layers,
} from "lucide-react";
import PixelEditorCanvas, {
    type Tool,
    type PixelEditorCanvasHandle,
} from "../components/PixelEditorCanvas";
import PixelEditorPalette from "../components/PixelEditorPalette";
import PixelEditorFrameStrip from "../components/PixelEditorFrameStrip";
import type { SpriteEntry, SpeciesEntry } from "../types";
import { cn } from "../lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────────

export type AssetType = "species" | "trainer" | "overworld" | "tileset";

export interface PixelEditorTarget {
    relPath: string;
    assetType: AssetType;
    /** If the sprite sheet holds multiple frames side-by-side, this is one frame's width. */
    frameWidth?: number;
    /** For species: key (e.g. "SPECIES_BULBASAUR") and sprite type ("front"|"back"|"icon"). */
    saveMetadata?: Record<string, string>;
}

interface TrainerSpriteEntry {
    name: string;
    front_path: string;
    back_path: string | null;
}

interface TilesetInfo {
    name: string;
    snake_name: string;
    is_secondary: boolean;
    num_metatiles: number;
    has_tiles_image: boolean;
}

interface Props {
    projectPath: string;
    /** If provided, jump directly to this asset when the editor opens. */
    initialTarget?: PixelEditorTarget;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const ZOOM_LEVELS = [2, 4, 8, 16, 32] as const;

// ─── Asset browser helpers ────────────────────────────────────────────────────

function speciesRelPath(key: string, spriteType: "front" | "back" | "icon") {
    const dir = key.replace(/^SPECIES_/i, "").toLowerCase();
    return `graphics/pokemon/${dir}/${spriteType}.png`;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function PixelEditor({ projectPath, initialTarget }: Props) {
    // ── Asset browser state ──────────────────────────────────────────────────
    const [speciesList, setSpeciesList] = useState<SpeciesEntry[]>([]);
    const [overworldList, setOverworldList] = useState<SpriteEntry[]>([]);
    const [trainerList, setTrainerList] = useState<TrainerSpriteEntry[]>([]);
    const [tilesetList, setTilesetList] = useState<TilesetInfo[]>([]);
    const [expandedSections, setExpandedSections] = useState<
        Record<string, boolean>
    >({ species: true, trainers: false, overworld: false, tilesets: false });
    const [assetSearch, setAssetSearch] = useState("");

    // ── Canvas / editor state ────────────────────────────────────────────────
    const [target, setTarget] = useState<PixelEditorTarget | null>(
        initialTarget ?? null,
    );
    const [imageWidth, setImageWidth] = useState(0);
    const [imageHeight, setImageHeight] = useState(0);
    const [indices, setIndices] = useState<Uint8Array>(new Uint8Array());
    const [palette, setPalette] = useState<[number, number, number][]>(
        Array(16).fill([0, 0, 0]),
    );
    const [activeColor, setActiveColor] = useState(1);
    const [tool, setTool] = useState<Tool>("pencil");
    const [zoom, setZoom] = useState<number>(8);
    const [showGrid, setShowGrid] = useState(true);
    const [activeFrame, setActiveFrame] = useState(0);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);

    const canvasRef = useRef<PixelEditorCanvasHandle>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const panStartRef = useRef<{
        mouseX: number;
        mouseY: number;
        panX: number;
        panY: number;
    } | null>(null);
    const isPanningRef = useRef(false);

    // ── Load lists ───────────────────────────────────────────────────────────
    useEffect(() => {
        invoke<SpeciesEntry[]>("read_species_list", { projectPath }).then(
            setSpeciesList,
        );
        invoke<SpriteEntry[]>("list_sprites", { projectPath }).then(
            setOverworldList,
        );
        invoke<TrainerSpriteEntry[]>("list_trainer_sprites", {
            projectPath,
        }).then(setTrainerList);
        invoke<TilesetInfo[]>("list_tilesets", { projectPath }).then(
            setTilesetList,
        );
    }, [projectPath]);

    // ── Load initial target ──────────────────────────────────────────────────
    useEffect(() => {
        if (initialTarget) loadTarget(initialTarget);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Load asset ───────────────────────────────────────────────────────────
    const loadTarget = useCallback(
        async (t: PixelEditorTarget) => {
            setLoading(true);
            setError(null);
            try {
                const result = await invoke<{
                    width: number;
                    height: number;
                    indices: number[];
                    palette: [number, number, number][];
                }>("read_png_indexed", { projectPath, relPath: t.relPath });
                setTarget(t);
                setImageWidth(result.width);
                setImageHeight(result.height);
                setIndices(new Uint8Array(result.indices));
                setPalette(result.palette);
                setActiveFrame(0);
                setPan({ x: 0, y: 0 });
                setDirty(false);
            } catch (e) {
                setError(String(e));
            } finally {
                setLoading(false);
            }
        },
        [projectPath],
    );

    // ── Auto-fit zoom whenever a new image is loaded ─────────────────────────
    // Runs after DOM paint so containerRef always has real dimensions.
    useEffect(() => {
        if (imageWidth === 0 || imageHeight === 0) return;
        const el = containerRef.current;
        if (!el) return;
        const availW = el.clientWidth - 48;
        const availH = el.clientHeight - 48;
        const maxFit = Math.min(availW / imageWidth, availH / imageHeight);
        const best = [...ZOOM_LEVELS].reverse().find((z) => z <= maxFit);
        setZoom(best ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1]);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [imageWidth, imageHeight]);

    // ── Save ─────────────────────────────────────────────────────────────────
    const handleSave = useCallback(async () => {
        if (!target || !dirty) return;
        setSaving(true);
        try {
            if (
                target.assetType === "species" &&
                target.saveMetadata?.speciesKey &&
                target.saveMetadata?.spriteType
            ) {
                // For species sprites: re-encode as PNG base64 via a temporary canvas
                const canvas = document.createElement("canvas");
                canvas.width = imageWidth;
                canvas.height = imageHeight;
                const ctx = canvas.getContext("2d")!;
                const imgData = ctx.createImageData(imageWidth, imageHeight);
                for (let i = 0; i < indices.length; i++) {
                    const idx = indices[i];
                    const [r, g, b] = palette[idx] ?? [0, 0, 0];
                    const a = idx === 0 ? 0 : 255;
                    imgData.data[i * 4] = r;
                    imgData.data[i * 4 + 1] = g;
                    imgData.data[i * 4 + 2] = b;
                    imgData.data[i * 4 + 3] = a;
                }
                ctx.putImageData(imgData, 0, 0);
                const b64 = canvas.toDataURL("image/png").split(",")[1];
                await invoke("write_species_sprite", {
                    projectPath,
                    speciesKey: target.saveMetadata.speciesKey,
                    spriteType: target.saveMetadata.spriteType,
                    pngB64: b64,
                });
            } else {
                await invoke("write_png_indexed", {
                    projectPath,
                    relPath: target.relPath,
                    indices: Array.from(indices),
                    palette: palette,
                    width: imageWidth,
                    height: imageHeight,
                });
            }
            setDirty(false);
        } catch (e) {
            setError(String(e));
        } finally {
            setSaving(false);
        }
    }, [target, dirty, projectPath, indices, palette, imageWidth, imageHeight]);

    // ── Middle-mouse pan + wheel zoom ──────────────────────────────────────
    // Non-passive wheel listener so we can preventDefault and block page scroll.
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            setZoom((prev) => {
                const idx = ZOOM_LEVELS.indexOf(
                    prev as (typeof ZOOM_LEVELS)[number],
                );
                if (e.deltaY < 0 && idx < ZOOM_LEVELS.length - 1)
                    return ZOOM_LEVELS[idx + 1];
                if (e.deltaY > 0 && idx > 0) return ZOOM_LEVELS[idx - 1];
                return prev;
            });
        };
        el.addEventListener("wheel", onWheel, { passive: false });
        return () => el.removeEventListener("wheel", onWheel);
    }, []);

    const onContainerMouseDown = useCallback(
        (e: React.MouseEvent<HTMLDivElement>) => {
            if (e.button !== 1) return;
            e.preventDefault(); // prevent browser autoscroll cursor
            isPanningRef.current = true;
            panStartRef.current = {
                mouseX: e.clientX,
                mouseY: e.clientY,
                panX: pan.x,
                panY: pan.y,
            };
        },
        [pan],
    );

    const onContainerMouseMove = useCallback(
        (e: React.MouseEvent<HTMLDivElement>) => {
            if (!isPanningRef.current || !panStartRef.current) return;
            setPan({
                x:
                    panStartRef.current.panX +
                    (e.clientX - panStartRef.current.mouseX),
                y:
                    panStartRef.current.panY +
                    (e.clientY - panStartRef.current.mouseY),
            });
        },
        [],
    );

    const onContainerMouseUp = useCallback(
        (e: React.MouseEvent<HTMLDivElement>) => {
            if (e.button === 1 || e.type === "mouseleave") {
                isPanningRef.current = false;
            }
        },
        [],
    );

    // ── Keyboard shortcuts ───────────────────────────────────────────────────
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) {
                e.preventDefault();
                canvasRef.current?.undo();
            } else if (
                (e.ctrlKey || e.metaKey) &&
                (e.key === "y" || (e.key === "z" && e.shiftKey))
            ) {
                e.preventDefault();
                canvasRef.current?.redo();
            } else if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                e.preventDefault();
                handleSave();
            } else if (e.key === "p" || e.key === "b") {
                setTool("pencil");
            } else if (e.key === "e") {
                setTool("eraser");
            } else if (e.key === "f") {
                setTool("fill");
            } else if (e.key === "i") {
                setTool("eyedropper");
            }
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [handleSave]);

    // ── Frame offset ─────────────────────────────────────────────────────────
    const frameWidth = target?.frameWidth ?? imageWidth;
    const frameCount = frameWidth > 0 ? Math.floor(imageWidth / frameWidth) : 1;

    // The visible canvas shows only the active frame's columns.
    // We pass the full buffer but restrict x-coordinates via a clip offset.
    // For simplicity we pass the full sprite sheet and let the user navigate
    // via the frame strip (which highlights the active region).
    // A future enhancement could pan/clip the viewport.

    const toggleSection = (id: string) =>
        setExpandedSections((s) => ({ ...s, [id]: !s[id] }));

    const filteredSpecies = assetSearch
        ? speciesList.filter((s) =>
              s.name.toLowerCase().includes(assetSearch.toLowerCase()),
          )
        : speciesList;

    const filteredOverworld = assetSearch
        ? overworldList.filter((s) =>
              s.name.toLowerCase().includes(assetSearch.toLowerCase()),
          )
        : overworldList;

    const filteredTrainers = assetSearch
        ? trainerList.filter((t) =>
              t.name.toLowerCase().includes(assetSearch.toLowerCase()),
          )
        : trainerList;

    const filteredTilesets = assetSearch
        ? tilesetList.filter((t) =>
              t.name.toLowerCase().includes(assetSearch.toLowerCase()),
          )
        : tilesetList;

    // ─────────────────────────────────────────────────────────────────────────
    return (
        <div className="flex w-full h-full overflow-hidden bg-[#0f0f14] text-slate-100">
            {/* ── Left: asset browser ── */}
            <aside className="w-64 shrink-0 grow-0 border-r border-slate-800 flex flex-col overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-800 shrink-0">
                    <input
                        type="text"
                        placeholder="Search assets…"
                        value={assetSearch}
                        onChange={(e) => setAssetSearch(e.target.value)}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-violet-500"
                    />
                </div>

                <div className="flex-1 overflow-y-auto text-xs">
                    {/* Pokémon sprites */}
                    <SectionHeader
                        label="Pokémon"
                        icon={<BookOpen className="h-3 w-3" />}
                        expanded={expandedSections.species}
                        onToggle={() => toggleSection("species")}
                    />
                    {expandedSections.species && (
                        <div>
                            {filteredSpecies.map((s) => (
                                <SpeciesRow
                                    key={s.key}
                                    entry={s}
                                    activeRelPath={target?.relPath}
                                    onSelect={(relPath, meta) =>
                                        loadTarget({
                                            relPath,
                                            assetType: "species",
                                            saveMetadata: meta,
                                        })
                                    }
                                />
                            ))}
                        </div>
                    )}

                    {/* Trainers */}
                    <SectionHeader
                        label="Trainers"
                        icon={<Users className="h-3 w-3" />}
                        expanded={expandedSections.trainers}
                        onToggle={() => toggleSection("trainers")}
                    />
                    {expandedSections.trainers && (
                        <div>
                            {filteredTrainers.map((t) => (
                                <TrainerRow
                                    key={t.front_path}
                                    entry={t}
                                    activeRelPath={target?.relPath}
                                    onSelect={(relPath) =>
                                        loadTarget({
                                            relPath,
                                            assetType: "trainer",
                                        })
                                    }
                                />
                            ))}
                            {filteredTrainers.length === 0 && (
                                <div className="px-4 py-2 text-slate-500 italic">
                                    No trainer sprites found
                                </div>
                            )}
                        </div>
                    )}

                    {/* Overworld sprites */}
                    <SectionHeader
                        label="Overworld"
                        icon={<ImageIcon className="h-3 w-3" />}
                        expanded={expandedSections.overworld}
                        onToggle={() => toggleSection("overworld")}
                    />
                    {expandedSections.overworld && (
                        <div>
                            {filteredOverworld.map((s) => (
                                <AssetRow
                                    key={s.rel_path}
                                    label={s.name}
                                    subLabel={s.category}
                                    relPath={s.rel_path}
                                    active={target?.relPath === s.rel_path}
                                    onSelect={() =>
                                        loadTarget({
                                            relPath: s.rel_path,
                                            assetType: "overworld",
                                            frameWidth: s.width,
                                        })
                                    }
                                />
                            ))}
                        </div>
                    )}

                    {/* Tilesets */}
                    <SectionHeader
                        label="Tilesets"
                        icon={<Layers className="h-3 w-3" />}
                        expanded={expandedSections.tilesets}
                        onToggle={() => toggleSection("tilesets")}
                    />
                    {expandedSections.tilesets && (
                        <div>
                            {filteredTilesets
                                .filter((t) => t.has_tiles_image)
                                .map((t) => {
                                    const kind = t.is_secondary
                                        ? "secondary"
                                        : "primary";
                                    const relPath = `data/tilesets/${kind}/${t.snake_name}/tiles.png`;
                                    return (
                                        <AssetRow
                                            key={relPath}
                                            label={t.name}
                                            subLabel={
                                                t.is_secondary
                                                    ? "Secondary"
                                                    : "Primary"
                                            }
                                            relPath={relPath}
                                            active={target?.relPath === relPath}
                                            onSelect={() =>
                                                loadTarget({
                                                    relPath,
                                                    assetType: "tileset",
                                                })
                                            }
                                        />
                                    );
                                })}
                            {filteredTilesets.filter((t) => t.has_tiles_image)
                                .length === 0 && (
                                <div className="px-4 py-2 text-slate-500 italic">
                                    No tileset images found
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </aside>

            {/* ── Center: canvas + toolbar ── */}
            <div className="flex flex-1 flex-col overflow-hidden min-w-0">
                {/* Toolbar */}
                <div className="flex items-center gap-1 border-b border-slate-800 px-3 py-1.5 shrink-0">
                    {/* Tool buttons */}
                    {(
                        [
                            { id: "pencil", icon: Pen, title: "Pencil (P)" },
                            { id: "eraser", icon: Eraser, title: "Eraser (E)" },
                            {
                                id: "fill",
                                icon: PaintBucket,
                                title: "Fill (F)",
                            },
                            {
                                id: "eyedropper",
                                icon: Pipette,
                                title: "Eyedropper (I)",
                            },
                        ] as const
                    ).map(({ id, icon: Icon, title }) => (
                        <button
                            key={id}
                            title={title}
                            onClick={() => setTool(id)}
                            className={cn(
                                "p-1.5 rounded",
                                tool === id
                                    ? "bg-violet-600 text-white"
                                    : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                            )}
                        >
                            <Icon className="h-3.5 w-3.5" />
                        </button>
                    ))}

                    <div className="mx-2 h-4 w-px bg-slate-700" />

                    {/* Undo / Redo */}
                    <button
                        title="Undo (Ctrl+Z)"
                        onClick={() => canvasRef.current?.undo()}
                        className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                    >
                        <Undo2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                        title="Redo (Ctrl+Y)"
                        onClick={() => canvasRef.current?.redo()}
                        className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                    >
                        <Redo2 className="h-3.5 w-3.5" />
                    </button>

                    <div className="mx-2 h-4 w-px bg-slate-700" />

                    {/* Zoom */}
                    <button
                        title="Zoom out"
                        onClick={() => {
                            const idx = ZOOM_LEVELS.indexOf(
                                zoom as (typeof ZOOM_LEVELS)[number],
                            );
                            if (idx > 0) setZoom(ZOOM_LEVELS[idx - 1]);
                        }}
                        className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                    >
                        <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-xs text-slate-400 w-8 text-center">
                        {zoom}×
                    </span>
                    <button
                        title="Zoom in"
                        onClick={() => {
                            const idx = ZOOM_LEVELS.indexOf(
                                zoom as (typeof ZOOM_LEVELS)[number],
                            );
                            if (idx < ZOOM_LEVELS.length - 1)
                                setZoom(ZOOM_LEVELS[idx + 1]);
                        }}
                        className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                    >
                        <ZoomIn className="h-3.5 w-3.5" />
                    </button>

                    <div className="mx-2 h-4 w-px bg-slate-700" />

                    {/* Grid toggle */}
                    <button
                        title={showGrid ? "Hide grid" : "Show grid"}
                        onClick={() => setShowGrid((g) => !g)}
                        className={cn(
                            "p-1.5 rounded",
                            showGrid
                                ? "bg-slate-700 text-slate-200"
                                : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                        )}
                    >
                        <Grid3X3 className="h-3.5 w-3.5" />
                    </button>

                    <div className="ml-auto flex items-center gap-2">
                        {target && (
                            <span className="text-xs text-slate-500 truncate max-w-48">
                                {target.relPath}
                            </span>
                        )}
                        <button
                            title="Save (Ctrl+S)"
                            disabled={!dirty || saving}
                            onClick={handleSave}
                            className={cn(
                                "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors",
                                dirty
                                    ? "bg-violet-600 text-white hover:bg-violet-500"
                                    : "border border-slate-700 text-slate-500 cursor-default",
                            )}
                        >
                            <Save className="h-3 w-3" />
                            {saving ? "Saving…" : "Save"}
                        </button>
                    </div>
                </div>

                {/* Canvas area */}
                <div
                    ref={containerRef}
                    className="w-full flex-1 overflow-hidden relative flex items-center justify-center bg-[#0d0d11]"
                    onMouseDown={onContainerMouseDown}
                    onMouseMove={onContainerMouseMove}
                    onMouseUp={onContainerMouseUp}
                    onMouseLeave={onContainerMouseUp}
                    style={{
                        cursor: isPanningRef.current ? "grabbing" : undefined,
                    }}
                >
                    {loading ? (
                        <p className="text-slate-500 text-sm">Loading…</p>
                    ) : error ? (
                        <p className="text-red-400 text-sm">{error}</p>
                    ) : target && imageWidth > 0 ? (
                        <div
                            style={{
                                transform: `translate(${pan.x}px, ${pan.y}px)`,
                                willChange: "transform",
                            }}
                        >
                            <PixelEditorCanvas
                                ref={canvasRef}
                                width={imageWidth}
                                height={imageHeight}
                                indices={indices}
                                palette={palette}
                                zoom={zoom}
                                tool={tool}
                                activeColor={activeColor}
                                showGrid={showGrid}
                                onChange={(next) => {
                                    setIndices(next);
                                    setDirty(true);
                                }}
                                onPickColor={setActiveColor}
                            />
                        </div>
                    ) : (
                        <div className="flex flex-col items-center gap-3 text-slate-600">
                            <Pen className="h-12 w-12" />
                            <p className="text-sm">
                                Select an asset from the left panel
                            </p>
                        </div>
                    )}

                    {/* Palette overlay — floats over canvas, no layout space consumed */}
                    <div
                        className="absolute top-3 right-3 z-10"
                        onMouseDown={(e) => e.stopPropagation()}
                        onMouseMove={(e) => e.stopPropagation()}
                    >
                        <div className="rounded-lg border border-slate-700 bg-[#0f0f14]/95 backdrop-blur-sm p-2 shadow-xl">
                            <PixelEditorPalette
                                palette={palette}
                                activeIndex={activeColor}
                                onSelectColor={setActiveColor}
                                onEditColor={(index, color) => {
                                    const next = [...palette] as [
                                        number,
                                        number,
                                        number,
                                    ][];
                                    next[index] = color;
                                    setPalette(next);
                                    setDirty(true);
                                }}
                            />
                        </div>
                    </div>
                </div>

                {/* Frame strip */}
                {target && frameCount > 1 && (
                    <div className="border-t border-slate-800 px-4 py-2 shrink-0">
                        <PixelEditorFrameStrip
                            totalWidth={imageWidth}
                            totalHeight={imageHeight}
                            frameWidth={frameWidth}
                            indices={indices}
                            palette={palette}
                            activeFrame={activeFrame}
                            onSelectFrame={setActiveFrame}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SectionHeader({
    label,
    icon,
    expanded,
    onToggle,
}: {
    label: string;
    icon: React.ReactNode;
    expanded: boolean;
    onToggle: () => void;
}) {
    return (
        <button
            onClick={onToggle}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-800/50 transition-colors"
        >
            <span className="text-slate-500">{icon}</span>
            <span className="flex-1 text-xs font-semibold uppercase tracking-widest text-slate-500">
                {label}
            </span>
            {expanded ? (
                <ChevronDown className="h-5 w-5 text-slate-600" />
            ) : (
                <ChevronRight className="h-5 w-5 text-slate-600" />
            )}
        </button>
    );
}

function AssetRow({
    label,
    subLabel,
    relPath,
    active,
    onSelect,
}: {
    label: string;
    subLabel?: string;
    relPath: string;
    active: boolean;
    onSelect: () => void;
}) {
    return (
        <button
            onClick={onSelect}
            className={cn(
                "w-full flex flex-col px-4 py-1.5 text-left border-l-2 transition-colors",
                active
                    ? "border-violet-500 bg-violet-600/10 text-violet-300"
                    : "border-transparent text-slate-400 hover:bg-slate-800 hover:text-slate-200",
            )}
        >
            <span className="text-xs truncate">{label}</span>
            {subLabel && (
                <span className="text-[10px] text-slate-600">{subLabel}</span>
            )}
        </button>
    );
}

function SpeciesRow({
    entry,
    activeRelPath,
    onSelect,
}: {
    entry: SpeciesEntry;
    activeRelPath?: string;
    onSelect: (relPath: string, meta: Record<string, string>) => void;
}) {
    const [expanded, setExpanded] = useState(false);
    const sprites = [
        { label: "Front", type: "front" },
        { label: "Back", type: "back" },
        { label: "Icon", type: "icon" },
    ] as const;

    return (
        <div>
            <button
                onClick={() => setExpanded((e) => !e)}
                className={cn(
                    "w-full flex items-center gap-2 px-4 py-1 text-left transition-colors text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                )}
            >
                {entry.front_b64 && (
                    <img
                        src={`data:image/png;base64,${entry.front_b64}`}
                        alt=""
                        className="w-8 h-8 object-contain"
                        style={{ imageRendering: "pixelated" }}
                    />
                )}
                <span className="flex-1 text-sm truncate">{entry.name}</span>
                {expanded ? (
                    <ChevronDown className="h-5 w-5 shrink-0 text-slate-600" />
                ) : (
                    <ChevronRight className="h-5 w-5 shrink-0 text-slate-600" />
                )}
            </button>
            {expanded && (
                <div className="pl-6">
                    {sprites.map(({ label, type }) => {
                        const relPath = speciesRelPath(entry.key, type);
                        return (
                            <button
                                key={type}
                                onClick={() =>
                                    onSelect(relPath, {
                                        speciesKey: entry.key,
                                        spriteType: type,
                                    })
                                }
                                className={cn(
                                    "w-full text-left px-3 py-0.5 text-xs border-l-2 transition-colors",
                                    activeRelPath === relPath
                                        ? "border-violet-500 text-violet-300 bg-violet-600/10"
                                        : "border-transparent text-slate-500 hover:text-slate-300 hover:bg-slate-800",
                                )}
                            >
                                {label}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
function TrainerRow({
    entry,
    activeRelPath,
    onSelect,
}: {
    entry: TrainerSpriteEntry;
    activeRelPath?: string;
    onSelect: (relPath: string) => void;
}) {
    const [expanded, setExpanded] = useState(false);
    const sprites = [
        { label: "Front", path: entry.front_path },
        ...(entry.back_path ? [{ label: "Back", path: entry.back_path }] : []),
    ];

    return (
        <div>
            <button
                onClick={() => setExpanded((e) => !e)}
                className="w-full flex items-center gap-2 px-4 py-1 text-left transition-colors text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
                <span className="flex-1 text-sm truncate">{entry.name}</span>
                {expanded ? (
                    <ChevronDown className="h-5 w-5 shrink-0 text-slate-600" />
                ) : (
                    <ChevronRight className="h-5 w-5 shrink-0 text-slate-600" />
                )}
            </button>
            {expanded && (
                <div className="pl-6">
                    {sprites.map(({ label, path }) => (
                        <button
                            key={path}
                            onClick={() => onSelect(path)}
                            className={cn(
                                "w-full text-left px-3 py-0.5 text-xs border-l-2 transition-colors",
                                activeRelPath === path
                                    ? "border-violet-500 text-violet-300 bg-violet-600/10"
                                    : "border-transparent text-slate-500 hover:text-slate-300 hover:bg-slate-800",
                            )}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
