/**
 * NewMapDialog — wizard for creating a brand-new map in a pokefirered project.
 *
 * Props:
 *   open         — controlled open state
 *   onClose      — called when dialog should close (cancel or after creation)
 *   projectPath  — absolute path to project root
 *   onCreated    — called with the new map's folder name so the editor can load it
 */
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X, Loader2, Map, ChevronDown } from "lucide-react";
import { cn } from "../lib/utils";

interface Props {
    open: boolean;
    onClose: () => void;
    projectPath: string;
    onCreated: (mapName: string) => void;
}

// ─── Constant option lists ────────────────────────────────────────────────────

const MAP_TYPES = [
    "MAP_TYPE_TOWN",
    "MAP_TYPE_CITY",
    "MAP_TYPE_ROUTE",
    "MAP_TYPE_UNDERGROUND",
    "MAP_TYPE_UNDERWATER",
    "MAP_TYPE_OCEAN_ROUTE",
    "MAP_TYPE_UNKNOWN",
    "MAP_TYPE_INDOOR",
    "MAP_TYPE_SECRET_BASE",
];

const WEATHER_OPTIONS = [
    "WEATHER_NONE",
    "WEATHER_SUNNY",
    "WEATHER_CLOUDY",
    "WEATHER_RAIN",
    "WEATHER_DOWNPOUR",
    "WEATHER_HEAVY_RAIN",
    "WEATHER_SANDSTORM",
    "WEATHER_SNOW",
    "WEATHER_ICE",
    "WEATHER_SUNNY_ROUTE119",
    "WEATHER_SUNNY_ROUTE123",
];

const MUSIC_OPTIONS = [
    "MUS_PALLET",
    "MUS_VIRIDIAN",
    "MUS_PEWTER",
    "MUS_CERULEAN",
    "MUS_VERMILION",
    "MUS_LAVENDER",
    "MUS_CELADON",
    "MUS_FUCHSIA",
    "MUS_CINNABAR",
    "MUS_INDIGO_PLATEAU",
    "MUS_SAFFRON",
    "MUS_ROUTE1",
    "MUS_ROUTE2",
    "MUS_ROUTE3",
    "MUS_ROUTE4",
    "MUS_ROUTE9",
    "MUS_ROUTE11",
    "MUS_ROUTE13",
    "MUS_ROUTE17",
    "MUS_ROUTE20",
    "MUS_ROUTE21",
    "MUS_CAVE",
    "MUS_GYM",
    "MUS_JOYS_ROOM",
    "MUS_GAME_CORNER",
    "MUS_TITLE",
];

// ─── Helper sub-components ────────────────────────────────────────────────────

function Field({
    label,
    children,
    hint,
}: {
    label: string;
    children: React.ReactNode;
    hint?: string;
}) {
    return (
        <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-zinc-400">{label}</label>
            {children}
            {hint && <p className="text-[10px] text-zinc-600">{hint}</p>}
        </div>
    );
}

function TextInput({
    value,
    onChange,
    placeholder,
    monospace,
    error,
}: {
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    monospace?: boolean;
    error?: string;
}) {
    return (
        <div>
            <input
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
                className={cn(
                    "w-full bg-zinc-800 border rounded px-2.5 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-violet-500 transition-colors",
                    error ? "border-red-600" : "border-zinc-700",
                    monospace && "font-mono",
                )}
            />
            {error && (
                <p className="text-[10px] text-red-400 mt-0.5">{error}</p>
            )}
        </div>
    );
}

function NumberInput({
    value,
    onChange,
    min,
    max,
}: {
    value: number;
    onChange: (v: number) => void;
    min?: number;
    max?: number;
}) {
    return (
        <input
            type="number"
            value={value}
            min={min}
            max={max}
            onChange={(e) => onChange(Number(e.target.value))}
            className="w-full bg-zinc-800 border border-zinc-700 rounded px-2.5 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-violet-500 transition-colors"
        />
    );
}

