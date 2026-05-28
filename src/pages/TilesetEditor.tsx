/**
 * TilesetEditor.tsx — Phase 16 Tileset Editor (revised)
 *
 * - Tiles colorized from actual .pal palette files (PLTE is grayscale in source)
 * - Compose tab: click a metatile → edit its 8 tile-slots via tile picker
 */
import { invoke } from "@tauri-apps/api/core";
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    RefreshCw,
    Layers,
    Grid2x2,
    Table2,
    Search,
    Pencil,
} from "lucide-react";
import { TilesetInfo, BehaviorLabels } from "../types";

interface Props {
    projectPath: string;
}

type Palette = [number, number, number][];

// ─── Tile ref bit ops ─────────────────────────────────────────────────────────
const tileIndex = (r: number) => r & 0x3ff;
const tileHFlip = (r: number) => (r >> 10) & 1;
const tileVFlip = (r: number) => (r >> 11) & 1;
const tilePalBank = (r: number) => (r >> 12) & 0xf;
const buildRef = (idx: number, h: number, v: number, p: number) =>
    (idx & 0x3ff) | ((h & 1) << 10) | ((v & 1) << 11) | ((p & 0xf) << 12);

// ─── Attribute bit ops ────────────────────────────────────────────────────────
const attrBehavior = (a: number) => a & 0xff;
const attrLayer = (a: number) => (a >>> 28) & 0x3;
const buildAttr = (b: number, l: number) => (b & 0xff) | ((l & 0x3) << 28);

const LAYER_LABELS: Record<number, string> = {
    0: "Normal",
    1: "Covered",
    2: "Split",
};

// ─── Canvas constants ─────────────────────────────────────────────────────────
const TILE_PX = 8;
const TILES_PER_ROW = 16;
const META_PX = 16;
const GRID_COLS = 16;
const GRID_SCALE = 2;
const SLOT_PX = 32;
const PICK_SCALE = 2;

// ─── Palette-based colorization ───────────────────────────────────────────────
/**
 * tiles.png has a grayscale PLTE: PLTE[0]=(255,255,255), PLTE[15]=(0,0,0).
 * This function creates one HTMLCanvasElement per palette bank, with actual
 * game colors applied. Palette index 0 = transparent.
 */
function buildRecoloredImages(
    tilesImg: HTMLImageElement,
    palettes: Palette[],
): HTMLCanvasElement[] {
    const w = tilesImg.naturalWidth,
        h = tilesImg.naturalHeight;
    const src = document.createElement("canvas");
    src.width = w;
    src.height = h;
    const sCtx = src.getContext("2d")!;
    sCtx.drawImage(tilesImg, 0, 0);
    const raw = sCtx.getImageData(0, 0, w, h).data;

    // gray → palette index: index = round((255 - R) / 17)
    const indices = new Uint8Array(w * h);
    for (let i = 0; i < indices.length; i++) {
        indices[i] = Math.round((255 - raw[i * 4]) / 17);
    }

    return palettes.map((pal) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d")!;
        const id = ctx.createImageData(w, h);
        const d = id.data;
        for (let i = 0; i < indices.length; i++) {
            const ci = indices[i];
            const [r, g, b] = pal[ci] ?? [0, 0, 0];
            d[i * 4] = r;
            d[i * 4 + 1] = g;
            d[i * 4 + 2] = b;
            d[i * 4 + 3] = ci === 0 ? 0 : 255;
        }
        ctx.putImageData(id, 0, 0);
        return c;
    });
}

function drawTile(
    ctx: CanvasRenderingContext2D,
    imgs: HTMLCanvasElement[],
    ref: number,
    dstX: number,
    dstY: number,
    dstW: number,
    dstH: number,
) {
    const src = imgs[tilePalBank(ref)] ?? imgs[0];
    if (!src) return;
    const ti = tileIndex(ref);
    const sx = (ti % TILES_PER_ROW) * TILE_PX;
    const sy = Math.floor(ti / TILES_PER_ROW) * TILE_PX;
    const hf = tileHFlip(ref),
        vf = tileVFlip(ref);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (hf || vf) {
        ctx.translate(dstX + (hf ? dstW : 0), dstY + (vf ? dstH : 0));
        ctx.scale(hf ? -1 : 1, vf ? -1 : 1);
        ctx.drawImage(src, sx, sy, TILE_PX, TILE_PX, 0, 0, dstW, dstH);
    } else {
        ctx.drawImage(src, sx, sy, TILE_PX, TILE_PX, dstX, dstY, dstW, dstH);
    }
    ctx.restore();
}

