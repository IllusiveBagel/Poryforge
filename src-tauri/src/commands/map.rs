//! map.rs — Tauri commands for map list, map data, metatile atlas rendering, and save.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use png::{BitDepth, ColorType, Decoder, Encoder};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::path::Path;

// ---------------------------------------------------------------------------
// Constants (from pokefirered include/fieldmap.h)
// ---------------------------------------------------------------------------
const NUM_TILES_PRIMARY: u32 = 640;
const NUM_PALS_IN_PRIMARY: usize = 7;
const ATLAS_COLS: u32 = 16;
const TILE_PX: u32 = 8;
const METATILE_PX: u32 = 16;

// ---------------------------------------------------------------------------
// Public types (serialised to JSON for the frontend)
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone)]
pub struct MapEntry {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct MapData {
    pub name: String,
    pub layout_id: String,
    pub width: u32,
    pub height: u32,
    /// Flat grid of u16 map blocks (length = width × height).
    /// Bits 0–9: metatile index. Bits 10–11: collision. Bits 12–15: elevation.
    pub grid: Vec<u16>,
    pub border_grid: Vec<u16>,
    pub primary_tileset: String,
    pub secondary_tileset: String,
    // Map metadata
    pub music: String,
    pub region_map_section: String,
    pub requires_flash: bool,
    pub weather: String,
    pub map_type: String,
    pub allow_cycling: bool,
    pub allow_escaping: bool,
    pub allow_running: bool,
    pub show_map_name: bool,
    pub floor_number: i32,
    pub battle_scene: String,
    // Events
    pub object_events: Vec<serde_json::Value>,
    pub warps: Vec<serde_json::Value>,
    pub coord_events: Vec<serde_json::Value>,
    pub bg_events: Vec<serde_json::Value>,
    pub connections: Vec<serde_json::Value>,
}

/// Pre-rendered metatile atlas — a PNG (base64) where every cell is a 16×16
/// RGBA composite of the two layers of 4 tiles each.
#[derive(Serialize, Deserialize)]
pub struct TilesetAtlas {
    /// How many metatiles belong to the primary tileset (entries 0..primary_count).
    pub primary_count: u32,
    /// Total metatiles (primary + secondary).
    pub metatile_count: u32,
    /// Base64-encoded RGBA PNG.  Each cell is 16×16 px, laid out `cols` per row.
    pub atlas_b64: String,
    /// Number of metatile cells per row in the atlas (= ATLAS_COLS = 16).
    pub cols: u32,
}

// ---------------------------------------------------------------------------
// Helpers — tileset directory names
// ---------------------------------------------------------------------------

/// `gTileset_PalletTown` → `pallet_town`
fn tileset_to_dir(name: &str) -> String {
    let stripped = name.strip_prefix("gTileset_").unwrap_or(name);
    let mut result = String::new();
    for (i, c) in stripped.chars().enumerate() {
        if i > 0 && c.is_uppercase() {
            result.push('_');
        }
        result.push(c.to_ascii_lowercase());
    }
    result
}

/// Parse a JASC-PAL file into 16 × `[R, G, B]` colours.  Returns all-black on failure.
fn parse_pal(path: &Path) -> Vec<[u8; 3]> {
    let mut colours = vec![[0u8; 3]; 16];
    if let Ok(text) = std::fs::read_to_string(path) {
        let mut lines = text.lines();
        // Skip "JASC-PAL", "0100", count
        lines.next();
        lines.next();
        lines.next();
        for slot in &mut colours {
            if let Some(line) = lines.next() {
                let parts: Vec<u8> = line
                    .split_whitespace()
                    .filter_map(|s| s.parse().ok())
                    .collect();
                if parts.len() >= 3 {
                    *slot = [parts[0], parts[1], parts[2]];
                }
            }
        }
    }
    colours
}

// ---------------------------------------------------------------------------
// Helpers — PNG loading / encoding
// ---------------------------------------------------------------------------

/// Decode a **4-bit palette-indexed** PNG file.
/// Returns `(pixels, width, height)` where every element of `pixels` is a
/// palette index in `0..=15` (one byte per pixel, unpacked from 4-bit packing).
fn load_indexed_png(path: &Path) -> Result<(Vec<u8>, u32, u32), String> {
    let file = std::fs::File::open(path)
        .map_err(|e| format!("open {:?}: {}", path, e))?;
    let decoder = Decoder::new(file);
    let mut reader = decoder
        .read_info()
        .map_err(|e| format!("png info {:?}: {}", path, e))?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let info = reader
        .next_frame(&mut buf)
        .map_err(|e| format!("png frame {:?}: {}", path, e))?;
    let raw = &buf[..info.buffer_size()];
    let w = info.width;
    let h = info.height;

    // Unpack nibble-packed 4-bit pixels → one byte per pixel.
    let pixels = if info.bit_depth == BitDepth::Four {
        let mut out = Vec::with_capacity((w * h) as usize);
        for &byte in raw {
            out.push((byte >> 4) & 0x0F); // high nibble = left pixel
            out.push(byte & 0x0F);        // low nibble = right pixel
        }
        out.truncate((w * h) as usize);
        out
    } else {
        raw.to_vec()
    };

    Ok((pixels, w, h))
}

/// Encode raw RGBA pixel data as a PNG `Vec<u8>`.
fn encode_rgba_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    {
        let mut enc = Encoder::new(&mut out, width, height);
        enc.set_color(ColorType::Rgba);
        enc.set_depth(BitDepth::Eight);
        let mut writer = enc
            .write_header()
            .map_err(|e| format!("png header: {}", e))?;
        writer
            .write_image_data(rgba)
            .map_err(|e| format!("png data: {}", e))?;
    }
    Ok(out.into_inner())
}

// ---------------------------------------------------------------------------
// Helpers — tile pixel lookup
// ---------------------------------------------------------------------------

/// Return the palette-index of pixel `(px, py)` within the tile at `tile_idx`
/// in the given decoded tileset pixel array.
#[inline]
fn tile_pixel(pixels: &[u8], img_w: u32, tile_idx: u32, px: u32, py: u32, hflip: bool, vflip: bool) -> u8 {
    let tiles_per_row = img_w / TILE_PX;
    let tile_col = tile_idx % tiles_per_row;
    let tile_row = tile_idx / tiles_per_row;
    let lx = if hflip { TILE_PX - 1 - px } else { px };
    let ly = if vflip { TILE_PX - 1 - py } else { py };
    let x = tile_col * TILE_PX + lx;
    let y = tile_row * TILE_PX + ly;
    pixels.get((y * img_w + x) as usize).copied().unwrap_or(0)
}

/// Blit an 8×8 tile into a 16×16 RGBA metatile buffer at tile position `(tx, ty)`.
/// `palettes[i]` = 16 `[R,G,B]` entries for palette slot `i`.
/// When `transparent_on_zero` is true pixels with palette index 0 are skipped
/// (used for the top layer).
fn blit_tile(
    dst: &mut [u8],              // 16×16×4 RGBA buffer
    pri_pixels: &[u8],
    pri_w: u32,
    sec_pixels: &[u8],
    sec_w: u32,
    raw_tile_idx: u32,
    pal_idx: usize,
    hflip: bool,
    vflip: bool,
    palettes: &[Vec<[u8; 3]>],  // 16 palettes × 16 colours
    tx: u32,                     // 0 or 1 (column in the 2×2 metatile grid)
    ty: u32,                     // 0 or 1
    transparent_on_zero: bool,
) {
    let palette = match palettes.get(pal_idx) {
        Some(p) => p.as_slice(),
        None => return,
    };

    // Route to primary or secondary tiles
    let (pixels, img_w, local_idx) = if raw_tile_idx < NUM_TILES_PRIMARY {
        (pri_pixels, pri_w, raw_tile_idx)
    } else {
        (sec_pixels, sec_w, raw_tile_idx - NUM_TILES_PRIMARY)
    };

    for py in 0..TILE_PX {
        for px in 0..TILE_PX {
            let pal_entry = tile_pixel(pixels, img_w, local_idx, px, py, hflip, vflip) as usize;
            if transparent_on_zero && pal_entry == 0 {
                continue;
            }
            let [r, g, b] = palette.get(pal_entry).copied().unwrap_or([255, 0, 255]);
            let dst_x = tx * TILE_PX + px;
            let dst_y = ty * TILE_PX + py;
            let off = ((dst_y * METATILE_PX + dst_x) * 4) as usize;
            dst[off]     = r;
            dst[off + 1] = g;
            dst[off + 2] = b;
            dst[off + 3] = 255;
        }
    }
}

