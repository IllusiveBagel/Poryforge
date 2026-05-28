/**
 * MenuEditor — Edit menu text, title screen graphics, and intro images.
 *
 * Tabs:
 *   • Text        — Edit string constants in src/strings.c, with live GBA canvas previews
 *   • Title Screen — Change title screen PNGs + composite preview
 *   • Intro        — Change intro sequence PNGs
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
    AlertCircle,
    Film,
    Image as ImageIcon,
    Loader2,
    Palette,
    Save,
    Type,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────────

type MenuStrings = {
    new_game: string;
    continue_game: string;
    mystery_gift: string;
    player_label: string;
    time_label: string;
    pokedex_label: string;
    badges_label: string;
    menu_pokemon: string;
    menu_pokedex: string;
    menu_bag: string;
    menu_player: string;
    menu_save: string;
    menu_option: string;
    menu_exit: string;
    menu_retire: string;
};

type Tab = "text" | "title" | "intro" | "appearance";
type GraphicEntry = { label: string; relPath: string };

// ─── Graphic entry lists ──────────────────────────────────────────────────────

const TITLE_GRAPHICS: GraphicEntry[] = [
    {
        label: "Game Title Logo",
        relPath: "graphics/title_screen/firered/game_title_logo.png",
    },
    {
        label: "Box Art Pokémon",
        relPath: "graphics/title_screen/firered/box_art_mon.png",
    },
    {
        label: "PRESS START Graphic",
        relPath: "graphics/title_screen/copyright_press_start.png",
    },
    { label: "Flames", relPath: "graphics/title_screen/firered/flames.png" },
];

const INTRO_GRAPHICS: GraphicEntry[] = [
    { label: "Copyright Screen", relPath: "graphics/intro/copyright.png" },
    { label: "Game Freak Logo", relPath: "graphics/intro/game_freak/logo.png" },
    {
        label: '"Presents" Text',
        relPath: "graphics/intro/game_freak/presents.png",
    },
    { label: "Scene 1 Background", relPath: "graphics/intro/scene_1/bg.png" },
    { label: "Scene 2 Background", relPath: "graphics/intro/scene_2/bg.png" },
    { label: "Scene 3 Background", relPath: "graphics/intro/scene_3/bg.png" },
    { label: "Nidorino", relPath: "graphics/intro/scene_3/nidorino.png" },
    { label: "Gengar", relPath: "graphics/intro/scene_3/gengar_static.png" },
];

// ─── Canvas drawing helpers (native 240×160 GBA coords) ──────────────────────

const C_W = 240; // GBA screen width
const C_H = 160; // GBA screen height

const FONT_SZ = 8; // px — approximates GBA 8px text
const CHAR_W = 6; // px per character (Courier New at 8px)
const LINE_H = 13; // px per line

/** Draw a GBA-style cream/tan dialog window. */
function gbaWindow(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
) {
    // Drop shadow
    ctx.fillStyle = "#282010";
    ctx.fillRect(x + 2, y + 2, w, h);
    // Body
    ctx.fillStyle = "#f0e8c0";
    ctx.fillRect(x, y, w, h);
    // Outer border
    ctx.strokeStyle = "#3a2c10";
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    // Inner highlight
    ctx.strokeStyle = "#988848";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
}

/** Draw text in the GBA Courier-approximate font. */
function gbaText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    color = "#1a1008",
    size = FONT_SZ,
) {
    ctx.fillStyle = color;
    ctx.font = `${size}px 'Courier New', monospace`;
    ctx.textBaseline = "top";
    ctx.fillText(text, x, y);
}

/** Load a base64 PNG string as an HTMLImageElement. */
function loadImg(b64: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = `data:image/png;base64,${b64}`;
    });
}

// ─── GBA screen chrome wrapper ────────────────────────────────────────────────

/** Wraps a canvas in a stylised GBA screen bezel. */
function GbaScreen({
    label,
    children,
}: {
    label: string;
    children: React.ReactNode;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <span className="text-[9px] font-semibold uppercase tracking-widest text-slate-500">
                {label}
            </span>
            {/* Bezel */}
            <div
                className="rounded-sm bg-[#1a1a2e] p-1 shadow-xl ring-1 ring-slate-700"
                style={{ lineHeight: 0 }}
            >
                {/* Screen glass effect */}
                <div
                    className="rounded-[1px] overflow-hidden"
                    style={{
                        width: C_W * 2,
                        height: C_H * 2,
                        position: "relative",
                    }}
                >
                    {children}
                    {/* Subtle screen glare overlay */}
                    <div
                        style={{
                            position: "absolute",
                            inset: 0,
                            pointerEvents: "none",
                            background:
                                "linear-gradient(135deg, rgba(255,255,255,0.04) 0%, transparent 60%)",
                        }}
                    />
                </div>
            </div>
            <span className="text-[8px] text-slate-700 text-center tracking-wide">
                240 × 160 px
            </span>
        </div>
    );
}

// ─── Main Menu canvas preview ─────────────────────────────────────────────────

