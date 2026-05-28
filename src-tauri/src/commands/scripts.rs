/**
 * scripts.rs — Phase 4 script editor commands
 *
 * Commands:
 *   read_script_tree(project_path)               → Vec<ScriptFolder>
 *   read_script_file(project_path, rel_path)      → String
 *   write_script_file(project_path, rel_path, content) → ()
 */
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::command;

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ScriptFile {
    /// Path relative to project root, e.g. "data/scripts/aide.inc"
    pub rel_path: String,
    /// Display name, e.g. "aide.inc"
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ScriptFolder {
    /// Display label for the group
    pub label: String,
    pub files: Vec<ScriptFile>,
}

// ─── Commands ─────────────────────────────────────────────────────────────────

/// Return a two-group tree:
///   1. "Global Scripts" — data/scripts/*.inc, sorted
///   2. "Map Scripts" — one entry per map dir, collecting scripts.inc + text.inc
#[command]
pub fn read_script_tree(project_path: String) -> Result<Vec<ScriptFolder>, String> {
    let base = PathBuf::from(&project_path);

    // ── Group 1: global scripts ───────────────────────────────────────────
    let global_dir = base.join("data/scripts");
    let mut global_files: Vec<ScriptFile> = vec![];

    if let Ok(entries) = fs::read_dir(&global_dir) {
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().map(|e| e == "inc").unwrap_or(false))
            .collect();
        paths.sort();
        for path in paths {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                global_files.push(ScriptFile {
                    rel_path: format!("data/scripts/{}", name),
                    name: name.to_string(),
                });
            }
        }
    }

    // ── Group 2: map scripts ──────────────────────────────────────────────
    let maps_dir = base.join("data/maps");
    let mut map_files: Vec<ScriptFile> = vec![];

    if let Ok(entries) = fs::read_dir(&maps_dir) {
        let mut map_dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        map_dirs.sort();

        for map_dir in map_dirs {
            let map_name = match map_dir.file_name().and_then(|n| n.to_str()) {
                Some(n) => n.to_string(),
                None => continue,
            };

            for file_name in &["scripts.inc", "text.inc"] {
                let file_path = map_dir.join(file_name);
                if file_path.exists() {
                    map_files.push(ScriptFile {
                        rel_path: format!("data/maps/{}/{}", map_name, file_name),
                        name: format!("{}/{}", map_name, file_name),
                    });
                }
            }
        }
    }

    Ok(vec![
        ScriptFolder {
            label: "Global Scripts".to_string(),
            files: global_files,
        },
        ScriptFolder {
            label: "Map Scripts".to_string(),
            files: map_files,
        },
    ])
}

/// Read the contents of a script file by its project-relative path.
#[command]
pub fn read_script_file(project_path: String, rel_path: String) -> Result<String, String> {
    // Security: prevent path traversal
    let rel = PathBuf::from(&rel_path);
    for component in rel.components() {
        use std::path::Component;
        if matches!(component, Component::ParentDir | Component::RootDir) {
            return Err("Invalid path".to_string());
        }
    }

    let full_path = PathBuf::from(&project_path).join(&rel);
    fs::read_to_string(&full_path).map_err(|e| format!("Cannot read {rel_path}: {e}"))
}

/// Write (overwrite) a script file.
#[command]
pub fn write_script_file(
    project_path: String,
    rel_path: String,
    content: String,
) -> Result<(), String> {
    // Security: prevent path traversal
    let rel = PathBuf::from(&rel_path);
    for component in rel.components() {
        use std::path::Component;
        if matches!(component, Component::ParentDir | Component::RootDir) {
            return Err("Invalid path".to_string());
        }
    }

    let full_path = PathBuf::from(&project_path).join(&rel);
    fs::write(&full_path, content.as_bytes())
        .map_err(|e| format!("Cannot write {rel_path}: {e}"))
}

/// Create a new global script file in data/scripts/.
/// `name` should be the bare filename, e.g. "my_script" or "my_script.inc".
/// Returns the rel_path of the created file.
#[command]
pub fn create_script_file(project_path: String, name: String) -> Result<String, String> {
    // Normalise name — strip leading/trailing whitespace and ensure .inc extension
    let stem = name.trim().trim_end_matches(".inc");
    if stem.is_empty() {
        return Err("Script name cannot be empty".to_string());
    }
    // Validate: only alphanumeric, underscore, hyphen
    if !stem.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-') {
        return Err("Script name may only contain letters, digits, underscores, and hyphens".to_string());
    }

    let file_name = format!("{}.inc", stem);
    let rel_path = format!("data/scripts/{}", file_name);

    let full_path = PathBuf::from(&project_path).join(&rel_path);
    if full_path.exists() {
        return Err(format!("{} already exists", rel_path));
    }

    // Boilerplate content
    let label = stem.replace('-', "_");
    let content = format!("@ {}\n@ -------------------------------------------\n\n{}::\n\tend\n", file_name, label);

    fs::write(&full_path, content.as_bytes())
        .map_err(|e| format!("Cannot create {rel_path}: {e}"))?;

    Ok(rel_path)
}