// ---------------------------------------------------------------------------
// Core atlas builder (CPU-intensive — run on blocking thread)
// ---------------------------------------------------------------------------

/// Raw atlas pixels + metadata returned by `build_atlas_rgba`.
struct AtlasRaw {
    rgba: Vec<u8>,
    width: u32,   // atlas_w = ATLAS_COLS * METATILE_PX
    height: u32,  // atlas_h = ceil(total_count / ATLAS_COLS) * METATILE_PX
    primary_count: u32,
    total_count: u32,
}

/// Build the metatile atlas as a flat RGBA buffer.
/// Shared by `build_tileset_atlas` (for the tileset editor) and
/// `render_map_png` (for map thumbnails).
fn build_atlas_rgba(
    project_path: &str,
    primary_tileset: &str,
    secondary_tileset: &str,
) -> Result<AtlasRaw, String> {
    let pri_dir = Path::new(project_path)
        .join("data/tilesets/primary")
        .join(tileset_to_dir(primary_tileset));
    let sec_dir = Path::new(project_path)
        .join("data/tilesets/secondary")
        .join(tileset_to_dir(secondary_tileset));

    // ── Palettes ──────────────────────────────────────────────────────────
    let mut palettes: Vec<Vec<[u8; 3]>> = Vec::with_capacity(16);
    for i in 0u8..16 {
        let fname = format!("{:02}.pal", i);
        let path = if (i as usize) < NUM_PALS_IN_PRIMARY {
            pri_dir.join("palettes").join(&fname)
        } else {
            sec_dir.join("palettes").join(&fname)
        };
        palettes.push(parse_pal(&path));
    }

    // ── Tile pixel data ───────────────────────────────────────────────────
    let (pri_pixels, pri_w, _) = load_indexed_png(&pri_dir.join("tiles.png"))?;
    let (sec_pixels, sec_w, _) = load_indexed_png(&sec_dir.join("tiles.png"))?;

    // ── Metatile definition arrays ────────────────────────────────────────
    let pri_meta = std::fs::read(pri_dir.join("metatiles.bin"))
        .map_err(|e| format!("primary metatiles.bin: {}", e))?;
    let sec_meta = std::fs::read(sec_dir.join("metatiles.bin"))
        .map_err(|e| format!("secondary metatiles.bin: {}", e))?;

    let bytes_per_mt = 8 * 2; // 8 × u16
    let primary_count = (pri_meta.len() / bytes_per_mt) as u32;
    let secondary_count = (sec_meta.len() / bytes_per_mt) as u32;
    let total_count = primary_count + secondary_count;

    // ── Allocate atlas ────────────────────────────────────────────────────
    let atlas_rows = (total_count + ATLAS_COLS - 1) / ATLAS_COLS;
    let atlas_w = ATLAS_COLS * METATILE_PX;
    let atlas_h = atlas_rows * METATILE_PX;
    let mut atlas = vec![0u8; (atlas_w * atlas_h * 4) as usize];

    let tile_pos: [(u32, u32); 4] = [(0, 0), (1, 0), (0, 1), (1, 1)];

    for mt_idx in 0..total_count {
        let (meta_bytes, local_mt) = if mt_idx < primary_count {
            (&pri_meta[..], mt_idx)
        } else {
            (&sec_meta[..], mt_idx - primary_count)
        };

        let base = (local_mt as usize) * bytes_per_mt;
        let entries: Vec<u16> = (0..8)
            .map(|i| u16::from_le_bytes([meta_bytes[base + i * 2], meta_bytes[base + i * 2 + 1]]))
            .collect();

        let mut mt_buf = vec![0u8; (METATILE_PX * METATILE_PX * 4) as usize];

        for (k, &(tx, ty)) in tile_pos.iter().enumerate() {
            let e = entries[k];
            blit_tile(
                &mut mt_buf, &pri_pixels, pri_w, &sec_pixels, sec_w,
                (e & 0x3FF) as u32, ((e >> 12) & 0xF) as usize,
                (e >> 10) & 1 == 1, (e >> 11) & 1 == 1,
                &palettes, tx, ty, false,
            );
        }
        for (k, &(tx, ty)) in tile_pos.iter().enumerate() {
            let e = entries[4 + k];
            let raw_tile = (e & 0x3FF) as u32;
            if raw_tile == 0 { continue; }
            blit_tile(
                &mut mt_buf, &pri_pixels, pri_w, &sec_pixels, sec_w,
                raw_tile, ((e >> 12) & 0xF) as usize,
                (e >> 10) & 1 == 1, (e >> 11) & 1 == 1,
                &palettes, tx, ty, true,
            );
        }

        let at_col = mt_idx % ATLAS_COLS;
        let at_row = mt_idx / ATLAS_COLS;
        let at_x = at_col * METATILE_PX;
        let at_y = at_row * METATILE_PX;
        for py in 0..METATILE_PX {
            for px in 0..METATILE_PX {
                let src = ((py * METATILE_PX + px) * 4) as usize;
                let dst = (((at_y + py) * atlas_w + (at_x + px)) * 4) as usize;
                atlas[dst..dst + 4].copy_from_slice(&mt_buf[src..src + 4]);
            }
        }
    }

    Ok(AtlasRaw { rgba: atlas, width: atlas_w, height: atlas_h, primary_count, total_count })
}

fn build_tileset_atlas(
    project_path: &str,
    primary_tileset: &str,
    secondary_tileset: &str,
) -> Result<TilesetAtlas, String> {
    let raw = build_atlas_rgba(project_path, primary_tileset, secondary_tileset)?;
    let png_bytes = encode_rgba_png(&raw.rgba, raw.width, raw.height)?;
    Ok(TilesetAtlas {
        primary_count: raw.primary_count,
        metatile_count: raw.total_count,
        atlas_b64: BASE64.encode(&png_bytes),
        cols: ATLAS_COLS,
    })
}

