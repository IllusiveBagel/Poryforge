/**
 * monaco-setup.ts
 *
 * Configure @monaco-editor/react to use the locally-bundled monaco-editor
 * package instead of loading from CDN (which fails in Tauri's isolated WebView).
 *
 * Import this file once at app startup (main.tsx) before any Editor component renders.
 */

import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";

// Override Monaco's worker factory — for our custom language we only need the
// base editor worker (no TypeScript / CSS / JSON language servers).
window.MonacoEnvironment = {
    getWorker(_moduleId: string, _label: string) {
        return new editorWorker();
    },
};

// Tell @monaco-editor/react to use the already-imported monaco object rather
// than fetching it from a CDN URL.
loader.config({ monaco });
