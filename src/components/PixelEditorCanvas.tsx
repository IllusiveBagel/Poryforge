import React, {
    useRef,
    useEffect,
    useCallback,
    forwardRef,
    useImperativeHandle,
} from "react";

export type Tool = "pencil" | "eraser" | "fill" | "eyedropper";

interface Props {
    /** Total pixel buffer width (may contain multiple frames side-by-side). */
    width: number;
    height: number;
    indices: Uint8Array;
    /** 16-slot palette [r,g,b]. Index 0 = transparent. */
    palette: [number, number, number][];
    zoom: number;
    tool: Tool;
    activeColor: number; // palette index to draw with
    showGrid: boolean;
    /** Called when the indices buffer is changed by a draw operation. */
    onChange: (next: Uint8Array) => void;
    /** Called when the eyedropper picks a color. */
    onPickColor: (index: number) => void;
}

export interface PixelEditorCanvasHandle {
    undo: () => void;
    redo: () => void;
}

const MAX_HISTORY = 30;

const PixelEditorCanvas = forwardRef<PixelEditorCanvasHandle, Props>(
    (
        {
            width,
            height,
            indices,
            palette,
            zoom,
            tool,
            activeColor,
            showGrid,
            onChange,
            onPickColor,
        },
        ref,
    ) => {
        const canvasRef = useRef<HTMLCanvasElement>(null);
        const historyRef = useRef<Uint8Array[]>([]);
        const futureRef = useRef<Uint8Array[]>([]);
        const isDrawingRef = useRef(false);
        const lastPixelRef = useRef<number>(-1);

        // Expose undo/redo
        useImperativeHandle(ref, () => ({
            undo() {
                if (historyRef.current.length === 0) return;
                futureRef.current.push(new Uint8Array(indices));
                const prev = historyRef.current.pop()!;
                onChange(new Uint8Array(prev));
            },
            redo() {
                if (futureRef.current.length === 0) return;
                historyRef.current.push(new Uint8Array(indices));
                const next = futureRef.current.pop()!;
                onChange(new Uint8Array(next));
            },
        }));

        // Render whenever indices/palette/zoom/showGrid changes
        useEffect(() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const ctx = canvas.getContext("2d");
            if (!ctx) return;

            canvas.width = width * zoom;
            canvas.height = height * zoom;

            ctx.imageSmoothingEnabled = false;

            // Draw pixels
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const idx = indices[y * width + x];
                    if (idx % 16 === 0) {
                        // Checkerboard for transparent (index 0 in every GBA palette bank is transparent)
                        const even =
                            (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0;
                        ctx.fillStyle = even ? "#888" : "#555";
                    } else {
                        const [r, g, b] = palette[idx] ?? [0, 0, 0];
                        ctx.fillStyle = `rgb(${r},${g},${b})`;
                    }
                    ctx.fillRect(x * zoom, y * zoom, zoom, zoom);
                }
            }

            // Grid overlay
            if (showGrid && zoom >= 4) {
                ctx.strokeStyle = "rgba(0,0,0,0.25)";
                ctx.lineWidth = 0.5;
                for (let x = 0; x <= width; x++) {
                    ctx.beginPath();
                    ctx.moveTo(x * zoom, 0);
                    ctx.lineTo(x * zoom, height * zoom);
                    ctx.stroke();
                }
                for (let y = 0; y <= height; y++) {
                    ctx.beginPath();
                    ctx.moveTo(0, y * zoom);
                    ctx.lineTo(width * zoom, y * zoom);
                    ctx.stroke();
                }
            }
        }, [indices, palette, zoom, showGrid, width, height]);

        const pixelAt = useCallback(
            (e: React.MouseEvent<HTMLCanvasElement>): number => {
                const canvas = canvasRef.current;
                if (!canvas) return -1;
                const rect = canvas.getBoundingClientRect();
                const px = Math.floor((e.clientX - rect.left) / zoom);
                const py = Math.floor((e.clientY - rect.top) / zoom);
                if (px < 0 || py < 0 || px >= width || py >= height) return -1;
                return py * width + px;
            },
            [zoom, width, height],
        );

        const pushHistory = useCallback((snapshot: Uint8Array) => {
            historyRef.current.push(snapshot);
            if (historyRef.current.length > MAX_HISTORY) {
                historyRef.current.shift();
            }
            futureRef.current = [];
        }, []);

        const floodFill = useCallback(
            (buf: Uint8Array, pos: number, target: number, fill: number) => {
                if (target === fill) return;
                const next = new Uint8Array(buf);
                const stack = [pos];
                while (stack.length > 0) {
                    const p = stack.pop()!;
                    if (p < 0 || p >= width * height) continue;
                    if (next[p] !== target) continue;
                    next[p] = fill;
                    const x = p % width;
                    if (x > 0) stack.push(p - 1);
                    if (x < width - 1) stack.push(p + 1);
                    if (p >= width) stack.push(p - width);
                    if (p < width * (height - 1)) stack.push(p + width);
                }
                return next;
            },
            [width, height],
        );

        const applyTool = useCallback(
            (pos: number, snapshot: Uint8Array) => {
                if (pos < 0) return;
                if (tool === "eyedropper") {
                    onPickColor(snapshot[pos]);
                    return;
                }
                if (tool === "fill") {
                    const target = snapshot[pos];
                    const filled = floodFill(
                        snapshot,
                        pos,
                        target,
                        activeColor,
                    );
                    if (filled) {
                        pushHistory(new Uint8Array(snapshot));
                        onChange(filled);
                    }
                    return;
                }
                if (pos === lastPixelRef.current) return; // don't repaint same pixel
                lastPixelRef.current = pos;
                const next = new Uint8Array(snapshot);
                next[pos] = tool === "eraser" ? 0 : activeColor;
                onChange(next);
            },
            [tool, activeColor, floodFill, pushHistory, onChange, onPickColor],
        );

        const onMouseDown = useCallback(
            (e: React.MouseEvent<HTMLCanvasElement>) => {
                if (e.button !== 0) return;
                isDrawingRef.current = true;
                lastPixelRef.current = -1;
                const pos = pixelAt(e);
                if (pos < 0) return;

                if (tool === "eyedropper") {
                    onPickColor(indices[pos]);
                    return;
                }
                if (tool === "fill") {
                    const target = indices[pos];
                    const filled = floodFill(indices, pos, target, activeColor);
                    if (filled) {
                        pushHistory(new Uint8Array(indices));
                        onChange(filled);
                    }
                    return;
                }

                // pencil / eraser: start stroke, snapshot now
                pushHistory(new Uint8Array(indices));
                const next = new Uint8Array(indices);
                next[pos] = tool === "eraser" ? 0 : activeColor;
                lastPixelRef.current = pos;
                onChange(next);
            },
            [
                tool,
                activeColor,
                indices,
                pixelAt,
                floodFill,
                pushHistory,
                onChange,
                onPickColor,
            ],
        );

        const onMouseMove = useCallback(
            (e: React.MouseEvent<HTMLCanvasElement>) => {
                if (!isDrawingRef.current) return;
                if (tool === "pencil" || tool === "eraser") {
                    const pos = pixelAt(e);
                    applyTool(pos, indices);
                }
            },
            [tool, indices, pixelAt, applyTool],
        );

        const onMouseUp = useCallback(() => {
            isDrawingRef.current = false;
            lastPixelRef.current = -1;
        }, []);

        const cursor =
            tool === "eyedropper"
                ? "crosshair"
                : tool === "fill"
                  ? "cell"
                  : "default";

        return (
            <canvas
                ref={canvasRef}
                style={{ cursor, imageRendering: "pixelated" }}
                onMouseDown={onMouseDown}
                onMouseMove={onMouseMove}
                onMouseUp={onMouseUp}
                onMouseLeave={onMouseUp}
            />
        );
    },
);

PixelEditorCanvas.displayName = "PixelEditorCanvas";
export default PixelEditorCanvas;
