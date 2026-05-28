import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as dialogOpen } from "@tauri-apps/plugin-dialog";
import {
    ArrowLeft,
    ArrowRight,
    CheckCircle2,
    XCircle,
    Loader2,
    FolderOpen,
    Gamepad2,
    Terminal,
    Wrench,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Progress } from "../components/ui/progress";
import { cn } from "../lib/utils";
import { useProjectStore } from "../store/project";
import type {
    RomInfo,
    ToolchainStatus,
    WizardStep,
    ProjectConfig,
} from "../types";

// ---------------------------------------------------------------------------
// Step indicator
// ---------------------------------------------------------------------------

const STEPS = [
    { label: "ROM" },
    { label: "Directory" },
    { label: "Clone" },
    { label: "Verify" },
];

function StepDots({ current }: { current: WizardStep }) {
    return (
        <div className="flex items-center gap-2">
            {STEPS.map((s, i) => {
                const num = (i + 1) as WizardStep;
                const done = num < current;
                const active = num === current;
                return (
                    <div key={s.label} className="flex items-center gap-2">
                        <div
                            className={cn(
                                "flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold",
                                done && "bg-emerald-600 text-white",
                                active && "bg-violet-600 text-white",
                                !done &&
                                    !active &&
                                    "bg-slate-700 text-slate-400",
                            )}
                        >
                            {done ? <CheckCircle2 className="h-4 w-4" /> : num}
                        </div>
                        <span
                            className={cn(
                                "text-xs font-medium",
                                active ? "text-slate-100" : "text-slate-500",
                            )}
                        >
                            {s.label}
                        </span>
                        {i < STEPS.length - 1 && (
                            <div className="h-px w-8 bg-slate-700" />
                        )}
                    </div>
                );
            })}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Step 1 — ROM selection
// ---------------------------------------------------------------------------

function Step1({
    romPath,
    setRomPath,
    romInfo,
    setRomInfo,
    toolchain,
    setToolchain,
}: {
    romPath: string;
    setRomPath: (p: string) => void;
    romInfo: RomInfo | null;
    setRomInfo: (r: RomInfo | null) => void;
    toolchain: ToolchainStatus | null;
    setToolchain: (t: ToolchainStatus) => void;
}) {
    const [loading, setLoading] = useState(false);

    async function pickRom() {
        const selected = await dialogOpen({
            title: "Select your Pokemon FireRed ROM",
            filters: [{ name: "GBA ROM", extensions: ["gba"] }],
        });
        if (!selected) return;
        const path = typeof selected === "string" ? selected : selected[0];
        setRomPath(path);
        setRomInfo(null);
        setLoading(true);
        try {
            const info = await invoke<RomInfo>("verify_rom", { path });
            setRomInfo(info);
        } catch (err) {
            setRomInfo(null);
            alert(`ROM verification failed: ${err}`);
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        invoke<ToolchainStatus>("verify_toolchain").then(setToolchain);
    }, [setToolchain]);

    const toolRows = toolchain
        ? [
              { name: "git", info: toolchain.git },
              { name: "make", info: toolchain.make },
              { name: "arm-none-eabi-gcc", info: toolchain.arm_gcc },
              { name: "arm-none-eabi-as", info: toolchain.arm_as },
          ]
        : [];

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="mb-1 text-lg font-semibold text-slate-100">
                    Select your ROM
                </h2>
                <p className="text-sm text-slate-400">
                    PoryForge supports Pokemon FireRed (US) v1.0. Provide your
                    own legally obtained{" "}
                    <code className="text-violet-300">.gba</code> file.
                </p>
            </div>

            <div className="flex items-center gap-3">
                <div className="flex-1 rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-300 truncate">
                    {romPath || (
                        <span className="text-slate-500">
                            No file selected…
                        </span>
                    )}
                </div>
                <Button
                    variant="secondary"
                    onClick={pickRom}
                    disabled={loading}
                >
                    {loading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                        <FolderOpen className="h-4 w-4" />
                    )}
                    Browse
                </Button>
            </div>

            {romInfo && (
                <div
                    className={cn(
                        "rounded-lg border p-4",
                        romInfo.verified
                            ? "border-emerald-700/50 bg-emerald-950/30"
                            : "border-amber-700/50 bg-amber-950/30",
                    )}
                >
                    <div className="mb-2 flex items-center gap-2">
                        {romInfo.verified ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                        ) : (
                            <XCircle className="h-5 w-5 text-amber-400" />
                        )}
                        <span className="font-semibold text-slate-100">
                            {romInfo.verified
                                ? romInfo.known_game
                                : "Unrecognized ROM — proceed at your own risk"}
                        </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-xs text-slate-400">
                        <span>Game code:</span>
                        <span className="font-mono text-slate-200">
                            {romInfo.game_code}
                        </span>
                        <span>Title:</span>
                        <span className="font-mono text-slate-200">
                            {romInfo.game_title}
                        </span>
                        <span>Version:</span>
                        <span className="font-mono text-slate-200">
                            {romInfo.rom_version}
                        </span>
                        <span>SHA1:</span>
                        <span className="truncate font-mono text-slate-200">
                            {romInfo.sha1.slice(0, 20)}…
                        </span>
                    </div>
                </div>
            )}

            {/* Toolchain status */}
            <div>
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <Wrench className="h-3.5 w-3.5" />
                    Build Toolchain
                </div>
                {toolchain ? (
                    <div className="rounded-lg border border-slate-700 bg-slate-800/50 divide-y divide-slate-700/60">
                        {toolRows.map(({ name, info }) => (
                            <div
                                key={name}
                                className="flex items-center justify-between px-4 py-2.5"
                            >
                                <div className="flex items-center gap-2">
                                    {info.found ? (
                                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                                    ) : (
                                        <XCircle className="h-4 w-4 text-red-400" />
                                    )}
                                    <code className="text-sm text-slate-200">
                                        {name}
                                    </code>
                                </div>
                                <span className="truncate text-xs text-slate-400 max-w-xs">
                                    {info.version ??
                                        (info.found ? "found" : "not found")}
                                </span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="flex items-center gap-2 text-sm text-slate-400">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Checking…
                    </div>
                )}

                {toolchain && !toolchain.all_present && (
                    <div className="mt-3 rounded-md border border-amber-700/50 bg-amber-950/20 p-3 text-xs text-amber-300">
                        <p className="font-semibold mb-1">
                            Missing tools detected
                        </p>
                        <p>On Debian/Ubuntu:</p>
                        <pre className="mt-1 rounded bg-slate-900 p-2 text-slate-200">
                            {`sudo apt install gcc-arm-none-eabi binutils-arm-none-eabi libnewlib-arm-none-eabi build-essential git make`}
                        </pre>
                        <p className="mt-1 text-slate-400">
                            (agbcc is built automatically during project setup)
                        </p>
                        <p className="mt-2">On Arch:</p>
                        <pre className="mt-1 rounded bg-slate-900 p-2 text-slate-200">
                            {`sudo pacman -S arm-none-eabi-gcc arm-none-eabi-binutils arm-none-eabi-newlib base-devel git`}
                        </pre>
                    </div>
                )}
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Step 2 — Project directory
// ---------------------------------------------------------------------------

function Step2({
    projectDir,
    setProjectDir,
}: {
    projectDir: string;
    setProjectDir: (p: string) => void;
}) {
    async function pickDir() {
        const selected = await dialogOpen({
            title: "Choose a folder for your new project",
            directory: true,
        });
        if (!selected) return;
        setProjectDir(typeof selected === "string" ? selected : selected[0]);
    }

    return (
        <div className="flex flex-col gap-6">
            <div>
                <h2 className="mb-1 text-lg font-semibold text-slate-100">
                    Project directory
                </h2>
                <p className="text-sm text-slate-400">
                    PoryForge will clone{" "}
                    <code className="text-violet-300">pret/pokefirered</code>{" "}
                    into this folder. Choose an empty directory.
                </p>
            </div>

            <div className="flex items-center gap-3">
                <div className="flex-1 rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-300 truncate">
                    {projectDir || (
                        <span className="text-slate-500">
                            No directory selected…
                        </span>
                    )}
                </div>
                <Button variant="secondary" onClick={pickDir}>
                    <FolderOpen className="h-4 w-4" />
                    Browse
                </Button>
            </div>

            {projectDir && (
                <p className="text-xs text-slate-400">
                    The decompilation will be placed at:{" "}
                    <code className="text-violet-300">{projectDir}</code>
                </p>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Step 3 — Clone repository
// ---------------------------------------------------------------------------

function Step3({
    projectDir,
    cloneLog,
    setCloneLog,
    cloneDone,
    setCloneDone,
    cloneError,
    setCloneError,
}: {
    projectDir: string;
    cloneLog: string[];
    setCloneLog: React.Dispatch<React.SetStateAction<string[]>>;
    cloneDone: boolean;
    setCloneDone: (v: boolean) => void;
    cloneError: string | null;
    setCloneError: (v: string | null) => void;
}) {
    const [running, setRunning] = useState(false);
    const logRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (logRef.current) {
            logRef.current.scrollTop = logRef.current.scrollHeight;
        }
    }, [cloneLog]);

    async function startClone() {
        setRunning(true);
        setCloneLog([]);
        setCloneError(null);
        setCloneDone(false);

        const unlisten = await listen<string>("clone-log", (ev) => {
            setCloneLog((prev) => [...prev, ev.payload]);
        });

        try {
            await invoke("clone_pokefirered", { destPath: projectDir });
            setCloneDone(true);
        } catch (err) {
            setCloneError(String(err));
        } finally {
            unlisten();
            setRunning(false);
        }
    }

    return (
        <div className="flex flex-col gap-4">
            <div>
                <h2 className="mb-1 text-lg font-semibold text-slate-100">
                    Clone decompilation
                </h2>
                <p className="text-sm text-slate-400">
                    PoryForge will clone{" "}
                    <code className="text-violet-300">pret/pokefirered</code>{" "}
                    into your chosen directory. Requires an internet connection
                    (~50 MB).
                </p>
            </div>

            {!running && !cloneDone && !cloneError && (
                <Button onClick={startClone} className="w-fit">
                    Start Clone
                </Button>
            )}

            {running && (
                <div className="flex items-center gap-2 text-sm text-slate-300">
                    <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                    Cloning…
                </div>
            )}

            {(cloneLog.length > 0 || cloneError) && (
                <div
                    ref={logRef}
                    className="h-52 overflow-y-auto rounded-md border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-300"
                >
                    {cloneLog.map((line, i) => (
                        <div key={i}>{line}</div>
                    ))}
                    {cloneError && (
                        <div className="text-red-400 mt-1">
                            Error: {cloneError}
                        </div>
                    )}
                </div>
            )}

            {cloneDone && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm text-emerald-300">
                    <CheckCircle2 className="h-5 w-5" />
                    Clone successful!
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Step 4 — Verify build (make compare)
// ---------------------------------------------------------------------------

function Step4({
    projectDir,
    romPath,
    romInfo,
    setupLog,
    setSetupLog,
    setupDone,
    setSetupDone,
    setupError,
    setSetupError,
}: {
    projectDir: string;
    romPath: string;
    romInfo: RomInfo | null;
    setupLog: string[];
    setSetupLog: React.Dispatch<React.SetStateAction<string[]>>;
    setupDone: boolean;
    setSetupDone: (v: boolean) => void;
    setupError: string | null;
    setSetupError: (v: string | null) => void;
}) {
    const [running, setRunning] = useState(false);
    const logRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (logRef.current) {
            logRef.current.scrollTop = logRef.current.scrollHeight;
        }
    }, [setupLog]);

    async function startSetup() {
        setRunning(true);
        setSetupLog([]);
        setSetupError(null);
        setSetupDone(false);

        const unlistenLog = await listen<string>("setup-log", (ev) => {
            setSetupLog((prev) => [...prev, ev.payload]);
        });
        const unlistenErr = await listen<string>("setup-log-err", (ev) => {
            setSetupLog((prev) => [...prev, `[stderr] ${ev.payload}`]);
        });

        try {
            await invoke("setup_project", {
                projectPath: projectDir,
                romPath: romPath,
                romSha1: romInfo?.sha1 ?? "",
                gameCode: romInfo?.game_code ?? "",
            });
            setSetupDone(true);
        } catch (err) {
            setSetupError(String(err));
        } finally {
            unlistenLog();
            unlistenErr();
            setRunning(false);
        }
    }

    return (
        <div className="flex flex-col gap-4">
            <div>
                <h2 className="mb-1 text-lg font-semibold text-slate-100">
                    Verify toolchain
                </h2>
                <p className="text-sm text-slate-400">
                    Copies your ROM into the project and runs{" "}
                    <code className="text-violet-300">make compare</code> to
                    confirm the toolchain produces a bit-exact match. This takes
                    a few minutes.
                </p>
            </div>

            {!running && !setupDone && !setupError && (
                <Button onClick={startSetup} className="w-fit">
                    <Terminal className="mr-2 h-4 w-4" />
                    Run Verification
                </Button>
            )}

            {running && (
                <div className="flex items-center gap-2 text-sm text-slate-300">
                    <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                    Running make compare…
                </div>
            )}

            {(setupLog.length > 0 || setupError) && (
                <div
                    ref={logRef}
                    className="h-56 overflow-y-auto rounded-md border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-300"
                >
                    {setupLog.map((line, i) => (
                        <div
                            key={i}
                            className={cn(
                                line.startsWith("[stderr]") && "text-amber-400",
                            )}
                        >
                            {line}
                        </div>
                    ))}
                    {setupError && (
                        <div className="text-red-400 mt-1">
                            Error: {setupError}
                        </div>
                    )}
                </div>
            )}

            {setupDone && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3 text-sm text-emerald-300">
                    <CheckCircle2 className="h-5 w-5" />
                    Build verified! Project is ready.
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Wizard shell
// ---------------------------------------------------------------------------

export default function SetupWizard() {
    const navigate = useNavigate();
    const { setCurrentProject, addRecentProject } = useProjectStore();

    const [step, setStep] = useState<WizardStep>(1);

    // Step 1 state
    const [romPath, setRomPath] = useState("");
    const [romInfo, setRomInfo] = useState<RomInfo | null>(null);
    const [toolchain, setToolchain] = useState<ToolchainStatus | null>(null);

    // Step 2 state
    const [projectDir, setProjectDir] = useState("");

    // Step 3 state
    const [cloneLog, setCloneLog] = useState<string[]>([]);
    const [cloneDone, setCloneDone] = useState(false);
    const [cloneError, setCloneError] = useState<string | null>(null);

    // Step 4 state
    const [setupLog, setSetupLog] = useState<string[]>([]);
    const [setupDone, setSetupDone] = useState(false);
    const [setupError, setSetupError] = useState<string | null>(null);

    function canAdvance(): boolean {
        if (step === 1) return !!romPath && !!romInfo;
        if (step === 2) return !!projectDir;
        if (step === 3) return cloneDone;
        if (step === 4) return setupDone;
        return false;
    }

    async function handleFinish() {
        try {
            const config = await invoke<ProjectConfig>("open_project", {
                projectPath: projectDir,
            });
            setCurrentProject(config);
            addRecentProject(config);
            navigate("/editor");
        } catch {
            navigate("/editor");
        }
    }

    const progress = ((step - 1) / STEPS.length) * 100;

    return (
        <div className="flex h-screen flex-col bg-[#0f0f14] text-slate-100">
            {/* Header */}
            <header className="flex items-center gap-3 border-b border-slate-800 px-6 py-4">
                <button
                    onClick={() => navigate("/")}
                    className="flex items-center gap-1.5 text-slate-400 hover:text-slate-200 text-sm"
                >
                    <ArrowLeft className="h-4 w-4" />
                    Home
                </button>
                <span className="text-slate-700">/</span>
                <div className="flex items-center gap-2">
                    <Gamepad2 className="h-4 w-4 text-violet-400" />
                    <span className="text-sm font-semibold">New Project</span>
                </div>
            </header>

            <div className="flex flex-1 justify-center overflow-y-auto">
                <div className="w-full max-w-2xl px-6 py-8">
                    {/* Step indicators */}
                    <div className="mb-6">
                        <StepDots current={step} />
                        <Progress value={progress} className="mt-4" />
                    </div>

                    {/* Step content */}
                    <div className="rounded-xl border border-slate-700/60 bg-slate-900/80 p-6 shadow-xl">
                        {step === 1 && (
                            <Step1
                                romPath={romPath}
                                setRomPath={setRomPath}
                                romInfo={romInfo}
                                setRomInfo={setRomInfo}
                                toolchain={toolchain}
                                setToolchain={setToolchain}
                            />
                        )}
                        {step === 2 && (
                            <Step2
                                projectDir={projectDir}
                                setProjectDir={setProjectDir}
                            />
                        )}
                        {step === 3 && (
                            <Step3
                                projectDir={projectDir}
                                cloneLog={cloneLog}
                                setCloneLog={setCloneLog}
                                cloneDone={cloneDone}
                                setCloneDone={setCloneDone}
                                cloneError={cloneError}
                                setCloneError={setCloneError}
                            />
                        )}
                        {step === 4 && (
                            <Step4
                                projectDir={projectDir}
                                romPath={romPath}
                                romInfo={romInfo}
                                setupLog={setupLog}
                                setSetupLog={setSetupLog}
                                setupDone={setupDone}
                                setSetupDone={setSetupDone}
                                setupError={setupError}
                                setSetupError={setSetupError}
                            />
                        )}
                    </div>

                    {/* Navigation */}
                    <div className="mt-4 flex justify-between">
                        <Button
                            variant="ghost"
                            onClick={() =>
                                setStep((s) => Math.max(1, s - 1) as WizardStep)
                            }
                            disabled={step === 1}
                        >
                            <ArrowLeft className="h-4 w-4" />
                            Back
                        </Button>

                        {step < 4 ? (
                            <Button
                                onClick={() =>
                                    setStep(
                                        (s) => Math.min(4, s + 1) as WizardStep,
                                    )
                                }
                                disabled={!canAdvance()}
                            >
                                Next
                                <ArrowRight className="h-4 w-4" />
                            </Button>
                        ) : (
                            <Button
                                onClick={handleFinish}
                                disabled={!setupDone}
                            >
                                Open Project
                                <ArrowRight className="h-4 w-4" />
                            </Button>
                        )}
                    </div>

                    {/* Step badge */}
                    <div className="mt-3 flex justify-center">
                        <Badge variant="outline">
                            Step {step} of {STEPS.length}
                        </Badge>
                    </div>
                </div>
            </div>
        </div>
    );
}
