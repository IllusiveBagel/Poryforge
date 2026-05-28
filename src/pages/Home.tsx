import { useNavigate } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { open as dialogOpen } from "@tauri-apps/plugin-dialog";
import {
    FolderOpen,
    Plus,
    Clock,
    ChevronRight,
    Gamepad2,
    Trash2,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Badge } from "../components/ui/badge";
import { useProjectStore } from "../store/project";
import type { ProjectConfig } from "../types";

const GAME_LABELS: Record<string, string> = {
    BPRE: "FireRed",
    BPGE: "LeafGreen",
    AXVE: "Ruby",
    AXPE: "Sapphire",
    BPEE: "Emerald",
};

export default function Home() {
    const navigate = useNavigate();
    const {
        recentProjects,
        removeRecentProject,
        setCurrentProject,
        addRecentProject,
    } = useProjectStore();

    async function handleOpenProject() {
        const selected = await dialogOpen({
            title: "Open PoryForge Project",
            directory: true,
        });
        if (!selected) return;
        const path = typeof selected === "string" ? selected : selected[0];
        try {
            const config = await invoke<ProjectConfig>("open_project", {
                projectPath: path,
            });
            setCurrentProject(config);
            addRecentProject(config);
            navigate("/editor");
        } catch (err) {
            alert(`Failed to open project: ${err}`);
        }
    }

    async function handleOpenRecent(projectPath: string) {
        try {
            const config = await invoke<ProjectConfig>("open_project", {
                projectPath,
            });
            setCurrentProject(config);
            addRecentProject(config);
            navigate("/editor");
        } catch (err) {
            alert(`Failed to open project: ${err}`);
        }
    }

    return (
        <div className="flex h-screen flex-col bg-[#0f0f14] text-slate-100">
            {/* Top bar */}
            <header className="flex items-center gap-3 border-b border-slate-800 px-6 py-4">
                <Gamepad2 className="h-6 w-6 text-violet-400" />
                <span className="text-lg font-bold tracking-tight text-slate-100">
                    PoryForge
                </span>
                <span className="ml-2 rounded-full bg-violet-900/60 px-2 py-0.5 text-xs text-violet-300">
                    v0.1
                </span>
            </header>

            <div className="flex flex-1 overflow-hidden">
                {/* Sidebar */}
                <aside className="flex w-56 flex-col gap-2 border-r border-slate-800 p-4">
                    <Button
                        variant="default"
                        className="w-full justify-start gap-2"
                        onClick={() => navigate("/setup")}
                    >
                        <Plus className="h-4 w-4" />
                        New Project
                    </Button>
                    <Button
                        variant="secondary"
                        className="w-full justify-start gap-2"
                        onClick={handleOpenProject}
                    >
                        <FolderOpen className="h-4 w-4" />
                        Open Project
                    </Button>
                </aside>

                {/* Main content */}
                <main className="flex flex-1 flex-col overflow-y-auto p-8">
                    <h1 className="mb-1 text-2xl font-bold text-slate-100">
                        Welcome to PoryForge
                    </h1>
                    <p className="mb-8 text-sm text-slate-400">
                        A native Linux &amp; Windows IDE for Pokemon GBA ROM
                        hacking.
                    </p>

                    {/* Recent projects */}
                    <section>
                        <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                            <Clock className="h-3.5 w-3.5" />
                            Recent Projects
                        </div>

                        {recentProjects.length === 0 ? (
                            <Card className="border-dashed">
                                <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
                                    <Gamepad2 className="h-10 w-10 text-slate-600" />
                                    <p className="text-sm text-slate-400">
                                        No recent projects.
                                    </p>
                                    <p className="text-xs text-slate-500">
                                        Create a new project to start hacking.
                                    </p>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => navigate("/setup")}
                                    >
                                        <Plus className="mr-1.5 h-3.5 w-3.5" />
                                        New Project
                                    </Button>
                                </CardContent>
                            </Card>
                        ) : (
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                {recentProjects.map((project) => (
                                    <Card
                                        key={project.project_path}
                                        className="group cursor-pointer transition-colors hover:border-violet-600/60 hover:bg-slate-800/60"
                                        onClick={() =>
                                            handleOpenRecent(
                                                project.project_path,
                                            )
                                        }
                                    >
                                        <CardContent className="flex items-center gap-3 p-4">
                                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-900/40">
                                                <Gamepad2 className="h-5 w-5 text-violet-400" />
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <p className="truncate text-sm font-semibold text-slate-100">
                                                    {project.name}
                                                </p>
                                                <p className="truncate text-xs text-slate-500">
                                                    {project.project_path}
                                                </p>
                                            </div>
                                            <div className="flex shrink-0 items-center gap-1.5">
                                                <Badge variant="secondary">
                                                    {GAME_LABELS[
                                                        project.game_code
                                                    ] ?? project.game_code}
                                                </Badge>
                                                <ChevronRight className="h-4 w-4 text-slate-600 group-hover:text-slate-300" />
                                                <button
                                                    className="rounded p-1 text-slate-600 hover:bg-red-900/40 hover:text-red-400"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        removeRecentProject(
                                                            project.project_path,
                                                        );
                                                    }}
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </button>
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))}
                            </div>
                        )}
                    </section>
                </main>
            </div>
        </div>
    );
}
