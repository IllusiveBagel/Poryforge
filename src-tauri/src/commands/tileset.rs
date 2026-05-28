/**
 * tileset.rs — Phase 16 Tileset Editor
 *
 * Commands:
 *   list_tilesets(project_path)                              → Vec<TilesetInfo>
 *   get_tileset_tiles_image(project_path, tileset_name)      → Option<String> (base64 data-URL)
 *   get_tileset_metatiles(project_path, tileset_name)        → Vec<Vec<u16>> (8 refs per metatile)
 *   get_tileset_attributes(project_path, tileset_name)       → Vec<u32>
 *   save_tileset_attributes(project_path, tileset_name, attrs) → bool
 *   get_behavior_labels(project_path)                        → HashMap<u8, String>
 */
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TilesetInfo {
    /// "General", "PalletTown", etc.
    pub name: String,
    /// snake_case directory name: "general", "pallet_town"
    pub snake_name: String,
    pub is_secondary: bool,
    pub num_metatiles: usize,
    pub has_tiles_image: bool,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/// CamelCase → snake_case  (PalletTown → pallet_town)
fn camel_to_snake(s: &str) -> String {
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if c.is_uppercase() && i > 0 {
            out.push('_');
        }
        out.extend(c.to_lowercase());
    }
    out
}

/// Resolve `data/tilesets/{primary|secondary}/{snake_name}/` directory.
fn tileset_dir(project_path: &str, info: &TilesetInfo) -> PathBuf {
    let kind = if info.is_secondary { "secondary" } else { "primary" };
    PathBuf::from(project_path)
        .join("data/tilesets")
        .join(kind)
        .join(&info.snake_name)
}

/// Parse `src/data/tilesets/headers.h` → Vec<TilesetInfo>
fn parse_headers(project_path: &str) -> Vec<TilesetInfo> {
    let path = PathBuf::from(project_path).join("src/data/tilesets/headers.h");
    let Ok(text) = fs::read_to_string(&path) else { return vec![]; };

    let mut tilesets: Vec<TilesetInfo> = vec![];
    let mut current_name: Option<String> = None;
    let mut current_secondary = false;

    for line in text.lines() {
        let t = line.trim();

        // `const struct Tileset gTileset_PalletTown =`
        if t.starts_with("const struct Tileset") && t.contains("gTileset_") {
            if let Some(start) = t.find("gTileset_") {
                let rest = &t[start + "gTileset_".len()..];
                let name: String = rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
                current_name = Some(name);
                current_secondary = false;
            }
        }

        // `.isSecondary = TRUE`
        if t.contains(".isSecondary") {
            current_secondary = t.contains("TRUE");
        }

        // closing brace — commit entry
        if t.starts_with("};") {
            if let Some(name) = current_name.take() {
                let snake_name = camel_to_snake(&name);
                let kind = if current_secondary { "secondary" } else { "primary" };
                let dir = PathBuf::from(project_path)
                    .join("data/tilesets")
                    .join(kind)
                    .join(&snake_name);

                let num_metatiles = fs::metadata(dir.join("metatiles.bin"))
                    .map(|m| m.len() as usize / 16)
                    .unwrap_or(0);

                let has_tiles_image = dir.join("tiles.png").exists();

                tilesets.push(TilesetInfo {
                    name,
                    snake_name,
                    is_secondary: current_secondary,
                    num_metatiles,
                    has_tiles_image,
                });
            }
        }
    }

    tilesets
}

// ─── Commands ─────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_tilesets(project_path: String) -> Vec<TilesetInfo> {
    parse_headers(&project_path)
}

#[tauri::command]
pub fn get_tileset_tiles_image(project_path: String, tileset_name: String) -> Option<String> {
    let infos = parse_headers(&project_path);
    let info = infos.iter().find(|i| i.name == tileset_name)?;
    let png_path = tileset_dir(&project_path, info).join("tiles.png");
    let bytes = fs::read(&png_path).ok()?;
    Some(format!("data:image/png;base64,{}", B64.encode(&bytes)))
}

/// Returns a flat list of u16 values: num_metatiles × 8 entries.
/// Metatile N: indices [N*8 .. N*8+7]
///   [0-3] = bottom layer (top-left, top-right, bottom-left, bottom-right)
///   [4-7] = top layer    (top-left, top-right, bottom-left, bottom-right)
#[tauri::command]
pub fn get_tileset_metatiles(project_path: String, tileset_name: String) -> Vec<u16> {
    let infos = parse_headers(&project_path);
    let Some(info) = infos.iter().find(|i| i.name == tileset_name) else { return vec![]; };
    let bin_path = tileset_dir(&project_path, info).join("metatiles.bin");
    let Ok(bytes) = fs::read(&bin_path) else { return vec![]; };

    bytes
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect()
}

