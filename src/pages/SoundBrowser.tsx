/**
 * SoundBrowser.tsx — Phase 17 Sound/Music Browser
 *
 * - Lists all BGM (MUS_) and SE (SE_) entries from include/constants/songs.h
 * - Inline MIDI parser (no external dependencies)
 * - Web Audio API synthesis for offline MIDI preview
 */
import { invoke } from "@tauri-apps/api/core";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
    Music,
    Search,
    Play,
    Square,
    FileAudio,
    Info,
    ChevronRight,
} from "lucide-react";
import { SongInfo } from "../types";

interface Props {
    projectPath: string;
}

// ─── Tiny MIDI parser ─────────────────────────────────────────────────────────

interface MidiNote {
    time: number; // seconds from track start
    duration: number; // seconds
    pitch: number; // 0-127
    velocity: number; // 0-127
    channel: number;
}

interface MidiData {
    format: number;
    trackCount: number;
    ticksPerBeat: number;
    bpm: number;
    durationSeconds: number;
    noteCount: number;
    notes: MidiNote[];
}

function parseMidi(buffer: ArrayBuffer): MidiData | null {
    try {
        const view = new DataView(buffer);
        let pos = 0;

        const readU8 = () => view.getUint8(pos++);
        const readU16 = () => {
            const v = view.getUint16(pos);
            pos += 2;
            return v;
        };
        const readU32 = () => {
            const v = view.getUint32(pos);
            pos += 4;
            return v;
        };
        const readStr = (n: number) => {
            let s = "";
            for (let i = 0; i < n; i++) s += String.fromCharCode(readU8());
            return s;
        };
        const readVLQ = () => {
            let val = 0,
                b: number;
            do {
                b = readU8();
                val = (val << 7) | (b & 0x7f);
            } while (b & 0x80);
            return val;
        };

        if (readStr(4) !== "MThd") return null;
        pos += 4; // skip length (always 6)
        const format = readU16();
        const numTracks = readU16();
        const ticksPerBeat = readU16();

        let globalBpm = 120;
        const allNotes: MidiNote[] = [];

        for (let t = 0; t < numTracks; t++) {
            const marker = readStr(4);
            if (marker !== "MTrk") break;
            const trackLen = readU32();
            const trackEnd = pos + trackLen;

            let tick = 0;
            let bpm = globalBpm;
            let lastStatus = 0;

            const tickToSec = (tk: number) => (tk / ticksPerBeat) * (60 / bpm);

            type ActiveKey = { startSec: number };
            const active = new Map<number, ActiveKey>();

            while (pos < trackEnd) {
                const delta = readVLQ();
                tick += delta;

                let statusByte = view.getUint8(pos);
                if (statusByte & 0x80) {
                    lastStatus = statusByte;
                    pos++;
                } else {
                    statusByte = lastStatus;
                } // running status

                if (statusByte === 0xff) {
                    // Meta event
                    const metaType = readU8();
                    const metaLen = readVLQ();
                    if (metaType === 0x51 && metaLen === 3) {
                        const us =
                            (readU8() << 16) | (readU8() << 8) | readU8();
                        bpm = 60_000_000 / us;
                        if (t === 0) globalBpm = bpm;
                    } else {
                        pos += metaLen;
                    }
                } else if (statusByte === 0xf0 || statusByte === 0xf7) {
                    const len = readVLQ();
                    pos += len;
                } else {
                    const type = statusByte & 0xf0;
                    const channel = statusByte & 0x0f;

                    if (type === 0x90) {
                        // Note On
                        const pitch = readU8();
                        const vel = readU8();
                        const key = channel * 128 + pitch;
                        if (vel > 0) {
                            active.set(key, { startSec: tickToSec(tick) });
                        } else {
                            const s = active.get(key);
                            if (s) {
                                allNotes.push({
                                    time: s.startSec,
                                    duration: Math.max(
                                        0.05,
                                        tickToSec(tick) - s.startSec,
                                    ),
                                    pitch,
                                    velocity: 64,
                                    channel,
                                });
                                active.delete(key);
                            }
                        }
                    } else if (type === 0x80) {
                        // Note Off
                        const pitch = readU8();
                        readU8(); // velocity ignored
                        const key = channel * 128 + pitch;
                        const s = active.get(key);
                        if (s) {
                            allNotes.push({
                                time: s.startSec,
                                duration: Math.max(
                                    0.05,
                                    tickToSec(tick) - s.startSec,
                                ),
                                pitch,
                                velocity: 64,
                                channel,
                            });
                            active.delete(key);
                        }
                    } else if (type === 0xc0 || type === 0xd0) {
                        readU8(); // 1-byte data
                    } else if (
                        type === 0xa0 ||
                        type === 0xb0 ||
                        type === 0xe0
                    ) {
                        readU8();
                        readU8(); // 2-byte data
                    }
                }
            }

            pos = trackEnd; // ensure alignment
        }

        const durationSeconds = allNotes.reduce(
            (m, n) => Math.max(m, n.time + n.duration),
            0,
        );
        return {
            format,
            trackCount: numTracks,
            ticksPerBeat,
            bpm: Math.round(globalBpm),
            durationSeconds,
            noteCount: allNotes.length,
            notes: allNotes,
        };
    } catch {
        return null;
    }
}

