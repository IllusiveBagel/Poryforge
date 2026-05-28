use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

// ─── Helpers ──────────────────────────────────────────────────────────────────

fn run_git(project_path: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .args(["-C", project_path])
        .args(args)
        .output()
        .ok()?;
    String::from_utf8(out.stdout).ok()
}

// ─── Git log ──────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommit {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub relative_date: String,
    pub message: String,
    pub files_changed: i32,
    pub insertions: i32,
    pub deletions: i32,
}

/// Returns the last `limit` git commits with shortstat summaries.
#[tauri::command]
pub fn git_log(project_path: String, limit: usize) -> Vec<GitCommit> {
    let limit_str = limit.to_string();
    let raw = match run_git(
        &project_path,
        &[
            "log",
            &format!("-{}", limit_str),
            "--format=COMMIT:%H|%h|%an|%ar|%s",
            "--shortstat",
        ],
    ) {
        Some(s) => s,
        None => return vec![],
    };

    let mut commits = Vec::new();
    let mut current: Option<GitCommit> = None;

    for line in raw.lines() {
        if line.starts_with("COMMIT:") {
            if let Some(c) = current.take() {
                commits.push(c);
            }
            let data = &line["COMMIT:".len()..];
            let parts: Vec<&str> = data.splitn(5, '|').collect();
            if parts.len() == 5 {
                current = Some(GitCommit {
                    hash: parts[0].to_string(),
                    short_hash: parts[1].to_string(),
                    author: parts[2].to_string(),
                    relative_date: parts[3].to_string(),
                    message: parts[4].to_string(),
                    files_changed: 0,
                    insertions: 0,
                    deletions: 0,
                });
            }
        } else if let Some(ref mut c) = current {
            let t = line.trim();
            if t.contains("file") {
                // " 3 files changed, 10 insertions(+), 2 deletions(-)"
                for token in t.split(',') {
                    let tok = token.trim();
                    if tok.contains("file") {
                        c.files_changed = tok.split_whitespace().next()
                            .and_then(|n| n.parse().ok()).unwrap_or(0);
                    } else if tok.contains("insertion") {
                        c.insertions = tok.split_whitespace().next()
                            .and_then(|n| n.parse().ok()).unwrap_or(0);
                    } else if tok.contains("deletion") {
                        c.deletions = tok.split_whitespace().next()
                            .and_then(|n| n.parse().ok()).unwrap_or(0);
                    }
                }
            }
        }
    }
    if let Some(c) = current {
        commits.push(c);
    }
    commits
}

// ─── Git status ───────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitFileChange {
    /// X = index status, Y = working-tree status (from git status --porcelain)
    pub status: String,
    pub path: String,
    /// For renames only
    pub old_path: Option<String>,
}

/// Returns uncommitted changes in the working tree (git status --porcelain).
#[tauri::command]
pub fn git_status(project_path: String) -> Vec<GitFileChange> {
    let raw = match run_git(&project_path, &["status", "--porcelain"]) {
        Some(s) => s,
        None => return vec![],
    };

    let mut changes = Vec::new();
    for line in raw.lines() {
        if line.len() < 4 {
            continue;
        }
        let xy = line[..2].trim().to_string();
        let rest = &line[3..]; // after "XY "
        if rest.contains(" -> ") {
            // rename: "old -> new"
            let parts: Vec<&str> = rest.splitn(2, " -> ").collect();
            changes.push(GitFileChange {
                status: xy,
                path: parts.get(1).unwrap_or(&rest).to_string(),
                old_path: Some(parts[0].to_string()),
            });
        } else {
            changes.push(GitFileChange {
                status: xy,
                path: rest.to_string(),
                old_path: None,
            });
        }
    }
    changes
}

// ─── Git file diff ────────────────────────────────────────────────────────────