/** Renders the "press start → main menu" screen (NEW GAME / CONTINUE / MYSTERY GIFT). */
function GbaMainMenuCanvas({ strings }: { strings: MenuStrings | null }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;

        // Background — deep navy gradient
        const bg = ctx.createLinearGradient(0, 0, 0, C_H);
        bg.addColorStop(0, "#1c1840");
        bg.addColorStop(1, "#060010");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, C_W, C_H);

        // Faint star field
        ctx.fillStyle = "rgba(255,255,255,0.35)";
        const starSeeds = [
            13, 27, 41, 59, 71, 83, 97, 107, 121, 137, 149, 163, 179, 191, 199,
            211,
        ];
        starSeeds.forEach((s, i) => {
            ctx.fillRect(
                (s * 17 + i * 31) % (C_W - 2),
                (s * 11 + i * 23) % (C_H - 2),
                1,
                1,
            );
        });

        if (!strings) return;

        const items = [
            strings.new_game,
            strings.continue_game,
            strings.mystery_gift,
        ].filter(Boolean);

        const maxLen = Math.max(8, ...items.map((s) => s.length));
        const BOX_PAD = 8;
        const boxW = maxLen * CHAR_W + BOX_PAD * 2 + CHAR_W * 2 + 4;
        const boxH = items.length * LINE_H + BOX_PAD * 2;
        const boxX = Math.round((C_W - boxW) / 2);
        const boxY = Math.round((C_H - boxH) / 2);
        gbaWindow(ctx, boxX, boxY, boxW, boxH);

        items.forEach((item, i) => {
            const tx = boxX + BOX_PAD;
            const ty = boxY + BOX_PAD + i * LINE_H;
            if (i === 0) gbaText(ctx, "▶", tx, ty);
            gbaText(ctx, item, tx + CHAR_W * 2, ty);
        });
    }, [strings]);

    return (
        <GbaScreen label="Main Menu">
            <canvas
                ref={canvasRef}
                width={C_W}
                height={C_H}
                style={{
                    display: "block",
                    width: C_W * 2,
                    height: C_H * 2,
                    imageRendering: "pixelated",
                }}
            />
        </GbaScreen>
    );
}

// ─── Start Menu canvas preview ────────────────────────────────────────────────

/** Renders the in-game start menu panel overlaid on a simulated overworld. */
function GbaStartMenuCanvas({ strings }: { strings: MenuStrings | null }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;

        // Overworld background — checkered grass tiles
        for (let tx = 0; tx < C_W; tx += 16) {
            for (let ty = 0; ty < C_H; ty += 16) {
                const even = ((tx + ty) / 16) % 2 === 0;
                ctx.fillStyle = even ? "#2a4020" : "#253818";
                ctx.fillRect(tx, ty, 16, 16);
            }
        }
        // Path tiles
        ctx.fillStyle = "#5a4a30";
        for (let tx = 16; tx < 120; tx += 16) {
            ctx.fillRect(tx, 80, 16, 16);
            ctx.fillRect(tx, 96, 16, 16);
        }
        // Simple player sprite stand-in
        ctx.fillStyle = "#c83020";
        ctx.fillRect(48, 80, 8, 10); // body
        ctx.fillStyle = "#f0d060";
        ctx.fillRect(49, 76, 6, 6); // head

        if (!strings) return;

        const items = [
            strings.menu_pokemon,
            strings.menu_pokedex,
            strings.menu_bag,
            strings.menu_player.replace("{PLAYER}", "[NAME]"),
            strings.menu_save,
            strings.menu_option,
            strings.menu_exit,
        ].filter(Boolean);

        const maxLen = Math.max(6, ...items.map((s) => s.length));
        const BOX_PAD = 6;
        const boxW = maxLen * CHAR_W + BOX_PAD * 2 + CHAR_W * 2 + 4;
        const boxH = items.length * LINE_H + BOX_PAD * 2;
        const boxX = C_W - boxW - 4;
        const boxY = 4;
        gbaWindow(ctx, boxX, boxY, boxW, boxH);

        items.forEach((item, i) => {
            const tx = boxX + BOX_PAD;
            const ty = boxY + BOX_PAD + i * LINE_H;
            if (i === 0) gbaText(ctx, "▶", tx, ty);
            gbaText(ctx, item, tx + CHAR_W * 2, ty);
        });
    }, [strings]);

    return (
        <GbaScreen label="Start Menu">
            <canvas
                ref={canvasRef}
                width={C_W}
                height={C_H}
                style={{
                    display: "block",
                    width: C_W * 2,
                    height: C_H * 2,
                    imageRendering: "pixelated",
                }}
            />
        </GbaScreen>
    );
}

// ─── Continue Screen canvas preview ──────────────────────────────────────────

/** Renders the save-file continue screen with player/time/pokédex/badges labels. */
function GbaContinueCanvas({ strings }: { strings: MenuStrings | null }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;

        // Same dark background as main menu
        const bg = ctx.createLinearGradient(0, 0, 0, C_H);
        bg.addColorStop(0, "#1c1840");
        bg.addColorStop(1, "#060010");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, C_W, C_H);

        // Star field (same seeds, offset)
        ctx.fillStyle = "rgba(255,255,255,0.35)";
        [
            7, 19, 37, 53, 67, 79, 89, 103, 113, 127, 139, 157, 173, 181, 197,
            223,
        ].forEach((s, i) => {
            ctx.fillRect(
                (s * 13 + i * 37) % (C_W - 2),
                (s * 17 + i * 19) % (C_H - 2),
                1,
                1,
            );
        });

        if (!strings) return;

        // Continue info box (centered)
        const boxW = 180;
        const boxH = 80;
        const boxX = (C_W - boxW) / 2;
        const boxY = (C_H - boxH) / 2;
        gbaWindow(ctx, boxX, boxY, boxW, boxH);

        const P = 8;
        const colL = boxX + P;
        const colR = boxX + boxW / 2 + P;
        const rows: [string, string, string, string][] = [
            [strings.player_label, "RED", strings.time_label, "12:34"],
            [strings.pokedex_label, "60", strings.badges_label, "8"],
        ];
        rows.forEach(([lLabel, lVal, rLabel, rVal], row) => {
            const y0 = boxY + P + row * (LINE_H * 2 + 6);
            gbaText(ctx, lLabel + ":", colL, y0, "#5a4a20", FONT_SZ - 1);
            gbaText(ctx, lVal, colL, y0 + LINE_H);
            gbaText(ctx, rLabel + ":", colR, y0, "#5a4a20", FONT_SZ - 1);
            gbaText(ctx, rVal, colR, y0 + LINE_H);
        });
        // Continue button hint
        gbaText(
            ctx,
            "▶ " + strings.continue_game,
            colL,
            boxY + boxH - P - LINE_H,
            "#3a2010",
        );
    }, [strings]);

    return (
        <GbaScreen label="Continue Screen">
            <canvas
                ref={canvasRef}
                width={C_W}
                height={C_H}
                style={{
                    display: "block",
                    width: C_W * 2,
                    height: C_H * 2,
                    imageRendering: "pixelated",
                }}
            />
        </GbaScreen>
    );
}