/// Render a full map from its blockdata using the given atlas, then encode to PNG.
/// Caps the output at `max_dim` pixels in the longest direction (nearest-neighbour).
fn render_map_png(
    atlas: &AtlasRaw,
    grid: &[u16],
    map_w: u32,
    map_h: u32,
    max_dim: u32,
) -> Result<Vec<u8>, String> {
    // Determine output scale (pixels per metatile)
    let max_mt = map_w.max(map_h);
    let px_per_mt = if max_mt == 0 {
        METATILE_PX
    } else {
        let full = max_mt * METATILE_PX;
        if full > max_dim { max_dim / max_mt } else { METATILE_PX }
    }
    .max(1);

    let out_w = map_w * px_per_mt;
    let out_h = map_h * px_per_mt;
    if out_w == 0 || out_h == 0 {
        return Err("map has zero dimensions".to_string());
    }
    let mut out = vec![20u8; (out_w * out_h * 4) as usize]; // dark bg
    // Set alpha to 255 everywhere
    for i in (3..out.len()).step_by(4) { out[i] = 255; }

    // Scale factor from source metatile pixel to output pixel
    let scale = px_per_mt as f32 / METATILE_PX as f32;

    for (idx, &raw) in grid.iter().enumerate() {
        let mt_idx = (raw & 0x3FF) as u32;
        if mt_idx >= atlas.total_count { continue; }

        let at_col = mt_idx % ATLAS_COLS;
        let at_row = mt_idx / ATLAS_COLS;
        let src_base_x = at_col * METATILE_PX;
        let src_base_y = at_row * METATILE_PX;

        let mx = idx as u32 % map_w;
        let my = idx as u32 / map_w;
        let dst_base_x = mx * px_per_mt;
        let dst_base_y = my * px_per_mt;

        for oy in 0..px_per_mt {
            for ox in 0..px_per_mt {
                // Nearest-neighbour sample from the 16×16 metatile source
                let src_px = (ox as f32 / scale) as u32;
                let src_py = (oy as f32 / scale) as u32;
                let src_off = (((src_base_y + src_py) * atlas.width + (src_base_x + src_px)) * 4) as usize;
                let dst_off = (((dst_base_y + oy) * out_w + (dst_base_x + ox)) * 4) as usize;
                if src_off + 4 <= atlas.rgba.len() && dst_off + 4 <= out.len() {
                    out[dst_off..dst_off + 4].copy_from_slice(&atlas.rgba[src_off..src_off + 4]);
                }
            }
        }
    }

    encode_rgba_png(&out, out_w, out_h)
}

// ---------------------------------------------------------------------------
// Helper — read a map.bin / border.bin as little-endian u16 array
// ---------------------------------------------------------------------------

fn read_u16_bin(path: &Path) -> Result<Vec<u16>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("read {:?}: {}", path, e))?;
    if bytes.len() % 2 != 0 {
        return Err(format!("odd byte count in {:?}", path));
    }
    Ok(bytes
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect())
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

/// Return sorted list of all maps in `data/maps/`.
#[tauri::command]
pub fn read_map_list(project_path: String) -> Result<Vec<MapEntry>, String> {
    let maps_dir = Path::new(&project_path).join("data/maps");
    let mut entries: Vec<MapEntry> = Vec::new();

    for dir_entry in
        std::fs::read_dir(&maps_dir).map_err(|e| format!("read data/maps: {}", e))?
    {
        let dir_entry = dir_entry.map_err(|e| e.to_string())?;
        let path = dir_entry.path();
        if !path.is_dir() {
            continue;
        }
        let map_json = path.join("map.json");
        if !map_json.exists() {
            continue;
        }
        let text = std::fs::read_to_string(&map_json).map_err(|e| e.to_string())?;
        let val: serde_json::Value =
            serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let id = val["id"].as_str().unwrap_or("").to_string();
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        if !id.is_empty() {
            entries.push(MapEntry { id, name });
        }
    }

    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries)
}

/// Load a map's grid data and metadata.
#[tauri::command]
pub fn read_map(project_path: String, map_name: String) -> Result<MapData, String> {
    let map_json_path = Path::new(&project_path)
        .join("data/maps")
        .join(&map_name)
        .join("map.json");

    let text = std::fs::read_to_string(&map_json_path)
        .map_err(|e| format!("read map.json: {}", e))?;
    let val: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("parse map.json: {}", e))?;

    let layout_id = val["layout"].as_str().unwrap_or("").to_string();

    // Resolve layout from layouts.json
    let layouts_path = Path::new(&project_path).join("data/layouts/layouts.json");
    let layouts_text = std::fs::read_to_string(&layouts_path)
        .map_err(|e| format!("read layouts.json: {}", e))?;
    let layouts_val: serde_json::Value =
        serde_json::from_str(&layouts_text).map_err(|e| format!("parse layouts.json: {}", e))?;

    let layout = layouts_val["layouts"]
        .as_array()
        .and_then(|arr| arr.iter().find(|e| e["id"].as_str() == Some(&layout_id)))
        .ok_or_else(|| format!("layout {} not found", layout_id))?;

    let width = layout["width"].as_u64().unwrap_or(0) as u32;
    let height = layout["height"].as_u64().unwrap_or(0) as u32;
    let primary_tileset = layout["primary_tileset"].as_str().unwrap_or("").to_string();
    let secondary_tileset = layout["secondary_tileset"].as_str().unwrap_or("").to_string();

    let blockdata_filepath = layout["blockdata_filepath"]
        .as_str()
        .unwrap_or("");
    let border_filepath = layout["border_filepath"]
        .as_str()
        .unwrap_or("");

    let grid = read_u16_bin(&Path::new(&project_path).join(blockdata_filepath))?;
    let border_grid = read_u16_bin(&Path::new(&project_path).join(border_filepath))
        .unwrap_or_default();

    let empty: Vec<serde_json::Value> = vec![];
    let object_events = val["object_events"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let warps = val["warp_events"].as_array().cloned().unwrap_or_default();
    let coord_events = val["coord_events"].as_array().cloned().unwrap_or_default();
    let bg_events = val["bg_events"].as_array().cloned().unwrap_or_default();
    let connections = val["connections"].as_array().cloned().unwrap_or(empty);

    Ok(MapData {
        name: map_name,
        layout_id,
        width,
        height,
        grid,
        border_grid,
        primary_tileset,
        secondary_tileset,
        music: val["music"].as_str().unwrap_or("").to_string(),
        region_map_section: val["region_map_section"].as_str().unwrap_or("").to_string(),
        requires_flash: val["requires_flash"].as_bool().unwrap_or(false),
        weather: val["weather"].as_str().unwrap_or("").to_string(),
        map_type: val["map_type"].as_str().unwrap_or("").to_string(),
        allow_cycling: val["allow_cycling"].as_bool().unwrap_or(false),
        allow_escaping: val["allow_escaping"].as_bool().unwrap_or(false),
        allow_running: val["allow_running"].as_bool().unwrap_or(false),
        show_map_name: val["show_map_name"].as_bool().unwrap_or(false),
        floor_number: val["floor_number"].as_i64().unwrap_or(0) as i32,
        battle_scene: val["battle_scene"].as_str().unwrap_or("").to_string(),
        object_events,
        warps,
        coord_events,
        bg_events,
        connections,
    })
}

