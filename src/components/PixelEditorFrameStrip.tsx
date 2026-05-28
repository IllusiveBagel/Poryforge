import React, { useEffect, useRef } from "react";

interface Props {
    /** Full sprite sheet width (all frames combined). */
    totalWidth: number;
    totalHeight: number;
    /** Width of one frame in pixels. */
    frameWidth: number;
    indices: Uint8Array;
    palette: [number, number, number][];
    activeFrame: number;
    onSelectFrame: (index: number) => void;
}

const THUMB_ZOOM = 2; // render each thumbnail at 2× to keep it legible

export default function PixelEditorFrameStrip({
    totalWidth,
    totalHeight,
    frameWidth,
    indices,
    palette,
    activeFrame,
    onSelectFrame,
}: Props) {
    const frameCount = frameWidth > 0 ? Math.floor(totalWidth / frameWidth) : 1;
    const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);

    useEffect(() => {
        for (let f = 0; f < frameCount; f++) {
            const canvas = canvasRefs.current[f];
            if (!canvas) continue;
            const ctx = canvas.getContext("2d");
            if (!ctx) continue;

            const fw = frameWidth;
            const fh = totalHeight;
            canvas.width = fw * THUMB_ZOOM;
            canvas.height = fh * THUMB_ZOOM;
            ctx.imageSmoothingEnabled = false;

            for (let y = 0; y < fh; y++) {
                for (let x = 0; x < fw; x++) {
                    const srcX = f * fw + x;
                    const pixelIdx = y * totalWidth + srcX;
                    const colorIdx = indices[pixelIdx] ?? 0;
                    if (colorIdx === 0) {
                        const even =
                            (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0;
                        ctx.fillStyle = even ? "#666" : "#444";
                    } else {
                        const [r, g, b] = palette[colorIdx] ?? [0, 0, 0];
                        ctx.fillStyle = `rgb(${r},${g},${b})`;
                    }
                    ctx.fillRect(
                        x * THUMB_ZOOM,
                        y * THUMB_ZOOM,
                        THUMB_ZOOM,
                        THUMB_ZOOM,
                    );
                }
            }
        }
    }, [indices, palette, frameCount, frameWidth, totalWidth, totalHeight]);

    if (frameCount <= 1) return null;

    return (
        <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Frames
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1">
                {Array.from({ length: frameCount }, (_, f) => (
                    <button
                        key={f}
                        title={`Frame ${f + 1}`}
                        onClick={() => onSelectFrame(f)}
                        className={`shrink-0 rounded border-2 overflow-hidden ${
                            f === activeFrame
                                ? "border-violet-400 ring-1 ring-violet-400"
                                : "border-slate-600 hover:border-slate-400"
                        }`}
                    >
                        <canvas
                            ref={(el) => {
                                canvasRefs.current[f] = el;
                            }}
                            style={{
                                display: "block",
                                imageRendering: "pixelated",
                            }}
                        />
                    </button>
                ))}
            </div>
        </div>
    );
}
