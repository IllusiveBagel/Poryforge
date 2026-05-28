use std::fs;
use std::path::PathBuf;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use tauri::command;

// ── Types ─────────────────────────────────────────────────────────────────────

/// A text file node in the project tree.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextFileInfo {
    /// Relative path from project root, e.g. "data/maps/PalletTown/text.inc"
    pub rel_path: String,
    /// Human-readable name: map name or stem of global file
    pub display_name: String,
    /// "global" = data/text/*.inc, "map" = data/maps/*/text.inc
    pub kind: String,
}

/// A single labeled string block inside a .inc file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextEntry {
    pub label: String,
    /// Each element is one `.string "..."` segment content (raw, including \n \l \p $ etc.)
    pub segments: Vec<String>,
}

/// A single character-to-byte mapping from charmap.txt.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CharmapEntry {
    /// The source text token (e.g. "A", " ", or escape repr like "\\n")
    pub token: String,
    pub byte_val: u8,
}

// ── Parsing ───────────────────────────────────────────────────────────────────

fn parse_text_inc(content: &str) -> Vec<TextEntry> {
    let mut entries: Vec<TextEntry> = Vec::new();
    let mut current_label: Option<String> = None;
    let mut current_segs: Vec<String> = Vec::new();

    for line in content.lines() {
        let trimmed = line.trim();
        // Skip comments and blank lines
        if trimmed.is_empty() || trimmed.starts_with('@') {
            continue;
        }
        // Label line: ends with "::" and doesn't start with '.' or '@'
        if trimmed.ends_with("::") && !trimmed.starts_with('.') {
            if let Some(label) = current_label.take() {
                if !current_segs.is_empty() {
                    entries.push(TextEntry { label, segments: current_segs.drain(..).collect() });
                }
            }
            let label = trimmed.trim_end_matches(':').to_string();
            current_label = Some(label);
            current_segs.clear();
            continue;
        }
        // .string line
        if current_label.is_some() {
            if let Some(rest) = trimmed.strip_prefix(".string \"") {
                if let Some(inner) = rest.strip_suffix('"') {
                    current_segs.push(inner.to_string());
                }
            }
        }
    }
    // Flush last entry
    if let Some(label) = current_label {
        if !current_segs.is_empty() {
            entries.push(TextEntry { label, segments: current_segs });
        }
    }
    entries
}

fn render_text_inc(entries: &[TextEntry]) -> String {
    let mut out = String::new();
    for entry in entries {
        out.push_str(&format!("{}::\n", entry.label));
        for seg in &entry.segments {
            out.push_str(&format!("        .string \"{}\"\n", seg));
        }
        out.push('\n');
    }
    out
}

fn parse_charmap(content: &str) -> Vec<CharmapEntry> {
    let mut entries = Vec::new();
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('@') {
            continue;
        }
        // Match: 'X' = 0xHH  (single char or escape sequence, no multi-byte)
        if !line.starts_with('\'') {
            continue;
        }
        // Find the closing pattern " = 0x"
        let after_open = &line[1..];
        let marker = "' = 0x";
        if let Some(close_pos) = after_open.find(marker) {
            let token_raw = &after_open[..close_pos];
            let hex_and_rest = &after_open[close_pos + marker.len()..];
            // Only accept single-byte (2 hex digits, no space-separated extras)
            let hex_part = hex_and_rest.split_whitespace().next().unwrap_or("");
            if hex_part.len() != 2 {
                continue; // multi-byte control code — skip
            }
            if let Ok(byte_val) = u8::from_str_radix(hex_part, 16) {
                // Decode the token raw string
                let token = match token_raw {
                    "\\n" => "\\n".to_string(),
                    "\\l" => "\\l".to_string(),
                    "\\p" => "\\p".to_string(),
                    "\\c" => "\\c".to_string(),
                    "$"   => "$".to_string(),
                    s if s.chars().count() == 1 => s.to_string(),
                    _ => continue,
                };
                entries.push(CharmapEntry { token, byte_val });
            }
        }
    }
    entries
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// Return the full tree of text .inc files in the project.
#[command]
pub fn read_text_tree(project_path: String) -> Result<Vec<TextFileInfo>, String> {
    let base = PathBuf::from(&project_path);
    let mut files: Vec<TextFileInfo> = Vec::new();

    // Global: data/text/*.inc
    let global_dir = base.join("data").join("text");
    if let Ok(dir) = fs::read_dir(&global_dir) {
        let mut list: Vec<_> = dir.filter_map(|e| e.ok())
            .filter(|e| e.path().extension().map(|x| x == "inc").unwrap_or(false))
            .collect();
        list.sort_by_key(|e| e.file_name());
        for entry in list {
            let path = entry.path();
            let rel_path = path.strip_prefix(&base).unwrap().to_string_lossy().replace('\\', "/");
            let display_name = path.file_stem().unwrap().to_string_lossy().to_string();
            files.push(TextFileInfo { rel_path, display_name, kind: "global".into() });
        }
    }

    // Per-map: data/maps/*/text.inc
    let maps_dir = base.join("data").join("maps");
    if let Ok(dir) = fs::read_dir(&maps_dir) {
        let mut map_dirs: Vec<_> = dir.filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .collect();
        map_dirs.sort_by_key(|e| e.file_name());
        for map_entry in map_dirs {
            let text_path = map_entry.path().join("text.inc");
            if text_path.exists() {
                let rel_path = text_path.strip_prefix(&base).unwrap().to_string_lossy().replace('\\', "/");
                let display_name = map_entry.file_name().to_string_lossy().to_string();
                files.push(TextFileInfo { rel_path, display_name, kind: "map".into() });
            }
        }
    }

    Ok(files)
}

/// Parse a text .inc file into labeled string entries.
#[command]
pub fn read_text_file(project_path: String, rel_path: String) -> Result<Vec<TextEntry>, String> {
    let path = PathBuf::from(&project_path).join(&rel_path);
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read {rel_path}: {e}"))?;
    Ok(parse_text_inc(&content))
}

/// Write modified entries back to a text .inc file.
#[command]
pub fn write_text_file(project_path: String, rel_path: String, entries: Vec<TextEntry>) -> Result<(), String> {
    let path = PathBuf::from(&project_path).join(&rel_path);
    let content = render_text_inc(&entries);
    fs::write(&path, content).map_err(|e| format!("Cannot write {rel_path}: {e}"))
}

/// Return latin_normal.png as a base64-encoded string for font rendering.
#[command]
pub fn read_font_atlas(project_path: String) -> Result<String, String> {
    let path = PathBuf::from(&project_path)
        .join("graphics").join("fonts").join("latin_normal.png");
    let bytes = fs::read(&path)
        .map_err(|e| format!("Cannot read latin_normal.png: {e}"))?;
    Ok(BASE64.encode(&bytes))
}

/// Parse charmap.txt into single-char token→byte mappings for font rendering.
#[command]
pub fn read_charmap(project_path: String) -> Result<Vec<CharmapEntry>, String> {
    let path = PathBuf::from(&project_path).join("charmap.txt");
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read charmap.txt: {e}"))?;
    Ok(parse_charmap(&content))
}