/// Render the combined primary + secondary metatile atlas.
/// CPU-intensive — runs on a blocking thread.
#[tauri::command]
pub async fn read_tileset_atlas(
    project_path: String,
    primary_tileset: String,
    secondary_tileset: String,
) -> Result<TilesetAtlas, String> {
    tokio::task::spawn_blocking(move || {
        build_tileset_atlas(&project_path, &primary_tileset, &secondary_tileset)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Write modified map data back to disk (map.json events + map.bin grid).
/// Uses atomic rename to avoid partial writes.
#[tauri::command]
pub fn write_map(
    project_path: String,
    map_name: String,
    map_data: MapData,
) -> Result<(), String> {
    let map_json_path = Path::new(&project_path)
        .join("data/maps")
        .join(&map_name)
        .join("map.json");

    // Update event arrays in the existing map.json (preserve other fields)
    let text = std::fs::read_to_string(&map_json_path)
        .map_err(|e| format!("read map.json: {}", e))?;
    let mut val: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("parse map.json: {}", e))?;

    // Backfill 'name' if missing (maps created before this field was added)
    if val.get("name").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
        val["name"] = serde_json::Value::String(map_name.clone());
    }
    val["object_events"] = serde_json::Value::Array(map_data.object_events);
    val["warp_events"] = serde_json::Value::Array(map_data.warps);
    val["coord_events"] = serde_json::Value::Array(map_data.coord_events);
    val["bg_events"] = serde_json::Value::Array(map_data.bg_events);
    val["connections"] = serde_json::Value::Array(map_data.connections);
    // Metadata
    val["music"] = serde_json::Value::String(map_data.music);
    val["region_map_section"] = serde_json::Value::String(map_data.region_map_section);
    val["requires_flash"] = serde_json::Value::Bool(map_data.requires_flash);
    val["weather"] = serde_json::Value::String(map_data.weather);
    val["map_type"] = serde_json::Value::String(map_data.map_type);
    val["allow_cycling"] = serde_json::Value::Bool(map_data.allow_cycling);
    val["allow_escaping"] = serde_json::Value::Bool(map_data.allow_escaping);
    val["allow_running"] = serde_json::Value::Bool(map_data.allow_running);
    val["show_map_name"] = serde_json::Value::Bool(map_data.show_map_name);
    val["floor_number"] = serde_json::Value::Number(map_data.floor_number.into());
    val["battle_scene"] = serde_json::Value::String(map_data.battle_scene);

    let tmp = map_json_path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(&val).unwrap())
        .map_err(|e| format!("write map.json.tmp: {}", e))?;
    std::fs::rename(&tmp, &map_json_path)
        .map_err(|e| format!("rename map.json: {}", e))?;

    // Write map.bin + update tilesets via layouts.json
    let layouts_path = Path::new(&project_path).join("data/layouts/layouts.json");
    let layouts_text =
        std::fs::read_to_string(&layouts_path).map_err(|e| e.to_string())?;
    let mut layouts_val: serde_json::Value =
        serde_json::from_str(&layouts_text).map_err(|e| e.to_string())?;

    // Extract blockdata_filepath first (immutable borrow)
    let blockdata_filepath = layouts_val["layouts"]
        .as_array()
        .and_then(|arr| {
            arr.iter()
                .find(|e| e["id"].as_str() == Some(&map_data.layout_id))
        })
        .and_then(|l| l["blockdata_filepath"].as_str())
        .ok_or("layout not found or missing blockdata_filepath in layouts.json")?
        .to_string();

    // Update tileset fields (mutable borrow)
    if let Some(arr) = layouts_val["layouts"].as_array_mut() {
        if let Some(entry) = arr
            .iter_mut()
            .find(|e| e["id"].as_str() == Some(&map_data.layout_id))
        {
            entry["primary_tileset"] =
                serde_json::Value::String(map_data.primary_tileset.clone());
            entry["secondary_tileset"] =
                serde_json::Value::String(map_data.secondary_tileset.clone());
        }
    }

    // Atomic write of layouts.json
    let layouts_tmp = layouts_path.with_extension("json.tmp");
    std::fs::write(
        &layouts_tmp,
        serde_json::to_string_pretty(&layouts_val).unwrap(),
    )
    .map_err(|e| format!("write layouts.json.tmp: {}", e))?;
    std::fs::rename(&layouts_tmp, &layouts_path)
        .map_err(|e| format!("rename layouts.json: {}", e))?;

    let bin_path = Path::new(&project_path).join(&blockdata_filepath);

    let bytes: Vec<u8> = map_data
        .grid
        .iter()
        .flat_map(|&v| v.to_le_bytes())
        .collect();
    let tmp_bin = bin_path.with_extension("bin.tmp");
    std::fs::write(&tmp_bin, &bytes)
        .map_err(|e| format!("write map.bin.tmp: {}", e))?;
    std::fs::rename(&tmp_bin, &bin_path)
        .map_err(|e| format!("rename map.bin: {}", e))?;

    Ok(())
}

// ---------------------------------------------------------------------------
// New-map helpers
// ---------------------------------------------------------------------------

/// Return all group names from `data/maps/map_groups.json` in `group_order`.
#[tauri::command]
pub fn list_map_groups(project_path: String) -> Result<Vec<String>, String> {
    let path = Path::new(&project_path).join("data/maps/map_groups.json");
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("read map_groups.json: {}", e))?;
    let val: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("parse map_groups.json: {}", e))?;
    let groups = val["group_order"]
        .as_array()
        .unwrap_or(&vec![])
        .iter()
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect();
    Ok(groups)
}

/// Resize a map layout: crops or expands the grid, updates layouts.json dimensions.
/// New cells are filled with block value `0`.
#[tauri::command]
pub fn resize_map(
    project_path: String,
    map_name: String,
    new_width: u32,
    new_height: u32,
) -> Result<(), String> {
    if new_width == 0 || new_height == 0 {
        return Err("Width and height must be at least 1".into());
    }
    if new_width > 512 || new_height > 512 {
        return Err("Width and height must be at most 512".into());
    }

    let layouts_path = Path::new(&project_path).join("data/layouts/layouts.json");
    let layouts_text = std::fs::read_to_string(&layouts_path)
        .map_err(|e| format!("read layouts.json: {}", e))?;
    let mut layouts_val: serde_json::Value =
        serde_json::from_str(&layouts_text).map_err(|e| format!("parse layouts.json: {}", e))?;

    // Find the layout entry whose name matches map_name
    let (blockdata_filepath, old_width, old_height) = {
        let arr = layouts_val["layouts"]
            .as_array()
            .ok_or("layouts.json missing 'layouts' array")?;
        // Match by folder-based name or layout id containing map_name
        let entry = arr
            .iter()
            .find(|e| {
                let id = e["id"].as_str().unwrap_or("");
                let name = e["name"].as_str().unwrap_or("");
                let fp = e["blockdata_filepath"].as_str().unwrap_or("");
                id.contains(&map_name)
                    || name.contains(&map_name)
                    || fp.contains(&map_name)
            })
            .ok_or_else(|| format!("layout for '{}' not found in layouts.json", map_name))?;
        let fp = entry["blockdata_filepath"]
            .as_str()
            .ok_or("missing blockdata_filepath")?
            .to_string();
        let ow = entry["width"].as_u64().unwrap_or(0) as u32;
        let oh = entry["height"].as_u64().unwrap_or(0) as u32;
        (fp, ow, oh)
    };

    // Read existing grid
    let bin_path = Path::new(&project_path).join(&blockdata_filepath);
    let existing: Vec<u16> = if bin_path.exists() {
        read_u16_bin(&bin_path)?
    } else {
        vec![0u16; (old_width * old_height) as usize]
    };

    // Build new grid (crop or expand)
    let total = (new_width * new_height) as usize;
    let mut new_grid = vec![0u16; total];
    for row in 0..new_height.min(old_height) {
        for col in 0..new_width.min(old_width) {
            let src = (row * old_width + col) as usize;
            let dst = (row * new_width + col) as usize;
            if src < existing.len() && dst < total {
                new_grid[dst] = existing[src];
            }
        }
    }

    // Atomic write of new map.bin
    let bytes: Vec<u8> = new_grid.iter().flat_map(|&v| v.to_le_bytes()).collect();
    let tmp_bin = bin_path.with_extension("bin.tmp");
    std::fs::write(&tmp_bin, &bytes)
        .map_err(|e| format!("write map.bin.tmp: {}", e))?;
    std::fs::rename(&tmp_bin, &bin_path)
        .map_err(|e| format!("rename map.bin: {}", e))?;

    // Update layouts.json width/height
    if let Some(arr) = layouts_val["layouts"].as_array_mut() {
        if let Some(entry) = arr.iter_mut().find(|e| {
            e["blockdata_filepath"].as_str().unwrap_or("") == blockdata_filepath
        }) {
            entry["width"] = serde_json::Value::Number(new_width.into());
            entry["height"] = serde_json::Value::Number(new_height.into());
        }
    }
    let layouts_tmp = layouts_path.with_extension("json.tmp");
    std::fs::write(
        &layouts_tmp,
        serde_json::to_string_pretty(&layouts_val).unwrap(),
    )
    .map_err(|e| format!("write layouts.json.tmp: {}", e))?;
    std::fs::rename(&layouts_tmp, &layouts_path)
        .map_err(|e| format!("rename layouts.json: {}", e))?;

    Ok(())
}

