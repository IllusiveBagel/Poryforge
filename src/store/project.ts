import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ProjectConfig, RecentProject } from "../types";

interface ProjectState {
    currentProject: ProjectConfig | null;
    recentProjects: RecentProject[];
    setCurrentProject: (project: ProjectConfig) => void;
    addRecentProject: (project: ProjectConfig) => void;
    removeRecentProject: (path: string) => void;
    clearCurrentProject: () => void;
}

export const useProjectStore = create<ProjectState>()(
    persist(
        (set) => ({
            currentProject: null,
            recentProjects: [],

            setCurrentProject: (project) => set({ currentProject: project }),

            addRecentProject: (project) =>
                set((state) => {
                    const name =
                        project.project_path.split("/").filter(Boolean).pop() ??
                        project.project_path;
                    const entry: RecentProject = {
                        project_path: project.project_path,
                        game_code: project.game_code,
                        name,
                    };
                    // Deduplicate by project_path, most recent first
                    const filtered = state.recentProjects.filter(
                        (r) => r.project_path !== project.project_path,
                    );
                    return {
                        recentProjects: [entry, ...filtered].slice(0, 10),
                    };
                }),

            removeRecentProject: (path) =>
                set((state) => ({
                    recentProjects: state.recentProjects.filter(
                        (r) => r.project_path !== path,
                    ),
                })),

            clearCurrentProject: () => set({ currentProject: null }),
        }),
        {
            name: "poryforge-projects",
        },
    ),
);
