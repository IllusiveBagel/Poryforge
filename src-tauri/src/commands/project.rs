use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::path::Path;
use std::process::Command;
use std::process::Stdio;
use tauri::Emitter;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command as TokioCommand;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone)]
pub struct RomInfo {
    pub sha1: String,
    pub game_code: String,
    pub game_title: String,
    pub rom_version: u8,
    pub verified: bool,
    pub known_game: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ToolInfo {
    pub found: bool,
    pub version: Option<String>,
    pub path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ToolchainStatus {
    pub git: ToolInfo,
    pub make: ToolInfo,
    pub arm_gcc: ToolInfo,
    pub arm_as: ToolInfo,
    pub all_present: bool,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ProjectConfig {
    pub version: u32,
    pub project_path: String,
    pub rom_path: String,
    pub game_code: String,
    pub rom_sha1: String,
    pub created_at: String,
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Recursively copy a directory tree from `src` to `dst`.
/// This avoids shelling out to `cp -r` which can have quoting/path issues.
fn copy_dir_all(src: &Path, dst: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dst)
        .map_err(|e| format!("mkdir {:?}: {}", dst, e))?;
    for entry in std::fs::read_dir(src)
        .map_err(|e| format!("readdir {:?}: {}", src, e))?
    {
        let entry = entry.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let dest_child = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dest_child)?;
        } else {
            std::fs::copy(entry.path(), &dest_child)
                .map_err(|e| format!("copy {:?}: {}", entry.path(), e))?;
        }
    }
    Ok(())
}

fn check_tool(name: &str, version_flag: &str) -> ToolInfo {
    let which_result = Command::new("which").arg(name).output();
    let path = match which_result {
        Ok(out) if out.status.success() => {
            Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
        }
        _ => None,
    };
    let found = path.is_some();
    let version = if found {
        Command::new(name)
            .arg(version_flag)
            .output()
            .ok()
            .map(|out| {
                let stdout = String::from_utf8_lossy(&out.stdout);
                let stderr = String::from_utf8_lossy(&out.stderr);
                let text = if !stdout.trim().is_empty() { stdout } else { stderr };
                text.lines().next().unwrap_or("").trim().to_string()
            })
    } else {
        None
    };
    ToolInfo { found, version, path }
}

/// Run a command, streaming stdout to `out_event` and stderr to `err_event`.
/// Returns the exit code.
async fn run_logged(
    app: &tauri::AppHandle,
    out_event: &str,
    err_event: &str,
    program: &str,
    args: &[&str],
    cwd: Option<&str>,
) -> Result<i32, String> {
    let mut cmd = TokioCommand::new(program);
    cmd.args(args).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start `{}`: {}", program, e))?;

    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    let app_out = app.clone();
    let out_ev = out_event.to_string();
    let stdout_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            app_out.emit(&out_ev, &line).ok();
        }
    });

    let app_err = app.clone();
    let err_ev = err_event.to_string();
    let stderr_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            app_err.emit(&err_ev, &line).ok();
        }
    });

    let status = child.wait().await.map_err(|e| e.to_string())?;
    let _ = tokio::join!(stdout_task, stderr_task);
    Ok(status.code().unwrap_or(-1))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Compute SHA1 of a .gba file and extract header metadata.
#[tauri::command]
pub fn verify_rom(path: String) -> Result<RomInfo, String> {
    let data = std::fs::read(&path).map_err(|e| format!("Cannot read file: {}", e))?;

    if data.len() < 0x100 {
        return Err("File is too small to be a valid GBA ROM".to_string());
    }

    let mut hasher = Sha1::new();
    hasher.update(&data);
    let sha1 = hex::encode(hasher.finalize());

    let game_code = String::from_utf8_lossy(&data[0xAC..0xB0]).to_string();
    let game_title = String::from_utf8_lossy(&data[0xA0..0xAC])
        .trim_end_matches('\0')
        .to_string();
    let rom_version = data[0xBC];

    let known_game = match sha1.as_str() {
        "41cb23d8dccc8ebd7c649cd8fbb58eeace6e2fdc" => {
            Some("Pokemon FireRed (US) v1.0".to_string())
        }
        "574fa542ffebb14be69902d1d36f1ec0a4afd71e" => {
            Some("Pokemon LeafGreen (US) v1.0".to_string())
        }
        "1f49e68a7a30dcbfab01e41dde49c4e28f060b1e" => {
            Some("Pokemon FireRed (US) v1.1".to_string())
        }
        _ => None,
    };

    let verified = known_game.is_some();
    Ok(RomInfo { sha1, game_code, game_title, rom_version, verified, known_game })
}