/// List every available tileset in `data/tilesets/{primary,secondary}/`.
/// Returns `{ primary: [...], secondary: [...] }` as two arrays of camelCase names
/// (e.g. `gTileset_Building`).
#[tauri::command]
pub fn list_tilesets_available(
    project_path: String,
) -> Result<serde_json::Value, String> {
    let base = Path::new(&project_path).join("data/tilesets");
    let primary = read_tileset_dirs(&base.join("primary"))?;
    let secondary = read_tileset_dirs(&base.join("secondary"))?;
    Ok(serde_json::json!({ "primary": primary, "secondary": secondary }))
}

fn read_tileset_dirs(dir: &Path) -> Result<Vec<String>, String> {
    let mut names = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.path().is_dir() {
            if let Some(n) = entry.file_name().to_str() {
                names.push(dir_to_tileset(n));
            }
        }
    }
    names.sort();
    Ok(names)
}

/// `pallet_town` → `gTileset_PalletTown`
fn dir_to_tileset(name: &str) -> String {
    let pascal: String = name
        .split('_')
        .map(|seg| {
            let mut c = seg.chars();
            match c.next() {
                None => String::new(),
                Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
            }
        })
        .collect();
    format!("gTileset_{}", pascal)
}

/// Create a brand-new map: directory, layout entry, bin files, map.json,
/// placeholder .inc files, and registration in map_groups.json.
/// Returns the new `MapEntry` on success.
#[tauri::command]
pub fn create_map(
    project_path: String,
    map_name: String,   // folder name, e.g. "MyNewTown" — validated no spaces/slashes
    group: String,      // map group key, e.g. "gMapGroup_TownsAndRoutes"
    width: u32,
    height: u32,
    primary_tileset: String,
    secondary_tileset: String,
    map_type: String,
    music: String,
    weather: String,
    region_map_section: String,
    show_map_name: bool,
    allow_running: bool,
    allow_cycling: bool,
    allow_escaping: bool,
) -> Result<MapEntry, String> {
    // ── Validate name ───────────────────────────────────────────────────────
    if map_name.is_empty()
        || map_name
            .chars()
            .any(|c| !c.is_alphanumeric() && c != '_')
    {
        return Err(
            "Map name must contain only letters, digits, and underscores.".to_string(),
        );
    }
    if width < 1 || width > 512 || height < 1 || height > 512 {
        return Err("Width and height must be between 1 and 512.".to_string());
    }

    let maps_dir = Path::new(&project_path).join("data/maps");
    let map_dir = maps_dir.join(&map_name);
    if map_dir.exists() {
        return Err(format!("Map '{}' already exists.", map_name));
    }

    // ── Create directory ────────────────────────────────────────────────────
    std::fs::create_dir_all(&map_dir)
        .map_err(|e| format!("create map dir: {}", e))?;

    // ── Layout paths ────────────────────────────────────────────────────────
    let layout_id = format!(
        "LAYOUT_{}",
        to_screaming_snake(&map_name)
    );
    let layout_dir = format!("data/layouts/{}", map_name);
    let blockdata_filepath = format!("{}/map.bin", layout_dir);
    let border_filepath = format!("{}/border.bin", layout_dir);

    std::fs::create_dir_all(
        Path::new(&project_path).join(&layout_dir),
    )
    .map_err(|e| format!("create layout dir: {}", e))?;

    // ── Write blockdata.bin (all metatile 0) ────────────────────────────────
    let block_count = (width * height) as usize;
    let zero_blocks: Vec<u8> = vec![0u8; block_count * 2];
    std::fs::write(
        Path::new(&project_path).join(&blockdata_filepath),
        &zero_blocks,
    )
    .map_err(|e| format!("write map.bin: {}", e))?;

    // ── Write border.bin (2×2 = 4 × u16 zeroes) ────────────────────────────
    std::fs::write(
        Path::new(&project_path).join(&border_filepath),
        &[0u8; 8],
    )
    .map_err(|e| format!("write border.bin: {}", e))?;

    // ── Register layout in layouts.json ────────────────────────────────────
    let layouts_path = Path::new(&project_path).join("data/layouts/layouts.json");
    let layouts_text = std::fs::read_to_string(&layouts_path)
        .map_err(|e| format!("read layouts.json: {}", e))?;
    let mut layouts_val: serde_json::Value =
        serde_json::from_str(&layouts_text)
            .map_err(|e| format!("parse layouts.json: {}", e))?;

    let new_layout = serde_json::json!({
        "id": layout_id,
        "name": format!("{}_Layout", map_name),
        "width": width,
        "height": height,
        "border_width": 2,
        "border_height": 2,
        "primary_tileset": primary_tileset,
        "secondary_tileset": secondary_tileset,
        "border_filepath": border_filepath,
        "blockdata_filepath": blockdata_filepath,
    });

    if let Some(arr) = layouts_val["layouts"].as_array_mut() {
        arr.push(new_layout);
    } else {
        return Err("layouts.json missing 'layouts' array".to_string());
    }

    let tmp = layouts_path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(&layouts_val).unwrap())
        .map_err(|e| format!("write layouts.json.tmp: {}", e))?;
    std::fs::rename(&tmp, &layouts_path)
        .map_err(|e| format!("rename layouts.json: {}", e))?;

    // ── Generate MAP_ constant ──────────────────────────────────────────────
    let map_id = format!("MAP_{}", to_screaming_snake(&map_name));

    // ── Write map.json ──────────────────────────────────────────────────────
    let map_json = serde_json::json!({
        "id": map_id,
        "name": map_name,
        "layout": layout_id,
        "music": music,
        "region_map_section": region_map_section,
        "requires_flash": false,
        "weather": weather,
        "map_type": map_type,
        "allow_cycling": allow_cycling,
        "allow_escaping": allow_escaping,
        "allow_running": allow_running,
        "show_map_name": show_map_name,
        "floor_number": 0,
        "battle_scene": "MAP_BATTLE_SCENE_NORMAL",
        "object_events": [],
        "warp_events": [],
        "coord_events": [],
        "bg_events": [],
        "connections": [],
    });
    std::fs::write(
        map_dir.join("map.json"),
        serde_json::to_string_pretty(&map_json).unwrap(),
    )
    .map_err(|e| format!("write map.json: {}", e))?;

    // ── Write .inc files ────────────────────────────────────────────────────
    let screaming = to_screaming_snake(&map_name);

    // header.inc — defines the map header assembly struct
    let bool_str = |v: bool| if v { "TRUE" } else { "FALSE" };
    let header_content = format!(
        "@\n\
         @ DO NOT MODIFY THIS FILE! It is auto-generated from data/maps/{name}/map.json\n\
         @\n\
         \n\
         {name}:\n\
         \t.4byte {name}_Layout\n\
         \t.4byte {name}_MapEvents\n\
         \t.4byte {name}_MapScripts\n\
         \t.4byte NULL\n\
         \t.2byte {music}\n\
         \t.2byte LAYOUT_{screaming}\n\
         \t.byte {rmapsec}\n\
         \t.byte FALSE\n\
         \t.byte {weather}\n\
         \t.byte {mtype}\n\
         \tmap_header_flags allow_cycling={cycling}, allow_escaping={escaping}, allow_running={running}, show_map_name={showname}\n\
         \t.byte 0\n\
         \t.byte MAP_BATTLE_SCENE_NORMAL\n",
        name = map_name,
        screaming = screaming,
        music = music,
        rmapsec = region_map_section,
        weather = weather,
        mtype = map_type,
        cycling = bool_str(allow_cycling),
        escaping = bool_str(allow_escaping),
        running = bool_str(allow_running),
        showname = bool_str(show_map_name),
    );
    std::fs::write(map_dir.join("header.inc"), header_content.as_bytes())
        .map_err(|e| format!("write header.inc: {}", e))?;

    // events.inc — empty events (no objects/warps/scripts/bg)
    let events_content = format!(
        "@\n\
         @ DO NOT MODIFY THIS FILE! It is auto-generated from data/maps/{name}/map.json\n\
         @\n\
         \n\
         \t.align 2\n\
         \n\
         {name}_MapEvents::\n\
         \tmap_events NULL, NULL, NULL, NULL\n",
        name = map_name,
    );
    std::fs::write(map_dir.join("events.inc"), events_content.as_bytes())
        .map_err(|e| format!("write events.inc: {}", e))?;

    // scripts.inc — empty script table
    let scripts_content = format!(
        "{name}_MapScripts::\n\
         \t.byte 0\n",
        name = map_name,
    );
    std::fs::write(map_dir.join("scripts.inc"), scripts_content.as_bytes())
        .map_err(|e| format!("write scripts.inc: {}", e))?;

    // connections.inc — empty (no connections on new map)
    std::fs::write(map_dir.join("connections.inc"), b"")
        .map_err(|e| format!("write connections.inc: {}", e))?;

    // text.inc — empty
    std::fs::write(map_dir.join("text.inc"), b"")
        .map_err(|e| format!("write text.inc: {}", e))?;

    // ── Register in map_groups.json ─────────────────────────────────────────
    let groups_path = maps_dir.join("map_groups.json");
    let groups_text = std::fs::read_to_string(&groups_path)
        .map_err(|e| format!("read map_groups.json: {}", e))?;
    let mut groups_val: serde_json::Value =
        serde_json::from_str(&groups_text)
            .map_err(|e| format!("parse map_groups.json: {}", e))?;

    // Determine which map came just before ours (to anchor the event_scripts.s insert)
    let prev_map_in_group: Option<String> = groups_val[&group]
        .as_array()
        .and_then(|arr| arr.last())
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    // Add to group array (create the group key if it doesn't exist yet)
    if let Some(arr) = groups_val[&group].as_array_mut() {
        arr.push(serde_json::Value::String(map_name.clone()));
    } else {
        groups_val[&group] = serde_json::json!([map_name]);
        // If group_order doesn't include it yet, append
        if let Some(order) = groups_val["group_order"].as_array_mut() {
            if !order.iter().any(|v| v.as_str() == Some(&group)) {
                order.push(serde_json::Value::String(group.clone()));
            }
        }
    }

    let gtmp = groups_path.with_extension("json.tmp");
    std::fs::write(&gtmp, serde_json::to_string_pretty(&groups_val).unwrap())
        .map_err(|e| format!("write map_groups.json.tmp: {}", e))?;
    std::fs::rename(&gtmp, &groups_path)
        .map_err(|e| format!("rename map_groups.json: {}", e))?;

    // ── Update event_scripts.s ──────────────────────────────────────────────
    // Insert .include "data/maps/{name}/scripts.inc" after the previous map's
    // scripts.inc line, or before the first text.inc line if no anchor found.
    let event_scripts_path =
        Path::new(&project_path).join("data/event_scripts.s");
    if event_scripts_path.exists() {
        let es_text = std::fs::read_to_string(&event_scripts_path)
            .map_err(|e| format!("read event_scripts.s: {}", e))?;
        let new_include = format!(
            "\t.include \"data/maps/{}/scripts.inc\"",
            map_name
        );
        let already_present = es_text.contains(&new_include);
        if !already_present {
            // Try to insert after the previous sibling map's scripts.inc line
            let anchor = prev_map_in_group
                .as_deref()
                .map(|p| format!(".include \"data/maps/{}/scripts.inc\"", p));
            let updated = if let Some(ref anchor_line) = anchor {
                if let Some(pos) = es_text.find(anchor_line.as_str()) {
                    let line_end = es_text[pos..]
                        .find('\n')
                        .map(|n| pos + n + 1)
                        .unwrap_or(es_text.len());
                    let mut s = es_text.clone();
                    s.insert_str(line_end, &format!("{}\n", new_include));
                    Some(s)
                } else {
                    None
                }
            } else {
                None
            };
            // Fallback: insert after the last scripts.inc include line
            let updated = updated.unwrap_or_else(|| {
                // Find the last scripts.inc .include line
                let last_scripts_pos = es_text
                    .rmatch_indices(".include \"data/maps/")
                    .find(|(_, s)| s.contains("scripts.inc"))
                    .map(|(pos, _)| pos);
                if let Some(pos) = last_scripts_pos {
                    let line_end = es_text[pos..]
                        .find('\n')
                        .map(|n| pos + n + 1)
                        .unwrap_or(es_text.len());
                    let mut s = es_text.clone();
                    s.insert_str(line_end, &format!("{}\n", new_include));
                    s
                } else {
                    format!("{}\n{}\n", es_text.trim_end(), new_include)
                }
            });
            let es_tmp = event_scripts_path.with_extension("s.tmp");
            std::fs::write(&es_tmp, updated.as_bytes())
                .map_err(|e| format!("write event_scripts.s.tmp: {}", e))?;
            std::fs::rename(&es_tmp, &event_scripts_path)
                .map_err(|e| format!("rename event_scripts.s: {}", e))?;
        }
    }

    Ok(MapEntry { id: map_id, name: map_name })
}