function Select({
    value,
    onChange,
    options,
}: {
    value: string;
    onChange: (v: string) => void;
    options: string[];
}) {
    return (
        <div className="relative">
            <select
                value={value}
                onChange={(e) => onChange(e.target.value)}
                className="w-full appearance-none bg-zinc-800 border border-zinc-700 rounded px-2.5 py-1.5 text-sm text-zinc-200 focus:outline-none focus:border-violet-500 transition-colors pr-7"
            >
                {options.map((o) => (
                    <option key={o} value={o}>
                        {o}
                    </option>
                ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500 pointer-events-none" />
        </div>
    );
}

function Toggle({
    checked,
    onChange,
    label,
}: {
    checked: boolean;
    onChange: (v: boolean) => void;
    label: string;
}) {
    return (
        <label className="flex items-center gap-2 cursor-pointer select-none">
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                onClick={() => onChange(!checked)}
                className={cn(
                    "relative w-8 h-4 rounded-full transition-colors",
                    checked ? "bg-violet-600" : "bg-zinc-700",
                )}
            >
                <span
                    className={cn(
                        "absolute top-0.5 h-3 w-3 rounded-full bg-white transition-transform",
                        checked ? "translate-x-4" : "translate-x-0.5",
                    )}
                />
            </button>
            <span className="text-xs text-zinc-400">{label}</span>
        </label>
    );
}

// ─── Main Dialog ──────────────────────────────────────────────────────────────

export default function NewMapDialog({
    open,
    onClose,
    projectPath,
    onCreated,
}: Props) {
    // Form state
    const [name, setName] = useState("");
    const [group, setGroup] = useState("");
    const [width, setWidth] = useState(20);
    const [height, setHeight] = useState(20);
    const [primaryTileset, setPrimaryTileset] = useState("");
    const [secondaryTileset, setSecondaryTileset] = useState("");
    const [mapType, setMapType] = useState("MAP_TYPE_TOWN");
    const [music, setMusic] = useState("MUS_PALLET");
    const [weather, setWeather] = useState("WEATHER_SUNNY");
    const [regionMapSection, setRegionMapSection] = useState("MAPSEC_NONE");
    const [showMapName, setShowMapName] = useState(true);
    const [allowRunning, setAllowRunning] = useState(true);
    const [allowCycling, setAllowCycling] = useState(false);
    const [allowEscaping, setAllowEscaping] = useState(false);

    // Loaded option lists
    const [groups, setGroups] = useState<string[]>([]);
    const [primaryTilesets, setPrimaryTilesets] = useState<string[]>([]);
    const [secondaryTilesets, setSecondaryTilesets] = useState<string[]>([]);

    // UI state
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [nameError, setNameError] = useState<string | null>(null);

    const firstInputRef = useRef<HTMLInputElement>(null);

    // Load option lists when dialog opens
    useEffect(() => {
        if (!open) return;
        setLoading(true);
        Promise.all([
            invoke<string[]>("list_map_groups", { projectPath }),
            invoke<{ primary: string[]; secondary: string[] }>(
                "list_tilesets_available",
                { projectPath },
            ),
        ])
            .then(([gs, ts]) => {
                setGroups(gs);
                setPrimaryTilesets(ts.primary);
                setSecondaryTilesets(ts.secondary);
                if (gs.length > 0 && !group) setGroup(gs[0]);
                if (ts.primary.length > 0 && !primaryTileset)
                    setPrimaryTileset(ts.primary[0]);
                if (ts.secondary.length > 0 && !secondaryTileset)
                    setSecondaryTileset(ts.secondary[0]);
            })
            .catch((e) => setError(String(e)))
            .finally(() => setLoading(false));
        // focus the name input
        setTimeout(() => firstInputRef.current?.focus(), 50);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, projectPath]);

    // Validate name on change
    useEffect(() => {
        if (!name) {
            setNameError(null);
            return;
        }
        if (/[^a-zA-Z0-9_]/.test(name)) {
            setNameError("Only letters, digits, and underscores allowed.");
        } else {
            setNameError(null);
        }
    }, [name]);

    const canSubmit =
        name.length > 0 &&
        !nameError &&
        group &&
        primaryTileset &&
        secondaryTileset &&
        width > 0 &&
        height > 0 &&
        !submitting;

    const handleSubmit = async () => {
        if (!canSubmit) return;
        setSubmitting(true);
        setError(null);
        try {
            const entry = await invoke<{ id: string; name: string }>(
                "create_map",
                {
                    projectPath,
                    mapName: name,
                    group,
                    width,
                    height,
                    primaryTileset,
                    secondaryTileset,
                    mapType,
                    music,
                    weather,
                    regionMapSection,
                    showMapName,
                    allowRunning,
                    allowCycling,
                    allowEscaping,
                },
            );
            onCreated(entry.name);
            // Reset form
            setName("");
            setError(null);
            onClose();
        } catch (e) {
            setError(String(e));
        } finally {
            setSubmitting(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "Enter" && canSubmit) handleSubmit();
        if (e.key === "Escape") onClose();
    };

    if (!open) return null;

    return (
        /* Backdrop */
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                className="w-160 max-h-[90vh] overflow-y-auto bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl flex flex-col"
                onKeyDown={handleKeyDown}
            >
                {/* Header */}
                <div className="flex items-center gap-3 px-5 py-4 border-b border-zinc-800 shrink-0">
                    <Map className="h-5 w-5 text-violet-400" />
                    <h2 className="font-semibold text-zinc-100 text-lg">
                        Create New Map
                    </h2>
                    <div className="flex-1" />
                    <button
                        onClick={onClose}
                        className="text-zinc-500 hover:text-zinc-300 transition-colors"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {loading ? (
                    <div className="flex items-center justify-center gap-2 py-16 text-zinc-500 text-sm">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Loading project data…
                    </div>
                ) : (
                    <div className="flex flex-col gap-5 px-5 py-5">
                        {/* Error banner */}
                        {error && (
                            <div className="bg-red-950/50 border border-red-700/60 rounded-lg px-3 py-2 text-red-300 text-sm">
                                {error}
                            </div>
                        )}

                        {/* ── Identity ── */}
                        <section className="flex flex-col gap-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                                Identity
                            </h3>
                            <div className="grid grid-cols-2 gap-3">
                                <Field
                                    label="Map Name"
                                    hint="Folder name — e.g. MyNewTown (CamelCase recommended)"
                                >
                                    <TextInput
                                        value={name}
                                        onChange={setName}
                                        placeholder="MyNewTown"
                                        monospace
                                        error={nameError ?? undefined}
                                    />
                                </Field>
                                <Field
                                    label="Map Group"
                                    hint="Which group to register in map_groups.json"
                                >
                                    <Select
                                        value={group}
                                        onChange={setGroup}
                                        options={groups}
                                    />
                                </Field>
                            </div>
                            {name && !nameError && (
                                <div className="text-[10px] font-mono text-zinc-500 bg-zinc-800/50 rounded px-2 py-1 flex gap-4">
                                    <span>
                                        ID:{" "}
                                        <span className="text-zinc-300">
                                            MAP_
                                            {name
                                                .replace(
                                                    /([A-Z])/g,
                                                    (m, l, i) =>
                                                        i > 0 ? "_" + l : l,
                                                )
                                                .toUpperCase()}
                                        </span>
                                    </span>
                                    <span>
                                        Layout:{" "}
                                        <span className="text-zinc-300">
                                            LAYOUT_
                                            {name
                                                .replace(
                                                    /([A-Z])/g,
                                                    (m, l, i) =>
                                                        i > 0 ? "_" + l : l,
                                                )
                                                .toUpperCase()}
                                        </span>
                                    </span>
                                </div>
                            )}
                        </section>

                        {/* ── Dimensions ── */}
                        <section className="flex flex-col gap-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                                Dimensions
                            </h3>
                            <div className="grid grid-cols-2 gap-3">
                                <Field label="Width (tiles)">
                                    <NumberInput
                                        value={width}
                                        onChange={setWidth}
                                        min={1}
                                        max={512}
                                    />
                                </Field>
                                <Field label="Height (tiles)">
                                    <NumberInput
                                        value={height}
                                        onChange={setHeight}
                                        min={1}
                                        max={512}
                                    />
                                </Field>
                            </div>
                            <p className="text-[10px] text-zinc-600">
                                Total: {width * height} tiles ·{" "}
                                {((width * height * 2) / 1024).toFixed(1)} KB
                                blockdata
                            </p>
                        </section>

                        {/* ── Tilesets ── */}
                        <section className="flex flex-col gap-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                                Tilesets
                            </h3>
                            <div className="grid grid-cols-2 gap-3">
                                <Field label="Primary Tileset">
                                    <Select
                                        value={primaryTileset}
                                        onChange={setPrimaryTileset}
                                        options={primaryTilesets}
                                    />
                                </Field>
                                <Field label="Secondary Tileset">
                                    <Select
                                        value={secondaryTileset}
                                        onChange={setSecondaryTileset}
                                        options={secondaryTilesets}
                                    />
                                </Field>
                            </div>
                        </section>

                        {/* ── Environment ── */}
                        <section className="flex flex-col gap-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                                Environment
                            </h3>
                            <div className="grid grid-cols-3 gap-3">
                                <Field label="Map Type">
                                    <Select
                                        value={mapType}
                                        onChange={setMapType}
                                        options={MAP_TYPES}
                                    />
                                </Field>
                                <Field label="Weather">
                                    <Select
                                        value={weather}
                                        onChange={setWeather}
                                        options={WEATHER_OPTIONS}
                                    />
                                </Field>
                                <Field label="Music">
                                    <Select
                                        value={music}
                                        onChange={setMusic}
                                        options={MUSIC_OPTIONS}
                                    />
                                </Field>
                            </div>
                            <Field
                                label="Region Map Section"
                                hint="MAPSEC_ constant from include/constants/region_map_sections.h"
                            >
                                <TextInput
                                    value={regionMapSection}
                                    onChange={setRegionMapSection}
                                    monospace
                                />
                            </Field>
                        </section>

                        {/* ── Flags ── */}
                        <section className="flex flex-col gap-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                                Flags
                            </h3>
                            <div className="flex flex-wrap gap-x-6 gap-y-2">
                                <Toggle
                                    checked={showMapName}
                                    onChange={setShowMapName}
                                    label="Show map name on enter"
                                />
                                <Toggle
                                    checked={allowRunning}
                                    onChange={setAllowRunning}
                                    label="Allow running"
                                />
                                <Toggle
                                    checked={allowCycling}
                                    onChange={setAllowCycling}
                                    label="Allow cycling"
                                />
                                <Toggle
                                    checked={allowEscaping}
                                    onChange={setAllowEscaping}
                                    label="Allow Escape Rope"
                                />
                            </div>
                        </section>
                    </div>
                )}

                {/* Footer */}
                <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-zinc-800 shrink-0">
                    <button
                        onClick={onClose}
                        className="px-3 py-1.5 text-sm text-zinc-400 hover:text-zinc-200 transition-colors"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleSubmit}
                        disabled={!canSubmit}
                        className="flex items-center gap-2 bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm px-4 py-1.5 rounded-lg transition-colors font-medium"
                    >
                        {submitting && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        Create Map
                    </button>
                </div>
            </div>
        </div>
    );
}