// ─── TileSlot ─────────────────────────────────────────────────────────────────
function TileSlot({
    ref,
    isSelected,
    onClick,
    imgs,
    label,
}: {
    ref: number;
    isSelected: boolean;
    onClick: () => void;
    imgs: HTMLCanvasElement[];
    label: string;
}) {
    const cvs = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const c = cvs.current;
        if (!c || !imgs.length) return;
        const ctx = c.getContext("2d")!;
        ctx.clearRect(0, 0, SLOT_PX, SLOT_PX);
        drawTile(ctx, imgs, ref, 0, 0, SLOT_PX, SLOT_PX);
    }, [ref, imgs]);
    return (
        <div className="flex flex-col items-center gap-0.5">
            <div
                onClick={onClick}
                className={`border-2 cursor-pointer transition-colors ${isSelected ? "border-amber-400" : "border-zinc-700 hover:border-zinc-500"}`}
                style={{ width: SLOT_PX, height: SLOT_PX }}
            >
                <canvas
                    ref={cvs}
                    width={SLOT_PX}
                    height={SLOT_PX}
                    style={{ imageRendering: "pixelated", display: "block" }}
                />
            </div>
            <span className="text-zinc-600 text-[9px]">{label}</span>
        </div>
    );
}

// ─── TilePicker ───────────────────────────────────────────────────────────────
function TilePicker({
    imgs,
    palBank,
    pickedTile,
    onPick,
}: {
    imgs: HTMLCanvasElement[];
    palBank: number;
    pickedTile: number | null;
    onPick: (i: number) => void;
}) {
    const cvs = useRef<HTMLCanvasElement>(null);
    const src = imgs[palBank] ?? imgs[0];
    useEffect(() => {
        const c = cvs.current;
        if (!c || !src) return;
        const ctx = c.getContext("2d")!;
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.drawImage(
            src,
            0,
            0,
            src.width,
            src.height,
            0,
            0,
            src.width * PICK_SCALE,
            src.height * PICK_SCALE,
        );
        if (pickedTile !== null) {
            const col = pickedTile % TILES_PER_ROW,
                row = Math.floor(pickedTile / TILES_PER_ROW);
            ctx.strokeStyle = "#f59e0b";
            ctx.lineWidth = 1;
            ctx.strokeRect(
                col * TILE_PX * PICK_SCALE,
                row * TILE_PX * PICK_SCALE,
                TILE_PX * PICK_SCALE,
                TILE_PX * PICK_SCALE,
            );
        }
    }, [src, pickedTile]);
    if (!src) return null;
    const rows = src.height / TILE_PX;
    const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const col = Math.floor(
            ((e.clientX - rect.left) / rect.width) * TILES_PER_ROW,
        );
        const row = Math.floor(((e.clientY - rect.top) / rect.height) * rows);
        const ti = row * TILES_PER_ROW + col;
        if (ti >= 0 && ti < TILES_PER_ROW * rows) onPick(ti);
    };
    return (
        <canvas
            ref={cvs}
            width={src.width * PICK_SCALE}
            height={src.height * PICK_SCALE}
            onClick={handleClick}
            className="cursor-crosshair block"
            style={{ imageRendering: "pixelated" }}
        />
    );
}