/// Convert `MyNewTown` → `MY_NEW_TOWN` (basic CamelCase → SCREAMING_SNAKE).
fn to_screaming_snake(s: &str) -> String {
    let mut result = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && c.is_uppercase() && !result.ends_with('_') {
            result.push('_');
        }
        result.push(c.to_ascii_uppercase());
    }
    result
}

// ---------------------------------------------------------------------------
// delete_map
// ---------------------------------------------------------------------------

#[derive(Serialize)]
pub struct DeleteMapResult {
    /// The map that was deleted.
    pub deleted: String,
    /// Other maps whose connections to the deleted map were cleaned up.
    pub connections_cleaned: Vec<String>,
}

/// Regenerate a map's `connections.inc` from its current `connections` array.
fn write_connections_inc(
    map_dir: &Path,
    map_name: &str,
    connections: &[serde_json::Value],
) -> Result<(), String> {
    let content = if connections.is_empty() {
        String::new()
    } else {
        let mut s = format!(
            "@\n\
             @ DO NOT MODIFY THIS FILE! It is auto-generated from data/maps/{name}/map.json\n\
             @\n\n\
             {name}_MapConnectionsList:\n",
            name = map_name,
        );
        for conn in connections {
            let dir = conn["direction"].as_str().unwrap_or("down");
            let offset = conn["offset"].as_i64().unwrap_or(0);
            let map = conn["map"].as_str().unwrap_or("MAP_NONE");
            s.push_str(&format!("\tconnection {}, {}, {}\n", dir, offset, map));
        }
        s.push_str(&format!(
            "\n{name}_MapConnections:\n\
             \t.4byte {count}\n\
             \t.4byte {name}_MapConnectionsList\n",
            name = map_name,
            count = connections.len(),
        ));
        s
    };
    std::fs::write(map_dir.join("connections.inc"), content.as_bytes())
        .map_err(|e| format!("write connections.inc for {}: {}", map_name, e))
}

