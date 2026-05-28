/**
 * RegionMapViewer — Canvas-based visualisation of overworld map connections.
 *
 * All pan/zoom/hover is driven by refs + requestAnimationFrame so React only
 * re-renders for actual data changes (load, thumbnails). Interaction stays at
 * 60fps regardless of map count.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    Loader2,
    AlertCircle,
    RefreshCw,
    ZoomIn,
    ZoomOut,
    Maximize2,
    Image as ImageIcon,
} from "lucide-react";

// ── Types ────────────────────────────────────────────────────────────────────

interface RegionMapEdge {
    direction: "up" | "down" | "left" | "right";
    to_map_id: string;
    offset: number;
}

interface RegionMapNode {
    name: string;
    map_id: string;
    map_type: string;
    section: string;
    width: number;
    height: number;
    connections: RegionMapEdge[];
}

interface LayoutNode extends RegionMapNode {
    tx: number;
    ty: number;
}

interface Line {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

interface Props {
    projectPath: string;
    onNavigateMap?: (mapName: string) => void;
}

// ── Colours by map_type ──────────────────────────────────────────────────────

const TYPE_FILL: Record<string, string> = {
    MAP_TYPE_TOWN: "#4c1d95",
    MAP_TYPE_CITY: "#1e3a5f",
    MAP_TYPE_ROUTE: "#14532d",
    MAP_TYPE_OCEAN_ROUTE: "#0c4a6e",
    MAP_TYPE_UNDERGROUND: "#451a03",
    MAP_TYPE_UNDERWATER: "#083344",
};
const TYPE_STROKE: Record<string, string> = {
    MAP_TYPE_TOWN: "#7c3aed",
    MAP_TYPE_CITY: "#3b82f6",
    MAP_TYPE_ROUTE: "#22c55e",
    MAP_TYPE_OCEAN_ROUTE: "#06b6d4",
    MAP_TYPE_UNDERGROUND: "#f97316",
    MAP_TYPE_UNDERWATER: "#22d3ee",
};
const mapFill = (t: string) => TYPE_FILL[t] ?? "#1e293b";
const mapStroke = (t: string) => TYPE_STROKE[t] ?? "#475569";

// ── BFS layout ───────────────────────────────────────────────────────────────

function buildLayout(nodes: RegionMapNode[]): LayoutNode[] {
    if (nodes.length === 0) return [];
    const byId = new Map(nodes.map((n) => [n.map_id, n]));
    const positions = new Map<string, { tx: number; ty: number }>();
    const seed = [...nodes].sort(
        (a, b) => b.connections.length - a.connections.length,
    )[0];
    positions.set(seed.map_id, { tx: 0, ty: 0 });
    const queue: string[] = [seed.map_id];
    while (queue.length > 0) {
        const curId = queue.shift()!;
        const cur = byId.get(curId);
        if (!cur) continue;
        const { tx, ty } = positions.get(curId)!;
        for (const edge of cur.connections) {
            if (positions.has(edge.to_map_id)) continue;
            const nb = byId.get(edge.to_map_id);
            if (!nb) continue;
            let nx: number, ny: number;
            switch (edge.direction) {
                case "right":
                    nx = tx + cur.width;
                    ny = ty + edge.offset;
                    break;
                case "left":
                    nx = tx - nb.width;
                    ny = ty + edge.offset;
                    break;
                case "up":
                    nx = tx + edge.offset;
                    ny = ty - nb.height;
                    break;
                case "down":
                    nx = tx + edge.offset;
                    ny = ty + cur.height;
                    break;
                default:
                    continue;
            }
            positions.set(edge.to_map_id, { tx: nx, ty: ny });
            queue.push(edge.to_map_id);
        }
    }
    let orphanY = 0;
    nodes.forEach((n) => {
        if (!positions.has(n.map_id)) {
            positions.set(n.map_id, { tx: 0, ty: orphanY });
            orphanY += n.height + 4;
        }
    });
    return nodes.map((n) => ({
        ...n,
        ...(positions.get(n.map_id) ?? { tx: 0, ty: 0 }),
    }));
}

// ── Constants ────────────────────────────────────────────────────────────────

const PX_PER_TILE = 5;
const MIN_SCALE = 0.2;
const MAX_SCALE = 6;
const THUMB_BATCH = 4;

// ── Component ────────────────────────────────────────────────────────────────

export default function RegionMapViewer({ projectPath, onNavigateMap }: Props) {
    // React state — only for things that actually need DOM re-renders
    const [nodes, setNodes] = useState<RegionMapNode[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [thumbsLoading, setThumbsLoading] = useState(false);
    const [hoveredNode, setHoveredNode] = useState<LayoutNode | null>(null);
    const [displayScale, setDisplayScale] = useState(1);

    // Canvas + interaction refs (never trigger re-renders)
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const panRef = useRef({ x: 0, y: 0 });
    const scaleRef = useRef(1);
    const draggingRef = useRef(false);
    const lastMouseRef = useRef({ x: 0, y: 0 });
    const hoverIdRef = useRef<string | null>(null);
    const rafRef = useRef(0);

    // Render data in a ref so draw() needs no deps and is always stable
    const renderRef = useRef<{ layout: LayoutNode[]; lines: Line[] }>({
        layout: [],
        lines: [],
    });

    // HTMLImageElement cache (canvas drawImage is faster than SVG <image>)
    const imgCache = useRef<Map<string, HTMLImageElement>>(new Map());

    // ── Data loading ──────────────────────────────────────────────────────────
    const load = useCallback(() => {
        setLoading(true);
        setError(null);
        imgCache.current.clear();
        invoke<RegionMapNode[]>("get_region_map_data", { projectPath })
            .then((data) => {
                setNodes(data);
                setLoading(false);
            })
            .catch((e) => {
                setError(String(e));
                setLoading(false);
            });
    }, [projectPath]);

    useEffect(() => {
        load();
    }, [load]);

    // ── BFS layout + connection lines ─────────────────────────────────────────
    const layout = useMemo(() => buildLayout(nodes), [nodes]);

    const lines = useMemo<Line[]>(() => {
        const seen = new Set<string>();
        const result: Line[] = [];
        const byId = new Map(layout.map((n) => [n.map_id, n]));
        for (const node of layout) {
            for (const edge of node.connections) {
                const nb = byId.get(edge.to_map_id);
                if (!nb) continue;
                const key = [node.map_id, edge.to_map_id].sort().join("|");
                if (seen.has(key)) continue;
                seen.add(key);
                result.push({
                    x1: (node.tx + node.width / 2) * PX_PER_TILE,
                    y1: (node.ty + node.height / 2) * PX_PER_TILE,
                    x2: (nb.tx + nb.width / 2) * PX_PER_TILE,
                    y2: (nb.ty + nb.height / 2) * PX_PER_TILE,
                });
            }
        }
        return result;
    }, [layout]);

    // Keep render ref in sync with memoised values
    useEffect(() => {
        renderRef.current = { layout, lines };
    }, [layout, lines]);

    // ── Draw (reads everything from refs — zero React deps) ───────────────────
    const draw = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const { layout: lay, lines: lns } = renderRef.current;
        if (lay.length === 0) return;

        // Sync canvas buffer to CSS display size (critical: canvas only enters the
        // DOM after loading, so ResizeObserver may not have fired yet on first draw)
        const cw = canvas.clientWidth;
        const ch = canvas.clientHeight;
        if (!cw || !ch) return;
        if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
            // setting .width clears the canvas — fine, we redraw below
        }

        const { x: ox, y: oy } = panRef.current;
        const s = scaleRef.current;
        const hovId = hoverIdRef.current;

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.save();
        ctx.translate(ox, oy);
        ctx.scale(s, s);

        // Connection lines — one path flush for GPU efficiency
        ctx.strokeStyle = "#334155";
        ctx.lineWidth = 1.5 / s;
        ctx.beginPath();
        for (const l of lns) {
            ctx.moveTo(l.x1, l.y1);
            ctx.lineTo(l.x2, l.y2);
        }
        ctx.stroke();

        // Map tiles
        ctx.imageSmoothingEnabled = false;
        for (const node of lay) {
            const x = node.tx * PX_PER_TILE;
            const y = node.ty * PX_PER_TILE;
            const w = node.width * PX_PER_TILE;
            const h = node.height * PX_PER_TILE;
            const isHov = hovId === node.map_id;
            const img = imgCache.current.get(node.name);

            if (img?.complete && img.naturalWidth > 0) {
                ctx.drawImage(img, x, y, w, h);
            } else {
                ctx.fillStyle = mapFill(node.map_type);
                ctx.fillRect(x, y, w, h);
            }

            if (isHov) {
                ctx.fillStyle = "rgba(255,255,255,0.18)";
                ctx.fillRect(x, y, w, h);
            }

            ctx.strokeStyle = isHov ? "#ffffff" : mapStroke(node.map_type);
            ctx.lineWidth = (isHov ? 2 : 1) / s;
            ctx.strokeRect(x, y, w, h);

            // Label — only when visible at current zoom
            if (w * s > 40) {
                const fs = Math.max(3, Math.min(10, w / 6));
                ctx.font = `${fs}px system-ui, sans-serif`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.lineWidth = (fs * 0.35) / s;
                ctx.strokeStyle = "#000000";
                ctx.lineJoin = "round";
                ctx.strokeText(node.name, x + w / 2, y + h / 2);
                ctx.fillStyle = "#ffffff";
                ctx.fillText(node.name, x + w / 2, y + h / 2);
            }
        }
        ctx.restore();
    }, []); // stable — all data accessed through refs

    const scheduleRedraw = useCallback(() => {
        if (rafRef.current) return; // already queued
        rafRef.current = requestAnimationFrame(() => {
            rafRef.current = 0;
            draw();
        });
    }, [draw]);

    // Redraw when data changes
    useEffect(() => {
        scheduleRedraw();
    }, [layout, lines, scheduleRedraw]);

    // ── Canvas resize observer ────────────────────────────────────────────────
    // Depends on `layout` so it re-runs (and re-observes) once the canvas enters
    // the DOM after loading completes. draw() handles the actual size sync.
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ro = new ResizeObserver(() => scheduleRedraw());
        ro.observe(canvas);
        return () => ro.disconnect();
    }, [scheduleRedraw, layout]);

    // ── Fit to screen ─────────────────────────────────────────────────────────
    const fitToScreen = useCallback(() => {
        const canvas = canvasRef.current;
        const lay = renderRef.current.layout;
        if (!canvas || lay.length === 0) return;
        const vw = canvas.clientWidth;
        const vh = canvas.clientHeight;
        const minX = Math.min(...lay.map((n) => n.tx));
        const minY = Math.min(...lay.map((n) => n.ty));
        const maxX = Math.max(...lay.map((n) => n.tx + n.width));
        const maxY = Math.max(...lay.map((n) => n.ty + n.height));
        const tw = (maxX - minX) * PX_PER_TILE;
        const th = (maxY - minY) * PX_PER_TILE;
        const ns = Math.min(
            MAX_SCALE,
            Math.max(MIN_SCALE, Math.min(vw / (tw + 80), vh / (th + 80))),
        );
        scaleRef.current = ns;
        panRef.current = {
            x: (vw - tw * ns) / 2 - minX * PX_PER_TILE * ns,
            y: (vh - th * ns) / 2 - minY * PX_PER_TILE * ns,
        };
        setDisplayScale(ns);
        scheduleRedraw();
    }, [scheduleRedraw]);

    // Auto-fit on first layout
    useEffect(() => {
        if (layout.length > 0) {
            // rAF so canvas has been sized by ResizeObserver first
            const id = requestAnimationFrame(fitToScreen);
            return () => cancelAnimationFrame(id);
        }
    }, [layout, fitToScreen]);

    // ── Hit test ──────────────────────────────────────────────────────────────
    const hitTest = useCallback((mx: number, my: number): LayoutNode | null => {
        const { x: ox, y: oy } = panRef.current;
        const s = scaleRef.current;
        const wx = (mx - ox) / s;
        const wy = (my - oy) / s;
        for (const node of renderRef.current.layout) {
            const x = node.tx * PX_PER_TILE;
            const y = node.ty * PX_PER_TILE;
            if (
                wx >= x &&
                wx <= x + node.width * PX_PER_TILE &&
                wy >= y &&
                wy <= y + node.height * PX_PER_TILE
            )
                return node;
        }
        return null;
    }, []);

    // ── Canvas mouse events (native, bypasses React synthetic event overhead) ─
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const onMouseDown = (e: MouseEvent) => {
            if (e.button !== 1) return; // middle mouse button
            e.preventDefault(); // prevent browser scroll/autoscroll on middle click
            draggingRef.current = true;
            lastMouseRef.current = { x: e.clientX, y: e.clientY };
            canvas.style.cursor = "grabbing";
        };

        const onMouseMove = (e: MouseEvent) => {
            if (draggingRef.current) {
                const dx = e.clientX - lastMouseRef.current.x;
                const dy = e.clientY - lastMouseRef.current.y;
                lastMouseRef.current = { x: e.clientX, y: e.clientY };
                panRef.current = {
                    x: panRef.current.x + dx,
                    y: panRef.current.y + dy,
                };
                scheduleRedraw();
                return;
            }
            const rect = canvas.getBoundingClientRect();
            const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top);
            const newId = hit?.map_id ?? null;
            if (newId !== hoverIdRef.current) {
                hoverIdRef.current = newId;
                setHoveredNode(hit ?? null);
                canvas.style.cursor = hit ? "pointer" : "default";
                scheduleRedraw();
            }
        };

        const onMouseUp = (e: MouseEvent) => {
            if (e.button !== 1) return;
            draggingRef.current = false;
            canvas.style.cursor = hoverIdRef.current ? "pointer" : "default";
        };

        const onMouseLeave = () => {
            draggingRef.current = false;
            if (hoverIdRef.current !== null) {
                hoverIdRef.current = null;
                setHoveredNode(null);
                scheduleRedraw();
            }
            canvas.style.cursor = "default";
        };

        const onClick = (e: MouseEvent) => {
            if (!onNavigateMap) return;
            const rect = canvas.getBoundingClientRect();
            const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top);
            if (hit) onNavigateMap(hit.name);
        };

        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
            const rect = canvas.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;
            const s = scaleRef.current;
            const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s * factor));
            panRef.current = {
                x: mx - (mx - panRef.current.x) * (ns / s),
                y: my - (my - panRef.current.y) * (ns / s),
            };
            scaleRef.current = ns;
            setDisplayScale(ns);
            scheduleRedraw();
        };

        canvas.addEventListener("mousedown", onMouseDown);
        canvas.addEventListener("mousemove", onMouseMove);
        canvas.addEventListener("mouseup", onMouseUp);
        canvas.addEventListener("mouseleave", onMouseLeave);
        canvas.addEventListener("click", onClick);
        canvas.addEventListener("wheel", onWheel, { passive: false });
        return () => {
            canvas.removeEventListener("mousedown", onMouseDown);
            canvas.removeEventListener("mousemove", onMouseMove);
            canvas.removeEventListener("mouseup", onMouseUp);
            canvas.removeEventListener("mouseleave", onMouseLeave);
            canvas.removeEventListener("click", onClick);
            canvas.removeEventListener("wheel", onWheel);
        };
        // `layout` dep ensures this re-runs after loading completes and the canvas
        // enters the DOM (on mount canvasRef.current is null — loading spinner shows).
    }, [hitTest, scheduleRedraw, onNavigateMap, layout]);

    // ── Thumbnail loading → HTMLImageElement cache ────────────────────────────
    useEffect(() => {
        if (layout.length === 0) return;
        const missing = layout
            .map((n) => n.name)
            .filter((n) => !imgCache.current.has(n));
        if (missing.length === 0) return;

        setThumbsLoading(true);
        let cancelled = false;

        const loadAll = async () => {
            for (let i = 0; i < missing.length; i += THUMB_BATCH) {
                if (cancelled) break;
                const batch = missing.slice(i, i + THUMB_BATCH);
                const results = await Promise.allSettled(
                    batch.map((name) =>
                        invoke<string>("get_map_thumbnail", {
                            projectPath,
                            mapName: name,
                        }),
                    ),
                );
                results.forEach((result, idx) => {
                    if (result.status === "fulfilled") {
                        const img = new window.Image();
                        img.onload = () => {
                            if (!cancelled) scheduleRedraw();
                        };
                        img.src = `data:image/png;base64,${result.value}`;
                        imgCache.current.set(batch[idx], img);
                    }
                });
            }
            if (!cancelled) setThumbsLoading(false);
        };

        loadAll();
        return () => {
            cancelled = true;
        };
    }, [layout, projectPath, scheduleRedraw]);

    // ── Toolbar zoom buttons ──────────────────────────────────────────────────
    const zoomBy = useCallback(
        (factor: number) => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const s = scaleRef.current;
            const ns = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s * factor));
            const cx = canvas.clientWidth / 2;
            const cy = canvas.clientHeight / 2;
            panRef.current = {
                x: cx - (cx - panRef.current.x) * (ns / s),
                y: cy - (cy - panRef.current.y) * (ns / s),
            };
            scaleRef.current = ns;
            setDisplayScale(ns);
            scheduleRedraw();
        },
        [scheduleRedraw],
    );

    // ── Early-return states ───────────────────────────────────────────────────
    if (loading) {
        return (
            <div className="flex flex-1 items-center justify-center gap-3 text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin" />
                Building region map…
            </div>
        );
    }
    if (error) {
        return (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-red-400">
                <AlertCircle className="h-6 w-6" />
                <p className="text-sm">{error}</p>
                <button
                    onClick={load}
                    className="text-xs px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                    Retry
                </button>
            </div>
        );
    }
    if (layout.length === 0) {
        return (
            <div className="flex flex-1 items-center justify-center text-slate-500 text-sm">
                No connected overworld maps found.
            </div>
        );
    }

    return (
        <div className="flex flex-1 flex-col overflow-hidden bg-slate-950">
            {/* ── Toolbar ── */}
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-800 shrink-0 text-xs text-slate-400">
                <span className="font-medium text-slate-300">Region Map</span>
                <span className="text-slate-600">—</span>
                <span>{layout.length} connected maps</span>
                {thumbsLoading && (
                    <span className="flex items-center gap-1 text-slate-500">
                        <ImageIcon className="h-3 w-3 animate-pulse" />
                        loading textures…
                    </span>
                )}
                <div className="ml-auto flex items-center gap-1">
                    <button
                        onClick={() => zoomBy(1.2)}
                        title="Zoom in"
                        className="p-1 rounded hover:bg-slate-800 transition-colors"
                    >
                        <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <button
                        onClick={() => zoomBy(1 / 1.2)}
                        title="Zoom out"
                        className="p-1 rounded hover:bg-slate-800 transition-colors"
                    >
                        <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <button
                        onClick={fitToScreen}
                        title="Fit to screen"
                        className="p-1 rounded hover:bg-slate-800 transition-colors"
                    >
                        <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                        onClick={load}
                        title="Refresh"
                        className="p-1 rounded hover:bg-slate-800 transition-colors"
                    >
                        <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                </div>
            </div>

            <div className="relative flex-1 overflow-hidden">
                {/* ── Canvas ── */}
                <canvas
                    ref={canvasRef}
                    className="w-full h-full block"
                    style={{ cursor: "default" }}
                />

                {/* ── Hover tooltip (React DOM overlay) ── */}
                {hoveredNode && (
                    <div
                        className="absolute bottom-3 left-3 pointer-events-none rounded-lg border border-slate-700 bg-slate-900/95 px-3 py-2 text-xs shadow-xl"
                        style={{ maxWidth: 260 }}
                    >
                        <p className="font-semibold text-slate-100 mb-0.5">
                            {hoveredNode.name}
                        </p>
                        <p className="text-slate-400 font-mono text-[10px]">
                            {hoveredNode.map_id}
                        </p>
                        <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[10px] text-slate-400">
                            <span>
                                Size:{" "}
                                <span className="text-slate-200">
                                    {hoveredNode.width}×{hoveredNode.height}
                                </span>
                            </span>
                            <span>
                                Type:{" "}
                                <span className="text-slate-200">
                                    {hoveredNode.map_type
                                        .replace("MAP_TYPE_", "")
                                        .toLowerCase()}
                                </span>
                            </span>
                            <span className="col-span-2">
                                Section:{" "}
                                <span className="text-slate-200">
                                    {hoveredNode.section}
                                </span>
                            </span>
                            <span className="col-span-2">
                                Connections:{" "}
                                <span className="text-slate-200">
                                    {hoveredNode.connections
                                        .map((c) => c.direction)
                                        .join(", ")}
                                </span>
                            </span>
                        </div>
                        {onNavigateMap && (
                            <p className="mt-1.5 text-[10px] text-violet-400">
                                Click to open in Map Editor
                            </p>
                        )}
                    </div>
                )}

                {/* ── Scale indicator ── */}
                <div className="absolute bottom-3 right-3 text-[10px] text-slate-600 font-mono pointer-events-none">
                    {Math.round(displayScale * 100)}%
                </div>
            </div>
        </div>
    );
}