// ─── MetatileCanvas ───────────────────────────────────────────────────────────
const MetatileCanvas = React.memo(function MetatileCanvas({
    imgs,
    refs,
    num,
    selected,
    onSelect,
}: {
    imgs: HTMLCanvasElement[];
    refs: number[];
    num: number;
    selected: number | null;
    onSelect: (i: number) => void;
}) {
    const cvs = useRef<HTMLCanvasElement>(null);
    const rows = Math.ceil(num / GRID_COLS);
    const W = GRID_COLS * META_PX * GRID_SCALE,
        H = rows * META_PX * GRID_SCALE;

    const draw = useCallback(() => {
        const c = cvs.current;
        if (!c || !imgs.length) return;
        const ctx = c.getContext("2d")!;
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, W, H);
        for (let mi = 0; mi < num; mi++) {
            const dx = (mi % GRID_COLS) * META_PX * GRID_SCALE;
            const dy = Math.floor(mi / GRID_COLS) * META_PX * GRID_SCALE;
            for (let layer = 0; layer < 2; layer++) {
                for (let t = 0; t < 4; t++) {
                    const ref = refs[mi * 8 + layer * 4 + t] ?? 0;
                    const tc = t % 2,
                        tr = Math.floor(t / 2);
                    drawTile(
                        ctx,
                        imgs,
                        ref,
                        dx + tc * TILE_PX * GRID_SCALE,
                        dy + tr * TILE_PX * GRID_SCALE,
                        TILE_PX * GRID_SCALE,
                        TILE_PX * GRID_SCALE,
                    );
                }
            }
            if (selected === mi) {
                ctx.strokeStyle = "#f59e0b";
                ctx.lineWidth = 2;
                ctx.strokeRect(
                    dx + 1,
                    dy + 1,
                    META_PX * GRID_SCALE - 2,
                    META_PX * GRID_SCALE - 2,
                );
            }
        }
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.lineWidth = 1;
        for (let c2 = 0; c2 <= GRID_COLS; c2++) {
            ctx.beginPath();
            ctx.moveTo(c2 * META_PX * GRID_SCALE, 0);
            ctx.lineTo(c2 * META_PX * GRID_SCALE, H);
            ctx.stroke();
        }
        for (let r2 = 0; r2 <= rows; r2++) {
            ctx.beginPath();
            ctx.moveTo(0, r2 * META_PX * GRID_SCALE);
            ctx.lineTo(W, r2 * META_PX * GRID_SCALE);
            ctx.stroke();
        }
    }, [imgs, refs, num, selected, W, H, rows]);

    useEffect(() => {
        draw();
    }, [draw]);

    const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const col = Math.floor(
            ((e.clientX - rect.left) / rect.width) * GRID_COLS,
        );
        const row = Math.floor(((e.clientY - rect.top) / rect.height) * rows);
        const idx = row * GRID_COLS + col;
        if (idx < num) onSelect(idx);
    };

    if (!imgs.length)
        return (
            <div className="flex items-center justify-center h-40 text-zinc-500 text-sm">
                No palette data found.
            </div>
        );
    return (
        <canvas
            ref={cvs}
            width={W}
            height={H}
            onClick={handleClick}
            className="cursor-crosshair block max-w-full"
            style={{ imageRendering: "pixelated" }}
        />
    );
});