/// Regenerate a map's `header.inc` from its `map.json` values.
/// `has_connections` controls whether the fourth `.4byte` is the connections
/// symbol or `NULL`.
fn write_header_inc(
    map_dir: &Path,
    map_name: &str,
    map_json: &serde_json::Value,
    has_connections: bool,
) -> Result<(), String> {
    let bool_str = |key: &str| {
        if map_json[key].as_bool().unwrap_or(false) { "TRUE" } else { "FALSE" }
    };
    let screaming = to_screaming_snake(map_name);
    let connections_ref = if has_connections {
        format!("{}_MapConnections", map_name)
    } else {
        "NULL".to_string()
    };
    let content = format!(
        "@\n\
         @ DO NOT MODIFY THIS FILE! It is auto-generated from data/maps/{name}/map.json\n\
         @\n\n\
         {name}:\n\
         \t.4byte {name}_Layout\n\
         \t.4byte {name}_MapEvents\n\
         \t.4byte {name}_MapScripts\n\
         \t.4byte {conn_ref}\n\
         \t.2byte {music}\n\
         \t.2byte LAYOUT_{screaming}\n\
         \t.byte {rmapsec}\n\
         \t.byte FALSE\n\
         \t.byte {weather}\n\
         \t.byte {mtype}\n\
         \tmap_header_flags allow_cycling={cycling}, allow_escaping={escaping}, allow_running={running}, show_map_name={showname}\n\
         \t.byte 0\n\
         \t.byte MAP_BATTLE_SCENE_NORMAL\n",
        name = map_name,
        screaming = screaming,
        conn_ref = connections_ref,
        music = map_json["music"].as_str().unwrap_or("MUS_PALLET"),
        rmapsec = map_json["region_map_section"].as_str().unwrap_or("MAPSEC_NONE"),
        weather = map_json["weather"].as_str().unwrap_or("WEATHER_NONE"),
        mtype = map_json["map_type"].as_str().unwrap_or("MAP_TYPE_NONE"),
        cycling = bool_str("allow_cycling"),
        escaping = bool_str("allow_escaping"),
        running = bool_str("allow_running"),
        showname = bool_str("show_map_name"),
    );
    std::fs::write(map_dir.join("header.inc"), content.as_bytes())
        .map_err(|e| format!("write header.inc for {}: {}", map_name, e))
}

#[tauri::command]
pub fn delete_map(
    project_path: String,
    map_name: String,
) -> Result<DeleteMapResult, String> {
    let maps_dir = Path::new(&project_path).join("data/maps");
    let map_dir = maps_dir.join(&map_name);

    if !map_dir.exists() {
        return Err(format!("Map '{}' does not exist.", map_name));
    }

    // ── Read this map's map.json to get layout id and map constant ──────────
    let map_json_path = map_dir.join("map.json");
    let map_json_text = std::fs::read_to_string(&map_json_path)
        .map_err(|e| format!("read map.json: {}", e))?;
    let map_json: serde_json::Value = serde_json::from_str(&map_json_text)
        .map_err(|e| format!("parse map.json: {}", e))?;
    let map_id = map_json["id"].as_str().unwrap_or("").to_string();
    let layout_id = map_json["layout"].as_str().unwrap_or("").to_string();

    // ── Scan all other map.json files for connections pointing here ──────────
    let mut connections_cleaned: Vec<String> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&maps_dir) {
        for entry in entries.flatten() {
            let other_name = entry.file_name().to_string_lossy().to_string();
            if other_name == map_name {
                continue; // skip ourselves
            }
            let other_map_json_path = entry.path().join("map.json");
            if !other_map_json_path.exists() {
                continue;
            }
            let Ok(text) = std::fs::read_to_string(&other_map_json_path) else {
                continue;
            };
            let Ok(mut other_json) = serde_json::from_str::<serde_json::Value>(&text) else {
                continue;
            };
            let conns = other_json["connections"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let had_ref = conns.iter().any(|c| c["map"].as_str() == Some(&map_id));
            if !had_ref {
                continue;
            }
            // Remove connections pointing to the deleted map
            let new_conns: Vec<serde_json::Value> = conns
                .into_iter()
                .filter(|c| c["map"].as_str() != Some(&map_id))
                .collect();
            other_json["connections"] = serde_json::json!(new_conns);
            // Write updated map.json atomically
            let tmp = other_map_json_path.with_extension("json.tmp");
            std::fs::write(
                &tmp,
                serde_json::to_string_pretty(&other_json).unwrap(),
            )
            .map_err(|e| format!("write {}/map.json.tmp: {}", other_name, e))?;
            std::fs::rename(&tmp, &other_map_json_path)
                .map_err(|e| format!("rename {}/map.json: {}", other_name, e))?;
            // Regenerate connections.inc and header.inc for this map
            write_connections_inc(&entry.path(), &other_name, &new_conns)?;
            write_header_inc(
                &entry.path(),
                &other_name,
                &other_json,
                !new_conns.is_empty(),
            )?;
            connections_cleaned.push(other_name);
        }
    }

    // ── Remove layout from layouts.json ────────────────────────────────────
    let layouts_path = Path::new(&project_path).join("data/layouts/layouts.json");
    if layouts_path.exists() {
        let layouts_text = std::fs::read_to_string(&layouts_path)
            .map_err(|e| format!("read layouts.json: {}", e))?;
        let mut layouts_val: serde_json::Value = serde_json::from_str(&layouts_text)
            .map_err(|e| format!("parse layouts.json: {}", e))?;

        // Check if any other map uses this layout before deciding to delete the dir
        let layout_dir_name = map_name.clone();
        let layout_dir = Path::new(&project_path)
            .join("data/layouts")
            .join(&layout_dir_name);

        // Count how many maps reference this layout (should only be 1 for PoryForge-created maps)
        let mut other_uses = 0usize;
        if let Ok(entries) = std::fs::read_dir(&maps_dir) {
            for entry in entries.flatten() {
                let other_name = entry.file_name().to_string_lossy().to_string();
                if other_name == map_name {
                    continue;
                }
                let p = entry.path().join("map.json");
                if let Ok(t) = std::fs::read_to_string(&p) {
                    if let Ok(j) = serde_json::from_str::<serde_json::Value>(&t) {
                        if j["layout"].as_str() == Some(&layout_id) {
                            other_uses += 1;
                        }
                    }
                }
            }
        }

        if let Some(arr) = layouts_val["layouts"].as_array_mut() {
            arr.retain(|l| l["id"].as_str() != Some(&layout_id));
        }
        let tmp = layouts_path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string_pretty(&layouts_val).unwrap())
            .map_err(|e| format!("write layouts.json.tmp: {}", e))?;
        std::fs::rename(&tmp, &layouts_path)
            .map_err(|e| format!("rename layouts.json: {}", e))?;

        // Delete layout directory only if not shared with another map
        if other_uses == 0 && layout_dir.exists() {
            std::fs::remove_dir_all(&layout_dir)
                .map_err(|e| format!("remove layout dir: {}", e))?;
        }
    }

    // ── Remove map from map_groups.json ─────────────────────────────────────
    let groups_path = maps_dir.join("map_groups.json");
    let groups_text = std::fs::read_to_string(&groups_path)
        .map_err(|e| format!("read map_groups.json: {}", e))?;
    let mut groups_val: serde_json::Value = serde_json::from_str(&groups_text)
        .map_err(|e| format!("parse map_groups.json: {}", e))?;

    // Remove from every group array that contains this map name
    if let Some(obj) = groups_val.as_object_mut() {
        for (_key, val) in obj.iter_mut() {
            if let Some(arr) = val.as_array_mut() {
                arr.retain(|v| v.as_str() != Some(&map_name));
            }
        }
    }
    let gtmp = groups_path.with_extension("json.tmp");
    std::fs::write(&gtmp, serde_json::to_string_pretty(&groups_val).unwrap())
        .map_err(|e| format!("write map_groups.json.tmp: {}", e))?;
    std::fs::rename(&gtmp, &groups_path)
        .map_err(|e| format!("rename map_groups.json: {}", e))?;

    // ── Remove scripts.inc include from event_scripts.s ─────────────────────
    let event_scripts_path =
        Path::new(&project_path).join("data/event_scripts.s");
    if event_scripts_path.exists() {
        let es_text = std::fs::read_to_string(&event_scripts_path)
            .map_err(|e| format!("read event_scripts.s: {}", e))?;
        let target = format!(".include \"data/maps/{}/scripts.inc\"", map_name);
        if es_text.contains(&target) {
            // Remove the line (and its newline)
            let updated: String = es_text
                .lines()
                .filter(|l| !l.contains(&target))
                .collect::<Vec<_>>()
                .join("\n");
            // Preserve trailing newline if original had one
            let updated = if es_text.ends_with('\n') {
                format!("{}\n", updated)
            } else {
                updated
            };
            let es_tmp = event_scripts_path.with_extension("s.tmp");
            std::fs::write(&es_tmp, updated.as_bytes())
                .map_err(|e| format!("write event_scripts.s.tmp: {}", e))?;
            std::fs::rename(&es_tmp, &event_scripts_path)
                .map_err(|e| format!("rename event_scripts.s: {}", e))?;
        }
    }

    // ── Delete map directory last (point of no return) ──────────────────────
    std::fs::remove_dir_all(&map_dir)
        .map_err(|e| format!("remove map dir: {}", e))?;

    Ok(DeleteMapResult {
        deleted: map_name,
        connections_cleaned,
    })
}