// ─── Title Screen composite canvas ───────────────────────────────────────────

/**
 * Loads the 4 title screen PNGs and composites them at their approximate
 * in-game positions on a 240×160 canvas.
 */
function TitleScreenCompositeCanvas({
    projectPath,
    revision,
}: {
    projectPath: string;
    revision: number;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;

        let cancelled = false;
        setLoading(true);

        async function render() {
            // Dark gradient background
            const bg = ctx!.createLinearGradient(0, 0, 0, C_H);
            bg.addColorStop(0, "#181028");
            bg.addColorStop(1, "#000810");
            ctx!.fillStyle = bg;
            ctx!.fillRect(0, 0, C_W, C_H);

            try {
                const [logob64, monb64, psb64, flameb64] = await Promise.all(
                    TITLE_GRAPHICS.map(({ relPath }) =>
                        invoke<string>("read_sprite_png", {
                            projectPath,
                            relPath,
                        }).catch(() => ""),
                    ),
                );
                if (cancelled) return;

                ctx!.imageSmoothingEnabled = false;

                // Flames strip along right edge (16×160 source)
                if (flameb64) {
                    const flame = await loadImg(flameb64).catch(() => null);
                    if (flame && !cancelled)
                        ctx!.drawImage(flame, 220, 0, 20, 160);
                }
                // Box art Pokémon (96×96 source → roughly centre-screen)
                if (monb64) {
                    const mon = await loadImg(monb64).catch(() => null);
                    if (mon && !cancelled)
                        ctx!.drawImage(mon, 68, 44, 112, 112);
                }
                // Game title logo (256×64 source → fill top, slight vertical padding)
                if (logob64) {
                    const logo = await loadImg(logob64).catch(() => null);
                    if (logo && !cancelled) ctx!.drawImage(logo, 0, 4, 240, 60);
                }
                // PRESS START (128×32 source → bottom-centre)
                if (psb64) {
                    const ps = await loadImg(psb64).catch(() => null);
                    if (ps && !cancelled) ctx!.drawImage(ps, 56, 126, 128, 32);
                }
            } catch {
                // Images unavailable — background is still drawn
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        render();
        return () => {
            cancelled = true;
        };
    }, [projectPath, revision]);

    return (
        <div className="flex flex-col gap-1.5">
            <span className="text-[9px] font-semibold uppercase tracking-widest text-slate-500">
                Title Screen Preview
            </span>
            <div
                className="rounded-sm bg-[#1a1a2e] p-1 shadow-xl ring-1 ring-slate-700 relative"
                style={{
                    lineHeight: 0,
                    width: C_W * 2 + 8,
                    height: C_H * 2 + 8,
                }}
            >
                <div
                    className="rounded-[1px] overflow-hidden"
                    style={{ position: "relative" }}
                >
                    <canvas
                        ref={canvasRef}
                        width={C_W}
                        height={C_H}
                        style={{
                            display: "block",
                            width: C_W * 2,
                            height: C_H * 2,
                            imageRendering: "pixelated",
                        }}
                    />
                    <div
                        style={{
                            position: "absolute",
                            inset: 0,
                            pointerEvents: "none",
                            background:
                                "linear-gradient(135deg, rgba(255,255,255,0.04) 0%, transparent 60%)",
                        }}
                    />
                </div>
                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center">
                        <Loader2 className="h-5 w-5 animate-spin text-slate-600" />
                    </div>
                )}
            </div>
            <span className="text-[8px] text-slate-600 text-center">
                Approximate composite — actual positions depend on tilemap data
            </span>
        </div>
    );
}

// ─── GraphicCard component ────────────────────────────────────────────────────

interface GraphicCardProps {
    label: string;
    relPath: string;
    projectPath: string;
    onChangeRequest: (relPath: string) => void;
}

function GraphicCard({
    label,
    relPath,
    projectPath,
    onChangeRequest,
}: GraphicCardProps) {
    const [b64, setB64] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setB64(null);
        invoke<string>("read_sprite_png", { projectPath, relPath })
            .then((data) => {
                if (!cancelled) {
                    setB64(data);
                    setLoading(false);
                }
            })
            .catch(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [projectPath, relPath]);

    return (
        <div className="flex flex-col gap-2 rounded-lg border border-slate-700 bg-slate-800/60 p-3">
            <span className="text-xs font-medium text-slate-300">{label}</span>
            <div className="relative flex h-28 items-center justify-center rounded bg-slate-900/70 overflow-hidden">
                {loading ? (
                    <Loader2 className="h-6 w-6 animate-spin text-slate-600" />
                ) : b64 ? (
                    <img
                        src={`data:image/png;base64,${b64}`}
                        alt={label}
                        className="max-h-full max-w-full object-contain"
                        style={{ imageRendering: "pixelated" }}
                    />
                ) : (
                    <ImageIcon className="h-8 w-8 text-slate-700" />
                )}
            </div>
            <Button
                variant="outline"
                size="sm"
                className="w-full text-xs"
                onClick={() => onChangeRequest(relPath)}
            >
                Change Image
            </Button>
        </div>
    );
}

// ─── StringField helper ───────────────────────────────────────────────────────

function StringField({
    label,
    hint,
    value,
    onChange,
}: {
    label: string;
    hint?: string;
    value: string;
    onChange: (v: string) => void;
}) {
    return (
        <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-slate-400">
                {label}
            </label>
            {hint && <p className="text-[10px] text-slate-600">{hint}</p>}
            <Input
                value={value}
                onChange={(e) => onChange(e.target.value)}
                className="h-8 bg-slate-900/50 text-sm font-mono"
            />
        </div>
    );
}

