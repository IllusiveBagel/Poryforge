use std::fs;
use std::path::Path;
use serde::Serialize;

// ─── Output types ─────────────────────────────────────────────────────────────

#[derive(Serialize, Clone)]
pub struct WarpEdge {
    pub src_map: String,
    /// 0-based index of this warp in the source map's warp array
    pub src_warp_idx: usize,
    pub src_x: i64,
    pub src_y: i64,
    pub dest_map: String,
    pub dest_warp_id: String,
}

#[derive(Serialize, Clone)]
pub struct ConnectionEdge {
    pub map_name: String,
    pub direction: String,
    pub connected_map: String,
    pub offset: i64,
}

#[derive(Serialize, Clone)]
pub struct ScriptSymbol {
    pub label: String,
    /// Project-relative path, e.g. "data/scripts/pallet_town.inc"
    pub file: String,
    /// 1-based line number
    pub line: usize,
}

/// A script reference from a map object/bg event (NPC script, sign script, etc.)
#[derive(Serialize, Clone)]
pub struct MapScriptRef {
    pub map_name: String,
    pub kind: String, // "object_event" | "bg_event" | "coord_event"
    pub label: String,
}

#[derive(Serialize)]
pub struct XrefIndex {
    pub warp_edges: Vec<WarpEdge>,
    pub connection_edges: Vec<ConnectionEdge>,
    pub script_symbols: Vec<ScriptSymbol>,
    pub map_script_refs: Vec<MapScriptRef>,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

fn str_val(v: &serde_json::Value) -> Option<String> {
    v.as_str().map(|s| s.to_string())
}

fn int_val(v: &serde_json::Value) -> i64 {
    v.as_i64().unwrap_or(0)
}

/// Parse warps and connections from a single map JSON file.
/// Returns (warp_edges, connection_edges, script_refs).
fn parse_map_json(
    map_name: &str,
    path: &Path,
) -> (Vec<WarpEdge>, Vec<ConnectionEdge>, Vec<MapScriptRef>) {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(_) => return (vec![], vec![], vec![]),
    };
    let root: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => return (vec![], vec![], vec![]),
    };

    let mut warps = Vec::new();
    let mut connections = Vec::new();
    let mut script_refs = Vec::new();

    // ── Warps ──
    if let Some(arr) = root["warp_events"].as_array() {
        for (idx, w) in arr.iter().enumerate() {
            let dest_map = str_val(&w["dest_map"]).unwrap_or_default();
            if dest_map.is_empty() || dest_map == "MAP_NONE" {
                continue;
            }
            warps.push(WarpEdge {
                src_map: map_name.to_string(),
                src_warp_idx: idx,
                src_x: int_val(&w["x"]),
                src_y: int_val(&w["y"]),
                dest_map,
                dest_warp_id: str_val(&w["dest_warp_id"]).unwrap_or_default(),
            });
        }
    }

    // ── Connections ──
    if let Some(arr) = root["connections"].as_array() {
        for c in arr {
            let connected = str_val(&c["map"]).unwrap_or_default();
            let direction = str_val(&c["direction"]).unwrap_or_default();
            if connected.is_empty() {
                continue;
            }
            connections.push(ConnectionEdge {
                map_name: map_name.to_string(),
                direction,
                connected_map: connected,
                offset: int_val(&c["offset"]),
            });
        }
    }

    // ── Object event scripts ──
    let collect_script = |events: &serde_json::Value, kind: &str, out: &mut Vec<MapScriptRef>| {
        if let Some(arr) = events.as_array() {
            for ev in arr {
                let script = str_val(&ev["script"]).unwrap_or_default();
                if !script.is_empty() && script != "0x0" && !script.starts_with("0x") {
                    out.push(MapScriptRef {
                        map_name: map_name.to_string(),
                        kind: kind.to_string(),
                        label: script,
                    });
                }
            }
        }
    };

    collect_script(&root["object_events"], "object_event", &mut script_refs);
    collect_script(&root["bg_events"], "bg_event", &mut script_refs);
    collect_script(&root["coord_events"], "coord_event", &mut script_refs);

    (warps, connections, script_refs)
}

/// Scan a single .inc file for `Label::` definitions.
fn scan_labels(rel_path: &str, path: &Path, out: &mut Vec<ScriptSymbol>) {
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(_) => return,
    };
    for (line_idx, line) in text.lines().enumerate() {
        let trimmed = line.trim_start();
        // Match `SomeLabel::` — identifier immediately followed by `::`
        if let Some(pos) = trimmed.find("::") {
            let candidate = &trimmed[..pos];
            if !candidate.is_empty()
                && candidate
                    .chars()
                    .all(|c| c.is_alphanumeric() || c == '_')
                && candidate.chars().next().map(|c| c.is_alphabetic() || c == '_').unwrap_or(false)
            {
                out.push(ScriptSymbol {
                    label: candidate.to_string(),
                    file: rel_path.to_string(),
                    line: line_idx + 1,
                });
            }
        }
    }
}

// ─── Command ──────────────────────────────────────────────────────────────────

/// Build the full cross-reference index for a project.
///
/// Scans:
///  - All `data/maps/*/map.json` files for warps, connections, and script refs
///  - All `data/scripts/*.inc` and `data/maps/*/scripts.inc` for label definitions
#[tauri::command]
pub fn build_xref_index(project_path: String) -> Result<XrefIndex, String> {
    let base = Path::new(&project_path);

    let mut warp_edges: Vec<WarpEdge> = Vec::new();
    let mut connection_edges: Vec<ConnectionEdge> = Vec::new();
    let mut script_symbols: Vec<ScriptSymbol> = Vec::new();
    let mut map_script_refs: Vec<MapScriptRef> = Vec::new();

    // ── Scan all map JSON files ──
    let maps_dir = base.join("data/maps");
    if maps_dir.exists() {
        let entries = fs::read_dir(&maps_dir)
            .map_err(|e| format!("Cannot read data/maps: {}", e))?;

        for entry in entries.flatten() {
            let map_dir = entry.path();
            if !map_dir.is_dir() {
                continue;
            }
            let map_name = map_dir
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();

            let json_path = map_dir.join("map.json");
            if json_path.exists() {
                let (w, c, s) = parse_map_json(&map_name, &json_path);
                warp_edges.extend(w);
                connection_edges.extend(c);
                map_script_refs.extend(s);
            }

            // Also scan this map's scripts.inc for label definitions
            let scripts_path = map_dir.join("scripts.inc");
            if scripts_path.exists() {
                let rel = format!("data/maps/{}/scripts.inc", map_name);
                scan_labels(&rel, &scripts_path, &mut script_symbols);
            }
        }
    }

    // ── Scan global scripts ──
    let global_scripts_dir = base.join("data/scripts");
    if global_scripts_dir.exists() {
        let entries = fs::read_dir(&global_scripts_dir)
            .map_err(|e| format!("Cannot read data/scripts: {}", e))?;

        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("inc") {
                let name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_string();
                let rel = format!("data/scripts/{}", name);
                scan_labels(&rel, &path, &mut script_symbols);
            }
        }
    }

    // Sort for nice display
    warp_edges.sort_by(|a, b| a.src_map.cmp(&b.src_map));
    connection_edges.sort_by(|a, b| a.map_name.cmp(&b.map_name));
    script_symbols.sort_by(|a, b| a.label.cmp(&b.label));
    map_script_refs.sort_by(|a, b| a.map_name.cmp(&b.map_name));

    Ok(XrefIndex {
        warp_edges,
        connection_edges,
        script_symbols,
        map_script_refs,
    })
}