// ---------------------------------------------------------------------------
// get_region_map_data
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
pub struct RegionMapEdge {
    pub direction: String,
    pub to_map_id: String,
    pub offset: i32,
}

#[derive(Serialize, Clone)]
pub struct RegionMapNode {
    pub name: String,
    pub map_id: String,
    pub map_type: String,
    pub section: String,
    pub width: u32,
    pub height: u32,
    pub connections: Vec<RegionMapEdge>,
}

/// Return all overworld maps that have at least one directional connection
/// (up / down / left / right), with their tile dimensions and edge list.
#[tauri::command]
pub fn get_region_map_data(
    project_path: String,
) -> Result<Vec<RegionMapNode>, String> {
    let maps_dir = Path::new(&project_path).join("data/maps");
    let layouts_path = Path::new(&project_path).join("data/layouts/layouts.json");

    // ── Build layout_id → (width, height) lookup ───────────────────────────
    let mut layout_dims: std::collections::HashMap<String, (u32, u32)> =
        std::collections::HashMap::new();
    if layouts_path.exists() {
        let text = std::fs::read_to_string(&layouts_path)
            .map_err(|e| format!("read layouts.json: {}", e))?;
        let val: serde_json::Value = serde_json::from_str(&text)
            .map_err(|e| format!("parse layouts.json: {}", e))?;
        if let Some(arr) = val["layouts"].as_array() {
            for l in arr {
                if let (Some(id), Some(w), Some(h)) = (
                    l["id"].as_str(),
                    l["width"].as_u64(),
                    l["height"].as_u64(),
                ) {
                    layout_dims.insert(id.to_string(), (w as u32, h as u32));
                }
            }
        }
    }

    // ── Scan all map.json files ─────────────────────────────────────────────
    let mut nodes: Vec<RegionMapNode> = Vec::new();

    let entries = std::fs::read_dir(&maps_dir)
        .map_err(|e| format!("read maps dir: {}", e))?;

    for entry in entries.flatten() {
        let map_json_path = entry.path().join("map.json");
        if !map_json_path.exists() {
            continue;
        }
        let text = match std::fs::read_to_string(&map_json_path) {
            Ok(t) => t,
            Err(_) => continue,
        };
        let j: serde_json::Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(_) => continue,
        };

        // Only include maps with at least one directional connection
        let conns_raw = j["connections"].as_array().cloned().unwrap_or_default();
        let edges: Vec<RegionMapEdge> = conns_raw
            .iter()
            .filter_map(|c| {
                let dir = c["direction"].as_str()?;
                if !matches!(dir, "up" | "down" | "left" | "right") {
                    return None;
                }
                Some(RegionMapEdge {
                    direction: dir.to_string(),
                    to_map_id: c["map"].as_str()?.to_string(),
                    offset: c["offset"].as_i64().unwrap_or(0) as i32,
                })
            })
            .collect();

        if edges.is_empty() {
            continue;
        }

        let map_name = entry.file_name().to_string_lossy().to_string();
        let map_id = j["id"].as_str().unwrap_or("").to_string();
        let layout_id = j["layout"].as_str().unwrap_or("");
        let (width, height) = layout_dims.get(layout_id).copied().unwrap_or((20, 20));
        let map_type = j["map_type"].as_str().unwrap_or("MAP_TYPE_NONE").to_string();
        let section = j["region_map_section"]
            .as_str()
            .unwrap_or("MAPSEC_NONE")
            .to_string();

        nodes.push(RegionMapNode {
            name: map_name,
            map_id,
            map_type,
            section,
            width,
            height,
            connections: edges,
        });
    }

    Ok(nodes)
}

// ---------------------------------------------------------------------------
// get_map_thumbnail
// ---------------------------------------------------------------------------

/// Render a map's blockdata as a PNG using its actual tileset textures.
/// Returns a base64-encoded PNG. CPU-intensive — runs on a blocking thread.
/// `max_dim` caps the output size (longest side in pixels) to keep transfers
/// reasonable for large maps (e.g. Safari Zone).
#[tauri::command]
pub async fn get_map_thumbnail(
    project_path: String,
    map_name: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        // ── Read map.json ─────────────────────────────────────────────────
        let map_json_path = Path::new(&project_path)
            .join("data/maps")
            .join(&map_name)
            .join("map.json");
        let map_text = std::fs::read_to_string(&map_json_path)
            .map_err(|e| format!("read map.json: {}", e))?;
        let map_json: serde_json::Value = serde_json::from_str(&map_text)
            .map_err(|e| format!("parse map.json: {}", e))?;
        let layout_id = map_json["layout"].as_str().unwrap_or("").to_string();

        // ── Resolve layout ────────────────────────────────────────────────
        let layouts_path = Path::new(&project_path).join("data/layouts/layouts.json");
        let layouts_text = std::fs::read_to_string(&layouts_path)
            .map_err(|e| format!("read layouts.json: {}", e))?;
        let layouts_val: serde_json::Value = serde_json::from_str(&layouts_text)
            .map_err(|e| format!("parse layouts.json: {}", e))?;

        let layout = layouts_val["layouts"]
            .as_array()
            .and_then(|arr| arr.iter().find(|e| e["id"].as_str() == Some(&layout_id)))
            .ok_or_else(|| format!("layout {} not found", layout_id))?;

        let width  = layout["width"].as_u64().unwrap_or(1) as u32;
        let height = layout["height"].as_u64().unwrap_or(1) as u32;
        let primary   = layout["primary_tileset"].as_str().unwrap_or("").to_string();
        let secondary = layout["secondary_tileset"].as_str().unwrap_or("").to_string();
        let blockdata = layout["blockdata_filepath"].as_str().unwrap_or("");

        // ── Read blockdata ────────────────────────────────────────────────
        let grid = read_u16_bin(&Path::new(&project_path).join(blockdata))?;

        // ── Build atlas ───────────────────────────────────────────────────
        let atlas = build_atlas_rgba(&project_path, &primary, &secondary)?;

        // ── Render map PNG (cap at 1024px in longest direction) ───────────
        let png_bytes = render_map_png(&atlas, &grid, width, height, 1024)?;

        Ok(BASE64.encode(&png_bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}