// ─── Window Appearance components ────────────────────────────────────────────

type PaletteColor = { r: number; g: number; b: number };

const FRAME_KEYS = Array.from({ length: 10 }, (_, i) => `type${i + 1}`);
const STDPAL_KEYS = Array.from({ length: 5 }, (_, i) => `stdpal_${i}`);
const STDPAL_LABELS = [
    "Palette 1",
    "Palette 2",
    "Palette 3",
    "Palette 4",
    "Palette 5",
];

function toHex({ r, g, b }: PaletteColor): string {
    return (
        "#" +
        r.toString(16).padStart(2, "0") +
        g.toString(16).padStart(2, "0") +
        b.toString(16).padStart(2, "0")
    );
}

function fromHex(hex: string): PaletteColor {
    return {
        r: parseInt(hex.slice(1, 3), 16),
        g: parseInt(hex.slice(3, 5), 16),
        b: parseInt(hex.slice(5, 7), 16),
    };
}

/**
 * GBA canvas: field background + a dialog window drawn using the frame PNG
 * tiles (3×3 tile layout, each tile 8×8 px) and the stdpal background color.
 */
function GbaAppearanceCanvas({
    framePng,
    stdPalette,
}: {
    framePng: string | null;
    stdPalette: PaletteColor[] | null;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.imageSmoothingEnabled = false;
        let cancelled = false;

        const render = async () => {
            // Grass-field background
            ctx.fillStyle = "#384818";
            ctx.fillRect(0, 0, C_W, C_H);
            for (let ty = 0; ty < C_H / 8; ty++) {
                for (let tx = 0; tx < C_W / 8; tx++) {
                    if ((tx + ty) % 2 === 0) {
                        ctx.fillStyle = "#2c3814";
                        ctx.fillRect(tx * 8, ty * 8, 8, 8);
                    }
                }
            }

            const bgColor = stdPalette?.[3]
                ? `rgb(${stdPalette[3].r},${stdPalette[3].g},${stdPalette[3].b})`
                : "#f0e8c0";
            const fgColor = stdPalette?.[1]
                ? `rgb(${stdPalette[1].r},${stdPalette[1].g},${stdPalette[1].b})`
                : "#ffffff";

            // Dialog window at bottom of screen (aligned to 8-px tile grid)
            const winX = 8,
                winY = 104,
                winW = 224,
                winH = 48;

            // Fill interior with palette background color
            ctx.fillStyle = bgColor;
            ctx.fillRect(winX + 8, winY + 8, winW - 16, winH - 16);

            if (framePng) {
                try {
                    const img = await loadImg(framePng);
                    if (cancelled) return;

                    // Corners
                    ctx.drawImage(img, 0, 0, 8, 8, winX, winY, 8, 8); // TL
                    ctx.drawImage(
                        img,
                        16,
                        0,
                        8,
                        8,
                        winX + winW - 8,
                        winY,
                        8,
                        8,
                    ); // TR
                    ctx.drawImage(
                        img,
                        0,
                        16,
                        8,
                        8,
                        winX,
                        winY + winH - 8,
                        8,
                        8,
                    ); // BL
                    ctx.drawImage(
                        img,
                        16,
                        16,
                        8,
                        8,
                        winX + winW - 8,
                        winY + winH - 8,
                        8,
                        8,
                    ); // BR
                    // Top + bottom edges
                    for (let x = winX + 8; x < winX + winW - 8; x += 8) {
                        ctx.drawImage(img, 8, 0, 8, 8, x, winY, 8, 8);
                        ctx.drawImage(
                            img,
                            8,
                            16,
                            8,
                            8,
                            x,
                            winY + winH - 8,
                            8,
                            8,
                        );
                    }
                    // Left + right edges
                    for (let y = winY + 8; y < winY + winH - 8; y += 8) {
                        ctx.drawImage(img, 0, 8, 8, 8, winX, y, 8, 8);
                        ctx.drawImage(
                            img,
                            16,
                            8,
                            8,
                            8,
                            winX + winW - 8,
                            y,
                            8,
                            8,
                        );
                    }
                } catch {
                    ctx.strokeStyle = "#3a2c10";
                    ctx.lineWidth = 2;
                    ctx.strokeRect(winX + 1, winY + 1, winW - 2, winH - 2);
                }
            } else {
                ctx.strokeStyle = "#3a2c10";
                ctx.lineWidth = 2;
                ctx.strokeRect(winX + 1, winY + 1, winW - 2, winH - 2);
            }

            if (cancelled) return;

            gbaText(ctx, "Hello, Trainer!", winX + 12, winY + 12, fgColor);
            gbaText(ctx, "How may I help you?", winX + 12, winY + 26, fgColor);
        };

        render();
        return () => {
            cancelled = true;
        };
    }, [framePng, stdPalette]);

    return (
        <canvas
            ref={canvasRef}
            width={C_W}
            height={C_H}
            style={{
                width: C_W * 2,
                height: C_H * 2,
                imageRendering: "pixelated",
                display: "block",
            }}
        />
    );
}