// ─── Web Audio synthesis ──────────────────────────────────────────────────────

const NOTE_FREQ = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const MAX_NOTES = 500; // cap so we don't schedule thousands of oscillators

function playMidi(midiData: MidiData, ctx: AudioContext): () => void {
    const now = ctx.currentTime + 0.05;
    const oscs: OscillatorNode[] = [];

    // Use only the densest notes up to cap, prioritizing higher velocity
    const notes = [...midiData.notes]
        .sort((a, b) => b.velocity - a.velocity)
        .slice(0, MAX_NOTES)
        .sort((a, b) => a.time - b.time);

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.18;
    masterGain.connect(ctx.destination);

    for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = NOTE_FREQ(note.pitch);
        osc.connect(gain);
        gain.connect(masterGain);

        const t = now + note.time;
        const dur = Math.min(note.duration, 1.5); // cap sustain for clarity
        gain.gain.setValueAtTime(note.velocity / 127, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.9);
        osc.start(t);
        osc.stop(t + dur);
        oscs.push(osc);
    }

    return () => {
        oscs.forEach((o) => {
            try {
                o.stop(0);
            } catch {
                /* already stopped */
            }
        });
        masterGain.disconnect();
    };
}

// ─── Duration formatter ───────────────────────────────────────────────────────

function fmtDuration(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
}

// ─── SoundBrowser component ───────────────────────────────────────────────────

type CategoryFilter = "All" | "BGM" | "SE";