/// Check whether all required build tools are present in PATH.
/// Note: agbcc is project-local (installed by setup_project), not checked here.
#[tauri::command]
pub fn verify_toolchain() -> ToolchainStatus {
    let git = check_tool("git", "--version");
    let make = check_tool("make", "--version");
    let arm_gcc = check_tool("arm-none-eabi-gcc", "--version");
    // arm-none-eabi-as comes from binutils-arm-none-eabi and is required by the Makefile
    let arm_as = check_tool("arm-none-eabi-as", "--version");

    let all_present = git.found && make.found && arm_gcc.found && arm_as.found;

    ToolchainStatus { git, make, arm_gcc, arm_as, all_present }
}

/// Clone the pret/pokefirered decompilation into dest_path.
/// Emits "clone-log" events with each line of git output.
#[tauri::command]
pub async fn clone_pokefirered(
    app: tauri::AppHandle,
    dest_path: String,
) -> Result<(), String> {
    let mut child = TokioCommand::new("git")
        .args(["clone", "--depth=1", "https://github.com/pret/pokefirered", &dest_path])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start git: {}", e))?;

    // git clone writes progress to stderr
    if let Some(stderr) = child.stderr.take() {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            app.emit("clone-log", &line).ok();
        }
    }

    let status = child.wait().await.map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("git clone failed (exit {})", status.code().unwrap_or(-1)));
    }

    app.emit("clone-log", "Clone complete.").ok();
    Ok(())
}

