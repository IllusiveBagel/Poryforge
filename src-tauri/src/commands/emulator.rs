use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use serde::{Deserialize, Serialize};

// ── Config types ──────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TestWarp {
    pub map_name: String,
    pub warp_idx: usize,
    pub x: u16,
    pub y: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EmulatorConfig {
    pub mgba_path: Option<String>,
    pub test_warp: Option<TestWarp>,
}

// ── Helpers ───────────────────────────────────────────────────────────────────

fn config_path(project_path: &str) -> PathBuf {
    let dir = Path::new(project_path).join(".poryforge");
    fs::create_dir_all(&dir).ok();
    dir.join("emulator.json")
}

fn rom_path(project_path: &str) -> PathBuf {
    Path::new(project_path).join("pokefirered.gba")
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// Scan common locations for the mGBA executable.
/// Returns the first path found, or None.
#[tauri::command]
pub fn detect_mgba() -> Option<String> {
    // Common binary names
    let names = ["mgba", "mgba-qt", "mGBA", "mgba.AppImage", "mGBA.AppImage"];

    // Explicit paths to check first (in addition to PATH resolution below).
    // NOTE: /snap/bin/mgba is a symlink to the snap wrapper — prefer it over
    //       any internal snap path (/snap/*/current/...) which lacks its env.
    let explicit: &[&str] = &[
        "/usr/bin/mgba",
        "/usr/bin/mgba-qt",
        "/usr/local/bin/mgba",
        "/usr/local/bin/mgba-qt",
        "/usr/games/mgba",
        "/usr/games/mgba-qt",
        "/snap/bin/mgba",               // snap wrapper (sets up snap env)
        "/app/bin/mgba",                // Flatpak sandbox path
        "/run/current-system/sw/bin/mgba", // NixOS
    ];

    for p in explicit {
        if Path::new(p).exists() {
            return Some(p.to_string());
        }
    }

    // Check if any snap package provides mgba via `snap run`
    // e.g. snap name "mgba-emulator" -> use sentinel "snap:mgba-emulator"
    for snap_name in &["mgba-emulator", "mgba"] {
        let snap_dir = format!("/snap/{}/current", snap_name);
        if Path::new(&snap_dir).exists() {
            return Some(format!("snap:{}", snap_name));
        }
    }

    // Try XDG local bin and home directories
    if let Some(home) = std::env::var_os("HOME") {
        let home = Path::new(&home);
        let local_bin_candidates = [
            home.join(".local/bin/mgba"),
            home.join(".local/bin/mgba-qt"),
            home.join("Applications/mGBA.AppImage"),
            home.join("Applications/mgba"),
        ];
        for p in &local_bin_candidates {
            if p.is_file() {
                return Some(p.to_string_lossy().into_owned());
            }
        }
    }

    // Flatpak wrapper: `flatpak run io.mgba.mGBA`
    // We represent this as a sentinel so the launch command can handle it.
    if let Ok(out) = Command::new("flatpak").args(["info", "io.mgba.mGBA"]).output() {
        if out.status.success() {
            return Some("flatpak:io.mgba.mGBA".to_string());
        }
    }

    // Last resort: `which` for each name — but convert snap-internal paths
    // to their safe wrapper equivalent.
    for name in &names {
        if let Ok(out) = Command::new("which").arg(name).output() {
            if out.status.success() {
                let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !path.is_empty() {
                    // If `which` resolved to a snap-internal path, extract the
                    // snap name and use the sentinel instead.
                    if let Some(snap_name) = snap_name_from_path(&path) {
                        return Some(format!("snap:{}", snap_name));
                    }
                    return Some(path);
                }
            }
        }
    }

    None
}

/// Read the emulator config for this project. Creates defaults if missing.
#[tauri::command]
pub fn get_emulator_config(project_path: String) -> EmulatorConfig {
    let p = config_path(&project_path);
    if let Ok(raw) = fs::read_to_string(&p) {
        serde_json::from_str(&raw).unwrap_or_default()
    } else {
        EmulatorConfig::default()
    }
}

/// Persist the emulator config for this project.
#[tauri::command]
pub fn save_emulator_config(
    project_path: String,
    config: EmulatorConfig,
) -> Result<(), String> {
    let p = config_path(&project_path);
    let json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&p, json).map_err(|e| e.to_string())
}

/// If `path` is an internal snap path (`/snap/<name>/current/...`), returns
/// the snap package name; otherwise returns `None`.
fn snap_name_from_path(path: &str) -> Option<String> {
    // Matches paths like /snap/<name>/current/... or /snap/<name>/<rev>/...
    let rest = path.strip_prefix("/snap/")?;
    let name = rest.split('/').next()?;
    // Exclude /snap/bin/ — that is already the safe wrapper directory
    if name == "bin" { return None; }
    Some(name.to_string())
}

/// Launch the ROM in mGBA.
/// `mgba_path` may be:
///   - An absolute path to the binary
///   - `"flatpak:io.mgba.mGBA"` — launches via `flatpak run io.mgba.mGBA`
///   - `"snap:<name>"` — launches via `snap run <name>`
/// Launches detached (does NOT wait for the emulator to close).
#[tauri::command]
pub fn launch_mgba(
    project_path: String,
    mgba_path: String,
) -> Result<(), String> {
    let rom = rom_path(&project_path);
    if !rom.exists() {
        return Err(format!(
            "ROM not found at {}. Build the project first.",
            rom.display()
        ));
    }

    // If someone saved a snap-internal path from an old config, transparently
    // re-route it through `snap run` so the shared-library env is set up.
    let effective_path = if let Some(snap_name) = snap_name_from_path(&mgba_path) {
        format!("snap:{}", snap_name)
    } else {
        mgba_path.clone()
    };

    let mut cmd = if effective_path.starts_with("flatpak:") {
        let id = effective_path.trim_start_matches("flatpak:");
        let mut c = Command::new("flatpak");
        c.args(["run", id, &rom.to_string_lossy()]);
        c
    } else if effective_path.starts_with("snap:") {
        let name = effective_path.trim_start_matches("snap:");
        let mut c = Command::new("snap");
        c.args(["run", name, &rom.to_string_lossy()]);
        c
    } else {
        let mut c = Command::new(&effective_path);
        c.arg(&rom.to_string_lossy().as_ref());
        c
    };

    cmd.spawn()
        .map(|_| ()) // detach — we don't wait
        .map_err(|e| format!("Failed to launch mGBA: {e}"))
}

/// Check whether the built ROM exists.
#[tauri::command]
pub fn rom_exists(project_path: String) -> bool {
    rom_path(&project_path).exists()
}