function AppearanceTab({ projectPath }: { projectPath: string }) {
    const [framePngs, setFramePngs] = useState<Record<string, string | null>>(
        {},
    );
    const [stdPalettes, setStdPalettes] = useState<
        Record<string, PaletteColor[]>
    >({});
    const [selectedFrame, setSelectedFrame] = useState("type1");
    const [selectedStdpal, setSelectedStdpal] = useState("stdpal_0");
    const [editingPalKey, setEditingPalKey] = useState<string | null>(null);
    const [editingColors, setEditingColors] = useState<PaletteColor[]>([]);
    const [palSaving, setPalSaving] = useState(false);
    const [palSaveOk, setPalSaveOk] = useState(false);
    const [palSaveErr, setPalSaveErr] = useState<string | null>(null);

    const frameFileInputRef = useRef<HTMLInputElement | null>(null);
    const pendingFrameKeyRef = useRef<string>("");

    // Load all frame type PNGs
    useEffect(() => {
        FRAME_KEYS.forEach((key) => {
            invoke<string>("read_sprite_png", {
                projectPath,
                relPath: `graphics/text_window/${key}.png`,
            })
                .then((b64) =>
                    setFramePngs((prev) => ({ ...prev, [key]: b64 })),
                )
                .catch(() =>
                    setFramePngs((prev) => ({ ...prev, [key]: null })),
                );
        });
    }, [projectPath]);

    // Load all stdpal palettes
    useEffect(() => {
        STDPAL_KEYS.forEach((key) => {
            invoke<PaletteColor[]>("read_text_window_palette", {
                projectPath,
                palName: key,
            })
                .then((colors) =>
                    setStdPalettes((prev) => ({ ...prev, [key]: colors })),
                )
                .catch(() => {});
        });
    }, [projectPath]);

    // File input for frame PNG replacement
    useEffect(() => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/png";
        input.style.display = "none";
        document.body.appendChild(input);
        frameFileInputRef.current = input;

        const handler = async () => {
            const file = input.files?.[0];
            const key = pendingFrameKeyRef.current;
            if (!file || !key) return;
            input.value = "";
            const reader = new FileReader();
            reader.onload = async (e) => {
                const dataUrl = e.target?.result as string;
                if (!dataUrl) return;
                const b64 = dataUrl.split(",")[1];
                const relPath = `graphics/text_window/${key}.png`;
                try {
                    await invoke("write_menu_image", {
                        projectPath,
                        relPath,
                        pngB64: b64,
                    });
                    const newB64 = await invoke<string>("read_sprite_png", {
                        projectPath,
                        relPath,
                    });
                    setFramePngs((prev) => ({ ...prev, [key]: newB64 }));
                } catch (err) {
                    console.error("Failed to replace frame PNG:", err);
                }
            };
            reader.readAsDataURL(file);
        };

        input.addEventListener("change", handler);
        return () => {
            input.removeEventListener("change", handler);
            document.body.removeChild(input);
        };
    }, [projectPath]);

    const handleReplaceFrame = useCallback((key: string) => {
        pendingFrameKeyRef.current = key;
        frameFileInputRef.current?.click();
    }, []);

    const handleStartEdit = useCallback(
        (key: string) => {
            setEditingPalKey(key);
            setEditingColors([...(stdPalettes[key] ?? [])]);
            setPalSaveErr(null);
        },
        [stdPalettes],
    );

    const handleCancelEdit = useCallback(() => setEditingPalKey(null), []);

    const handleSavePalette = useCallback(async () => {
        if (!editingPalKey) return;
        setPalSaving(true);
        setPalSaveErr(null);
        try {
            await invoke("write_text_window_palette", {
                projectPath,
                palName: editingPalKey,
                colors: editingColors,
            });
            setStdPalettes((prev) => ({
                ...prev,
                [editingPalKey]: [...editingColors],
            }));
            setEditingPalKey(null);
            setPalSaveOk(true);
            setTimeout(() => setPalSaveOk(false), 2000);
        } catch (err) {
            setPalSaveErr(String(err));
        } finally {
            setPalSaving(false);
        }
    }, [projectPath, editingPalKey, editingColors]);

    const selectedFramePng = framePngs[selectedFrame] ?? null;
    const selectedStdpalColors = stdPalettes[selectedStdpal] ?? null;

    return (
        <div className="flex gap-8 items-start">
            {/* ── Left: controls ── */}
            <div className="flex-1 min-w-0 flex flex-col gap-8">
                {/* Frame types */}
                <section>
                    <h2 className="mb-1 text-sm font-semibold text-slate-200 border-b border-slate-700 pb-2">
                        Window Frame Types
                    </h2>
                    <p className="mb-3 text-xs text-slate-500">
                        Click a frame to preview it. Replace with a custom 24 ×
                        24 px PNG (3 × 3 tiles of 8 × 8 px each: corners, edges,
                        fill).
                    </p>
                    <div className="grid grid-cols-5 gap-3">
                        {FRAME_KEYS.map((key) => (
                            <div
                                key={key}
                                onClick={() => setSelectedFrame(key)}
                                className={cn(
                                    "flex flex-col gap-2 rounded-md border p-2 cursor-pointer transition-colors",
                                    selectedFrame === key
                                        ? "border-violet-500 bg-violet-950/30"
                                        : "border-slate-700 bg-slate-900 hover:border-slate-500",
                                )}
                            >
                                <div className="w-full aspect-square bg-slate-800 rounded flex items-center justify-center overflow-hidden p-1">
                                    {framePngs[key] ? (
                                        <img
                                            src={`data:image/png;base64,${framePngs[key]}`}
                                            alt={key}
                                            style={{
                                                imageRendering: "pixelated",
                                                width: "100%",
                                                height: "100%",
                                                objectFit: "contain",
                                            }}
                                        />
                                    ) : (
                                        <Loader2 className="h-4 w-4 animate-spin text-slate-600" />
                                    )}
                                </div>
                                <span className="text-[10px] text-slate-400 text-center">
                                    Frame {key.replace("type", "")}
                                </span>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 text-[10px] px-2 w-full"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleReplaceFrame(key);
                                    }}
                                >
                                    Replace
                                </Button>
                            </div>
                        ))}
                    </div>
                </section>

                {/* Text color palettes */}
                <section>
                    <h2 className="mb-1 text-sm font-semibold text-slate-200 border-b border-slate-700 pb-2">
                        Text Color Palettes
                    </h2>
                    <p className="mb-3 text-xs text-slate-500">
                        Five standard palettes controlling text and window
                        colors. Key entries:{" "}
                        <span className="text-slate-400">1 = text</span>,{" "}
                        <span className="text-slate-400">2 = shadow</span>,{" "}
                        <span className="text-slate-400">
                            3 = window background
                        </span>
                        .
                    </p>

                    {palSaveErr && (
                        <div className="mb-3 flex items-center gap-2 rounded-md border border-red-800 bg-red-950/40 px-3 py-2 text-xs text-red-400">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            {palSaveErr}
                        </div>
                    )}
                    {palSaveOk && (
                        <p className="mb-3 text-xs text-emerald-400">
                            Palette saved!
                        </p>
                    )}

                    <div className="flex flex-col gap-3">
                        {STDPAL_KEYS.map((key, i) => {
                            const colors = stdPalettes[key] ?? [];
                            const isEditing = editingPalKey === key;
                            const isSelected = selectedStdpal === key;
                            const displayColors = isEditing
                                ? editingColors
                                : colors;

                            return (
                                <div
                                    key={key}
                                    onClick={() =>
                                        !isEditing && setSelectedStdpal(key)
                                    }
                                    className={cn(
                                        "rounded-md border p-3 transition-colors",
                                        isEditing
                                            ? "border-amber-600 bg-amber-950/20 cursor-default"
                                            : isSelected
                                              ? "border-violet-500 bg-violet-950/30 cursor-pointer"
                                              : "border-slate-700 bg-slate-900 hover:border-slate-500 cursor-pointer",
                                    )}
                                >
                                    <div className="flex items-center gap-3 flex-wrap">
                                        <span className="text-xs font-medium text-slate-300 w-20 shrink-0">
                                            {STDPAL_LABELS[i]}
                                        </span>

                                        {/* 16-color swatch grid (2 rows × 8) */}
                                        <div className="grid grid-cols-8 gap-0.5">
                                            {displayColors.map((c, ci) =>
                                                isEditing ? (
                                                    <label
                                                        key={ci}
                                                        className="relative cursor-pointer"
                                                        title={`Color ${ci}: ${toHex(c)}`}
                                                        onClick={(e) =>
                                                            e.stopPropagation()
                                                        }
                                                    >
                                                        <div
                                                            className="w-5 h-5 rounded-sm border border-slate-600 hover:ring-1 hover:ring-white"
                                                            style={{
                                                                backgroundColor: `rgb(${c.r},${c.g},${c.b})`,
                                                            }}
                                                        />
                                                        <input
                                                            type="color"
                                                            value={toHex(c)}
                                                            onChange={(e) => {
                                                                const newC =
                                                                    fromHex(
                                                                        e.target
                                                                            .value,
                                                                    );
                                                                setEditingColors(
                                                                    (prev) => {
                                                                        const next =
                                                                            [
                                                                                ...prev,
                                                                            ];
                                                                        next[
                                                                            ci
                                                                        ] =
                                                                            newC;
                                                                        return next;
                                                                    },
                                                                );
                                                            }}
                                                            style={{
                                                                position:
                                                                    "absolute",
                                                                opacity: 0,
                                                                width: "100%",
                                                                height: "100%",
                                                                top: 0,
                                                                left: 0,
                                                                cursor: "pointer",
                                                            }}
                                                        />
                                                    </label>
                                                ) : (
                                                    <div
                                                        key={ci}
                                                        className="w-5 h-5 rounded-sm border border-slate-700"
                                                        style={{
                                                            backgroundColor: `rgb(${c.r},${c.g},${c.b})`,
                                                        }}
                                                        title={`Color ${ci}: ${toHex(c)}`}
                                                    />
                                                ),
                                            )}
                                        </div>

                                        {/* Actions */}
                                        <div
                                            className="ml-auto flex items-center gap-2"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            {isEditing ? (
                                                <>
                                                    <Button
                                                        size="sm"
                                                        className="h-7 text-xs px-3"
                                                        onClick={
                                                            handleSavePalette
                                                        }
                                                        disabled={palSaving}
                                                    >
                                                        {palSaving ? (
                                                            <Loader2 className="h-3 w-3 animate-spin" />
                                                        ) : (
                                                            "Save"
                                                        )}
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        className="h-7 text-xs px-3"
                                                        onClick={
                                                            handleCancelEdit
                                                        }
                                                    >
                                                        Cancel
                                                    </Button>
                                                </>
                                            ) : (
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-7 text-xs px-3"
                                                    onClick={() =>
                                                        handleStartEdit(key)
                                                    }
                                                >
                                                    Edit Colors
                                                </Button>
                                            )}
                                        </div>
                                    </div>

                                    {isEditing && (
                                        <p className="mt-2 text-[10px] text-amber-400/70">
                                            Click any swatch to open the color
                                            picker. Color 1 = text · 2 = shadow
                                            · 3 = window background.
                                        </p>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </section>
            </div>

            {/* ── Right: live GBA preview ── */}
            <div className="shrink-0 sticky top-0 self-start flex flex-col gap-3">
                <GbaScreen label="Window Preview">
                    <GbaAppearanceCanvas
                        framePng={selectedFramePng}
                        stdPalette={selectedStdpalColors}
                    />
                </GbaScreen>
                <div className="text-[10px] text-slate-500 text-center">
                    Frame:&nbsp;
                    <span className="text-slate-300">{selectedFrame}</span>
                    &nbsp;·&nbsp; Palette:&nbsp;
                    <span className="text-slate-300">{selectedStdpal}</span>
                </div>
            </div>
        </div>
    );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function MenuEditor({ projectPath }: { projectPath: string }) {
    const [tab, setTab] = useState<Tab>("text");

    // ── Text strings ──────────────────────────────────────────────────────────
    const [strings, setStrings] = useState<MenuStrings | null>(null);
    const [origStrings, setOrigStrings] = useState<MenuStrings | null>(null);
    const [stringsLoading, setStringsLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [saveSuccess, setSaveSuccess] = useState(false);

    // ── Image revisions ───────────────────────────────────────────────────────
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const pendingRelPathRef = useRef<string | null>(null);
    const [imageRevision, setImageRevision] = useState<Record<string, number>>(
        {},
    );
    const titleRevision = Object.values(imageRevision).reduce(
        (a, b) => a + b,
        0,
    );

    // ── Load strings ──────────────────────────────────────────────────────────
    const loadStrings = useCallback(async () => {
        setStringsLoading(true);
        setSaveError(null);
        try {
            const data = await invoke<MenuStrings>("read_menu_strings", {
                projectPath,
            });
            setStrings(data);
            setOrigStrings(data);
        } catch (e) {
            setSaveError(String(e));
        } finally {
            setStringsLoading(false);
        }
    }, [projectPath]);

    useEffect(() => {
        loadStrings();
    }, [loadStrings]);

    const isDirty =
        strings !== null &&
        origStrings !== null &&
        JSON.stringify(strings) !== JSON.stringify(origStrings);

    const patchString = useCallback((key: keyof MenuStrings, value: string) => {
        setStrings((prev) => (prev ? { ...prev, [key]: value } : prev));
    }, []);

    const handleSave = useCallback(async () => {
        if (!strings) return;
        setSaving(true);
        setSaveError(null);
        setSaveSuccess(false);
        try {
            await invoke("write_menu_strings", { projectPath, data: strings });
            setOrigStrings(strings);
            setSaveSuccess(true);
            setTimeout(() => setSaveSuccess(false), 2000);
        } catch (e) {
            setSaveError(String(e));
        } finally {
            setSaving(false);
        }
    }, [projectPath, strings]);

    // ── Image file input (native DOM, avoids GTK/WebKit issues) ──────────────
    useEffect(() => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/png";
        input.style.display = "none";
        document.body.appendChild(input);
        fileInputRef.current = input;

        const handler = async () => {
            const file = input.files?.[0];
            const relPath = pendingRelPathRef.current;
            if (!file || !relPath) return;
            input.value = "";
            const reader = new FileReader();
            reader.onload = async (e) => {
                const dataUrl = e.target?.result as string;
                if (!dataUrl) return;
                const b64 = dataUrl.split(",")[1];
                try {
                    await invoke("write_menu_image", {
                        projectPath,
                        relPath,
                        pngB64: b64,
                    });
                    setImageRevision((prev) => ({
                        ...prev,
                        [relPath]: (prev[relPath] ?? 0) + 1,
                    }));
                } catch (err) {
                    console.error("Failed to write image:", err);
                }
            };
            reader.readAsDataURL(file);
        };

        input.addEventListener("change", handler);
        return () => {
            input.removeEventListener("change", handler);
            document.body.removeChild(input);
        };
    }, [projectPath]);

    const handleChangeRequest = useCallback((relPath: string) => {
        pendingRelPathRef.current = relPath;
        fileInputRef.current?.click();
    }, []);

    const renderCard = (entry: GraphicEntry) => (
        <GraphicCard
            key={`${entry.relPath}-${imageRevision[entry.relPath] ?? 0}`}
            label={entry.label}
            relPath={entry.relPath}
            projectPath={projectPath}
            onChangeRequest={handleChangeRequest}
        />
    );

    // ── Tab definitions ───────────────────────────────────────────────────────
    const TABS: { id: Tab; label: string; icon: typeof Type }[] = [
        { id: "text", label: "Menu Text", icon: Type },
        { id: "title", label: "Title Screen", icon: ImageIcon },
        { id: "intro", label: "Intro Sequence", icon: Film },
        { id: "appearance", label: "Window Style", icon: Palette },
    ];

    return (
        <div className="flex flex-1 flex-col overflow-hidden">
            {/* ── Header ── */}
            <div className="flex items-center gap-4 border-b border-slate-800 px-6 py-3 shrink-0 flex-wrap gap-y-2">
                <div>
                    <h1 className="text-base font-semibold text-slate-100">
                        Menu Editor
                    </h1>
                    <p className="text-xs text-slate-500">
                        Customise menus, title screen, and intro sequence
                    </p>
                </div>

                <div className="ml-4 flex gap-1 rounded-lg border border-slate-700 bg-slate-900 p-1">
                    {TABS.map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            onClick={() => setTab(id)}
                            className={cn(
                                "flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                                tab === id
                                    ? "bg-violet-600 text-white"
                                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800",
                            )}
                        >
                            <Icon className="h-3.5 w-3.5" />
                            {label}
                        </button>
                    ))}
                </div>

                {tab === "text" && (
                    <div className="ml-auto flex items-center gap-2">
                        {saveSuccess && (
                            <span className="text-xs text-emerald-400">
                                Saved!
                            </span>
                        )}
                        <Button
                            size="sm"
                            disabled={!isDirty || saving}
                            onClick={handleSave}
                        >
                            {saving ? (
                                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <Save className="mr-1.5 h-3.5 w-3.5" />
                            )}
                            Save Strings
                        </Button>
                    </div>
                )}
            </div>

            {/* ── Content ── */}
            <div className="flex-1 overflow-y-auto p-6">
                {saveError && (
                    <div className="mb-4 flex items-center gap-2 rounded-md border border-red-800 bg-red-950/40 px-3 py-2 text-sm text-red-400">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        {saveError}
                    </div>
                )}

                {/* ── Text tab ── */}
                {tab === "text" &&
                    (stringsLoading ? (
                        <div className="flex items-center gap-2 text-slate-500">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span className="text-sm">Loading strings…</span>
                        </div>
                    ) : strings ? (
                        <div className="flex gap-8 items-start">
                            {/* ── Left: text fields ── */}
                            <div className="flex-1 min-w-0 flex flex-col gap-6">
                                {/* Main Menu */}
                                <section>
                                    <h2 className="mb-3 text-sm font-semibold text-slate-200 border-b border-slate-700 pb-2">
                                        Main Menu
                                    </h2>
                                    <div className="grid grid-cols-2 gap-3">
                                        <StringField
                                            label="New Game"
                                            value={strings.new_game}
                                            onChange={(v) =>
                                                patchString("new_game", v)
                                            }
                                        />
                                        <StringField
                                            label="Continue"
                                            value={strings.continue_game}
                                            onChange={(v) =>
                                                patchString("continue_game", v)
                                            }
                                        />
                                        <StringField
                                            label="Mystery Gift"
                                            value={strings.mystery_gift}
                                            onChange={(v) =>
                                                patchString("mystery_gift", v)
                                            }
                                        />
                                    </div>
                                </section>

                                {/* Continue Screen */}
                                <section>
                                    <h2 className="mb-3 text-sm font-semibold text-slate-200 border-b border-slate-700 pb-2">
                                        Continue Screen Labels
                                    </h2>
                                    <p className="mb-3 text-xs text-slate-500">
                                        Labels shown on the continue screen
                                        alongside save file info.
                                    </p>
                                    <div className="grid grid-cols-2 gap-3">
                                        <StringField
                                            label="Player Label"
                                            value={strings.player_label}
                                            onChange={(v) =>
                                                patchString("player_label", v)
                                            }
                                        />
                                        <StringField
                                            label="Time Label"
                                            value={strings.time_label}
                                            onChange={(v) =>
                                                patchString("time_label", v)
                                            }
                                        />
                                        <StringField
                                            label="Pokédex Label"
                                            value={strings.pokedex_label}
                                            onChange={(v) =>
                                                patchString("pokedex_label", v)
                                            }
                                        />
                                        <StringField
                                            label="Badges Label"
                                            value={strings.badges_label}
                                            onChange={(v) =>
                                                patchString("badges_label", v)
                                            }
                                        />
                                    </div>
                                </section>

                                {/* Start Menu */}
                                <section>
                                    <h2 className="mb-3 text-sm font-semibold text-slate-200 border-b border-slate-700 pb-2">
                                        In-Game Start Menu
                                    </h2>
                                    <p className="mb-3 text-xs text-slate-500">
                                        Items shown when the player opens the
                                        field menu.{" "}
                                        <code className="text-violet-400">
                                            {"{PLAYER}"}
                                        </code>{" "}
                                        is replaced with the player's name at
                                        runtime.
                                    </p>
                                    <div className="grid grid-cols-2 gap-3">
                                        <StringField
                                            label="Pokémon"
                                            value={strings.menu_pokemon}
                                            onChange={(v) =>
                                                patchString("menu_pokemon", v)
                                            }
                                        />
                                        <StringField
                                            label="Pokédex"
                                            value={strings.menu_pokedex}
                                            onChange={(v) =>
                                                patchString("menu_pokedex", v)
                                            }
                                        />
                                        <StringField
                                            label="Bag"
                                            value={strings.menu_bag}
                                            onChange={(v) =>
                                                patchString("menu_bag", v)
                                            }
                                        />
                                        <StringField
                                            label="Player Name"
                                            hint="Use {PLAYER} for the player's name"
                                            value={strings.menu_player}
                                            onChange={(v) =>
                                                patchString("menu_player", v)
                                            }
                                        />
                                        <StringField
                                            label="Save"
                                            value={strings.menu_save}
                                            onChange={(v) =>
                                                patchString("menu_save", v)
                                            }
                                        />
                                        <StringField
                                            label="Option"
                                            value={strings.menu_option}
                                            onChange={(v) =>
                                                patchString("menu_option", v)
                                            }
                                        />
                                        <StringField
                                            label="Exit"
                                            value={strings.menu_exit}
                                            onChange={(v) =>
                                                patchString("menu_exit", v)
                                            }
                                        />
                                        <StringField
                                            label="Retire (Safari Zone)"
                                            value={strings.menu_retire}
                                            onChange={(v) =>
                                                patchString("menu_retire", v)
                                            }
                                        />
                                    </div>
                                </section>
                            </div>

                            {/* ── Right: live GBA previews ── */}
                            <div className="shrink-0 flex flex-col gap-6 sticky top-0 self-start">
                                <GbaMainMenuCanvas strings={strings} />
                                <GbaContinueCanvas strings={strings} />
                                <GbaStartMenuCanvas strings={strings} />
                            </div>
                        </div>
                    ) : null)}

                {/* ── Title Screen tab ── */}
                {tab === "title" && (
                    <div className="flex gap-8 items-start">
                        <div className="flex flex-col gap-4 max-w-lg">
                            <p className="text-xs text-slate-500">
                                Replace PNG graphics used on the title screen.
                                Images must match the original dimensions to
                                display correctly.
                            </p>
                            <div className="grid grid-cols-2 gap-4">
                                {TITLE_GRAPHICS.map(renderCard)}
                            </div>
                        </div>
                        <div className="sticky top-0 self-start">
                            <TitleScreenCompositeCanvas
                                projectPath={projectPath}
                                revision={titleRevision}
                            />
                        </div>
                    </div>
                )}

                {/* ── Intro Sequence tab ── */}
                {tab === "intro" && (
                    <div className="flex flex-col gap-4 max-w-4xl">
                        <p className="text-xs text-slate-500">
                            Replace PNG graphics used during the intro sequence.
                            Images must match the original dimensions and colour
                            depth.
                        </p>
                        <div className="grid grid-cols-3 gap-4">
                            {INTRO_GRAPHICS.map(renderCard)}
                        </div>
                    </div>
                )}

                {/* ── Window Style tab ── */}
                {tab === "appearance" && (
                    <AppearanceTab projectPath={projectPath} />
                )}
            </div>
        </div>
    );
}