/// Copy the user's ROM into the project, build & install agbcc if needed,
/// run `make compare` to verify the toolchain, then write poryforge.json.
///
/// Emits "setup-log" (info/stdout) and "setup-log-err" (stderr/warnings).
#[tauri::command]
pub async fn setup_project(
    app: tauri::AppHandle,
    project_path: String,
    rom_path: String,
    rom_sha1: String,
    game_code: String,
) -> Result<(), String> {
    // -- Step 1: copy ROM -------------------------------------------------------
    let dest_rom = Path::new(&project_path).join("pokefirered.gba");
    std::fs::copy(&rom_path, &dest_rom)
        .map_err(|e| format!("Failed to copy ROM: {}", e))?;
    app.emit("setup-log", "✓ ROM copied to project directory.").ok();

    // -- Step 2: build & install agbcc if not already present ------------------
    let agbcc_bin = Path::new(&project_path).join("tools/agbcc/bin/agbcc");
    if !agbcc_bin.exists() {
        app.emit("setup-log", "─── agbcc not found — cloning and building (this takes ~2 min)…").ok();

        let agbcc_src = std::env::temp_dir().join("poryforge_agbcc_build");
        if agbcc_src.exists() {
            std::fs::remove_dir_all(&agbcc_src).ok();
        }
        let agbcc_src_str = agbcc_src.to_string_lossy().to_string();

        // clone
        let code = run_logged(
            &app, "setup-log", "setup-log-err",
            "git",
            &["clone", "--depth=1", "https://github.com/pret/agbcc", &agbcc_src_str],
            None,
        ).await?;
        if code != 0 {
            return Err(format!("git clone agbcc failed (exit {})", code));
        }
        app.emit("setup-log", "✓ agbcc cloned.").ok();

        // build
        let code = run_logged(
            &app, "setup-log", "setup-log-err",
            "bash", &["build.sh"],
            Some(&agbcc_src_str),
        ).await?;
        if code != 0 {
            return Err(format!(
                "agbcc build.sh failed (exit {}). Is gcc and build-essential installed?",
                code
            ));
        }
        app.emit("setup-log", "✓ agbcc built.").ok();

        // install manually — avoids quoting/word-split bugs in install.sh
        let tools_bin = Path::new(&project_path).join("tools/agbcc/bin");
        let tools_lib = Path::new(&project_path).join("tools/agbcc/lib");
        let tools_inc = Path::new(&project_path).join("tools/agbcc/include");
        std::fs::create_dir_all(&tools_bin)
            .map_err(|e| format!("Failed to create tools/agbcc/bin: {}", e))?;
        std::fs::create_dir_all(&tools_lib)
            .map_err(|e| format!("Failed to create tools/agbcc/lib: {}", e))?;
        std::fs::create_dir_all(&tools_inc)
            .map_err(|e| format!("Failed to create tools/agbcc/include: {}", e))?;

        // Copy binaries (old_agbcc and agbcc_arm are optional — not all builds produce them)
        for bin in &["agbcc", "old_agbcc", "agbcc_arm"] {
            let src = agbcc_src.join(bin);
            if src.exists() {
                std::fs::copy(&src, tools_bin.join(bin))
                    .map_err(|e| format!("Failed to copy {}: {}", bin, e))?;
            }
        }
        // Copy libraries
        for lib in &["libgcc.a", "libc.a"] {
            let src = agbcc_src.join(lib);
            if src.exists() {
                std::fs::copy(&src, tools_lib.join(lib))
                    .map_err(|e| format!("Failed to copy {}: {}", lib, e))?;
            }
        }
        // Copy header directories (libc/include → tools/agbcc/include/,  ginclude → tools/agbcc/include/)
        let libc_inc = agbcc_src.join("libc/include");
        if libc_inc.exists() {
            copy_dir_all(&libc_inc, &tools_inc)?;
        }
        let ginclude = agbcc_src.join("ginclude");
        if ginclude.exists() {
            copy_dir_all(&ginclude, &tools_inc)?;
        }

        app.emit("setup-log", "✓ agbcc installed into project.").ok();

        // clean up temp sources
        std::fs::remove_dir_all(&agbcc_src).ok();
    } else {
        app.emit("setup-log", "✓ agbcc already installed — skipping build.").ok();
    }

    // -- Step 3: make compare --------------------------------------------------
    app.emit("setup-log", "─── Running `make compare` — this may take several minutes…").ok();
    let code = run_logged(
        &app, "setup-log", "setup-log-err",
        "make", &["compare"],
        Some(&project_path),
    ).await?;
    if code != 0 {
        return Err(format!(
            "`make compare` failed (exit {}). Check the log above for details.",
            code
        ));
    }
    app.emit("setup-log", "✓ make compare passed — ROM matches exactly.").ok();

    // -- Step 4: write poryforge.json ------------------------------------------
    let config = serde_json::json!({
        "version": 1,
        "gameCode": game_code,
        "romSha1": rom_sha1,
        "createdAt": chrono_now(),
    });
    let config_path = Path::new(&project_path).join("poryforge.json");
    std::fs::write(&config_path, serde_json::to_string_pretty(&config).unwrap())
        .map_err(|e| format!("Failed to write poryforge.json: {}", e))?;

    app.emit("setup-log", "✓ Project ready!").ok();
    Ok(())
}

/// Read poryforge.json from a project directory and return its config.
#[tauri::command]
pub fn open_project(project_path: String) -> Result<ProjectConfig, String> {
    let config_path = Path::new(&project_path).join("poryforge.json");
    let text = std::fs::read_to_string(&config_path)
        .map_err(|_| "poryforge.json not found in that directory".to_string())?;
    let val: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("Invalid poryforge.json: {}", e))?;

    Ok(ProjectConfig {
        version: val["version"].as_u64().unwrap_or(1) as u32,
        project_path: project_path.clone(),
        rom_path: val["romPath"].as_str().unwrap_or("").to_string(),
        game_code: val["gameCode"].as_str().unwrap_or("").to_string(),
        rom_sha1: val["romSha1"].as_str().unwrap_or("").to_string(),
        created_at: val["createdAt"].as_str().unwrap_or("").to_string(),
    })
}

fn chrono_now() -> String {
    // Simple ISO 8601 without pulling in chrono crate
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{}", secs)
}
