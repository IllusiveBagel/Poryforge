/**
 * MapCanvas – renders a pokefirered map onto an HTML5 Canvas using the
 * pre-rendered metatile atlas returned by the `read_tileset_atlas` command.
 *
 * Features:
 *  - Pixel-perfect nearest-neighbour scaling
 *  - Scroll-wheel zoom toward cursor (0.25× – 16×)
 *  - Pan: middle-click drag OR right-click drag
 *  - Tiles mode: left-click / drag to stamp the selected metatile
 *  - Collision mode: left-click / drag to paint collision bits (0-3)
 *  - Warps mode: click warp to select; click empty tile to place new warp
 *  - Undo / redo (Ctrl+Z / Ctrl+Shift+Z)
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
    BgEvent,
    CoordEvent,
    MapData,
    ObjectEvent,
    TilesetAtlas,
    WarpEvent,
} from "../types";

const METATILE_PX = 16;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 16;
const ZOOM_DEFAULT = 2;
const ZOOM_STEP = 1.15; // multiplicative step per wheel tick

export type EditorMode =
    | "tiles"
    | "collision"
    | "warps"
    | "objects"
    | "bg_events"
    | "coord_events";

export interface MultiTileBrush {
    w: number;
    h: number;
    /** raw block values (bits 0-9 = metatile, 10-11 = collision) */
    tiles: number[];
}

// Collision value → colour (semi-transparent overlay)
const COLLISION_COLORS: Record<number, string> = {
    0: "rgba(0,255,0,0.30)", // passable (green tint)
    1: "rgba(255,0,0,0.45)", // blocked (red)
    2: "rgba(0,120,255,0.40)", // surf / water (blue)
    3: "rgba(255,140,0,0.45)", // ledge / slope (orange)
};

interface Props {
    mapData: MapData;
    atlas: TilesetAtlas;
    grid: number[];
    onGridChange: (newGrid: number[]) => void;
    selectedMetatile: number;
    mode?: EditorMode;
    selectedCollision?: number; // 0-3
    warps?: WarpEvent[];
    selectedWarpIdx?: number | null;
    onWarpSelect?: (idx: number | null) => void;
    onWarpPlace?: (x: number, y: number) => void;
    onWarpMove?: (idx: number, x: number, y: number) => void;
    // Object events
    objectEvents?: ObjectEvent[];
    selectedObjectIdx?: number | null;
    onObjectSelect?: (idx: number | null) => void;
    onObjectPlace?: (x: number, y: number) => void;
    onObjectMove?: (idx: number, x: number, y: number) => void;
    // BG events
    bgEvents?: BgEvent[];
    selectedBgIdx?: number | null;
    onBgSelect?: (idx: number | null) => void;
    onBgPlace?: (x: number, y: number) => void;
    onBgMove?: (idx: number, x: number, y: number) => void;
    // Coord events
    coordEvents?: CoordEvent[];
    selectedCoordIdx?: number | null;
    onCoordSelect?: (idx: number | null) => void;
    onCoordPlace?: (x: number, y: number) => void;
    onCoordMove?: (idx: number, x: number, y: number) => void;
    // Tile tools
    tileTool?: "pencil" | "fill" | "rect" | "select";
    onSelectMetatile?: (idx: number) => void;
    onSelectCollision?: (val: number) => void;
    // Grid overlay
    showGrid?: boolean;
    // Multi-tile brush (stamp)
    multiTileBrush?: MultiTileBrush | null;
    onMultiTileBrushCapture?: (brush: MultiTileBrush) => void;
}

