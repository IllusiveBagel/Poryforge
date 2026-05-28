/**
 * MapEditor — Phase 2 map editor page.
 *
 * Layout (fills the content area):
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ [Map list 256px] │ [Map canvas flex-1] │ [Picker 512px] │
 *   └──────────────────────────────────────────────────────────┘
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    Search,
    Save,
    Loader2,
    AlertCircle,
    Trash2,
    Plus,
    Crosshair,
    Grid2x2,
    ChevronLeft,
} from "lucide-react";
import {
    BgEvent,
    BgEventHiddenItem,
    BgEventSign,
    CoordEvent,
    Connection,
    MapData,
    MapEntry,
    ObjectEvent,
    TilesetAtlas,
    TestWarp,
    WarpEvent,
} from "../types";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import MapCanvas, { EditorMode, MultiTileBrush } from "../components/MapCanvas";
import MetatilePicker from "../components/MetatilePicker";
import NewMapDialog from "../components/NewMapDialog";
import RegionMap from "../components/RegionMap";
import EncounterMapPanel from "../components/EncounterMapPanel";

interface Props {
    projectPath: string;
    jumpMap?: string | null;
    onJumpConsumed?: () => void;
    onSetTestWarp?: (warp: TestWarp) => void;
    openNew?: boolean;
    onOpenNewConsumed?: () => void;
    onDirtyChange?: (dirty: boolean) => void;
}

export default function MapEditor({
    projectPath,
    jumpMap,
    onJumpConsumed,
    onSetTestWarp,
    openNew,
    onOpenNewConsumed,
    onDirtyChange,
}: Props) {
    // ── Map list ─────────────────────────────────────────────────────────────
    const [maps, setMaps] = useState<MapEntry[]>([]);
    const [mapsLoading, setMapsLoading] = useState(true);
    const [mapsError, setMapsError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");

    // ── Active map ────────────────────────────────────────────────────────────
    const [selectedName, setSelectedName] = useState<string | null>(null);
    const [mapData, setMapData] = useState<MapData | null>(null);
    const [atlas, setAtlas] = useState<TilesetAtlas | null>(null);
    const [mapLoading, setMapLoading] = useState(false);
    const [atlasLoading, setAtlasLoading] = useState(false);
    const [mapError, setMapError] = useState<string | null>(null);

    // ── Editor state ─────────────────────────────────────────────────────────
    const [grid, setGrid] = useState<number[]>([]);
    const [selectedMetatile, setSelectedMetatile] = useState(2);
    const [isDirty, setIsDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [editorMode, setEditorMode] = useState<
        EditorMode | "metadata" | "encounters"
    >("tiles");
    const [selectedCollision, setSelectedCollision] = useState(1);

    // ── Tile tool ─────────────────────────────────────────────────────────────
    const [tileTool, setTileTool] = useState<
        "pencil" | "fill" | "rect" | "select"
    >("pencil");
    const [showGrid, setShowGrid] = useState(false);
    const [multiTileBrush, setMultiTileBrush] = useState<MultiTileBrush | null>(
        null,
    );

    // ── Resize map state ──────────────────────────────────────────────────────
    const [resizeW, setResizeW] = useState<string>("");
    const [resizeH, setResizeH] = useState<string>("");
    const [resizing, setResizing] = useState(false);
    const [warps, setWarps] = useState<WarpEvent[]>([]);
    const [selectedWarpIdx, setSelectedWarpIdx] = useState<number | null>(null);
    const [objectEvents, setObjectEvents] = useState<ObjectEvent[]>([]);
    const [selectedObjectIdx, setSelectedObjectIdx] = useState<number | null>(
        null,
    );
    const [bgEvents, setBgEvents] = useState<BgEvent[]>([]);
    const [selectedBgIdx, setSelectedBgIdx] = useState<number | null>(null);
    const [coordEvents, setCoordEvents] = useState<CoordEvent[]>([]);
    const [selectedCoordIdx, setSelectedCoordIdx] = useState<number | null>(
        null,
    );

    // ── New map dialog ─────────────────────────────────────────────────────
    const [showNewMapDialog, setShowNewMapDialog] = useState(false);

    // ── Delete map state ───────────────────────────────────────────────────
    const [confirmDeleteMap, setConfirmDeleteMap] = useState<string | null>(
        null,
    );
    const [deletingMap, setDeletingMap] = useState(false);

    // ── Back-to-overview guard ─────────────────────────────────────────────
    const [confirmBack, setConfirmBack] = useState(false);

    // Atlas cache: key = "primary|secondary"
    const atlasCache = useRef<Map<string, TilesetAtlas>>(new Map());

    // ── Available tilesets (for dropdowns) ───────────────────────────────────
    const [availableTilesets, setAvailableTilesets] = useState<{
        primary: string[];
        secondary: string[];
    } | null>(null);

    // ── Sync dirty state to parent ────────────────────────────────────────────
    useEffect(() => {
        onDirtyChange?.(isDirty);
    }, [isDirty, onDirtyChange]);

    // ── Sync resize inputs when map loads ─────────────────────────────────────
    useEffect(() => {
        if (mapData) {
            setResizeW(String(mapData.width));
            setResizeH(String(mapData.height));
        }
    }, [mapData?.width, mapData?.height]);

    // ── Open new-map dialog when openNew prop fires ───────────────────────
    useEffect(() => {
        if (openNew) {
            setShowNewMapDialog(true);
            onOpenNewConsumed?.();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [openNew]);

    // ── Load map list + available tilesets on mount ─────────────────────────
    useEffect(() => {
        invoke<MapEntry[]>("read_map_list", { projectPath })
            .then((list) => {
                setMaps(list);
                setMapsLoading(false);
            })
            .catch((e) => {
                setMapsError(String(e));
                setMapsLoading(false);
            });
        invoke<{ primary: string[]; secondary: string[] }>(
            "list_tilesets_available",
            { projectPath },
        )
            .then(setAvailableTilesets)
            .catch(() => {}); // non-fatal
    }, [projectPath]);

    // ── Jump navigation from CrossRefBrowser ─────────────────────────────────
    useEffect(() => {
        if (jumpMap) {
            selectMap(jumpMap);
            onJumpConsumed?.();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [jumpMap]);
    const selectMap = useCallback(
        async (name: string) => {
            if (name === selectedName) return;
            setSelectedName(name);
            setMapError(null);
            setMapData(null);
            setAtlas(null);
            setGrid([]);
            setIsDirty(false);
            setWarps([]);
            setSelectedWarpIdx(null);

            // 1. Load map data
            setMapLoading(true);
            let data: MapData;
            try {
                data = await invoke<MapData>("read_map", {
                    projectPath,
                    mapName: name,
                });
                setMapData(data);
                setGrid([...data.grid]);
                setWarps(data.warps ?? []);
                setObjectEvents((data.object_events as ObjectEvent[]) ?? []);
                setBgEvents((data.bg_events as BgEvent[]) ?? []);
                setCoordEvents((data.coord_events as CoordEvent[]) ?? []);
                setSelectedObjectIdx(null);
                setSelectedBgIdx(null);
                setSelectedCoordIdx(null);
            } catch (e) {
                setMapError(String(e));
                setMapLoading(false);
                return;
            }
            setMapLoading(false);

            // 2. Load or cache tileset atlas
            const cacheKey = `${data.primary_tileset}|${data.secondary_tileset}`;
            if (atlasCache.current.has(cacheKey)) {
                setAtlas(atlasCache.current.get(cacheKey)!);
                return;
            }
            setAtlasLoading(true);
            try {
                const a = await invoke<TilesetAtlas>("read_tileset_atlas", {
                    projectPath,
                    primaryTileset: data.primary_tileset,
                    secondaryTileset: data.secondary_tileset,
                });
                atlasCache.current.set(cacheKey, a);
                setAtlas(a);
            } catch (e) {
                setMapError(`Atlas render failed: ${e}`);
            }
            setAtlasLoading(false);
        },
        [projectPath, selectedName],
    );

    // ── Grid mutation (from MapCanvas) ───────────────────────────────────────
    const handleGridChange = useCallback((newGrid: number[]) => {
        setGrid(newGrid);
        setIsDirty(true);
    }, []);

    // ── Save ─────────────────────────────────────────────────────────────────
    const saveMap = useCallback(async () => {
        if (!mapData || !selectedName || !isDirty) return;
        setSaving(true);
        try {
            const toSave: MapData = {
                ...mapData,
                grid,
                warps,
                object_events: objectEvents,
                bg_events: bgEvents,
                coord_events: coordEvents,
            };
            await invoke("write_map", {
                projectPath,
                mapName: selectedName,
                mapData: toSave,
            });
            setIsDirty(false);
        } catch (e) {
            setMapError(`Save failed: ${e}`);
        }
        setSaving(false);
    }, [
        mapData,
        selectedName,
        grid,
        warps,
        objectEvents,
        bgEvents,
        coordEvents,
        isDirty,
        projectPath,
    ]);

    // Ctrl+S to save
    useEffect(() => {
        function onKey(e: KeyboardEvent) {
            if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                e.preventDefault();
                saveMap();
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [saveMap]);

    // ── Back to region overview ───────────────────────────────────────────────
    const clearMapSelection = useCallback(() => {
        setSelectedName(null);
        setMapData(null);
        setAtlas(null);
        setGrid([]);
        setIsDirty(false);
        setWarps([]);
        setObjectEvents([]);
        setBgEvents([]);
        setCoordEvents([]);
        setMapError(null);
    }, []);

    const handleBack = useCallback(() => {
        if (isDirty) {
            setConfirmBack(true);
        } else {
            clearMapSelection();
        }
    }, [isDirty, clearMapSelection]);

    // ── Warp mutations ────────────────────────────────────────────────────────
    const handleWarpPlace = useCallback((x: number, y: number) => {
        const newWarp: WarpEvent = {
            x,
            y,
            elevation: 0,
            dest_map: "",
            dest_warp_id: "0",
        };
        setWarps((prev) => {
            const next = [...prev, newWarp];
            setSelectedWarpIdx(next.length - 1);
            return next;
        });
        setIsDirty(true);
    }, []);

    const handleWarpMove = useCallback((idx: number, x: number, y: number) => {
        setWarps((prev) => {
            const next = [...prev];
            next[idx] = { ...next[idx], x, y };
            return next;
        });
        setIsDirty(true);
    }, []);

    const handleWarpFieldChange = useCallback(
        (idx: number, field: keyof WarpEvent, value: string | number) => {
            setWarps((prev) => {
                const next = [...prev];
                next[idx] = { ...next[idx], [field]: value };
                return next;
            });
            setIsDirty(true);
        },
        [],
    );

    const handleWarpDelete = useCallback((idx: number) => {
        setWarps((prev) => prev.filter((_, i) => i !== idx));
        setSelectedWarpIdx(null);
        setIsDirty(true);
    }, []);

    // ── Object event mutations ────────────────────────────────────────────────
    const handleObjectPlace = useCallback((x: number, y: number) => {
        const ev: ObjectEvent = {
            type: "object",
            local_id: "",
            graphics_id: "OBJ_EVENT_GFX_BOY",
            x,
            y,
            elevation: 3,
            movement_type: "MOVEMENT_TYPE_FACE_DOWN",
            movement_range_x: 1,
            movement_range_y: 1,
            trainer_type: "TRAINER_TYPE_NONE",
            trainer_sight_or_berry_tree_id: "0",
            script: "0x0",
            flag: "0",
        };
        setObjectEvents((prev) => {
            const n = [...prev, ev];
            setSelectedObjectIdx(n.length - 1);
            return n;
        });
        setIsDirty(true);
    }, []);
    const handleObjectMove = useCallback(
        (idx: number, x: number, y: number) => {
            setObjectEvents((prev) => {
                const n = [...prev];
                n[idx] = { ...n[idx], x, y };
                return n;
            });
            setIsDirty(true);
        },
        [],
    );
    const handleObjectFieldChange = useCallback(
        (idx: number, field: keyof ObjectEvent, value: string | number) => {
            setObjectEvents((prev) => {
                const n = [...prev];
                n[idx] = { ...n[idx], [field]: value };
                return n;
            });
            setIsDirty(true);
        },
        [],
    );
    const handleObjectDelete = useCallback((idx: number) => {
        setObjectEvents((prev) => prev.filter((_, i) => i !== idx));
        setSelectedObjectIdx(null);
        setIsDirty(true);
    }, []);

    // ── BG event mutations ────────────────────────────────────────────────────
    const handleBgPlace = useCallback((x: number, y: number) => {
        const ev: BgEventSign = {
            type: "sign",
            x,
            y,
            elevation: 3,
            player_facing_dir: "BG_EVENT_PLAYER_FACING_ANY",
            script: "0x0",
        };
        setBgEvents((prev) => {
            const n = [...prev, ev];
            setSelectedBgIdx(n.length - 1);
            return n;
        });
        setIsDirty(true);
    }, []);
    const handleBgMove = useCallback((idx: number, x: number, y: number) => {
        setBgEvents((prev) => {
            const n = [...prev];
            n[idx] = { ...n[idx], x, y };
            return n;
        });
        setIsDirty(true);
    }, []);
    const handleBgFieldChange = useCallback(
        (idx: number, field: string, value: string | number | boolean) => {
            setBgEvents((prev) => {
                const n = [...prev];
                n[idx] = { ...n[idx], [field]: value };
                return n;
            });
            setIsDirty(true);
        },
        [],
    );
    const handleBgTypeChange = useCallback(
        (idx: number, newType: "sign" | "hidden_item") => {
            setBgEvents((prev) => {
                const n = [...prev];
                if (newType === "sign") {
                    n[idx] = {
                        type: "sign",
                        x: n[idx].x,
                        y: n[idx].y,
                        elevation: n[idx].elevation,
                        player_facing_dir: "BG_EVENT_PLAYER_FACING_ANY",
                        script: "0x0",
                    };
                } else {
                    n[idx] = {
                        type: "hidden_item",
                        x: n[idx].x,
                        y: n[idx].y,
                        elevation: n[idx].elevation,
                        item: "ITEM_NONE",
                        flag: "0",
                        quantity: 1,
                        underfoot: false,
                    };
                }
                return n;
            });
            setIsDirty(true);
        },
        [],
    );
    const handleBgDelete = useCallback((idx: number) => {
        setBgEvents((prev) => prev.filter((_, i) => i !== idx));
        setSelectedBgIdx(null);
        setIsDirty(true);
    }, []);

    // ── Coord event mutations ─────────────────────────────────────────────────
    const handleCoordPlace = useCallback((x: number, y: number) => {
        const ev: CoordEvent = {
            type: "trigger",
            x,
            y,
            elevation: 3,
            var: "",
            var_value: "0",
            script: "0x0",
        };
        setCoordEvents((prev) => {
            const n = [...prev, ev];
            setSelectedCoordIdx(n.length - 1);
            return n;
        });
        setIsDirty(true);
    }, []);
    const handleCoordMove = useCallback((idx: number, x: number, y: number) => {
        setCoordEvents((prev) => {
            const n = [...prev];
            n[idx] = { ...n[idx], x, y };
            return n;
        });
        setIsDirty(true);
    }, []);
    const handleCoordFieldChange = useCallback(
        (idx: number, field: keyof CoordEvent, value: string | number) => {
            setCoordEvents((prev) => {
                const n = [...prev];
                n[idx] = { ...n[idx], [field]: value };
                return n;
            });
            setIsDirty(true);
        },
        [],
    );
    const handleCoordDelete = useCallback((idx: number) => {
        setCoordEvents((prev) => prev.filter((_, i) => i !== idx));
        setSelectedCoordIdx(null);
        setIsDirty(true);
    }, []);

    // ── Map metadata mutation ─────────────────────────────────────────────────
    const handleMetaChange = useCallback(
        (field: string, value: string | number | boolean) => {
            setMapData((prev) => (prev ? { ...prev, [field]: value } : prev));
            setIsDirty(true);
        },
        [],
    );

    // ── Tileset change: update mapData + reload atlas ─────────────────────────
    const handleTilesetChange = useCallback(
        async (
            field: "primary_tileset" | "secondary_tileset",
            value: string,
        ) => {
            if (!mapData) return;
            const newPrimary =
                field === "primary_tileset" ? value : mapData.primary_tileset;
            const newSecondary =
                field === "secondary_tileset"
                    ? value
                    : mapData.secondary_tileset;
            setMapData((prev) => (prev ? { ...prev, [field]: value } : prev));
            setIsDirty(true);

            const cacheKey = `${newPrimary}|${newSecondary}`;
            if (atlasCache.current.has(cacheKey)) {
                setAtlas(atlasCache.current.get(cacheKey)!);
                return;
            }
            setAtlasLoading(true);
            try {
                const a = await invoke<TilesetAtlas>("read_tileset_atlas", {
                    projectPath,
                    primaryTileset: newPrimary,
                    secondaryTileset: newSecondary,
                });
                atlasCache.current.set(cacheKey, a);
                setAtlas(a);
            } catch (e) {
                setMapError(`Atlas render failed: ${e}`);
            }
            setAtlasLoading(false);
        },
        [mapData, projectPath],
    );

    // ── Connection mutations ──────────────────────────────────────────────────
    const handleConnectionAdd = useCallback(() => {
        const c: Connection = { direction: "down", map: "", offset: 0 };
        setMapData((prev) =>
            prev
                ? {
                      ...prev,
                      connections: [...(prev.connections as Connection[]), c],
                  }
                : prev,
        );
        setIsDirty(true);
    }, []);
    const handleConnectionDelete = useCallback((idx: number) => {
        setMapData((prev) =>
            prev
                ? {
                      ...prev,
                      connections: (prev.connections as Connection[]).filter(
                          (_, i) => i !== idx,
                      ),
                  }
                : prev,
        );
        setIsDirty(true);
    }, []);
    const handleConnectionChange = useCallback(
        (idx: number, field: keyof Connection, value: string | number) => {
            setMapData((prev) => {
                if (!prev) return prev;
                const conns = [...(prev.connections as Connection[])];
                conns[idx] = { ...conns[idx], [field]: value };
                return { ...prev, connections: conns };
            });
            setIsDirty(true);
        },
        [],
    );

    // ── Filtered map list ────────────────────────────────────────────────────
    const filteredMaps = maps.filter(
        (m) =>
            !searchQuery ||
            m.name.toLowerCase().includes(searchQuery.toLowerCase()),
    );

    // ── Delete map handler ───────────────────────────────────────────────────
    const handleDeleteMap = useCallback(
        (name: string) => {
            setDeletingMap(true);
            invoke<{ deleted: string; connections_cleaned: string[] }>(
                "delete_map",
                { projectPath, mapName: name },
            )
                .then(({ connections_cleaned }) => {
                    // Deselect if we deleted the active map
                    if (selectedName === name) {
                        setSelectedName(null);
                        setMapData(null);
                        setAtlas(null);
                        setGrid([]);
                        setIsDirty(false);
                    }
                    // Reload map list
                    return invoke<MapEntry[]>("read_map_list", {
                        projectPath,
                    }).then((list) => {
                        setMaps(list);
                        if (connections_cleaned.length > 0) {
                            console.info(
                                `Removed connections in: ${connections_cleaned.join(", ")}`,
                            );
                        }
                    });
                })
                .catch((e) => console.error("delete_map failed:", e))
                .finally(() => {
                    setDeletingMap(false);
                    setConfirmDeleteMap(null);
                });
        },
        [projectPath, selectedName],
    );

    // ── Render ───────────────────────────────────────────────────────────────
    return (
        <>
            <NewMapDialog
                open={showNewMapDialog}
                onClose={() => setShowNewMapDialog(false)}
                projectPath={projectPath}
                onCreated={(newMapName) => {
                    // Reload map list then auto-select the new map
                    invoke<MapEntry[]>("read_map_list", { projectPath }).then(
                        (list) => {
                            setMaps(list);
                            selectMap(newMapName);
                        },
                    );
                }}
            />
            {/* Confirm-back dialog (unsaved changes) */}
            {confirmBack && (
                <div className="fixed inset-0 z-50 flex items-center justify-center">
                    <div
                        className="absolute inset-0 bg-black/60"
                        onClick={() => setConfirmBack(false)}
                    />
                    <div className="relative z-10 w-80 rounded-lg border border-slate-700 bg-slate-900 p-6 shadow-xl">
                        <h2 className="text-sm font-semibold text-slate-100 mb-2">
                            Unsaved changes
                        </h2>
                        <p className="text-xs text-slate-400 mb-5">
                            Your map has unsaved changes. Discard them and
                            return to the region overview?
                        </p>
                        <div className="flex justify-end gap-2">
                            <button
                                className="px-3 py-1.5 text-xs rounded text-slate-300 hover:bg-slate-800 transition-colors"
                                onClick={() => setConfirmBack(false)}
                            >
                                Cancel
                            </button>
                            <button
                                className="px-3 py-1.5 text-xs rounded bg-slate-700 hover:bg-slate-600 text-slate-100 transition-colors"
                                onClick={() => {
                                    setConfirmBack(false);
                                    clearMapSelection();
                                }}
                            >
                                Discard &amp; Go Back
                            </button>
                        </div>
                    </div>
                </div>
            )}
            <div className="flex h-full w-full overflow-hidden">
                {/* ── Left: Map list ─────────────────────────────────────────────── */}
                <div className="w-64 shrink-0 border-r border-slate-800 flex flex-col">
                    {/* Search bar */}
                    <div className="p-2 border-b border-slate-800 flex gap-1">
                        <div className="relative flex-1">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-500 pointer-events-none" />
                            <input
                                type="text"
                                placeholder="Search maps…"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full bg-slate-800 border border-slate-700 rounded-md pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-violet-500"
                            />
                        </div>
                        <button
                            title="New Map"
                            onClick={() => setShowNewMapDialog(true)}
                            className="shrink-0 w-7 h-7 flex items-center justify-center rounded-md bg-violet-600/20 hover:bg-violet-600/40 text-violet-400 transition-colors"
                        >
                            <Plus className="h-3.5 w-3.5" />
                        </button>
                    </div>

                    {/* List */}
                    <div className="flex-1 overflow-y-auto text-xs">
                        {mapsLoading && (
                            <div className="flex items-center gap-2 p-3 text-slate-500">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Loading maps…
                            </div>
                        )}
                        {mapsError && (
                            <div className="p-3 text-red-400 text-xs">
                                {mapsError}
                            </div>
                        )}
                        {filteredMaps.map((m) =>
                            confirmDeleteMap === m.name ? (
                                /* ── Inline delete confirmation ── */
                                <div
                                    key={m.name}
                                    className="px-3 py-1.5 bg-red-950/40 border-l-2 border-red-600 text-xs"
                                >
                                    <p className="text-red-300 truncate mb-1.5">
                                        Delete{" "}
                                        <span className="font-medium">
                                            {m.name}
                                        </span>
                                        ?
                                    </p>
                                    <div className="flex gap-1.5">
                                        <button
                                            disabled={deletingMap}
                                            onClick={() =>
                                                handleDeleteMap(m.name)
                                            }
                                            className="flex-1 flex items-center justify-center gap-1 rounded py-0.5 bg-red-600 hover:bg-red-500 text-white font-medium transition-colors disabled:opacity-50"
                                        >
                                            {deletingMap ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                            ) : (
                                                <Trash2 className="h-3 w-3" />
                                            )}
                                            Delete
                                        </button>
                                        <button
                                            disabled={deletingMap}
                                            onClick={() =>
                                                setConfirmDeleteMap(null)
                                            }
                                            className="flex-1 rounded py-0.5 bg-slate-700 hover:bg-slate-600 text-slate-300 transition-colors disabled:opacity-50"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                /* ── Normal map row ── */
                                <div
                                    key={m.name}
                                    className={cn(
                                        "group flex items-center transition-colors",
                                        selectedName === m.name
                                            ? "bg-violet-600/25"
                                            : "hover:bg-slate-800",
                                    )}
                                >
                                    <button
                                        onClick={() => selectMap(m.name)}
                                        className={cn(
                                            "flex-1 text-left px-3 py-1.5 truncate text-xs transition-colors",
                                            selectedName === m.name
                                                ? "text-violet-200"
                                                : "text-slate-400 group-hover:text-slate-200",
                                        )}
                                    >
                                        {m.name}
                                    </button>
                                    <button
                                        title={`Delete ${m.name}`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setConfirmDeleteMap(m.name);
                                        }}
                                        className="opacity-0 group-hover:opacity-100 mr-1.5 p-1 rounded text-slate-500 hover:text-red-400 hover:bg-red-900/30 transition-all"
                                    >
                                        <Trash2 className="h-3 w-3" />
                                    </button>
                                </div>
                            ),
                        )}
                        {!mapsLoading &&
                            filteredMaps.length === 0 &&
                            !mapsError && (
                                <p className="text-center text-slate-600 p-4">
                                    No maps found
                                </p>
                            )}
                    </div>

                    {/* Map count */}
                    <div className="border-t border-slate-800 px-3 py-1.5 text-xs text-slate-600">
                        {filteredMaps.length} / {maps.length} maps
                    </div>
                </div>

                {/* ── Right: canvas + picker ─────────────────────────────────────── */}
                <div className="flex flex-col flex-1 overflow-hidden">
                    {mapData && (
                        <>
                            {/* Toolbar */}
                            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-800 shrink-0">
                                {/* Back to overview */}
                                {selectedName && (
                                    <button
                                        onClick={handleBack}
                                        title="Return to region overview"
                                        className="flex items-center gap-0.5 text-xs text-slate-400 hover:text-slate-200 transition-colors mr-1 shrink-0"
                                    >
                                        <ChevronLeft className="h-3.5 w-3.5" />
                                        Region Map
                                    </button>
                                )}
                                {/* Mode toggle */}
                                {mapData && (
                                    <div className="flex items-center gap-0.5 rounded-md border border-slate-700 overflow-hidden ml-3 flex-wrap">
                                        {(
                                            [
                                                ["tiles", "🗺 Tiles"],
                                                ["collision", "⬛ Collision"],
                                                ["warps", "🚪 Warps"],
                                                ["objects", "👤 NPCs"],
                                                ["bg_events", "📋 Signs"],
                                                ["coord_events", "↕ Triggers"],
                                                ["encounters", "🌿 Encounters"],
                                                ["metadata", "⚙ Map Info"],
                                            ] as [
                                                (
                                                    | EditorMode
                                                    | "metadata"
                                                    | "encounters"
                                                ),
                                                string,
                                            ][]
                                        ).map(([m, label]) => (
                                            <button
                                                key={m}
                                                onClick={() =>
                                                    setEditorMode(
                                                        m as EditorMode,
                                                    )
                                                }
                                                className={cn(
                                                    "px-2.5 py-1 text-xs font-medium transition-colors",
                                                    editorMode === m
                                                        ? "bg-violet-600 text-white"
                                                        : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                                )}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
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
                                        disabled={
                                            !isDirty || saving || !mapData
                                        }
                                        onClick={saveMap}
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
                        </>
                    )}

                    {/* Error banner */}
                    {mapError && (
                        <div className="flex items-center gap-2 bg-red-950/30 border-b border-red-800/40 px-3 py-2 text-xs text-red-400 shrink-0">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            {mapError}
                        </div>
                    )}

                    {/* Canvas area */}
                    <div className="flex-1 overflow-hidden relative">
                        {(mapLoading || atlasLoading) && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-500 z-10 bg-[#0f0f14]/70">
                                <Loader2 className="h-6 w-6 animate-spin text-violet-400" />
                                <span className="text-sm">
                                    {mapLoading
                                        ? "Loading map data…"
                                        : "Rendering tileset atlas…"}
                                </span>
                                {atlasLoading && (
                                    <span className="text-xs text-slate-600">
                                        This takes ~5 seconds
                                    </span>
                                )}
                            </div>
                        )}

                        {mapData && atlas && (
                            <MapCanvas
                                mapData={mapData}
                                atlas={atlas}
                                grid={grid}
                                onGridChange={handleGridChange}
                                selectedMetatile={selectedMetatile}
                                mode={editorMode as EditorMode}
                                selectedCollision={selectedCollision}
                                tileTool={tileTool}
                                onSelectMetatile={setSelectedMetatile}
                                onSelectCollision={setSelectedCollision}
                                showGrid={showGrid}
                                multiTileBrush={multiTileBrush}
                                onMultiTileBrushCapture={(brush) => {
                                    setMultiTileBrush(brush);
                                    setTileTool("pencil");
                                }}
                                warps={warps}
                                selectedWarpIdx={selectedWarpIdx}
                                onWarpSelect={setSelectedWarpIdx}
                                onWarpPlace={handleWarpPlace}
                                onWarpMove={handleWarpMove}
                                objectEvents={objectEvents}
                                selectedObjectIdx={selectedObjectIdx}
                                onObjectSelect={setSelectedObjectIdx}
                                onObjectPlace={handleObjectPlace}
                                onObjectMove={handleObjectMove}
                                bgEvents={bgEvents}
                                selectedBgIdx={selectedBgIdx}
                                onBgSelect={setSelectedBgIdx}
                                onBgPlace={handleBgPlace}
                                onBgMove={handleBgMove}
                                coordEvents={coordEvents}
                                selectedCoordIdx={selectedCoordIdx}
                                onCoordSelect={setSelectedCoordIdx}
                                onCoordPlace={handleCoordPlace}
                                onCoordMove={handleCoordMove}
                            />
                        )}

                        {!selectedName && !mapLoading && (
                            <div className="absolute inset-0 flex flex-col">
                                <RegionMap
                                    projectPath={projectPath}
                                    onNavigateMap={selectMap}
                                />
                            </div>
                        )}

                        {/* Floating tool controls */}
                        {mapData && (
                            <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1.5">
                                {(editorMode === "tiles" ||
                                    editorMode === "collision") && (
                                    <div className="flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-900/90 shadow-lg overflow-hidden">
                                        {(
                                            [
                                                [
                                                    "pencil",
                                                    "✏️",
                                                    "Pencil (drag to paint)",
                                                ],
                                                ["fill", "🪣", "Flood fill"],
                                                ["rect", "▭", "Rectangle fill"],
                                                [
                                                    "select",
                                                    "⬚",
                                                    "Select region → stamp brush",
                                                ],
                                            ] as [
                                                (
                                                    | "pencil"
                                                    | "fill"
                                                    | "rect"
                                                    | "select"
                                                ),
                                                string,
                                                string,
                                            ][]
                                        ).map(([tool, icon, tip]) => (
                                            <button
                                                key={tool}
                                                title={tip}
                                                onClick={() =>
                                                    setTileTool(tool)
                                                }
                                                className={cn(
                                                    "px-2.5 py-1.5 text-sm transition-colors",
                                                    tileTool === tool
                                                        ? "bg-violet-600 text-white"
                                                        : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                                )}
                                            >
                                                {icon}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                <button
                                    title={showGrid ? "Hide grid" : "Show grid"}
                                    onClick={() => setShowGrid((v) => !v)}
                                    className={cn(
                                        "px-2.5 py-2 rounded-lg border shadow-lg transition-colors",
                                        showGrid
                                            ? "border-violet-500 bg-violet-600/20 text-violet-300"
                                            : "border-slate-700 bg-slate-900/90 text-slate-500 hover:border-slate-500 hover:text-slate-300",
                                    )}
                                >
                                    <Grid2x2 className="h-4 w-4" />
                                </button>
                                {multiTileBrush && (
                                    <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-800/30 border border-cyan-700/50 shadow-lg text-xs text-cyan-300">
                                        <span>
                                            Brush {multiTileBrush.w}×
                                            {multiTileBrush.h}
                                        </span>
                                        <button
                                            title="Clear brush"
                                            onClick={() => {
                                                setMultiTileBrush(null);
                                                setTileTool("pencil");
                                            }}
                                            className="ml-0.5 text-cyan-400 hover:text-cyan-200"
                                        >
                                            ×
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* ── Right panel — content depends on mode ────────────────────────── */}
                {atlas && editorMode === "tiles" && (
                    <div className="shrink-0 border-l border-slate-800 overflow-y-auto">
                        <MetatilePicker
                            atlas={atlas}
                            selected={selectedMetatile}
                            onSelect={setSelectedMetatile}
                        />
                    </div>
                )}

                {editorMode === "collision" && (
                    <div className="w-44 shrink-0 border-l border-slate-800 flex flex-col p-3 gap-3">
                        <p className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                            Collision
                        </p>
                        {(
                            [
                                {
                                    value: 0,
                                    label: "Passable",
                                    color: "bg-green-500/60",
                                },
                                {
                                    value: 1,
                                    label: "Blocked",
                                    color: "bg-red-500/60",
                                },
                                {
                                    value: 2,
                                    label: "Surf / Water",
                                    color: "bg-blue-500/60",
                                },
                                {
                                    value: 3,
                                    label: "Ledge / Slope",
                                    color: "bg-orange-500/60",
                                },
                            ] as const
                        ).map(({ value, label, color }) => (
                            <button
                                key={value}
                                onClick={() => setSelectedCollision(value)}
                                className={cn(
                                    "flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors border",
                                    selectedCollision === value
                                        ? "border-violet-500 bg-violet-600/20 text-violet-200"
                                        : "border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200",
                                )}
                            >
                                <span
                                    className={cn(
                                        "w-4 h-4 rounded-sm shrink-0",
                                        color,
                                    )}
                                />
                                {label}
                            </button>
                        ))}
                        <p className="text-[10px] text-slate-600 mt-auto">
                            Click / drag to paint terrain passability.
                        </p>
                    </div>
                )}

                {editorMode === "warps" && (
                    <div className="w-72 shrink-0 border-l border-slate-800 flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800">
                            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                                Warps ({warps.length})
                            </p>
                            <button
                                title="Add warp"
                                onClick={() => handleWarpPlace(0, 0)}
                                className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-200"
                            >
                                <Plus className="h-3.5 w-3.5" />
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto text-xs divide-y divide-slate-800">
                            {warps.length === 0 && (
                                <p className="text-slate-600 p-3 text-center">
                                    Click a tile to place a warp.
                                </p>
                            )}
                            {warps.map((w, i) => (
                                <button
                                    key={i}
                                    onClick={() =>
                                        setSelectedWarpIdx(
                                            i === selectedWarpIdx ? null : i,
                                        )
                                    }
                                    className={cn(
                                        "w-full text-left px-3 py-1.5 transition-colors",
                                        selectedWarpIdx === i
                                            ? "bg-yellow-600/20 text-yellow-200"
                                            : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                    )}
                                >
                                    <span className="font-mono text-slate-500 mr-1.5">
                                        #{i}
                                    </span>
                                    ({w.x},{w.y}) →{" "}
                                    {w.dest_map || (
                                        <span className="text-red-400/80 italic">
                                            no dest
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                        {selectedWarpIdx !== null && warps[selectedWarpIdx] && (
                            <div className="border-t border-slate-800 p-3 flex flex-col gap-2 text-xs bg-slate-900/50">
                                <div className="flex items-center justify-between mb-1">
                                    <span className="font-semibold text-slate-300">
                                        Warp #{selectedWarpIdx}
                                    </span>
                                    <button
                                        onClick={() =>
                                            handleWarpDelete(selectedWarpIdx)
                                        }
                                        className="p-1 rounded hover:bg-red-900/40 text-slate-500 hover:text-red-400"
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                                <label className="flex flex-col gap-0.5">
                                    <span className="text-slate-500">
                                        Position (X, Y)
                                    </span>
                                    <div className="flex gap-1">
                                        <input
                                            type="number"
                                            value={warps[selectedWarpIdx].x}
                                            onChange={(e) =>
                                                handleWarpFieldChange(
                                                    selectedWarpIdx,
                                                    "x",
                                                    parseInt(e.target.value) ||
                                                        0,
                                                )
                                            }
                                            className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 focus:outline-none focus:border-violet-500"
                                        />
                                        <input
                                            type="number"
                                            value={warps[selectedWarpIdx].y}
                                            onChange={(e) =>
                                                handleWarpFieldChange(
                                                    selectedWarpIdx,
                                                    "y",
                                                    parseInt(e.target.value) ||
                                                        0,
                                                )
                                            }
                                            className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 focus:outline-none focus:border-violet-500"
                                        />
                                    </div>
                                </label>
                                <label className="flex flex-col gap-0.5">
                                    <span className="text-slate-500">
                                        Destination Map
                                    </span>
                                    <input
                                        type="text"
                                        value={warps[selectedWarpIdx].dest_map}
                                        onChange={(e) =>
                                            handleWarpFieldChange(
                                                selectedWarpIdx,
                                                "dest_map",
                                                e.target.value,
                                            )
                                        }
                                        placeholder="MAP_PALLET_TOWN"
                                        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono placeholder-slate-600 focus:outline-none focus:border-violet-500"
                                    />
                                </label>
                                <label className="flex flex-col gap-0.5">
                                    <span className="text-slate-500">
                                        Destination Warp ID
                                    </span>
                                    <input
                                        type="text"
                                        value={
                                            warps[selectedWarpIdx].dest_warp_id
                                        }
                                        onChange={(e) =>
                                            handleWarpFieldChange(
                                                selectedWarpIdx,
                                                "dest_warp_id",
                                                e.target.value,
                                            )
                                        }
                                        placeholder="0"
                                        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono placeholder-slate-600 focus:outline-none focus:border-violet-500"
                                    />
                                </label>
                                <label className="flex flex-col gap-0.5">
                                    <span className="text-slate-500">
                                        Elevation
                                    </span>
                                    <input
                                        type="number"
                                        value={warps[selectedWarpIdx].elevation}
                                        onChange={(e) =>
                                            handleWarpFieldChange(
                                                selectedWarpIdx,
                                                "elevation",
                                                parseInt(e.target.value) || 0,
                                            )
                                        }
                                        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 focus:outline-none focus:border-violet-500"
                                    />
                                </label>
                                {/* Set as Test Warp */}
                                {onSetTestWarp && selectedName && (
                                    <button
                                        onClick={() =>
                                            onSetTestWarp({
                                                map_name: selectedName,
                                                warp_idx: selectedWarpIdx,
                                                x: warps[selectedWarpIdx].x,
                                                y: warps[selectedWarpIdx].y,
                                            })
                                        }
                                        className="flex items-center gap-1.5 mt-1 px-3 py-1.5 rounded bg-yellow-700/60 hover:bg-yellow-600/70 text-yellow-200 text-xs font-medium transition-colors w-full justify-center"
                                        title="Save this warp as the emulator test start position"
                                    >
                                        <Crosshair className="h-3.5 w-3.5" />
                                        Set as Test Warp
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* ── NPCs panel ─────────────────────────────────────────────────────── */}
                {editorMode === "objects" && (
                    <div className="w-80 shrink-0 border-l border-slate-800 flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800">
                            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                                NPCs ({objectEvents.length})
                            </p>
                            <button
                                title="Add NPC"
                                onClick={() => handleObjectPlace(0, 0)}
                                className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-200"
                            >
                                <Plus className="h-3.5 w-3.5" />
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto text-xs divide-y divide-slate-800">
                            {objectEvents.length === 0 && (
                                <p className="text-slate-600 p-3 text-center">
                                    Click a tile to place an NPC.
                                </p>
                            )}
                            {objectEvents.map((o, i) => (
                                <button
                                    key={i}
                                    onClick={() =>
                                        setSelectedObjectIdx(
                                            i === selectedObjectIdx ? null : i,
                                        )
                                    }
                                    className={cn(
                                        "w-full text-left px-3 py-1.5 transition-colors",
                                        selectedObjectIdx === i
                                            ? "bg-yellow-600/20 text-yellow-200"
                                            : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                    )}
                                >
                                    <span className="font-mono text-slate-500 mr-1.5">
                                        #{i}
                                    </span>
                                    <span className="truncate">
                                        {o.local_id || o.graphics_id} ({o.x},
                                        {o.y})
                                    </span>
                                </button>
                            ))}
                        </div>
                        {selectedObjectIdx !== null &&
                            objectEvents[selectedObjectIdx] &&
                            (() => {
                                const o = objectEvents[selectedObjectIdx];
                                const f = (
                                    field: keyof ObjectEvent,
                                    val: string | number,
                                ) =>
                                    handleObjectFieldChange(
                                        selectedObjectIdx,
                                        field,
                                        val,
                                    );
                                const inp =
                                    "w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono placeholder-slate-600 focus:outline-none focus:border-violet-500 text-xs";
                                const GFX_IDS = [
                                    "OBJ_EVENT_GFX_BOY",
                                    "OBJ_EVENT_GFX_GIRL",
                                    "OBJ_EVENT_GFX_YOUNGSTER",
                                    "OBJ_EVENT_GFX_LASS",
                                    "OBJ_EVENT_GFX_WOMAN_1",
                                    "OBJ_EVENT_GFX_WOMAN_2",
                                    "OBJ_EVENT_GFX_WOMAN_3",
                                    "OBJ_EVENT_GFX_WORKER_F",
                                    "OBJ_EVENT_GFX_FAT_MAN",
                                    "OBJ_EVENT_GFX_OLD_MAN_1",
                                    "OBJ_EVENT_GFX_OLD_MAN_2",
                                    "OBJ_EVENT_GFX_HIKER",
                                    "OBJ_EVENT_GFX_BUG_CATCHER",
                                    "OBJ_EVENT_GFX_SCIENTIST",
                                    "OBJ_EVENT_GFX_PROF_OAK",
                                    "OBJ_EVENT_GFX_BROCK",
                                    "OBJ_EVENT_GFX_CAMPER",
                                    "OBJ_EVENT_GFX_GYM_GUY",
                                    "OBJ_EVENT_GFX_CLERK",
                                    "OBJ_EVENT_GFX_LANCE",
                                    "OBJ_EVENT_GFX_COOLTRAINER_M",
                                    "OBJ_EVENT_GFX_COOLTRAINER_F",
                                    "OBJ_EVENT_GFX_CHANNELER",
                                    "OBJ_EVENT_GFX_ROCKET_M",
                                    "OBJ_EVENT_GFX_LITTLE_GIRL",
                                    "OBJ_EVENT_GFX_ITEM_BALL",
                                    "OBJ_EVENT_GFX_ROCK_SMASH_ROCK",
                                    "OBJ_EVENT_GFX_PUSHABLE_BOULDER",
                                    "OBJ_EVENT_GFX_CUT_TREE",
                                    "OBJ_EVENT_GFX_VAR_0",
                                ];
                                const MOVE_TYPES = [
                                    "MOVEMENT_TYPE_FACE_DOWN",
                                    "MOVEMENT_TYPE_FACE_UP",
                                    "MOVEMENT_TYPE_FACE_LEFT",
                                    "MOVEMENT_TYPE_FACE_RIGHT",
                                    "MOVEMENT_TYPE_FACE_DOWN_AND_LEFT",
                                    "MOVEMENT_TYPE_FACE_DOWN_AND_UP",
                                    "MOVEMENT_TYPE_LOOK_AROUND",
                                    "MOVEMENT_TYPE_WANDER_AROUND",
                                    "MOVEMENT_TYPE_WANDER_UP_AND_DOWN",
                                    "MOVEMENT_TYPE_WANDER_LEFT_AND_RIGHT",
                                    "MOVEMENT_TYPE_WALK_SEQUENCE_LEFT_DOWN_RIGHT_UP",
                                    "MOVEMENT_TYPE_WALK_SEQUENCE_RIGHT_DOWN_LEFT_UP",
                                ];
                                return (
                                    <div className="border-t border-slate-800 p-3 flex flex-col gap-2 text-xs bg-slate-900/50 overflow-y-auto max-h-[55%]">
                                        <div className="flex items-center justify-between">
                                            <span className="font-semibold text-slate-300">
                                                NPC #{selectedObjectIdx}
                                            </span>
                                            <button
                                                onClick={() =>
                                                    handleObjectDelete(
                                                        selectedObjectIdx,
                                                    )
                                                }
                                                className="p-1 rounded hover:bg-red-900/40 text-slate-500 hover:text-red-400"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                        </div>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Local ID
                                            </span>
                                            <input
                                                className={inp}
                                                value={o.local_id}
                                                onChange={(e) =>
                                                    f(
                                                        "local_id",
                                                        e.target.value,
                                                    )
                                                }
                                                placeholder="LOCALID_NPC_0"
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Graphics
                                            </span>
                                            <select
                                                className={inp}
                                                value={o.graphics_id}
                                                onChange={(e) =>
                                                    f(
                                                        "graphics_id",
                                                        e.target.value,
                                                    )
                                                }
                                            >
                                                {GFX_IDS.map((g) => (
                                                    <option key={g} value={g}>
                                                        {g.replace(
                                                            "OBJ_EVENT_GFX_",
                                                            "",
                                                        )}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Position (X, Y)
                                            </span>
                                            <div className="flex gap-1">
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={o.x}
                                                    onChange={(e) =>
                                                        f(
                                                            "x",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 0,
                                                        )
                                                    }
                                                />
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={o.y}
                                                    onChange={(e) =>
                                                        f(
                                                            "y",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 0,
                                                        )
                                                    }
                                                />
                                            </div>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Movement Type
                                            </span>
                                            <select
                                                className={inp}
                                                value={o.movement_type}
                                                onChange={(e) =>
                                                    f(
                                                        "movement_type",
                                                        e.target.value,
                                                    )
                                                }
                                            >
                                                {MOVE_TYPES.map((m) => (
                                                    <option key={m} value={m}>
                                                        {m.replace(
                                                            "MOVEMENT_TYPE_",
                                                            "",
                                                        )}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Range (X, Y)
                                            </span>
                                            <div className="flex gap-1">
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={o.movement_range_x}
                                                    onChange={(e) =>
                                                        f(
                                                            "movement_range_x",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 1,
                                                        )
                                                    }
                                                />
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={o.movement_range_y}
                                                    onChange={(e) =>
                                                        f(
                                                            "movement_range_y",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 1,
                                                        )
                                                    }
                                                />
                                            </div>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Trainer Type
                                            </span>
                                            <select
                                                className={inp}
                                                value={o.trainer_type}
                                                onChange={(e) =>
                                                    f(
                                                        "trainer_type",
                                                        e.target.value,
                                                    )
                                                }
                                            >
                                                {[
                                                    "TRAINER_TYPE_NONE",
                                                    "TRAINER_TYPE_NORMAL",
                                                    "TRAINER_TYPE_SEE_ALL_DIRECTIONS",
                                                ].map((t) => (
                                                    <option key={t} value={t}>
                                                        {t.replace(
                                                            "TRAINER_TYPE_",
                                                            "",
                                                        )}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                        {o.trainer_type !==
                                            "TRAINER_TYPE_NONE" && (
                                            <label className="flex flex-col gap-0.5">
                                                <span className="text-slate-500">
                                                    Sight Range
                                                </span>
                                                <input
                                                    className={inp}
                                                    value={
                                                        o.trainer_sight_or_berry_tree_id
                                                    }
                                                    onChange={(e) =>
                                                        f(
                                                            "trainer_sight_or_berry_tree_id",
                                                            e.target.value,
                                                        )
                                                    }
                                                />
                                            </label>
                                        )}
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Script
                                            </span>
                                            <input
                                                className={inp}
                                                value={o.script}
                                                onChange={(e) =>
                                                    f("script", e.target.value)
                                                }
                                                placeholder="MapName_EventScript_Name"
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Flag
                                            </span>
                                            <input
                                                className={inp}
                                                value={o.flag}
                                                onChange={(e) =>
                                                    f("flag", e.target.value)
                                                }
                                                placeholder="0"
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Elevation
                                            </span>
                                            <input
                                                type="number"
                                                className={inp}
                                                value={o.elevation}
                                                onChange={(e) =>
                                                    f(
                                                        "elevation",
                                                        parseInt(
                                                            e.target.value,
                                                        ) || 0,
                                                    )
                                                }
                                            />
                                        </label>
                                    </div>
                                );
                            })()}
                    </div>
                )}

                {/* ── BG Events panel ────────────────────────────────────────────────── */}
                {editorMode === "bg_events" && (
                    <div className="w-72 shrink-0 border-l border-slate-800 flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800">
                            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                                Signs & Items ({bgEvents.length})
                            </p>
                            <button
                                title="Add Sign"
                                onClick={() => handleBgPlace(0, 0)}
                                className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-200"
                            >
                                <Plus className="h-3.5 w-3.5" />
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto text-xs divide-y divide-slate-800">
                            {bgEvents.length === 0 && (
                                <p className="text-slate-600 p-3 text-center">
                                    Click a tile to place an event.
                                </p>
                            )}
                            {bgEvents.map((b, i) => (
                                <button
                                    key={i}
                                    onClick={() =>
                                        setSelectedBgIdx(
                                            i === selectedBgIdx ? null : i,
                                        )
                                    }
                                    className={cn(
                                        "w-full text-left px-3 py-1.5 transition-colors",
                                        selectedBgIdx === i
                                            ? "bg-yellow-600/20 text-yellow-200"
                                            : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                    )}
                                >
                                    <span className="font-mono text-slate-500 mr-1.5">
                                        #{i}
                                    </span>
                                    <span
                                        className={cn(
                                            "mr-1.5 px-1 rounded text-[9px] font-bold",
                                            b.type === "hidden_item"
                                                ? "bg-orange-800/60 text-orange-300"
                                                : "bg-yellow-800/60 text-yellow-300",
                                        )}
                                    >
                                        {b.type === "hidden_item"
                                            ? "ITEM"
                                            : "SIGN"}
                                    </span>
                                    ({b.x},{b.y})
                                </button>
                            ))}
                        </div>
                        {selectedBgIdx !== null &&
                            bgEvents[selectedBgIdx] &&
                            (() => {
                                const b = bgEvents[selectedBgIdx];
                                const inp =
                                    "w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono placeholder-slate-600 focus:outline-none focus:border-violet-500 text-xs";
                                return (
                                    <div className="border-t border-slate-800 p-3 flex flex-col gap-2 text-xs bg-slate-900/50 overflow-y-auto max-h-[55%]">
                                        <div className="flex items-center justify-between">
                                            <span className="font-semibold text-slate-300">
                                                Event #{selectedBgIdx}
                                            </span>
                                            <button
                                                onClick={() =>
                                                    handleBgDelete(
                                                        selectedBgIdx,
                                                    )
                                                }
                                                className="p-1 rounded hover:bg-red-900/40 text-slate-500 hover:text-red-400"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                        </div>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Type
                                            </span>
                                            <select
                                                className={inp}
                                                value={b.type}
                                                onChange={(e) =>
                                                    handleBgTypeChange(
                                                        selectedBgIdx,
                                                        e.target.value as
                                                            | "sign"
                                                            | "hidden_item",
                                                    )
                                                }
                                            >
                                                <option value="sign">
                                                    Sign
                                                </option>
                                                <option value="hidden_item">
                                                    Hidden Item
                                                </option>
                                            </select>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Position (X, Y)
                                            </span>
                                            <div className="flex gap-1">
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={b.x}
                                                    onChange={(e) =>
                                                        handleBgFieldChange(
                                                            selectedBgIdx,
                                                            "x",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 0,
                                                        )
                                                    }
                                                />
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={b.y}
                                                    onChange={(e) =>
                                                        handleBgFieldChange(
                                                            selectedBgIdx,
                                                            "y",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 0,
                                                        )
                                                    }
                                                />
                                            </div>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Elevation
                                            </span>
                                            <input
                                                type="number"
                                                className={inp}
                                                value={b.elevation}
                                                onChange={(e) =>
                                                    handleBgFieldChange(
                                                        selectedBgIdx,
                                                        "elevation",
                                                        parseInt(
                                                            e.target.value,
                                                        ) || 0,
                                                    )
                                                }
                                            />
                                        </label>
                                        {b.type === "sign" && (
                                            <>
                                                <label className="flex flex-col gap-0.5">
                                                    <span className="text-slate-500">
                                                        Player Face Dir
                                                    </span>
                                                    <select
                                                        className={inp}
                                                        value={
                                                            (b as BgEventSign)
                                                                .player_facing_dir
                                                        }
                                                        onChange={(e) =>
                                                            handleBgFieldChange(
                                                                selectedBgIdx,
                                                                "player_facing_dir",
                                                                e.target.value,
                                                            )
                                                        }
                                                    >
                                                        {[
                                                            "BG_EVENT_PLAYER_FACING_ANY",
                                                            "BG_EVENT_PLAYER_FACING_UP",
                                                            "BG_EVENT_PLAYER_FACING_DOWN",
                                                            "BG_EVENT_PLAYER_FACING_LEFT",
                                                            "BG_EVENT_PLAYER_FACING_RIGHT",
                                                        ].map((d) => (
                                                            <option
                                                                key={d}
                                                                value={d}
                                                            >
                                                                {d.replace(
                                                                    "BG_EVENT_PLAYER_FACING_",
                                                                    "",
                                                                )}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </label>
                                                <label className="flex flex-col gap-0.5">
                                                    <span className="text-slate-500">
                                                        Script
                                                    </span>
                                                    <input
                                                        className={inp}
                                                        value={
                                                            (b as BgEventSign)
                                                                .script
                                                        }
                                                        onChange={(e) =>
                                                            handleBgFieldChange(
                                                                selectedBgIdx,
                                                                "script",
                                                                e.target.value,
                                                            )
                                                        }
                                                        placeholder="MapName_EventScript_Sign"
                                                    />
                                                </label>
                                            </>
                                        )}
                                        {b.type === "hidden_item" && (
                                            <>
                                                <label className="flex flex-col gap-0.5">
                                                    <span className="text-slate-500">
                                                        Item
                                                    </span>
                                                    <input
                                                        className={inp}
                                                        value={
                                                            (
                                                                b as BgEventHiddenItem
                                                            ).item
                                                        }
                                                        onChange={(e) =>
                                                            handleBgFieldChange(
                                                                selectedBgIdx,
                                                                "item",
                                                                e.target.value,
                                                            )
                                                        }
                                                        placeholder="ITEM_POTION"
                                                    />
                                                </label>
                                                <label className="flex flex-col gap-0.5">
                                                    <span className="text-slate-500">
                                                        Quantity
                                                    </span>
                                                    <input
                                                        type="number"
                                                        className={inp}
                                                        value={
                                                            (
                                                                b as BgEventHiddenItem
                                                            ).quantity
                                                        }
                                                        onChange={(e) =>
                                                            handleBgFieldChange(
                                                                selectedBgIdx,
                                                                "quantity",
                                                                parseInt(
                                                                    e.target
                                                                        .value,
                                                                ) || 1,
                                                            )
                                                        }
                                                    />
                                                </label>
                                                <label className="flex flex-col gap-0.5">
                                                    <span className="text-slate-500">
                                                        Flag
                                                    </span>
                                                    <input
                                                        className={inp}
                                                        value={
                                                            (
                                                                b as BgEventHiddenItem
                                                            ).flag
                                                        }
                                                        onChange={(e) =>
                                                            handleBgFieldChange(
                                                                selectedBgIdx,
                                                                "flag",
                                                                e.target.value,
                                                            )
                                                        }
                                                        placeholder="FLAG_HIDDEN_ITEM_..."
                                                    />
                                                </label>
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={
                                                            (
                                                                b as BgEventHiddenItem
                                                            ).underfoot
                                                        }
                                                        onChange={(e) =>
                                                            handleBgFieldChange(
                                                                selectedBgIdx,
                                                                "underfoot",
                                                                e.target
                                                                    .checked,
                                                            )
                                                        }
                                                        className="accent-violet-500"
                                                    />
                                                    <span className="text-slate-400">
                                                        Underfoot
                                                    </span>
                                                </label>
                                            </>
                                        )}
                                    </div>
                                );
                            })()}
                    </div>
                )}

                {/* ── Coord Triggers panel ───────────────────────────────────────────── */}
                {editorMode === "coord_events" && (
                    <div className="w-72 shrink-0 border-l border-slate-800 flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800">
                            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                                Triggers ({coordEvents.length})
                            </p>
                            <button
                                title="Add Trigger"
                                onClick={() => handleCoordPlace(0, 0)}
                                className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-200"
                            >
                                <Plus className="h-3.5 w-3.5" />
                            </button>
                        </div>
                        <div className="flex-1 overflow-y-auto text-xs divide-y divide-slate-800">
                            {coordEvents.length === 0 && (
                                <p className="text-slate-600 p-3 text-center">
                                    Click a tile to place a trigger.
                                </p>
                            )}
                            {coordEvents.map((c, i) => (
                                <button
                                    key={i}
                                    onClick={() =>
                                        setSelectedCoordIdx(
                                            i === selectedCoordIdx ? null : i,
                                        )
                                    }
                                    className={cn(
                                        "w-full text-left px-3 py-1.5 transition-colors",
                                        selectedCoordIdx === i
                                            ? "bg-yellow-600/20 text-yellow-200"
                                            : "text-slate-400 hover:bg-slate-800 hover:text-slate-200",
                                    )}
                                >
                                    <span className="font-mono text-slate-500 mr-1.5">
                                        #{i}
                                    </span>
                                    ({c.x},{c.y}){" "}
                                    {c.var || (
                                        <span className="italic text-slate-600">
                                            no var
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                        {selectedCoordIdx !== null &&
                            coordEvents[selectedCoordIdx] &&
                            (() => {
                                const c = coordEvents[selectedCoordIdx];
                                const inp =
                                    "w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono placeholder-slate-600 focus:outline-none focus:border-violet-500 text-xs";
                                const f = (
                                    field: keyof CoordEvent,
                                    val: string | number,
                                ) =>
                                    handleCoordFieldChange(
                                        selectedCoordIdx,
                                        field,
                                        val,
                                    );
                                return (
                                    <div className="border-t border-slate-800 p-3 flex flex-col gap-2 text-xs bg-slate-900/50">
                                        <div className="flex items-center justify-between">
                                            <span className="font-semibold text-slate-300">
                                                Trigger #{selectedCoordIdx}
                                            </span>
                                            <button
                                                onClick={() =>
                                                    handleCoordDelete(
                                                        selectedCoordIdx,
                                                    )
                                                }
                                                className="p-1 rounded hover:bg-red-900/40 text-slate-500 hover:text-red-400"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                        </div>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Position (X, Y)
                                            </span>
                                            <div className="flex gap-1">
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={c.x}
                                                    onChange={(e) =>
                                                        f(
                                                            "x",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 0,
                                                        )
                                                    }
                                                />
                                                <input
                                                    type="number"
                                                    className={inp}
                                                    value={c.y}
                                                    onChange={(e) =>
                                                        f(
                                                            "y",
                                                            parseInt(
                                                                e.target.value,
                                                            ) || 0,
                                                        )
                                                    }
                                                />
                                            </div>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Variable
                                            </span>
                                            <input
                                                className={inp}
                                                value={c.var}
                                                onChange={(e) =>
                                                    f("var", e.target.value)
                                                }
                                                placeholder="VAR_MAP_SCENE_..."
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Value
                                            </span>
                                            <input
                                                className={inp}
                                                value={c.var_value}
                                                onChange={(e) =>
                                                    f(
                                                        "var_value",
                                                        e.target.value,
                                                    )
                                                }
                                                placeholder="0"
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Script
                                            </span>
                                            <input
                                                className={inp}
                                                value={c.script}
                                                onChange={(e) =>
                                                    f("script", e.target.value)
                                                }
                                                placeholder="MapName_EventScript_Trigger"
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Elevation
                                            </span>
                                            <input
                                                type="number"
                                                className={inp}
                                                value={c.elevation}
                                                onChange={(e) =>
                                                    f(
                                                        "elevation",
                                                        parseInt(
                                                            e.target.value,
                                                        ) || 0,
                                                    )
                                                }
                                            />
                                        </label>
                                    </div>
                                );
                            })()}
                    </div>
                )}

                {/* ── Encounters panel ──────────────────────────────────────────────── */}
                {editorMode === ("encounters" as string) &&
                    selectedName &&
                    (() => {
                        const mapEntry = maps.find(
                            (m) => m.name === selectedName,
                        );
                        if (!mapEntry) return null;
                        return (
                            <div className="w-130 shrink-0 border-l border-slate-800 flex flex-col overflow-hidden">
                                <EncounterMapPanel
                                    projectPath={projectPath}
                                    mapId={mapEntry.id}
                                    mapName={mapEntry.name}
                                />
                            </div>
                        );
                    })()}

                {/* ── Map Info panel ─────────────────────────────────────────────────── */}
                {editorMode === "metadata" && mapData && (
                    <div className="w-80 shrink-0 border-l border-slate-800 flex flex-col overflow-y-auto">
                        <div className="px-3 py-2 border-b border-slate-800">
                            <p className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                                Map Info
                            </p>
                        </div>
                        <div className="p-3 flex flex-col gap-3 text-xs">
                            {(() => {
                                const inp =
                                    "w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200 font-mono placeholder-slate-600 focus:outline-none focus:border-violet-500 text-xs";
                                const chk = (
                                    field: string,
                                    label: string,
                                    val: boolean,
                                ) => (
                                    <label
                                        key={field}
                                        className="flex items-center gap-2 cursor-pointer"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={val}
                                            onChange={(e) =>
                                                handleMetaChange(
                                                    field,
                                                    e.target.checked,
                                                )
                                            }
                                            className="accent-violet-500"
                                        />
                                        <span className="text-slate-400">
                                            {label}
                                        </span>
                                    </label>
                                );
                                return (
                                    <>
                                        {/* Tilesets */}
                                        <div className="flex flex-col gap-1.5">
                                            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                                                Tilesets
                                            </p>
                                            <label className="flex flex-col gap-0.5">
                                                <span className="text-slate-500">
                                                    Primary
                                                </span>
                                                {availableTilesets ? (
                                                    <select
                                                        className={inp}
                                                        value={
                                                            mapData.primary_tileset
                                                        }
                                                        onChange={(e) =>
                                                            handleTilesetChange(
                                                                "primary_tileset",
                                                                e.target.value,
                                                            )
                                                        }
                                                    >
                                                        {availableTilesets.primary.map(
                                                            (t) => (
                                                                <option
                                                                    key={t}
                                                                    value={t}
                                                                >
                                                                    {t}
                                                                </option>
                                                            ),
                                                        )}
                                                    </select>
                                                ) : (
                                                    <input
                                                        className={inp}
                                                        value={
                                                            mapData.primary_tileset
                                                        }
                                                        readOnly
                                                    />
                                                )}
                                            </label>
                                            <label className="flex flex-col gap-0.5">
                                                <span className="text-slate-500">
                                                    Secondary
                                                </span>
                                                {availableTilesets ? (
                                                    <select
                                                        className={inp}
                                                        value={
                                                            mapData.secondary_tileset
                                                        }
                                                        onChange={(e) =>
                                                            handleTilesetChange(
                                                                "secondary_tileset",
                                                                e.target.value,
                                                            )
                                                        }
                                                    >
                                                        {availableTilesets.secondary.map(
                                                            (t) => (
                                                                <option
                                                                    key={t}
                                                                    value={t}
                                                                >
                                                                    {t}
                                                                </option>
                                                            ),
                                                        )}
                                                    </select>
                                                ) : (
                                                    <input
                                                        className={inp}
                                                        value={
                                                            mapData.secondary_tileset
                                                        }
                                                        readOnly
                                                    />
                                                )}
                                            </label>
                                            {atlasLoading && (
                                                <p className="text-[10px] text-violet-400 animate-pulse">
                                                    Reloading atlas…
                                                </p>
                                            )}
                                        </div>

                                        {/* Dimensions / Resize */}
                                        <div className="flex flex-col gap-1.5">
                                            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                                                Dimensions
                                            </p>
                                            <div className="flex items-center gap-1.5">
                                                <label className="flex-1 flex flex-col gap-0.5">
                                                    <span className="text-slate-500">
                                                        Width
                                                    </span>
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        max={512}
                                                        className={inp}
                                                        value={resizeW}
                                                        onChange={(e) =>
                                                            setResizeW(
                                                                e.target.value,
                                                            )
                                                        }
                                                    />
                                                </label>
                                                <label className="flex-1 flex flex-col gap-0.5">
                                                    <span className="text-slate-500">
                                                        Height
                                                    </span>
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        max={512}
                                                        className={inp}
                                                        value={resizeH}
                                                        onChange={(e) =>
                                                            setResizeH(
                                                                e.target.value,
                                                            )
                                                        }
                                                    />
                                                </label>
                                            </div>
                                            <button
                                                disabled={
                                                    resizing ||
                                                    !selectedName ||
                                                    (parseInt(resizeW) ===
                                                        mapData.width &&
                                                        parseInt(resizeH) ===
                                                            mapData.height)
                                                }
                                                onClick={async () => {
                                                    const w = parseInt(resizeW);
                                                    const h = parseInt(resizeH);
                                                    if (
                                                        !w ||
                                                        !h ||
                                                        !selectedName
                                                    )
                                                        return;
                                                    setResizing(true);
                                                    try {
                                                        await invoke(
                                                            "resize_map",
                                                            {
                                                                projectPath,
                                                                mapName:
                                                                    selectedName,
                                                                newWidth: w,
                                                                newHeight: h,
                                                            },
                                                        );
                                                        // Reload map data
                                                        const name =
                                                            selectedName;
                                                        setSelectedName(null);
                                                        await new Promise((r) =>
                                                            setTimeout(r, 50),
                                                        );
                                                        selectMap(name);
                                                    } catch (e) {
                                                        setMapError(
                                                            `Resize failed: ${e}`,
                                                        );
                                                    }
                                                    setResizing(false);
                                                }}
                                                className="flex items-center justify-center gap-1.5 px-3 py-1 rounded bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                            >
                                                {resizing && (
                                                    <Loader2 className="h-3 w-3 animate-spin" />
                                                )}
                                                Resize Map
                                            </button>
                                            <p className="text-[10px] text-slate-600">
                                                New tiles are filled with
                                                metatile 0. Extra tiles are
                                                cropped.
                                            </p>
                                        </div>

                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Music
                                            </span>
                                            <input
                                                className={inp}
                                                value={mapData.music}
                                                onChange={(e) =>
                                                    handleMetaChange(
                                                        "music",
                                                        e.target.value,
                                                    )
                                                }
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Region Map Section
                                            </span>
                                            <input
                                                className={inp}
                                                value={
                                                    mapData.region_map_section
                                                }
                                                onChange={(e) =>
                                                    handleMetaChange(
                                                        "region_map_section",
                                                        e.target.value,
                                                    )
                                                }
                                                placeholder="MAPSEC_..."
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Weather
                                            </span>
                                            <select
                                                className={inp}
                                                value={mapData.weather}
                                                onChange={(e) =>
                                                    handleMetaChange(
                                                        "weather",
                                                        e.target.value,
                                                    )
                                                }
                                            >
                                                {[
                                                    "WEATHER_NONE",
                                                    "WEATHER_SUNNY",
                                                    "WEATHER_CLOUDY",
                                                    "WEATHER_RAIN",
                                                    "WEATHER_SNOW",
                                                    "WEATHER_RAIN_THUNDERSTORM",
                                                    "WEATHER_FOG_HORIZONTAL",
                                                    "WEATHER_VOLCANO_ASH",
                                                    "WEATHER_ABNORMAL",
                                                    "WEATHER_FOG_DIAGONAL",
                                                    "WEATHER_UNDERWATER",
                                                    "WEATHER_SHADE",
                                                    "WEATHER_DROUGHT",
                                                    "WEATHER_DOWNPOUR",
                                                    "WEATHER_UNDERWATER_BUBBLES",
                                                    "WEATHER_ALTERNATING",
                                                    "WEATHER_CLEAR",
                                                ].map((w) => (
                                                    <option key={w} value={w}>
                                                        {w.replace(
                                                            "WEATHER_",
                                                            "",
                                                        )}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Map Type
                                            </span>
                                            <select
                                                className={inp}
                                                value={mapData.map_type}
                                                onChange={(e) =>
                                                    handleMetaChange(
                                                        "map_type",
                                                        e.target.value,
                                                    )
                                                }
                                            >
                                                {[
                                                    "MAP_TYPE_NONE",
                                                    "MAP_TYPE_TOWN",
                                                    "MAP_TYPE_CITY",
                                                    "MAP_TYPE_ROUTE",
                                                    "MAP_TYPE_UNDERGROUND",
                                                    "MAP_TYPE_UNDERWATER",
                                                    "MAP_TYPE_OCEAN_ROUTE",
                                                    "MAP_TYPE_UNKNOWN",
                                                    "MAP_TYPE_INDOOR",
                                                    "MAP_TYPE_SECRET_BASE",
                                                ].map((t) => (
                                                    <option key={t} value={t}>
                                                        {t.replace(
                                                            "MAP_TYPE_",
                                                            "",
                                                        )}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Battle Scene
                                            </span>
                                            <input
                                                className={inp}
                                                value={mapData.battle_scene}
                                                onChange={(e) =>
                                                    handleMetaChange(
                                                        "battle_scene",
                                                        e.target.value,
                                                    )
                                                }
                                            />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                            <span className="text-slate-500">
                                                Floor Number
                                            </span>
                                            <input
                                                type="number"
                                                className={inp}
                                                value={mapData.floor_number}
                                                onChange={(e) =>
                                                    handleMetaChange(
                                                        "floor_number",
                                                        parseInt(
                                                            e.target.value,
                                                        ) || 0,
                                                    )
                                                }
                                            />
                                        </label>
                                        <div className="flex flex-col gap-1.5 pt-1">
                                            {chk(
                                                "requires_flash",
                                                "Requires Flash",
                                                mapData.requires_flash,
                                            )}
                                            {chk(
                                                "allow_cycling",
                                                "Allow Cycling",
                                                mapData.allow_cycling,
                                            )}
                                            {chk(
                                                "allow_escaping",
                                                "Allow Escaping (Dig/Teleport)",
                                                mapData.allow_escaping,
                                            )}
                                            {chk(
                                                "allow_running",
                                                "Allow Running",
                                                mapData.allow_running,
                                            )}
                                            {chk(
                                                "show_map_name",
                                                "Show Map Name Popup",
                                                mapData.show_map_name,
                                            )}
                                        </div>
                                    </>
                                );
                            })()}

                            {/* Connections */}
                            <div className="pt-2 border-t border-slate-800">
                                <div className="flex items-center justify-between mb-2">
                                    <p className="font-semibold text-slate-400 uppercase tracking-wide text-[10px]">
                                        Connections (
                                        {
                                            (
                                                mapData.connections as Connection[]
                                            ).length
                                        }
                                        )
                                    </p>
                                    <button
                                        onClick={handleConnectionAdd}
                                        className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-slate-200"
                                    >
                                        <Plus className="h-3 w-3" />
                                    </button>
                                </div>
                                {(mapData.connections as Connection[])
                                    .length === 0 && (
                                    <p className="text-slate-600 text-center text-[10px]">
                                        No connections.
                                    </p>
                                )}
                                {(mapData.connections as Connection[]).map(
                                    (c, i) => (
                                        <div
                                            key={i}
                                            className="flex items-center gap-1 mb-1.5"
                                        >
                                            <select
                                                value={c.direction}
                                                onChange={(e) =>
                                                    handleConnectionChange(
                                                        i,
                                                        "direction",
                                                        e.target.value,
                                                    )
                                                }
                                                className="w-20 bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-slate-200 text-xs focus:outline-none focus:border-violet-500"
                                            >
                                                {[
                                                    "up",
                                                    "down",
                                                    "left",
                                                    "right",
                                                ].map((d) => (
                                                    <option key={d} value={d}>
                                                        {d}
                                                    </option>
                                                ))}
                                            </select>
                                            <input
                                                value={c.map}
                                                onChange={(e) =>
                                                    handleConnectionChange(
                                                        i,
                                                        "map",
                                                        e.target.value,
                                                    )
                                                }
                                                placeholder="MAP_..."
                                                className="flex-1 min-w-0 bg-slate-800 border border-slate-700 rounded px-2 py-0.5 text-slate-200 font-mono text-xs placeholder-slate-600 focus:outline-none focus:border-violet-500"
                                            />
                                            <input
                                                type="number"
                                                value={c.offset}
                                                onChange={(e) =>
                                                    handleConnectionChange(
                                                        i,
                                                        "offset",
                                                        parseInt(
                                                            e.target.value,
                                                        ) || 0,
                                                    )
                                                }
                                                className="w-12 bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-slate-200 text-xs focus:outline-none focus:border-violet-500"
                                            />
                                            <button
                                                onClick={() =>
                                                    handleConnectionDelete(i)
                                                }
                                                className="p-0.5 rounded hover:bg-red-900/40 text-slate-600 hover:text-red-400 shrink-0"
                                            >
                                                <Trash2 className="h-3 w-3" />
                                            </button>
                                        </div>
                                    ),
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </>
    );
}