/// Returns raw u32 attribute per metatile (4 bytes each, little-endian).
/// bits 0-7:  behavior byte (MB_xxx constant)
/// bits 28-29 (high nibble >> 4): layer type (0=normal, 1=covered, 2=split)
#[tauri::command]
pub fn get_tileset_attributes(project_path: String, tileset_name: String) -> Vec<u32> {
    let infos = parse_headers(&project_path);
    let Some(info) = infos.iter().find(|i| i.name == tileset_name) else { return vec![]; };
    let bin_path = tileset_dir(&project_path, info).join("metatile_attributes.bin");
    let Ok(bytes) = fs::read(&bin_path) else { return vec![]; };

    bytes
        .chunks_exact(4)
        .map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect()
}

/// Write updated metatile refs back to metatiles.bin.
/// `refs` is a flat Vec<u16>: num_metatiles × 8 entries, each tile ref.
#[tauri::command]
pub fn save_tileset_metatiles(project_path: String, tileset_name: String, refs: Vec<u16>) -> bool {
    let infos = parse_headers(&project_path);
    let Some(info) = infos.iter().find(|i| i.name == tileset_name) else { return false; };
    let bin_path = tileset_dir(&project_path, info).join("metatiles.bin");
    let mut out = Vec::with_capacity(refs.len() * 2);
    for r in &refs {
        out.extend_from_slice(&r.to_le_bytes());
    }
    fs::write(&bin_path, &out).is_ok()
}

fn parse_jasc_pal(text: &str) -> Vec<[u8; 3]> {
    let mut colors: Vec<[u8; 3]> = Vec::new();
    let mut lines = text.lines();
    // Skip "JASC-PAL", "0100", count line
    for _ in 0..3 { lines.next(); }
    for line in lines {
        let t = line.trim();
        if t.is_empty() { continue; }
        let parts: Vec<&str> = t.split_whitespace().collect();
        if parts.len() >= 3 {
            let r = parts[0].parse::<u8>().unwrap_or(0);
            let g = parts[1].parse::<u8>().unwrap_or(0);
            let b = parts[2].parse::<u8>().unwrap_or(0);
            colors.push([r, g, b]);
        }
    }
    colors
}

/// Returns all palette banks for a tileset.
/// Each bank is 16 [R, G, B] triples parsed from .pal files.
#[tauri::command]
pub fn get_tileset_palettes(project_path: String, tileset_name: String) -> Vec<Vec<[u8; 3]>> {
    let infos = parse_headers(&project_path);
    let Some(info) = infos.iter().find(|i| i.name == tileset_name) else { return vec![]; };
    let pal_dir = tileset_dir(&project_path, info).join("palettes");

    let mut palettes: Vec<Vec<[u8; 3]>> = Vec::new();
    for i in 0u8..=15 {
        let path = pal_dir.join(format!("{:02}.pal", i));
        match fs::read_to_string(&path) {
            Ok(text) => palettes.push(parse_jasc_pal(&text)),
            Err(_) => break,
        }
    }
    palettes
}

/// Write updated attributes back to metatile_attributes.bin.
#[tauri::command]
pub fn save_tileset_attributes(
    project_path: String,
    tileset_name: String,
    attributes: Vec<u32>,
) -> bool {
    let infos = parse_headers(&project_path);
    let Some(info) = infos.iter().find(|i| i.name == tileset_name) else { return false; };
    let bin_path = tileset_dir(&project_path, info).join("metatile_attributes.bin");

    let mut out: Vec<u8> = Vec::with_capacity(attributes.len() * 4);
    for attr in &attributes {
        out.extend_from_slice(&attr.to_le_bytes());
    }
    fs::write(&bin_path, &out).is_ok()
}

/// Parse `include/constants/metatile_behaviors.h` for `#define MB_xxx 0xNN`.
/// Returns map: value → label ("MB_TALL_GRASS").
#[tauri::command]
pub fn get_behavior_labels(project_path: String) -> HashMap<u8, String> {
    let path = PathBuf::from(&project_path)
        .join("include/constants/metatile_behaviors.h");
    let Ok(text) = fs::read_to_string(&path) else { return HashMap::new(); };

    let mut map: HashMap<u8, String> = HashMap::new();
    for line in text.lines() {
        let t = line.trim();
        if !t.starts_with("#define MB_") { continue; }
        let parts: Vec<&str> = t.split_whitespace().collect();
        if parts.len() < 3 { continue; }
        let label = parts[1].to_string();
        let val_str = parts[2].trim_start_matches("0x").trim_start_matches("0X");
        if let Ok(val) = u8::from_str_radix(val_str, 16) {
            map.insert(val, label);
        }
    }
    map
}