export default function MapCanvas({
    mapData,
    atlas,
    grid,
    onGridChange,
    selectedMetatile,
    mode = "tiles",
    selectedCollision = 1,
    warps = [],
    selectedWarpIdx = null,
    onWarpSelect,
    onWarpPlace,
    onWarpMove,
    objectEvents = [],
    selectedObjectIdx = null,
    onObjectSelect,
    onObjectPlace,
    onObjectMove,
    bgEvents = [],
    selectedBgIdx = null,
    onBgSelect,
    onBgPlace,
    onBgMove,
    coordEvents = [],
    selectedCoordIdx = null,
    onCoordSelect,
    onCoordPlace,
    onCoordMove,
    tileTool = "pencil",
    onSelectMetatile,
    onSelectCollision,
    showGrid = false,
    multiTileBrush = null,
    onMultiTileBrushCapture,
}: Props) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const atlasImgRef = useRef<HTMLImageElement | null>(null);

    // ── View state stored in refs so handlers never have stale closures ──────
    // A single renderTick state drives re-draws without requiring the handlers
    // to re-register every time zoom/pan changes.
    const viewRef = useRef({ zoom: ZOOM_DEFAULT, panX: 0, panY: 0 });
    const [, setRenderTick] = useState(0);
    const scheduleRef = useRef(false);

    function scheduleRedraw() {
        if (scheduleRef.current) return;
        scheduleRef.current = true;
        requestAnimationFrame(() => {
            scheduleRef.current = false;
            drawMap();
            setRenderTick((t) => t + 1); // also sync zoom display
        });
    }

    // ── Paint / pan interaction refs ─────────────────────────────────────────
    const isPainting = useRef(false);
    const isPanning = useRef(false);
    const panStart = useRef({ mx: 0, my: 0, px: 0, py: 0 });
    const draggingWarpIdx = useRef<number | null>(null);
    const draggingObjectIdx = useRef<number | null>(null);
    const draggingBgIdx = useRef<number | null>(null);
    const draggingCoordIdx = useRef<number | null>(null);

    // ── Undo stack ────────────────────────────────────────────────────────────
    const undoStack = useRef<number[][]>([]);
    const redoStack = useRef<number[][]>([]);

    // Keep a ref to grid+selectedMetatile so event handlers don't go stale
    const gridRef = useRef(grid);
    gridRef.current = grid;
    const selectedRef = useRef(selectedMetatile);
    selectedRef.current = selectedMetatile;
    const mapDataRef = useRef(mapData);
    mapDataRef.current = mapData;
    const onGridChangeRef = useRef(onGridChange);
    onGridChangeRef.current = onGridChange;
    const modeRef = useRef(mode);
    modeRef.current = mode;
    const selectedCollisionRef = useRef(selectedCollision);
    selectedCollisionRef.current = selectedCollision;
    const warpsRef = useRef(warps);
    warpsRef.current = warps;
    const selectedWarpIdxRef = useRef(selectedWarpIdx);
    selectedWarpIdxRef.current = selectedWarpIdx;
    const onWarpSelectRef = useRef(onWarpSelect);
    onWarpSelectRef.current = onWarpSelect;
    const onWarpPlaceRef = useRef(onWarpPlace);
    onWarpPlaceRef.current = onWarpPlace;
    const onWarpMoveRef = useRef(onWarpMove);
    onWarpMoveRef.current = onWarpMove;
    // Object event refs
    const objectEventsRef = useRef(objectEvents);
    objectEventsRef.current = objectEvents;
    const selectedObjectIdxRef = useRef(selectedObjectIdx);
    selectedObjectIdxRef.current = selectedObjectIdx;
    const onObjectSelectRef = useRef(onObjectSelect);
    onObjectSelectRef.current = onObjectSelect;
    const onObjectPlaceRef = useRef(onObjectPlace);
    onObjectPlaceRef.current = onObjectPlace;
    const onObjectMoveRef = useRef(onObjectMove);
    onObjectMoveRef.current = onObjectMove;
    // BG event refs
    const bgEventsRef = useRef(bgEvents);
    bgEventsRef.current = bgEvents;
    const selectedBgIdxRef = useRef(selectedBgIdx);
    selectedBgIdxRef.current = selectedBgIdx;
    const onBgSelectRef = useRef(onBgSelect);
    onBgSelectRef.current = onBgSelect;
    const onBgPlaceRef = useRef(onBgPlace);
    onBgPlaceRef.current = onBgPlace;
    const onBgMoveRef = useRef(onBgMove);
    onBgMoveRef.current = onBgMove;
    // Coord event refs
    const coordEventsRef = useRef(coordEvents);
    coordEventsRef.current = coordEvents;
    const selectedCoordIdxRef = useRef(selectedCoordIdx);
    selectedCoordIdxRef.current = selectedCoordIdx;
    const onCoordSelectRef = useRef(onCoordSelect);
    onCoordSelectRef.current = onCoordSelect;
    const onCoordPlaceRef = useRef(onCoordPlace);
    onCoordPlaceRef.current = onCoordPlace;
    const onCoordMoveRef = useRef(onCoordMove);
    onCoordMoveRef.current = onCoordMove;
    // Tile tool refs
    const tileToolRef = useRef(tileTool);
    tileToolRef.current = tileTool;
    const onSelectMetatileRef = useRef(onSelectMetatile);
    onSelectMetatileRef.current = onSelectMetatile;
    const onSelectCollisionRef = useRef(onSelectCollision);
    onSelectCollisionRef.current = onSelectCollision;
    // Rectangle tool drag state (shared with "select" tool)
    const rectStartRef = useRef<{ col: number; row: number } | null>(null);
    const rectCurrentRef = useRef<{ col: number; row: number } | null>(null);
    // New props refs
    const showGridRef = useRef(showGrid);
    showGridRef.current = showGrid;
    const multiTileBrushRef = useRef(multiTileBrush);
    multiTileBrushRef.current = multiTileBrush;
    const onMultiTileBrushCaptureRef = useRef(onMultiTileBrushCapture);
    onMultiTileBrushCaptureRef.current = onMultiTileBrushCapture;
    const hoverCellRef = useRef<{ col: number; row: number } | null>(null);
    const [canvasSize, setCanvasSize] = useState({ w: 800, h: 600 });
    useEffect(() => {
        const el = canvasRef.current?.parentElement;
        if (!el) return;
        const obs = new ResizeObserver((entries) => {
            for (const e of entries) {
                setCanvasSize({
                    w: e.contentRect.width,
                    h: e.contentRect.height,
                });
                scheduleRedraw();
            }
        });
        obs.observe(el);
        return () => obs.disconnect();
    }, []);

    // ── Load atlas image ──────────────────────────────────────────────────────
    useEffect(() => {
        const img = new Image();
        img.onload = () => {
            atlasImgRef.current = img;
            scheduleRedraw();
        };
        img.src = `data:image/png;base64,${atlas.atlas_b64}`;
    }, [atlas]);

    // ── Redraw when grid changes ──────────────────────────────────────────────
    useLayoutEffect(() => {
        scheduleRedraw();
    }, [grid]);

    // ── Redraw when mode/warps/selectedWarpIdx changes ───────────────────────
    useLayoutEffect(() => {
        scheduleRedraw();
    }, [
        mode,
        warps,
        selectedWarpIdx,
        objectEvents,
        selectedObjectIdx,
        bgEvents,
        selectedBgIdx,
        coordEvents,
        selectedCoordIdx,
        showGrid,
        multiTileBrush,
    ]);

    // ── Draw ──────────────────────────────────────────────────────────────────
    function drawMap() {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        const img = atlasImgRef.current;
        if (!canvas || !ctx || !img) return;

        const { zoom, panX, panY } = viewRef.current;
        const scaledPx = METATILE_PX * zoom;
        const g = gridRef.current;
        const md = mapDataRef.current;
        const currentMode = modeRef.current;

        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Cull to visible tiles
        const colStart = Math.max(0, Math.floor(-panX / scaledPx));
        const rowStart = Math.max(0, Math.floor(-panY / scaledPx));
        const colEnd = Math.min(
            md.width,
            Math.ceil((canvas.width - panX) / scaledPx),
        );
        const rowEnd = Math.min(
            md.height,
            Math.ceil((canvas.height - panY) / scaledPx),
        );

        // Draw metatiles
        for (let row = rowStart; row < rowEnd; row++) {
            for (let col = colStart; col < colEnd; col++) {
                const blockVal = g[row * md.width + col] ?? 0;
                const metatileIdx = blockVal & 0x3ff;
                const atCol = metatileIdx % atlas.cols;
                const atRow = Math.floor(metatileIdx / atlas.cols);
                ctx.drawImage(
                    img,
                    atCol * METATILE_PX,
                    atRow * METATILE_PX,
                    METATILE_PX,
                    METATILE_PX,
                    panX + col * scaledPx,
                    panY + row * scaledPx,
                    scaledPx,
                    scaledPx,
                );
            }
        }

        // Collision overlay
        if (currentMode === "collision") {
            for (let row = rowStart; row < rowEnd; row++) {
                for (let col = colStart; col < colEnd; col++) {
                    const blockVal = g[row * md.width + col] ?? 0;
                    const collision = (blockVal >> 10) & 0x3;
                    ctx.fillStyle =
                        COLLISION_COLORS[collision] ?? "rgba(0,0,0,0.3)";
                    ctx.fillRect(
                        panX + col * scaledPx,
                        panY + row * scaledPx,
                        scaledPx,
                        scaledPx,
                    );
                }
            }
        }

        // Warp overlay
        if (currentMode === "warps") {
            const ws = warpsRef.current;
            const selIdx = selectedWarpIdxRef.current;
            for (let i = 0; i < ws.length; i++) {
                const w = ws[i];
                const sx = panX + w.x * scaledPx;
                const sy = panY + w.y * scaledPx;
                const isSelected = i === selIdx;
                ctx.fillStyle = isSelected
                    ? "rgba(255,220,0,0.65)"
                    : "rgba(0,160,255,0.55)";
                ctx.fillRect(sx, sy, scaledPx, scaledPx);
                ctx.strokeStyle = isSelected ? "#ffe000" : "#0090ff";
                ctx.lineWidth = isSelected ? 2 : 1;
                ctx.strokeRect(sx + 0.5, sy + 0.5, scaledPx - 1, scaledPx - 1);
                if (scaledPx >= 12) {
                    ctx.fillStyle = "#fff";
                    ctx.font = `bold ${Math.min(scaledPx * 0.55, 11)}px monospace`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(
                        String(i),
                        sx + scaledPx / 2,
                        sy + scaledPx / 2,
                    );
                }
            }
        }

        // Object events overlay
        if (currentMode === "objects") {
            const evs = objectEventsRef.current;
            const selIdx = selectedObjectIdxRef.current;
            for (let i = 0; i < evs.length; i++) {
                const ev = evs[i];
                const sx = panX + ev.x * scaledPx;
                const sy = panY + ev.y * scaledPx;
                const isSelected = i === selIdx;
                ctx.fillStyle = isSelected
                    ? "rgba(255,220,0,0.65)"
                    : "rgba(0,200,80,0.55)";
                ctx.fillRect(sx, sy, scaledPx, scaledPx);
                ctx.strokeStyle = isSelected ? "#ffe000" : "#00cc50";
                ctx.lineWidth = isSelected ? 2 : 1;
                ctx.strokeRect(sx + 0.5, sy + 0.5, scaledPx - 1, scaledPx - 1);
                if (scaledPx >= 12) {
                    ctx.fillStyle = "#fff";
                    ctx.font = `bold ${Math.min(scaledPx * 0.55, 11)}px monospace`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(
                        String(i),
                        sx + scaledPx / 2,
                        sy + scaledPx / 2,
                    );
                }
            }
        }

        // BG events overlay
        if (currentMode === "bg_events") {
            const evs = bgEventsRef.current;
            const selIdx = selectedBgIdxRef.current;
            for (let i = 0; i < evs.length; i++) {
                const ev = evs[i];
                const sx = panX + ev.x * scaledPx;
                const sy = panY + ev.y * scaledPx;
                const isSelected = i === selIdx;
                const isHidden = ev.type === "hidden_item";
                ctx.fillStyle = isSelected
                    ? "rgba(255,220,0,0.65)"
                    : isHidden
                      ? "rgba(180,100,0,0.55)"
                      : "rgba(200,160,30,0.55)";
                ctx.fillRect(sx, sy, scaledPx, scaledPx);
                ctx.strokeStyle = isSelected
                    ? "#ffe000"
                    : isHidden
                      ? "#b46400"
                      : "#c8a020";
                ctx.lineWidth = isSelected ? 2 : 1;
                ctx.strokeRect(sx + 0.5, sy + 0.5, scaledPx - 1, scaledPx - 1);
                if (scaledPx >= 12) {
                    ctx.fillStyle = "#fff";
                    ctx.font = `bold ${Math.min(scaledPx * 0.55, 11)}px monospace`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(
                        isHidden ? "H" : "S",
                        sx + scaledPx / 2,
                        sy + scaledPx / 2,
                    );
                }
            }
        }

        // Coord events overlay
        if (currentMode === "coord_events") {
            const evs = coordEventsRef.current;
            const selIdx = selectedCoordIdxRef.current;
            for (let i = 0; i < evs.length; i++) {
                const ev = evs[i];
                const sx = panX + ev.x * scaledPx;
                const sy = panY + ev.y * scaledPx;
                const isSelected = i === selIdx;
                ctx.fillStyle = isSelected
                    ? "rgba(255,220,0,0.65)"
                    : "rgba(0,220,220,0.50)";
                ctx.fillRect(sx, sy, scaledPx, scaledPx);
                ctx.strokeStyle = isSelected ? "#ffe000" : "#00dddd";
                ctx.lineWidth = isSelected ? 2 : 1;
                ctx.strokeRect(sx + 0.5, sy + 0.5, scaledPx - 1, scaledPx - 1);
                if (scaledPx >= 12) {
                    ctx.fillStyle = "#fff";
                    ctx.font = `bold ${Math.min(scaledPx * 0.55, 11)}px monospace`;
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.fillText(
                        String(i),
                        sx + scaledPx / 2,
                        sy + scaledPx / 2,
                    );
                }
            }
        }

        // Grid overlay
        if (showGridRef.current) {
            ctx.strokeStyle = "rgba(0,0,0,0.30)";
            ctx.lineWidth = 0.5;
            ctx.beginPath();
            for (let col = colStart; col <= colEnd; col++) {
                ctx.moveTo(panX + col * scaledPx, panY + rowStart * scaledPx);
                ctx.lineTo(panX + col * scaledPx, panY + rowEnd * scaledPx);
            }
            for (let row = rowStart; row <= rowEnd; row++) {
                ctx.moveTo(panX + colStart * scaledPx, panY + row * scaledPx);
                ctx.lineTo(panX + colEnd * scaledPx, panY + row * scaledPx);
            }
            ctx.stroke();
        }

        // Rectangle / select tool preview
        if (rectStartRef.current && rectCurrentRef.current) {
            const isSelectTool = tileToolRef.current === "select";
            const start = rectStartRef.current;
            const end = rectCurrentRef.current;
            const c1 = Math.min(start.col, end.col);
            const c2 = Math.max(start.col, end.col);
            const r1 = Math.min(start.row, end.row);
            const r2 = Math.max(start.row, end.row);
            const sx = panX + c1 * scaledPx;
            const sy = panY + r1 * scaledPx;
            const sw = (c2 - c1 + 1) * scaledPx;
            const sh = (r2 - r1 + 1) * scaledPx;
            ctx.fillStyle = isSelectTool
                ? "rgba(0,200,255,0.18)"
                : "rgba(255,200,0,0.20)";
            ctx.fillRect(sx, sy, sw, sh);
            ctx.strokeStyle = isSelectTool
                ? "rgba(0,200,255,0.90)"
                : "rgba(255,200,0,0.85)";
            ctx.lineWidth = 1.5;
            ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
        }

        // Multi-tile brush hover preview (only in tiles mode)
        const brush = multiTileBrushRef.current;
        const hc = hoverCellRef.current;
        if (
            brush &&
            hc &&
            currentMode === "tiles" &&
            tileToolRef.current !== "select"
        ) {
            const img2 = atlasImgRef.current;
            if (img2) {
                ctx.globalAlpha = 0.65;
                for (let dr = 0; dr < brush.h; dr++) {
                    for (let dc = 0; dc < brush.w; dc++) {
                        const tc = hc.col + dc;
                        const tr = hc.row + dr;
                        if (
                            tc < 0 ||
                            tc >= md.width ||
                            tr < 0 ||
                            tr >= md.height
                        )
                            continue;
                        const tileIdx = brush.tiles[dr * brush.w + dc] & 0x3ff;
                        const atCol = tileIdx % atlas.cols;
                        const atRow = Math.floor(tileIdx / atlas.cols);
                        ctx.drawImage(
                            img2,
                            atCol * METATILE_PX,
                            atRow * METATILE_PX,
                            METATILE_PX,
                            METATILE_PX,
                            panX + tc * scaledPx,
                            panY + tr * scaledPx,
                            scaledPx,
                            scaledPx,
                        );
                    }
                }
                ctx.globalAlpha = 1.0;
                ctx.strokeStyle = "rgba(255,255,255,0.75)";
                ctx.lineWidth = 1.5;
                ctx.strokeRect(
                    panX + hc.col * scaledPx + 0.5,
                    panY + hc.row * scaledPx + 0.5,
                    brush.w * scaledPx - 1,
                    brush.h * scaledPx - 1,
                );
            }
        }
    }

    // ── Hit testing ───────────────────────────────────────────────────────────
    function cellAt(mx: number, my: number) {
        const { zoom, panX, panY } = viewRef.current;
        const md = mapDataRef.current;
        const scaledPx = METATILE_PX * zoom;
        const col = Math.floor((mx - panX) / scaledPx);
        const row = Math.floor((my - panY) / scaledPx);
        if (col < 0 || col >= md.width || row < 0 || row >= md.height)
            return null;
        return { col, row };
    }

    function paintCell(
        col: number,
        row: number,
        currentGrid: number[],
    ): number[] {
        const md = mapDataRef.current;
        const idx = row * md.width + col;
        const existing = currentGrid[idx] ?? 0;
        let newBlock: number;
        if (modeRef.current === "collision") {
            // Replace bits 10-11 with selected collision value
            newBlock =
                (existing & ~0xc00) |
                ((selectedCollisionRef.current & 0x3) << 10);
        } else {
            // Replace bits 0-9 with selected metatile, preserve upper 6
            newBlock = (existing & 0xfc00) | (selectedRef.current & 0x3ff);
        }
        if (newBlock === existing) return currentGrid;
        const next = [...currentGrid];
        next[idx] = newBlock;
        return next;
    }

    function paintBrush(
        col: number,
        row: number,
        currentGrid: number[],
    ): number[] {
        const brush = multiTileBrushRef.current;
        if (!brush) return paintCell(col, row, currentGrid);
        const md = mapDataRef.current;
        const next = [...currentGrid];
        let changed = false;
        for (let dr = 0; dr < brush.h; dr++) {
            for (let dc = 0; dc < brush.w; dc++) {
                const c = col + dc;
                const r = row + dr;
                if (c < 0 || c >= md.width || r < 0 || r >= md.height) continue;
                const idx = r * md.width + c;
                const existing = currentGrid[idx] ?? 0;
                const brushTile = brush.tiles[dr * brush.w + dc] & 0x3ff;
                const newBlock = (existing & 0xfc00) | brushTile;
                if (newBlock !== existing) {
                    next[idx] = newBlock;
                    changed = true;
                }
            }
        }
        return changed ? next : currentGrid;
    }

    function floodFill(
        startCol: number,
        startRow: number,
        currentGrid: number[],
    ): number[] {
        const md = mapDataRef.current;
        const { width, height } = md;
        const idx0 = startRow * width + startCol;
        const existing0 = currentGrid[idx0] ?? 0;
        let mask: number, fillBits: number;
        if (modeRef.current === "collision") {
            mask = 0xc00;
            fillBits = (selectedCollisionRef.current & 0x3) << 10;
        } else {
            mask = 0x3ff;
            fillBits = selectedRef.current & mask;
        }
        const target = existing0 & mask;
        if (target === fillBits) return currentGrid;
        const next = [...currentGrid];
        const queue: number[] = [idx0];
        const visited = new Set<number>();
        while (queue.length > 0) {
            const idx = queue.shift()!;
            if (visited.has(idx)) continue;
            visited.add(idx);
            if ((next[idx] & mask) !== target) continue;
            next[idx] = (next[idx] & ~mask) | fillBits;
            const col = idx % width;
            const row = Math.floor(idx / width);
            if (col > 0) queue.push(idx - 1);
            if (col < width - 1) queue.push(idx + 1);
            if (row > 0) queue.push(idx - width);
            if (row < height - 1) queue.push(idx + width);
        }
        return next;
    }

    // ── Pointer handlers (registered imperatively to avoid stale closures) ────
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        function getPos(e: MouseEvent) {
            const rect = canvas!.getBoundingClientRect();
            return { mx: e.clientX - rect.left, my: e.clientY - rect.top };
        }

        function onMouseDown(e: MouseEvent) {
            const { mx, my } = getPos(e);
            const m = modeRef.current;
            const isTileMode = m === "tiles" || m === "collision";
            if (e.button === 1) {
                isPanning.current = true;
                const v = viewRef.current;
                panStart.current = { mx, my, px: v.panX, py: v.panY };
                e.preventDefault();
            } else if (e.button === 2) {
                if (isTileMode) {
                    // Eyedropper: pick tile/collision under cursor
                    const cell = cellAt(mx, my);
                    if (cell) {
                        const val =
                            gridRef.current[
                                cell.row * mapDataRef.current.width + cell.col
                            ] ?? 0;
                        if (m === "collision") {
                            onSelectCollisionRef.current?.((val >> 10) & 0x3);
                        } else {
                            onSelectMetatileRef.current?.(val & 0x3ff);
                        }
                    }
                } else {
                    isPanning.current = true;
                    const v = viewRef.current;
                    panStart.current = { mx, my, px: v.panX, py: v.panY };
                }
                e.preventDefault();
            } else if (e.button === 0) {
                const cell = cellAt(mx, my);
                if (m === "warps") {
                    if (!cell) return;
                    const hitIdx = warpsRef.current.findIndex(
                        (w) => w.x === cell.col && w.y === cell.row,
                    );
                    if (hitIdx >= 0) {
                        onWarpSelectRef.current?.(hitIdx);
                        draggingWarpIdx.current = hitIdx;
                    } else {
                        onWarpSelectRef.current?.(null);
                        onWarpPlaceRef.current?.(cell.col, cell.row);
                    }
                } else if (m === "objects") {
                    if (!cell) return;
                    const hitIdx = objectEventsRef.current.findIndex(
                        (o) => o.x === cell.col && o.y === cell.row,
                    );
                    if (hitIdx >= 0) {
                        onObjectSelectRef.current?.(hitIdx);
                        draggingObjectIdx.current = hitIdx;
                    } else {
                        onObjectSelectRef.current?.(null);
                        onObjectPlaceRef.current?.(cell.col, cell.row);
                    }
                } else if (m === "bg_events") {
                    if (!cell) return;
                    const hitIdx = bgEventsRef.current.findIndex(
                        (b) => b.x === cell.col && b.y === cell.row,
                    );
                    if (hitIdx >= 0) {
                        onBgSelectRef.current?.(hitIdx);
                        draggingBgIdx.current = hitIdx;
                    } else {
                        onBgSelectRef.current?.(null);
                        onBgPlaceRef.current?.(cell.col, cell.row);
                    }
                } else if (m === "coord_events") {
                    if (!cell) return;
                    const hitIdx = coordEventsRef.current.findIndex(
                        (c) => c.x === cell.col && c.y === cell.row,
                    );
                    if (hitIdx >= 0) {
                        onCoordSelectRef.current?.(hitIdx);
                        draggingCoordIdx.current = hitIdx;
                    } else {
                        onCoordSelectRef.current?.(null);
                        onCoordPlaceRef.current?.(cell.col, cell.row);
                    }
                } else {
                    // tiles or collision
                    if (!cell) return;
                    const tool = tileToolRef.current;
                    if (tool === "fill") {
                        undoStack.current.push([...gridRef.current]);
                        redoStack.current = [];
                        const next = floodFill(
                            cell.col,
                            cell.row,
                            gridRef.current,
                        );
                        if (next !== gridRef.current)
                            onGridChangeRef.current(next);
                    } else if (tool === "rect" || tool === "select") {
                        rectStartRef.current = cell;
                        rectCurrentRef.current = cell;
                        scheduleRedraw();
                    } else {
                        isPainting.current = true;
                        undoStack.current.push([...gridRef.current]);
                        redoStack.current = [];
                        const next = multiTileBrushRef.current
                            ? paintBrush(cell.col, cell.row, gridRef.current)
                            : paintCell(cell.col, cell.row, gridRef.current);
                        if (next !== gridRef.current)
                            onGridChangeRef.current(next);
                    }
                }
            }
        }

        function onMouseMove(e: MouseEvent) {
            const { mx, my } = getPos(e);
            if (isPanning.current) {
                const ps = panStart.current;
                viewRef.current = {
                    ...viewRef.current,
                    panX: ps.px + (mx - ps.mx),
                    panY: ps.py + (my - ps.my),
                };
                scheduleRedraw();
            } else if (draggingWarpIdx.current !== null) {
                const cell = cellAt(mx, my);
                if (cell) {
                    onWarpMoveRef.current?.(
                        draggingWarpIdx.current,
                        cell.col,
                        cell.row,
                    );
                    scheduleRedraw();
                }
            } else if (draggingObjectIdx.current !== null) {
                const cell = cellAt(mx, my);
                if (cell) {
                    onObjectMoveRef.current?.(
                        draggingObjectIdx.current,
                        cell.col,
                        cell.row,
                    );
                    scheduleRedraw();
                }
            } else if (draggingBgIdx.current !== null) {
                const cell = cellAt(mx, my);
                if (cell) {
                    onBgMoveRef.current?.(
                        draggingBgIdx.current,
                        cell.col,
                        cell.row,
                    );
                    scheduleRedraw();
                }
            } else if (draggingCoordIdx.current !== null) {
                const cell = cellAt(mx, my);
                if (cell) {
                    onCoordMoveRef.current?.(
                        draggingCoordIdx.current,
                        cell.col,
                        cell.row,
                    );
                    scheduleRedraw();
                }
            } else if (rectStartRef.current !== null) {
                const cell = cellAt(mx, my);
                if (cell) {
                    rectCurrentRef.current = cell;
                    scheduleRedraw();
                }
            } else if (isPainting.current) {
                const cell = cellAt(mx, my);
                if (cell) {
                    const next = multiTileBrushRef.current
                        ? paintBrush(cell.col, cell.row, gridRef.current)
                        : paintCell(cell.col, cell.row, gridRef.current);
                    if (next !== gridRef.current) onGridChangeRef.current(next);
                }
            }
            // Track hover for brush preview
            const hoverCell = cellAt(mx, my);
            if (
                hoverCell?.col !== hoverCellRef.current?.col ||
                hoverCell?.row !== hoverCellRef.current?.row
            ) {
                hoverCellRef.current = hoverCell;
                if (multiTileBrushRef.current && modeRef.current === "tiles") {
                    scheduleRedraw();
                }
            }
        }

        function onMouseUp() {
            // Commit rectangle / select drag
            if (
                rectStartRef.current !== null &&
                rectCurrentRef.current !== null
            ) {
                const start = rectStartRef.current;
                const end = rectCurrentRef.current;
                const md = mapDataRef.current;
                const c1 = Math.min(start.col, end.col);
                const c2 = Math.max(start.col, end.col);
                const r1 = Math.min(start.row, end.row);
                const r2 = Math.max(start.row, end.row);

                if (tileToolRef.current === "select") {
                    // Capture tiles into multi-tile brush
                    const w = c2 - c1 + 1;
                    const h = r2 - r1 + 1;
                    const tiles: number[] = [];
                    for (let r = r1; r <= r2; r++) {
                        for (let c = c1; c <= c2; c++) {
                            tiles.push(gridRef.current[r * md.width + c] ?? 0);
                        }
                    }
                    onMultiTileBrushCaptureRef.current?.({ w, h, tiles });
                } else {
                    // Rectangle fill
                    undoStack.current.push([...gridRef.current]);
                    redoStack.current = [];
                    const next = [...gridRef.current];
                    let changed = false;
                    const isCollision = modeRef.current === "collision";
                    for (let r = r1; r <= r2; r++) {
                        for (let c = c1; c <= c2; c++) {
                            const idx = r * md.width + c;
                            const existing = next[idx] ?? 0;
                            const newBlock = isCollision
                                ? (existing & ~0xc00) |
                                  ((selectedCollisionRef.current & 0x3) << 10)
                                : (existing & 0xfc00) |
                                  (selectedRef.current & 0x3ff);
                            if (newBlock !== existing) {
                                next[idx] = newBlock;
                                changed = true;
                            }
                        }
                    }
                    if (changed) onGridChangeRef.current(next);
                }

                rectStartRef.current = null;
                rectCurrentRef.current = null;
                scheduleRedraw();
            }
            isPanning.current = false;
            isPainting.current = false;
            draggingWarpIdx.current = null;
            draggingObjectIdx.current = null;
            draggingBgIdx.current = null;
            draggingCoordIdx.current = null;
        }

        function onWheel(e: WheelEvent) {
            e.preventDefault();
            const { mx, my } = getPos(e);
            const v = viewRef.current;

            // Multiplicative zoom step; natural scroll direction
            const delta = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
            const newZoom = Math.min(
                ZOOM_MAX,
                Math.max(ZOOM_MIN, v.zoom * delta),
            );
            if (newZoom === v.zoom) return;

            // Adjust pan so the world point under the cursor stays fixed
            const scale = newZoom / v.zoom;
            viewRef.current = {
                zoom: newZoom,
                panX: mx - (mx - v.panX) * scale,
                panY: my - (my - v.panY) * scale,
            };
            scheduleRedraw();
        }

        canvas.addEventListener("mousedown", onMouseDown);
        canvas.addEventListener("mousemove", onMouseMove);
        canvas.addEventListener("mouseup", onMouseUp);
        canvas.addEventListener("mouseleave", onMouseUp);
        canvas.addEventListener("wheel", onWheel, { passive: false });
        canvas.addEventListener("contextmenu", (e) => e.preventDefault());

        return () => {
            canvas.removeEventListener("mousedown", onMouseDown);
            canvas.removeEventListener("mousemove", onMouseMove);
            canvas.removeEventListener("mouseup", onMouseUp);
            canvas.removeEventListener("mouseleave", onMouseUp);
            canvas.removeEventListener("wheel", onWheel);
        };
    }, []); // empty deps — all mutable state accessed via refs

    // ── Keyboard shortcuts ────────────────────────────────────────────────────
    useEffect(() => {
        function onKey(e: KeyboardEvent) {
            if ((e.ctrlKey || e.metaKey) && e.key === "z") {
                if (e.shiftKey) {
                    const next = redoStack.current.pop();
                    if (next) {
                        undoStack.current.push([...gridRef.current]);
                        onGridChangeRef.current(next);
                    }
                } else {
                    const prev = undoStack.current.pop();
                    if (prev) {
                        redoStack.current.push([...gridRef.current]);
                        onGridChangeRef.current(prev);
                    }
                }
                e.preventDefault();
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const zoom = viewRef.current.zoom;
    const zoomPct =
        zoom < 1
            ? `${Math.round(zoom * 100)}%`
            : zoom === Math.round(zoom)
              ? `${zoom}×`
              : `${zoom.toFixed(1)}×`;

    return (
        <div className="relative w-full h-full overflow-hidden bg-[#0a0a0f]">
            <canvas
                ref={canvasRef}
                width={canvasSize.w}
                height={canvasSize.h}
                className="absolute inset-0 cursor-crosshair select-none"
            />

            {/* Zoom indicator + reset */}
            <div className="absolute top-2 right-2 flex flex-col items-end gap-1">
                <div className="flex items-center gap-1">
                    <button
                        onClick={() => {
                            viewRef.current = {
                                ...viewRef.current,
                                zoom: viewRef.current.zoom / ZOOM_STEP,
                            };
                            scheduleRedraw();
                        }}
                        className="w-7 h-7 text-sm rounded bg-slate-800/80 text-slate-400 hover:bg-slate-700 hover:text-slate-200 leading-none"
                        title="Zoom out (scroll wheel)"
                    >
                        −
                    </button>
                    <button
                        onClick={() => {
                            // snap to nearest preset
                            viewRef.current = {
                                ...viewRef.current,
                                zoom: ZOOM_DEFAULT,
                            };
                            scheduleRedraw();
                        }}
                        className="w-12 h-7 text-xs rounded bg-slate-800/80 text-slate-300 hover:bg-slate-700 font-mono"
                        title="Reset zoom to 2×"
                    >
                        {zoomPct}
                    </button>
                    <button
                        onClick={() => {
                            viewRef.current = {
                                ...viewRef.current,
                                zoom: viewRef.current.zoom * ZOOM_STEP,
                            };
                            scheduleRedraw();
                        }}
                        className="w-7 h-7 text-sm rounded bg-slate-800/80 text-slate-400 hover:bg-slate-700 hover:text-slate-200 leading-none"
                        title="Zoom in (scroll wheel)"
                    >
                        +
                    </button>
                </div>
            </div>

            {/* Map size indicator */}
            <div className="absolute bottom-2 right-2 text-xs text-slate-600 font-mono select-none">
                {mapData.width}×{mapData.height}
            </div>
        </div>
    );
}
