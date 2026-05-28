/**
 * MetatilePicker — shows the pre-rendered atlas and lets the user click to
 * select a metatile for painting.  Selection is highlighted with a 1px border
 * drawn on an overlay canvas.
 */

import { useEffect, useRef, useState } from "react";
import { TilesetAtlas } from "../types";

const PICKER_SCALE = 1.5; // each metatile cell = 24×24 in the picker
const METATILE_PX = 16;
const CELL = METATILE_PX * PICKER_SCALE; // 32

interface Props {
    atlas: TilesetAtlas;
    selected: number;
    onSelect: (metatileIdx: number) => void;
}

export default function MetatilePicker({ atlas, selected, onSelect }: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLCanvasElement>(null);
    const [hovered, setHovered] = useState<number | null>(null);

    const atlasUrl = `data:image/png;base64,${atlas.atlas_b64}`;
    const totalRows = Math.ceil(atlas.metatile_count / atlas.cols);
    const pickerW = atlas.cols * CELL;
    const pickerH = totalRows * CELL;

    // Draw selection / hover overlay
    useEffect(() => {
        const canvas = overlayRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        function drawHighlight(idx: number, color: string, lw: number) {
            if (idx < 0 || idx >= atlas.metatile_count) return;
            const col = idx % atlas.cols;
            const row = Math.floor(idx / atlas.cols);
            ctx!.strokeStyle = color;
            ctx!.lineWidth = lw;
            ctx!.strokeRect(
                col * CELL + lw / 2,
                row * CELL + lw / 2,
                CELL - lw,
                CELL - lw,
            );
        }

        if (hovered !== null && hovered !== selected)
            drawHighlight(hovered, "#94a3b8", 1);
        drawHighlight(selected, "#7c3aed", 2);
    }, [selected, hovered, atlas]);

    function metatileAt(mx: number, my: number): number | null {
        const col = Math.floor(mx / CELL);
        const row = Math.floor(my / CELL);
        const idx = row * atlas.cols + col;
        if (idx >= 0 && idx < atlas.metatile_count) return idx;
        return null;
    }

    function relPos(e: React.MouseEvent) {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        return { mx: e.clientX - rect.left, my: e.clientY - rect.top };
    }

    return (
        <div
            ref={containerRef}
            className="relative overflow-auto bg-[#07070c] border-t border-slate-800"
            style={{ height: "100%", maxHeight: "100%" }}
        >
            {/* Atlas image — pixel-perfect upscaled */}
            <img
                src={atlasUrl}
                alt="Metatile atlas"
                draggable={false}
                style={{
                    width: pickerW,
                    height: pickerH,
                    imageRendering: "pixelated",
                    display: "block",
                }}
            />

            {/* Overlay canvas for selection highlight */}
            <canvas
                ref={overlayRef}
                width={pickerW}
                height={pickerH}
                style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    pointerEvents: "auto",
                    cursor: "pointer",
                }}
                onMouseMove={(e) => {
                    const { mx, my } = relPos(e);
                    setHovered(metatileAt(mx, my));
                }}
                onMouseLeave={() => setHovered(null)}
                onClick={(e) => {
                    const { mx, my } = relPos(e);
                    const idx = metatileAt(mx, my);
                    if (idx !== null) onSelect(idx);
                }}
            />

            {/* Info bar at top-right */}
            {hovered !== null && (
                <div className="absolute top-1 right-2 text-xs text-slate-400 font-mono bg-slate-900/80 px-1.5 py-0.5 rounded select-none pointer-events-none">
                    {hovered < atlas.primary_count ? "pri" : "sec"} #
                    {hovered.toString(16).padStart(3, "0").toUpperCase()}
                </div>
            )}
        </div>
    );
}
