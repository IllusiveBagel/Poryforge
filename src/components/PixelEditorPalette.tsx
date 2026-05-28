import React, { useState } from "react";

interface Props {
    palette: [number, number, number][];
    activeIndex: number;
    onSelectColor: (index: number) => void;
    /** Called when the user edits an RGB slot. */
    onEditColor: (index: number, color: [number, number, number]) => void;
}

export default function PixelEditorPalette({
    palette,
    activeIndex,
    onSelectColor,
    onEditColor,
}: Props) {
    const [editing, setEditing] = useState<number | null>(null);
    const [editR, setEditR] = useState(0);
    const [editG, setEditG] = useState(0);
    const [editB, setEditB] = useState(0);

    function openEdit(index: number) {
        const [r, g, b] = palette[index] ?? [0, 0, 0];
        setEditR(r);
        setEditG(g);
        setEditB(b);
        setEditing(index);
    }

    function commitEdit() {
        if (editing === null) return;
        onEditColor(editing, [clamp(editR), clamp(editG), clamp(editB)]);
        setEditing(null);
    }

    function clamp(v: number) {
        return Math.max(0, Math.min(255, Math.round(v)));
    }

    const cols = palette.length > 32 ? 8 : 4;

    return (
        <div className="flex flex-col gap-1.5">
            <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                Palette ({palette.length})
            </p>

            <div
                className={`grid gap-1`}
                style={{
                    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                }}
            >
                {palette.map((color, i) => {
                    const [r, g, b] = color;
                    const isActive = i === activeIndex;
                    const isTransparent = i === 0;

                    return (
                        <button
                            key={i}
                            title={
                                isTransparent
                                    ? `#0 (transparent)`
                                    : `#${i}  rgb(${r},${g},${b})`
                            }
                            className={`relative w-6 h-6 rounded border-2 overflow-hidden ${
                                isActive
                                    ? "border-violet-400 ring-1 ring-violet-400"
                                    : "border-slate-600 hover:border-slate-400"
                            }`}
                            onClick={() => onSelectColor(i)}
                            onDoubleClick={() => openEdit(i)}
                        >
                            {isTransparent ? (
                                /* Checkerboard for transparent slot */
                                <div
                                    className="absolute inset-0"
                                    style={{
                                        backgroundImage:
                                            "linear-gradient(45deg,#666 25%,transparent 25%)," +
                                            "linear-gradient(-45deg,#666 25%,transparent 25%)," +
                                            "linear-gradient(45deg,transparent 75%,#666 75%)," +
                                            "linear-gradient(-45deg,transparent 75%,#666 75%)",
                                        backgroundSize: "8px 8px",
                                        backgroundPosition:
                                            "0 0,0 4px,4px -4px,-4px 0",
                                        backgroundColor: "#444",
                                    }}
                                />
                            ) : (
                                <div
                                    className="absolute inset-0"
                                    style={{
                                        backgroundColor: `rgb(${r},${g},${b})`,
                                    }}
                                />
                            )}
                        </button>
                    );
                })}
            </div>

            <p className="text-[10px] text-slate-500">Double-click to edit</p>

            {/* Inline color editor */}
            {editing !== null && (
                <div className="mt-1 flex flex-col gap-1.5 rounded bg-slate-800 border border-slate-700 p-2">
                    <p className="text-xs text-slate-400 font-medium">
                        Edit slot #{editing}
                        {editing === 0 && " (transparent — color not used)"}
                    </p>

                    {(["R", "G", "B"] as const).map((ch, ci) => {
                        const val = ci === 0 ? editR : ci === 1 ? editG : editB;
                        const setter =
                            ci === 0
                                ? setEditR
                                : ci === 1
                                  ? setEditG
                                  : setEditB;
                        return (
                            <label key={ch} className="flex items-center gap-2">
                                <span className="text-xs w-3 text-slate-400">
                                    {ch}
                                </span>
                                <input
                                    type="range"
                                    min={0}
                                    max={255}
                                    value={val}
                                    onChange={(e) =>
                                        setter(Number(e.target.value))
                                    }
                                    className="flex-1 accent-violet-500"
                                />
                                <input
                                    type="number"
                                    min={0}
                                    max={255}
                                    value={val}
                                    onChange={(e) =>
                                        setter(Number(e.target.value))
                                    }
                                    className="w-10 rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-xs text-slate-200 text-right"
                                />
                            </label>
                        );
                    })}

                    {/* Color preview */}
                    <div
                        className="h-6 w-full rounded border border-slate-600"
                        style={{
                            backgroundColor: `rgb(${editR},${editG},${editB})`,
                        }}
                    />

                    <div className="flex gap-2">
                        <button
                            onClick={commitEdit}
                            className="flex-1 rounded bg-violet-600 px-2 py-1 text-xs font-medium text-white hover:bg-violet-500"
                        >
                            Apply
                        </button>
                        <button
                            onClick={() => setEditing(null)}
                            className="flex-1 rounded border border-slate-600 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700"
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
