use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use tauri::Emitter;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command as TokioCommand;
#[allow(unused_imports)]
use tokio::join;

/// Run `make` in the project directory, streaming output via events.
/// Emits "make-log" events for stdout, "make-log-err" for stderr.
/// Returns Ok(exit_code) on completion.
#[tauri::command]
pub async fn run_make(
    app: tauri::AppHandle,
    project_path: String,
    target: Option<String>,
) -> Result<i32, String> {
    let mut cmd = TokioCommand::new("make");
    if let Some(t) = &target {
        cmd.arg(t);
    }

    let mut child = cmd
        .current_dir(&project_path)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start make: {}", e))?;

    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    let app_out = app.clone();
    let stdout_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            app_out.emit("make-log", &line).ok();
        }
    });

    let app_err = app.clone();
    let stderr_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            app_err.emit("make-log-err", &line).ok();
        }
    });

    let status = child.wait().await.map_err(|e| e.to_string())?;
    let _ = tokio::join!(stdout_task, stderr_task);

    let code = status.code().unwrap_or(-1);
    app.emit("make-done", code).ok();
    Ok(code)
}

/// Copy the built ROM to a user-chosen destination path.
/// Called after a successful build when the user clicks "Save ROM As…".
#[tauri::command]
pub fn export_rom(project_path: String, dest_path: String) -> Result<(), String> {
    let src = PathBuf::from(&project_path).join("pokefirered.gba");
    if !src.exists() {
        return Err(format!("ROM not found at {}", src.display()));
    }
    fs::copy(&src, &dest_path)
        .map_err(|e| format!("Failed to copy ROM: {e}"))?;
    Ok(())
}