export default function SoundBrowser({ projectPath }: Props) {
    const [songs, setSongs] = useState<SongInfo[]>([]);
    const [filter, setFilter] = useState<CategoryFilter>("All");
    const [search, setSearch] = useState("");
    const [selected, setSelected] = useState<SongInfo | null>(null);
    const [midiData, setMidiData] = useState<MidiData | null>(null);
    const [loadingMidi, setLoadingMidi] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    const stopRef = useRef<(() => void) | null>(null);
    const ctxRef = useRef<AudioContext | null>(null);

    // Load song list
    useEffect(() => {
        invoke<SongInfo[]>("list_songs", { projectPath }).then(setSongs);
    }, [projectPath]);

    // Load MIDI when selection changes
    useEffect(() => {
        stopPlayback();
        setMidiData(null);
        setLoadError(null);
        if (!selected?.has_midi) return;

        setLoadingMidi(true);
        invoke<string | null>("get_song_midi", {
            projectPath,
            songName: selected.name.toLowerCase(),
        })
            .then(async (dataUrl) => {
                if (!dataUrl) {
                    setLoadError("MIDI file not found.");
                    return;
                }
                // dataUrl = "data:audio/midi;base64,..."
                const b64 = dataUrl.split(",")[1];
                const bytes = Uint8Array.from(atob(b64), (c) =>
                    c.charCodeAt(0),
                );
                const parsed = parseMidi(bytes.buffer);
                if (!parsed) {
                    setLoadError("Failed to parse MIDI file.");
                    return;
                }
                setMidiData(parsed);
            })
            .catch((e) => setLoadError(String(e)))
            .finally(() => setLoadingMidi(false));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected, projectPath]);

    const stopPlayback = useCallback(() => {
        if (stopRef.current) {
            stopRef.current();
            stopRef.current = null;
        }
        setPlaying(false);
    }, []);

    const handlePlay = useCallback(() => {
        if (playing) {
            stopPlayback();
            return;
        }
        if (!midiData) return;
        if (!ctxRef.current || ctxRef.current.state === "closed") {
            ctxRef.current = new AudioContext();
        }
        const ctx = ctxRef.current;
        if (ctx.state === "suspended") ctx.resume();
        const stop = playMidi(midiData, ctx);
        stopRef.current = stop;
        setPlaying(true);
        // Auto-stop when done
        const timeout = setTimeout(
            () => {
                setPlaying(false);
                stopRef.current = null;
            },
            (midiData.durationSeconds + 0.5) * 1000,
        );
        const origStop = stop;
        stopRef.current = () => {
            clearTimeout(timeout);
            origStop();
        };
    }, [midiData, playing, stopPlayback]);

    // Cleanup on unmount
    useEffect(
        () => () => {
            stopPlayback();
            ctxRef.current?.close();
        },
        [stopPlayback],
    );

    const visible = songs
        .filter((s) => filter === "All" || s.category === filter)
        .filter((s) => {
            const q = search.toLowerCase();
            return (
                !q ||
                s.name.toLowerCase().includes(q) ||
                s.internal_name.toLowerCase().includes(q) ||
                s.id.toString().includes(q)
            );
        });

    const bgmCount = songs.filter((s) => s.category === "BGM").length;
    const seCount = songs.filter((s) => s.category === "SE").length;

    return (
        <div className="flex h-full overflow-hidden text-zinc-200">
            {/* ── Left: song list ── */}
            <div className="w-64 shrink-0 flex flex-col border-r border-zinc-800 bg-zinc-950">
                {/* Category tabs */}
                <div className="flex border-b border-zinc-800 text-xs">
                    {(["All", "BGM", "SE"] as CategoryFilter[]).map((cat) => (
                        <button
                            key={cat}
                            onClick={() => setFilter(cat)}
                            className={`flex-1 py-2 transition-colors ${filter === cat ? "text-emerald-400 border-b-2 border-emerald-400" : "text-zinc-500 hover:text-zinc-300"}`}
                        >
                            {cat}
                            <span className="ml-1 text-zinc-600 text-[10px]">
                                {cat === "All"
                                    ? songs.length
                                    : cat === "BGM"
                                      ? bgmCount
                                      : seCount}
                            </span>
                        </button>
                    ))}
                </div>

                {/* Search */}
                <div className="px-2 py-2 border-b border-zinc-800">
                    <div className="flex items-center gap-1 bg-zinc-800 rounded px-2 py-1">
                        <Search size={12} className="text-zinc-500 shrink-0" />
                        <input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search name or ID…"
                            className="flex-1 bg-transparent text-xs text-zinc-200 focus:outline-none placeholder-zinc-600"
                        />
                    </div>
                </div>

                {/* List */}
                <div className="flex-1 overflow-y-auto">
                    {visible.map((song) => (
                        <button
                            key={song.id}
                            onClick={() => setSelected(song)}
                            className={`w-full text-left px-3 py-2 text-xs border-b border-zinc-900 transition-colors flex items-center gap-2 ${
                                selected?.name === song.name
                                    ? "bg-emerald-600/20 text-emerald-300 border-l-2 border-emerald-500"
                                    : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                            }`}
                        >
                            <span
                                className={`shrink-0 text-[9px] px-1 rounded font-mono ${song.category === "BGM" ? "bg-blue-900/60 text-blue-300" : "bg-zinc-700/80 text-zinc-400"}`}
                            >
                                {song.category}
                            </span>
                            <span className="flex-1 truncate font-mono">
                                {song.name}
                            </span>
                            {song.has_midi && (
                                <FileAudio
                                    size={10}
                                    className="shrink-0 text-zinc-600"
                                />
                            )}
                            <ChevronRight
                                size={10}
                                className="shrink-0 text-zinc-700"
                            />
                        </button>
                    ))}
                    {visible.length === 0 && (
                        <div className="px-3 py-4 text-zinc-600 text-xs">
                            No songs match filter.
                        </div>
                    )}
                </div>

                <div className="px-3 py-2 border-t border-zinc-800 text-zinc-600 text-[10px]">
                    {visible.length} / {songs.length} entries
                </div>
            </div>

            {/* ── Right: detail pane ── */}
            {!selected ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 text-zinc-600">
                    <Music size={40} className="text-zinc-700" />
                    <span className="text-sm">Select a song to inspect</span>
                </div>
            ) : (
                <div className="flex-1 flex flex-col overflow-hidden">
                    {/* Header */}
                    <div className="px-5 py-3 border-b border-zinc-800 flex items-center gap-3 shrink-0">
                        <Music
                            size={18}
                            className="text-emerald-400 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                            <div className="font-semibold text-sm font-mono truncate">
                                {selected.name}
                            </div>
                            {selected.internal_name && (
                                <div className="text-zinc-500 text-xs font-mono">
                                    {selected.internal_name}
                                </div>
                            )}
                        </div>
                        <span
                            className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${
                                selected.category === "BGM"
                                    ? "bg-blue-900/40 text-blue-300"
                                    : "bg-zinc-700/60 text-zinc-300"
                            }`}
                        >
                            {selected.category}
                        </span>
                        <span className="text-zinc-500 text-xs font-mono shrink-0">
                            ID: {selected.id}
                        </span>
                    </div>

                    {/* Body */}
                    <div className="flex-1 overflow-auto p-5 flex flex-col gap-5">
                        {/* Quick info card */}
                        <div className="grid grid-cols-3 gap-3">
                            <InfoCard
                                label="Song ID"
                                value={`${selected.id} (0x${selected.id.toString(16).toUpperCase()})`}
                            />
                            <InfoCard
                                label="C Constant"
                                value={selected.name}
                                mono
                            />
                            <InfoCard
                                label="Internal Name"
                                value={selected.internal_name || "—"}
                                mono
                            />
                        </div>

                        {/* MIDI section */}
                        {selected.has_midi ? (
                            <div className="border border-zinc-800 rounded-lg overflow-hidden">
                                <div className="px-4 py-2 bg-zinc-800/40 border-b border-zinc-800 flex items-center gap-2">
                                    <FileAudio
                                        size={13}
                                        className="text-emerald-400"
                                    />
                                    <span className="text-xs font-medium text-zinc-300">
                                        MIDI File
                                    </span>
                                    <span className="text-zinc-600 text-xs font-mono ml-auto">
                                        sound/songs/midi/
                                        {selected.name.toLowerCase()}.mid
                                    </span>
                                </div>

                                {loadingMidi ? (
                                    <div className="px-4 py-6 text-zinc-500 text-xs">
                                        Loading MIDI…
                                    </div>
                                ) : loadError ? (
                                    <div className="px-4 py-4 text-red-400 text-xs">
                                        {loadError}
                                    </div>
                                ) : midiData ? (
                                    <div className="p-4 flex flex-col gap-4">
                                        {/* Metadata */}
                                        <div className="grid grid-cols-4 gap-3">
                                            <InfoCard
                                                label="BPM"
                                                value={String(midiData.bpm)}
                                            />
                                            <InfoCard
                                                label="Duration"
                                                value={fmtDuration(
                                                    midiData.durationSeconds,
                                                )}
                                            />
                                            <InfoCard
                                                label="Tracks"
                                                value={String(
                                                    midiData.trackCount,
                                                )}
                                            />
                                            <InfoCard
                                                label="Notes"
                                                value={String(
                                                    midiData.noteCount,
                                                )}
                                            />
                                        </div>

                                        {/* Playback */}
                                        <div className="flex items-center gap-3">
                                            <button
                                                onClick={handlePlay}
                                                className={`flex items-center gap-2 px-4 py-2 rounded text-sm font-medium transition-colors ${
                                                    playing
                                                        ? "bg-red-700/80 hover:bg-red-700 text-white"
                                                        : "bg-emerald-700/80 hover:bg-emerald-600 text-white"
                                                }`}
                                            >
                                                {playing ? (
                                                    <Square size={14} />
                                                ) : (
                                                    <Play size={14} />
                                                )}
                                                {playing
                                                    ? "Stop"
                                                    : "Play Preview"}
                                            </button>
                                            <span className="text-zinc-600 text-xs">
                                                {playing
                                                    ? "Synthesizing with Web Audio (square wave)"
                                                    : `${midiData.notes.length > MAX_NOTES ? `${MAX_NOTES} of ${midiData.noteCount}` : midiData.noteCount} notes`}
                                            </span>
                                        </div>

                                        {/* Mini piano-roll */}
                                        <PianoRoll
                                            notes={midiData.notes}
                                            duration={midiData.durationSeconds}
                                        />
                                    </div>
                                ) : null}
                            </div>
                        ) : (
                            <div className="border border-zinc-800 rounded-lg p-5 flex items-center gap-3 text-zinc-500">
                                <Info size={16} className="shrink-0" />
                                <span className="text-sm">
                                    No MIDI file found for this entry.
                                </span>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function InfoCard({
    label,
    value,
    mono = false,
}: {
    label: string;
    value: string;
    mono?: boolean;
}) {
    return (
        <div className="bg-zinc-800/50 border border-zinc-700/50 rounded p-2.5 flex flex-col gap-1">
            <span className="text-zinc-500 text-[10px] uppercase tracking-wide">
                {label}
            </span>
            <span
                className={`text-zinc-200 text-xs truncate ${mono ? "font-mono" : ""}`}
            >
                {value}
            </span>
        </div>
    );
}

const ROLL_HEIGHT = 80;
const ROLL_COLORS = [
    "#10b981",
    "#3b82f6",
    "#f59e0b",
    "#ef4444",
    "#8b5cf6",
    "#06b6d4",
    "#f97316",
    "#ec4899",
];

const PianoRoll = React.memo(function PianoRoll({
    notes,
    duration,
}: {
    notes: MidiNote[];
    duration: number;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const c = canvasRef.current;
        if (!c || !notes.length || duration <= 0) return;
        const W = c.width,
            H = c.height;
        const ctx = c.getContext("2d")!;
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = "#18181b";
        ctx.fillRect(0, 0, W, H);

        const pitches = notes.map((n) => n.pitch);
        const minP = Math.min(...pitches),
            maxP = Math.max(...pitches);
        const pRange = Math.max(maxP - minP, 12);

        for (const note of notes) {
            const x = (note.time / duration) * W;
            const w = Math.max(1, (note.duration / duration) * W);
            const y = H - ((note.pitch - minP) / pRange) * H - 2;
            ctx.fillStyle = ROLL_COLORS[note.channel % ROLL_COLORS.length];
            ctx.globalAlpha = 0.6 + (note.velocity / 127) * 0.4;
            ctx.fillRect(x, y, w, 2);
        }
        ctx.globalAlpha = 1;
    }, [notes, duration]);

    return (
        <div className="flex flex-col gap-1">
            <div className="text-zinc-600 text-[10px]">Piano roll preview</div>
            <canvas
                ref={canvasRef}
                width={640}
                height={ROLL_HEIGHT}
                className="w-full rounded border border-zinc-800"
                style={{ imageRendering: "pixelated" }}
            />
        </div>
    );
});