// ─── ComposePanel ─────────────────────────────────────────────────────────────
function ComposePanel({
    selectedMeta,
    editRefs,
    imgs,
    onRefChange,
}: {
    selectedMeta: number | null;
    editRefs: number[];
    imgs: HTMLCanvasElement[];
    onRefChange: (flatIdx: number, ref: number) => void;
}) {
    const [slot, setSlot] = useState<number | null>(null);
    const [pickedTile, setPickedTile] = useState<number | null>(null);

    useEffect(() => {
        setSlot(null);
        setPickedTile(null);
    }, [selectedMeta]);

    if (selectedMeta === null)
        return (
            <div className="flex-1 flex items-center justify-center text-zinc-600 text-sm p-8 text-center">
                Select a metatile from the grid to edit its tile composition.
            </div>
        );

    const refs8 = editRefs.slice(selectedMeta * 8, selectedMeta * 8 + 8);
    const curRef = slot !== null ? (refs8[slot] ?? 0) : 0;
    const slotPal = slot !== null ? tilePalBank(curRef) : 0;

    const update = (newRef: number) => {
        if (slot === null) return;
        onRefChange(selectedMeta * 8 + slot, newRef);
        setPickedTile(tileIndex(newRef));
    };

    return (
        <div className="flex flex-col gap-3 p-3 overflow-y-auto h-full">
            <div className="text-zinc-400 text-xs font-medium">
                Metatile {selectedMeta}{" "}
                <span className="text-zinc-600">
                    (0x
                    {selectedMeta.toString(16).padStart(3, "0").toUpperCase()})
                </span>
            </div>

            {(["Bottom", "Top"] as const).map((name, li) => (
                <div key={name}>
                    <div className="text-zinc-500 text-xs mb-1">
                        {name} Layer
                    </div>
                    <div className="grid grid-cols-2 gap-1 w-fit">
                        {[0, 1, 2, 3].map((t) => {
                            const si = li * 4 + t;
                            return (
                                <TileSlot
                                    key={si}
                                    ref={refs8[si] ?? 0}
                                    isSelected={slot === si}
                                    onClick={() => {
                                        setSlot(si);
                                        setPickedTile(
                                            tileIndex(refs8[si] ?? 0),
                                        );
                                    }}
                                    imgs={imgs}
                                    label={`${si}`}
                                />
                            );
                        })}
                    </div>
                </div>
            ))}

            {slot !== null && (
                <div className="border border-zinc-800 rounded p-2 flex flex-col gap-2">
                    <div className="text-zinc-400 text-xs">
                        Slot {slot} — tile{" "}
                        <span className="font-mono text-zinc-200">
                            0x
                            {tileIndex(curRef)
                                .toString(16)
                                .padStart(3, "0")
                                .toUpperCase()}
                        </span>
                    </div>
                    <div className="flex gap-2">
                        <button
                            onClick={() =>
                                update(
                                    buildRef(
                                        tileIndex(curRef),
                                        tileHFlip(curRef) ? 0 : 1,
                                        tileVFlip(curRef),
                                        tilePalBank(curRef),
                                    ),
                                )
                            }
                            className={`text-xs px-2 py-1 rounded border transition-colors ${tileHFlip(curRef) ? "border-amber-500 text-amber-400 bg-amber-900/30" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"}`}
                        >
                            H-Flip
                        </button>
                        <button
                            onClick={() =>
                                update(
                                    buildRef(
                                        tileIndex(curRef),
                                        tileHFlip(curRef),
                                        tileVFlip(curRef) ? 0 : 1,
                                        tilePalBank(curRef),
                                    ),
                                )
                            }
                            className={`text-xs px-2 py-1 rounded border transition-colors ${tileVFlip(curRef) ? "border-amber-500 text-amber-400 bg-amber-900/30" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"}`}
                        >
                            V-Flip
                        </button>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="text-zinc-500 text-xs">Palette</span>
                        <select
                            value={slotPal}
                            onChange={(e) =>
                                update(
                                    buildRef(
                                        tileIndex(curRef),
                                        tileHFlip(curRef),
                                        tileVFlip(curRef),
                                        parseInt(e.target.value),
                                    ),
                                )
                            }
                            className="bg-zinc-800 border border-zinc-700 rounded px-2 py-0.5 text-xs text-zinc-200 focus:outline-none"
                        >
                            {Array.from({ length: 16 }, (_, i) => (
                                <option key={i} value={i}>
                                    {i}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
            )}

            <div>
                <div className="text-zinc-500 text-xs mb-1">
                    Tile Picker
                    {slot === null && (
                        <span className="text-zinc-600">
                            {" "}
                            — select a slot above first
                        </span>
                    )}
                </div>
                <div
                    className={`overflow-auto border border-zinc-800 rounded max-h-72 ${slot === null ? "opacity-40 pointer-events-none" : ""}`}
                >
                    <TilePicker
                        imgs={imgs}
                        palBank={slotPal}
                        pickedTile={pickedTile}
                        onPick={(ti) => {
                            if (slot === null) return;
                            update(
                                buildRef(
                                    ti,
                                    tileHFlip(curRef),
                                    tileVFlip(curRef),
                                    tilePalBank(curRef),
                                ),
                            );
                        }}
                    />
                </div>
            </div>
        </div>
    );
}

// ─── AttrsTable ───────────────────────────────────────────────────────────────
function AttrsTable({
    attrs,
    behaviorLabels,
    onAttrChange,
}: {
    attrs: number[];
    behaviorLabels: BehaviorLabels;
    onAttrChange: (i: number, a: number) => void;
}) {
    const [filter, setFilter] = useState("");
    const rows = attrs
        .map((a, i) => ({ i, beh: attrBehavior(a), lay: attrLayer(a) }))
        .filter((r) => {
            if (!filter) return true;
            const q = filter.toLowerCase();
            return (
                r.i.toString().includes(q) ||
                r.beh.toString(16).includes(q) ||
                (behaviorLabels[r.beh] ?? "").toLowerCase().includes(q)
            );
        });
    return (
        <div className="flex flex-col gap-2 h-full overflow-hidden">
            <div className="flex items-center gap-2 px-1">
                <Search size={14} className="text-zinc-400 shrink-0" />
                <input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter…"
                    className="flex-1 bg-zinc-800 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-200 focus:outline-none focus:border-zinc-500"
                />
            </div>
            <div className="overflow-auto flex-1 min-h-0">
                <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-zinc-900 text-zinc-400">
                        <tr>
                            <th className="text-left px-2 py-1 w-14">#</th>
                            <th className="text-left px-2 py-1 w-16">Beh</th>
                            <th className="text-left px-2 py-1">Label</th>
                            <th className="text-left px-2 py-1 w-28">Layer</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r) => (
                            <tr
                                key={r.i}
                                className="border-t border-zinc-800 hover:bg-zinc-800/60"
                            >
                                <td className="px-2 py-0.5 text-zinc-400 font-mono">
                                    {r.i}
                                </td>
                                <td className="px-2 py-0.5">
                                    <input
                                        type="text"
                                        defaultValue={
                                            "0x" +
                                            r.beh
                                                .toString(16)
                                                .padStart(2, "0")
                                                .toUpperCase()
                                        }
                                        onBlur={(e) => {
                                            const v = parseInt(
                                                e.target.value.replace(
                                                    /^0x/i,
                                                    "",
                                                ),
                                                16,
                                            );
                                            if (!isNaN(v))
                                                onAttrChange(
                                                    r.i,
                                                    buildAttr(v, r.lay),
                                                );
                                        }}
                                        className="bg-zinc-800 border border-zinc-700 rounded px-1 w-16 font-mono text-xs text-zinc-200 focus:outline-none"
                                    />
                                </td>
                                <td className="px-2 py-0.5 text-zinc-300 font-mono text-xs">
                                    {behaviorLabels[r.beh] ?? ""}
                                </td>
                                <td className="px-2 py-0.5">
                                    <select
                                        value={r.lay}
                                        onChange={(e) =>
                                            onAttrChange(
                                                r.i,
                                                buildAttr(
                                                    r.beh,
                                                    parseInt(e.target.value),
                                                ),
                                            )
                                        }
                                        className="bg-zinc-800 border border-zinc-700 rounded px-1 py-0.5 text-xs text-zinc-200 w-full"
                                    >
                                        {Object.entries(LAYER_LABELS).map(
                                            ([v, l]) => (
                                                <option key={v} value={v}>
                                                    {l}
                                                </option>
                                            ),
                                        )}
                                    </select>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

// ─── MetaSidePanel ────────────────────────────────────────────────────────────
function MetaSidePanel({
    selected,
    attrs,
    behaviorLabels,
    onAttrChange,
}: {
    selected: number | null;
    attrs: number[];
    behaviorLabels: BehaviorLabels;
    onAttrChange: (i: number, a: number) => void;
}) {
    if (selected === null || attrs[selected] === undefined)
        return (
            <div className="w-52 shrink-0 border-l border-zinc-800 p-3 text-zinc-500 text-xs flex items-start pt-8 justify-center">
                Click a metatile to inspect
            </div>
        );
    const attr = attrs[selected],
        beh = attrBehavior(attr),
        lay = attrLayer(attr);
    return (
        <div className="w-52 shrink-0 border-l border-zinc-800 p-3 flex flex-col gap-3">
            <div className="text-zinc-400 text-xs font-medium">
                Metatile {selected} (0x
                {selected.toString(16).padStart(3, "0").toUpperCase()})
            </div>
            <div className="flex flex-col gap-1">
                <label className="text-zinc-400 text-xs">Behavior</label>
                <input
                    type="text"
                    value={
                        "0x" + beh.toString(16).padStart(2, "0").toUpperCase()
                    }
                    onChange={(e) => {
                        const v = parseInt(
                            e.target.value.replace(/^0x/i, ""),
                            16,
                        );
                        if (!isNaN(v))
                            onAttrChange(selected, buildAttr(v, lay));
                    }}
                    className="bg-zinc-800 border border-zinc-700 rounded px-2 py-1 w-20 font-mono text-xs text-zinc-200 focus:outline-none"
                />
                {behaviorLabels[beh] && (
                    <div className="text-zinc-400 font-mono text-xs">
                        {behaviorLabels[beh]}
                    </div>
                )}
            </div>
            <div className="flex flex-col gap-1">
                <label className="text-zinc-400 text-xs">Layer Type</label>
                <select
                    value={lay}
                    onChange={(e) =>
                        onAttrChange(
                            selected,
                            buildAttr(beh, parseInt(e.target.value)),
                        )
                    }
                    className="bg-zinc-800 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-200"
                >
                    {Object.entries(LAYER_LABELS).map(([v, l]) => (
                        <option key={v} value={v}>
                            {l}
                        </option>
                    ))}
                </select>
            </div>
            <div className="text-zinc-600 font-mono text-xs">
                raw: 0x{attr.toString(16).padStart(8, "0").toUpperCase()}
            </div>
        </div>
    );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
type ViewTab = "tiles" | "metatiles" | "attributes" | "compose";
type PrimaryTab = "primary" | "secondary";

export default function TilesetEditor({ projectPath }: Props) {
    const [tilesets, setTilesets] = useState<TilesetInfo[]>([]);
    const [primaryTab, setPrimaryTab] = useState<PrimaryTab>("primary");
    const [search, setSearch] = useState("");
    const [selected, setSelected] = useState<string | null>(null);
    const [viewTab, setViewTab] = useState<ViewTab>("metatiles");
    const [imgs, setImgs] = useState<HTMLCanvasElement[]>([]);
    const [metatileRefs, setMetatileRefs] = useState<number[]>([]);
    const [editRefs, setEditRefs] = useState<number[]>([]);
    const [attrs, setAttrs] = useState<number[]>([]);
    const [behaviorLabels, setBehaviorLabels] = useState<BehaviorLabels>({});
    const [selectedMeta, setSelectedMeta] = useState<number | null>(null);
    const [attrDirty, setAttrDirty] = useState(false);
    const [metaDirty, setMetaDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [loading, setLoading] = useState(false);
    const [tilesB64, setTilesB64] = useState<string | null>(null);

    const selectedInfo = useMemo(
        () => tilesets.find((t) => t.name === selected),
        [tilesets, selected],
    );

    useEffect(() => {
        invoke<TilesetInfo[]>("list_tilesets", { projectPath }).then(
            setTilesets,
        );
        invoke<Record<string, string>>("get_behavior_labels", {
            projectPath,
        }).then((raw) => {
            const m: BehaviorLabels = {};
            for (const [k, v] of Object.entries(raw)) m[parseInt(k)] = v;
            setBehaviorLabels(m);
        });
    }, [projectPath]);

    useEffect(() => {
        if (!selected) return;
        setLoading(true);
        setImgs([]);
        setMetatileRefs([]);
        setEditRefs([]);
        setAttrs([]);
        setSelectedMeta(null);
        setAttrDirty(false);
        setMetaDirty(false);
        setTilesB64(null);
        Promise.all([
            invoke<string | null>("get_tileset_tiles_image", {
                projectPath,
                tilesetName: selected,
            }),
            invoke<number[]>("get_tileset_metatiles", {
                projectPath,
                tilesetName: selected,
            }),
            invoke<number[]>("get_tileset_attributes", {
                projectPath,
                tilesetName: selected,
            }),
            invoke<[number, number, number][][]>("get_tileset_palettes", {
                projectPath,
                tilesetName: selected,
            }),
        ]).then(([imgUrl, refs, rawAttrs, rawPals]) => {
            setMetatileRefs(refs);
            setEditRefs(refs);
            setAttrs(rawAttrs);
            setTilesB64(imgUrl);
            if (imgUrl && rawPals.length > 0) {
                const img = new Image();
                img.onload = () => {
                    setImgs(buildRecoloredImages(img, rawPals as Palette[]));
                    setLoading(false);
                };
                img.onerror = () => setLoading(false);
                img.src = imgUrl;
            } else {
                setLoading(false);
            }
        });
    }, [selected, projectPath]);

    const handleAttrChange = (i: number, a: number) => {
        setAttrs((prev) => {
            const n = [...prev];
            n[i] = a;
            return n;
        });
        setAttrDirty(true);
    };
    const handleRefChange = (fi: number, r: number) => {
        setEditRefs((prev) => {
            const n = [...prev];
            n[fi] = r;
            return n;
        });
        setMetaDirty(true);
    };
    const handleSaveAttrs = async () => {
        if (!selected) return;
        setSaving(true);
        await invoke("save_tileset_attributes", {
            projectPath,
            tilesetName: selected,
            attributes: attrs,
        });
        setSaving(false);
        setAttrDirty(false);
    };
    const handleSaveMeta = async () => {
        if (!selected) return;
        setSaving(true);
        await invoke("save_tileset_metatiles", {
            projectPath,
            tilesetName: selected,
            refs: editRefs,
        });
        setSaving(false);
        setMetaDirty(false);
        setMetatileRefs([...editRefs]);
    };

    const visible = tilesets
        .filter((t) =>
            primaryTab === "primary" ? !t.is_secondary : t.is_secondary,
        )
        .filter((t) => t.name.toLowerCase().includes(search.toLowerCase()));

    return (
        <div className="flex h-full overflow-hidden text-zinc-200">
            {/* Left panel */}
            <div className="w-52 shrink-0 flex flex-col border-r border-zinc-800 bg-zinc-950">
                <div className="flex border-b border-zinc-800 text-xs">
                    {(["primary", "secondary"] as PrimaryTab[]).map((tab) => (
                        <button
                            key={tab}
                            onClick={() => setPrimaryTab(tab)}
                            className={`flex-1 py-2 capitalize transition-colors ${primaryTab === tab ? "text-emerald-400 border-b-2 border-emerald-400" : "text-zinc-500 hover:text-zinc-300"}`}
                        >
                            {tab}
                        </button>
                    ))}
                </div>
                <div className="px-2 py-2 border-b border-zinc-800">
                    <div className="flex items-center gap-1 bg-zinc-800 rounded px-2 py-1">
                        <Search size={12} className="text-zinc-500 shrink-0" />
                        <input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search…"
                            className="flex-1 bg-transparent text-xs text-zinc-200 focus:outline-none placeholder-zinc-600"
                        />
                    </div>
                </div>
                <div className="flex-1 overflow-y-auto">
                    {visible.map((ts) => (
                        <button
                            key={ts.name}
                            onClick={() => setSelected(ts.name)}
                            className={`w-full text-left px-3 py-2 text-xs transition-colors ${selected === ts.name ? "bg-emerald-600/20 text-emerald-300 border-l-2 border-emerald-500" : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"}`}
                        >
                            <div className="font-medium truncate">
                                {ts.name}
                            </div>
                            <div className="text-zinc-600 text-[10px]">
                                {ts.num_metatiles} metatiles
                            </div>
                        </button>
                    ))}
                    {visible.length === 0 && (
                        <div className="px-3 py-4 text-zinc-600 text-xs">
                            No tilesets found.
                        </div>
                    )}
                </div>
                <div className="px-3 py-2 border-t border-zinc-800 text-zinc-600 text-[10px]">
                    {visible.length} tileset{visible.length !== 1 ? "s" : ""}
                </div>
            </div>

            {/* Right panel */}
            {!selected ? (
                <div className="flex-1 flex items-center justify-center text-zinc-600 text-sm">
                    Select a tileset to view
                </div>
            ) : (
                <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                    {/* Header */}
                    <div className="px-4 py-2 border-b border-zinc-800 flex items-center gap-3 shrink-0">
                        <Layers size={16} className="text-emerald-400" />
                        <span className="font-semibold text-sm">
                            {selected}
                        </span>
                        <span
                            className={`text-xs px-2 py-0.5 rounded-full ${selectedInfo?.is_secondary ? "bg-blue-900/40 text-blue-300" : "bg-emerald-900/40 text-emerald-300"}`}
                        >
                            {selectedInfo?.is_secondary
                                ? "Secondary"
                                : "Primary"}
                        </span>
                        <span className="text-zinc-500 text-xs">
                            {selectedInfo?.num_metatiles} metatiles
                        </span>
                        <div className="flex-1" />
                        {metaDirty && (
                            <button
                                onClick={handleSaveMeta}
                                disabled={saving}
                                className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs px-3 py-1 rounded"
                            >
                                {saving ? "Saving…" : "Save Metatiles"}
                            </button>
                        )}
                        {attrDirty && (
                            <button
                                onClick={handleSaveAttrs}
                                disabled={saving}
                                className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs px-3 py-1 rounded"
                            >
                                {saving ? "Saving…" : "Save Attributes"}
                            </button>
                        )}
                    </div>

                    {/* Tabs */}
                    <div className="flex gap-1 px-4 py-1 border-b border-zinc-800 shrink-0">
                        {(
                            [
                                { id: "tiles", icon: Grid2x2, label: "Tiles" },
                                {
                                    id: "metatiles",
                                    icon: Layers,
                                    label: "Metatiles",
                                },
                                {
                                    id: "attributes",
                                    icon: Table2,
                                    label: "Attributes",
                                },
                                {
                                    id: "compose",
                                    icon: Pencil,
                                    label: "Compose",
                                },
                            ] as {
                                id: ViewTab;
                                icon: typeof Layers;
                                label: string;
                            }[]
                        ).map((tab) => (
                            <button
                                key={tab.id}
                                onClick={() => setViewTab(tab.id)}
                                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded transition-colors ${viewTab === tab.id ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}
                            >
                                <tab.icon size={12} />
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {loading ? (
                        <div className="flex-1 flex items-center justify-center text-zinc-500 text-sm gap-2">
                            <RefreshCw size={14} className="animate-spin" />
                            Loading tileset…
                        </div>
                    ) : (
                        <div className="flex-1 flex min-h-0 overflow-hidden">
                            {viewTab === "tiles" && (
                                <div className="flex-1 overflow-auto p-4 flex flex-col gap-3">
                                    {imgs.length > 0 ? (
                                        <>
                                            <div className="text-zinc-500 text-xs">
                                                Palette bank 0 · {imgs[0].width}
                                                ×{imgs[0].height}px · 2× zoom
                                            </div>
                                            <canvas
                                                width={imgs[0].width * 2}
                                                height={imgs[0].height * 2}
                                                ref={(c) => {
                                                    if (c && imgs[0]) {
                                                        const ctx =
                                                            c.getContext("2d")!;
                                                        ctx.imageSmoothingEnabled = false;
                                                        ctx.drawImage(
                                                            imgs[0],
                                                            0,
                                                            0,
                                                            imgs[0].width * 2,
                                                            imgs[0].height * 2,
                                                        );
                                                    }
                                                }}
                                                className="border border-zinc-700 rounded"
                                                style={{
                                                    imageRendering: "pixelated",
                                                }}
                                            />
                                        </>
                                    ) : (
                                        <div className="text-zinc-500 text-sm">
                                            No tile image or palette data for
                                            this tileset.
                                        </div>
                                    )}
                                </div>
                            )}

                            {viewTab === "metatiles" && (
                                <>
                                    <div className="flex-1 overflow-auto p-4">
                                        <MetatileCanvas
                                            imgs={imgs}
                                            refs={metatileRefs}
                                            num={
                                                selectedInfo?.num_metatiles ?? 0
                                            }
                                            selected={selectedMeta}
                                            onSelect={setSelectedMeta}
                                        />
                                    </div>
                                    <MetaSidePanel
                                        selected={selectedMeta}
                                        attrs={attrs}
                                        behaviorLabels={behaviorLabels}
                                        onAttrChange={handleAttrChange}
                                    />
                                </>
                            )}

                            {viewTab === "attributes" && (
                                <div className="flex-1 overflow-hidden p-4">
                                    <AttrsTable
                                        attrs={attrs}
                                        behaviorLabels={behaviorLabels}
                                        onAttrChange={handleAttrChange}
                                    />
                                </div>
                            )}

                            {viewTab === "compose" && (
                                <>
                                    <div className="flex-1 overflow-auto p-4">
                                        <MetatileCanvas
                                            imgs={imgs}
                                            refs={editRefs}
                                            num={
                                                selectedInfo?.num_metatiles ?? 0
                                            }
                                            selected={selectedMeta}
                                            onSelect={setSelectedMeta}
                                        />
                                    </div>
                                    <div className="w-64 shrink-0 border-l border-zinc-800 overflow-y-auto">
                                        <ComposePanel
                                            selectedMeta={selectedMeta}
                                            editRefs={editRefs}
                                            imgs={imgs}
                                            onRefChange={handleRefChange}
                                        />
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