/// Returns the unified diff text for a specific file vs HEAD.
/// For untracked files returns the full file content as a "+"-prefixed diff.
#[tauri::command]
pub fn git_file_diff(project_path: String, file_path: String) -> String {
    // Try diff against HEAD first
    if let Some(diff) = run_git(
        &project_path,
        &["diff", "HEAD", "--", &file_path],
    ) {
        if !diff.trim().is_empty() {
            return diff;
        }
    }

    // Fall back to staged diff (new files added with git add)
    if let Some(diff) = run_git(
        &project_path,
        &["diff", "--cached", "HEAD", "--", &file_path],
    ) {
        if !diff.trim().is_empty() {
            return diff;
        }
    }

    // Untracked file: read and format as a synthetic diff
    let full_path = Path::new(&project_path).join(&file_path);
    if let Ok(content) = std::fs::read_to_string(&full_path) {
        let mut out = format!(
            "--- /dev/null\n+++ b/{}\n@@ -0,0 +1,{} @@\n",
            file_path,
            content.lines().count()
        );
        for line in content.lines() {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
        return out;
    }

    String::new()
}

// ─── ROM binary diff ──────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RomDiffRegion {
    /// Start offset (inclusive)
    pub offset: u32,
    /// Number of consecutive differing bytes
    pub length: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RomDiffResult {
    pub size_a: u64,
    pub size_b: u64,
    pub changed_bytes: u64,
    pub changed_regions: Vec<RomDiffRegion>,
    pub percent_changed: f64,
    pub error: Option<String>,
}

/// Compare two GBA ROM files and return changed regions.
/// Nearby regions (within 64 bytes of each other) are merged for readability.
#[tauri::command]
pub fn diff_rom_files(path_a: String, path_b: String) -> RomDiffResult {
    let bytes_a = match std::fs::read(&path_a) {
        Ok(b) => b,
        Err(e) => return RomDiffResult {
            size_a: 0, size_b: 0, changed_bytes: 0,
            changed_regions: vec![],
            percent_changed: 0.0,
            error: Some(format!("Cannot read ROM A: {}", e)),
        },
    };
    let bytes_b = match std::fs::read(&path_b) {
        Ok(b) => b,
        Err(e) => return RomDiffResult {
            size_a: bytes_a.len() as u64, size_b: 0, changed_bytes: 0,
            changed_regions: vec![],
            percent_changed: 0.0,
            error: Some(format!("Cannot read ROM B: {}", e)),
        },
    };

    let compare_len = bytes_a.len().max(bytes_b.len());
    let mut changed_bytes = 0u64;

    // Find raw diff positions
    let mut raw_regions: Vec<RomDiffRegion> = Vec::new();
    let mut in_diff = false;
    let mut region_start = 0u32;

    for i in 0..compare_len {
        let a = bytes_a.get(i).copied().unwrap_or(0xff);
        let b = bytes_b.get(i).copied().unwrap_or(0xff);
        if a != b {
            changed_bytes += 1;
            if !in_diff {
                region_start = i as u32;
                in_diff = true;
            }
        } else if in_diff {
            raw_regions.push(RomDiffRegion {
                offset: region_start,
                length: i as u32 - region_start,
            });
            in_diff = false;
        }
    }
    if in_diff {
        raw_regions.push(RomDiffRegion {
            offset: region_start,
            length: compare_len as u32 - region_start,
        });
    }

    // Merge nearby regions (gap ≤ 64 bytes)
    const MERGE_GAP: u32 = 64;
    let mut merged: Vec<RomDiffRegion> = Vec::new();
    for r in raw_regions {
        if let Some(last) = merged.last_mut() {
            let last_end = last.offset + last.length;
            if r.offset <= last_end + MERGE_GAP {
                let new_end = r.offset + r.length;
                last.length = new_end.saturating_sub(last.offset);
                continue;
            }
        }
        merged.push(r);
    }

    // Cap at 2000 regions for UI
    merged.truncate(2000);

    let size = bytes_a.len().max(bytes_b.len()) as f64;
    let percent = if size > 0.0 { (changed_bytes as f64 / size) * 100.0 } else { 0.0 };

    RomDiffResult {
        size_a: bytes_a.len() as u64,
        size_b: bytes_b.len() as u64,
        changed_bytes,
        changed_regions: merged,
        percent_changed: (percent * 100.0).round() / 100.0,
        error: None,
    }
}
