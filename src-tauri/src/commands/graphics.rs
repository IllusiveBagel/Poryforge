use std::fs;
use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};
use base64::{Engine, engine::general_purpose::STANDARD as B64};

// ─── Types ───────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone)]
pub struct SpriteEntry {
    pub name: String,
    pub category: String,
    /// Path relative to project root (always uses `/`)
    pub rel_path: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct PaletteColor {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct TrainerSpriteEntry {
    /// Display name derived from filename, e.g. "Leader Brock"
    pub name: String,
    /// e.g. "graphics/trainers/front_pics/leader_brock_front_pic.png"
    pub front_path: String,
    /// e.g. "graphics/trainers/back_pics/leader_brock_back_pic.png" (may not exist)
    pub back_path: Option<String>,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

fn pics_root(project_path: &str) -> PathBuf {
    Path::new(project_path)
        .join("graphics")
        .join("object_events")
        .join("pics")
}

fn palettes_root(project_path: &str) -> PathBuf {
    Path::new(project_path)
        .join("graphics")
        .join("object_events")
        .join("palettes")
}

/// Read PNG dimensions using the `png` crate (header-only decode).
fn png_dimensions(path: &Path) -> Option<(u32, u32)> {
    let data = fs::read(path).ok()?;
    let decoder = png::Decoder::new(data.as_slice());
    let reader = decoder.read_info().ok()?;
    let info = reader.info();
    Some((info.width, info.height))
}

/// Collect SpriteEntry values by scanning one category subdirectory.
fn scan_category(pics: &Path, category: &str) -> Vec<SpriteEntry> {
    let cat_dir = pics.join(category);
    let mut entries = Vec::new();

    let rd = match fs::read_dir(&cat_dir) {
        Ok(r) => r,
        Err(_) => return entries,
    };

    for entry in rd.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("png") {
            continue;
        }
        let stem = match path.file_stem().and_then(|s| s.to_str()) {
            Some(s) => s.to_string(),
            None => continue,
        };
        let (w, h) = png_dimensions(&path).unwrap_or((16, 32));
        let rel = format!(
            "graphics/object_events/pics/{}/{}.png",
            category, stem
        );
        entries.push(SpriteEntry {
            name: stem,
            category: category.to_string(),
            rel_path: rel,
            width: w,
            height: h,
        });
    }

    entries.sort_by(|a, b| a.name.cmp(&b.name));
    entries
}

/// Parse a JASC-PAL text file into a vec of PaletteColor (any count).
fn parse_jasc_pal(data: &str) -> Vec<PaletteColor> {
    let mut colors = Vec::new();
    let lines: Vec<&str> = data.lines().collect();
    // Header: "JASC-PAL", "0100", "<count>"
    let start = 3.min(lines.len());
    for line in &lines[start..] {
        let parts: Vec<&str> = line.trim().split_whitespace().collect();
        if parts.len() == 3 {
            if let (Ok(r), Ok(g), Ok(b)) = (
                parts[0].parse::<u8>(),
                parts[1].parse::<u8>(),
                parts[2].parse::<u8>(),
            ) {
                colors.push(PaletteColor { r, g, b });
            }
        }
    }
    colors
}

/// Parse a raw .gbapal binary file (n × u16 LE, GBA BGR555) into PaletteColor.
fn parse_gbapal(data: &[u8]) -> Vec<PaletteColor> {
    let mut colors = Vec::new();
    let count = data.len() / 2;
    for i in 0..count {
        let val = u16::from_le_bytes([data[i * 2], data[i * 2 + 1]]);
        let r = ((val & 0x1F) << 3) as u8;
        let g = (((val >> 5) & 0x1F) << 3) as u8;
        let b = (((val >> 10) & 0x1F) << 3) as u8;
        colors.push(PaletteColor { r, g, b });
    }
    colors
}

/// Write a JASC-PAL file.
fn render_jasc_pal(colors: &[PaletteColor]) -> String {
    let mut out = String::from("JASC-PAL\r\n0100\r\n16\r\n");
    for c in colors.iter().take(16) {
        out.push_str(&format!("{} {} {}\r\n", c.r, c.g, c.b));
    }
    out
}

// ─── Commands ─────────────────────────────────────────────────────────────────

/// List all overworld sprites organized by category subfolder.
#[tauri::command]
pub fn list_sprites(project_path: String) -> Result<Vec<SpriteEntry>, String> {
    let pics = pics_root(&project_path);
    let mut all = Vec::new();

    for category in &["people", "misc", "pokemon"] {
        all.extend(scan_category(&pics, category));
    }

    Ok(all)
}

/// Return a Base64-encoded PNG for a sprite given its relative path.
#[tauri::command]
pub fn read_sprite_png(project_path: String, rel_path: String) -> Result<String, String> {
    let full = Path::new(&project_path).join(&rel_path);
    let bytes = fs::read(&full)
        .map_err(|e| format!("Failed to read sprite: {}", e))?;
    Ok(B64.encode(&bytes))
}

/// List all trainer front-pic PNGs under `graphics/trainers/front_pics/`.
/// Pairs each with its back-pic counterpart if it exists.
#[tauri::command]
pub fn list_trainer_sprites(project_path: String) -> Vec<TrainerSpriteEntry> {
    let front_dir = Path::new(&project_path).join("graphics/trainers/front_pics");
    let back_dir  = Path::new(&project_path).join("graphics/trainers/back_pics");

    let Ok(entries) = fs::read_dir(&front_dir) else { return vec![]; };

    let mut result: Vec<TrainerSpriteEntry> = entries
        .filter_map(|e| e.ok())
        .filter(|e| {
            e.path().extension().map(|x| x == "png").unwrap_or(false)
        })
        .map(|e| {
            let file_stem = e.path()
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();

            // "leader_brock_front_pic" → "Leader Brock"
            let display_name = file_stem
                .trim_end_matches("_front_pic")
                .split('_')
                .map(|w| {
                    let mut c = w.chars();
                    match c.next() {
                        None => String::new(),
                        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ");

            let front_path = format!("graphics/trainers/front_pics/{}.png", file_stem);

            // Derive back-pic stem: "leader_brock_front_pic" → "leader_brock_back_pic"
            let back_stem = file_stem.replace("_front_pic", "_back_pic");
            let back_candidate = back_dir.join(format!("{}.png", back_stem));
            let back_path = if back_candidate.exists() {
                Some(format!("graphics/trainers/back_pics/{}.png", back_stem))
            } else {
                None
            };

            TrainerSpriteEntry { name: display_name, front_path, back_path }
        })
        .collect();

    result.sort_by(|a, b| a.name.cmp(&b.name));
    result
}

/// List the names (without extension) of all .pal palette files.
#[tauri::command]
pub fn list_palettes(project_path: String) -> Result<Vec<String>, String> {
    let pal_dir = palettes_root(&project_path);
    let mut names = Vec::new();

    let rd = fs::read_dir(&pal_dir)
        .map_err(|e| format!("Failed to read palettes dir: {}", e))?;

    for entry in rd.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("pal") {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                names.push(stem.to_string());
            }
        }
    }

    names.sort();
    Ok(names)
}

/// Read a named palette (looks for `{name}.pal` then `{name}.gbapal`).
#[tauri::command]
pub fn read_palette(project_path: String, pal_name: String) -> Result<Vec<PaletteColor>, String> {
    let pal_dir = palettes_root(&project_path);

    // Try JASC .pal first
    let pal_path = pal_dir.join(format!("{}.pal", pal_name));
    if pal_path.exists() {
        let text = fs::read_to_string(&pal_path)
            .map_err(|e| format!("Failed to read .pal: {}", e))?;
        return Ok(parse_jasc_pal(&text));
    }

    // Fall back to binary .gbapal
    let gbapal_path = pal_dir.join(format!("{}.gbapal", pal_name));
    if gbapal_path.exists() {
        let data = fs::read(&gbapal_path)
            .map_err(|e| format!("Failed to read .gbapal: {}", e))?;
        return Ok(parse_gbapal(&data));
    }

    Err(format!("Palette '{}' not found", pal_name))
}

/// Write a palette back to `{name}.pal` (JASC format).
#[tauri::command]
pub fn write_palette(
    project_path: String,
    pal_name: String,
    colors: Vec<PaletteColor>,
) -> Result<(), String> {
    let pal_path = palettes_root(&project_path).join(format!("{}.pal", pal_name));
    let text = render_jasc_pal(&colors);
    fs::write(&pal_path, text)
        .map_err(|e| format!("Failed to write palette: {}", e))
}

/// Import a PNG file as a new overworld sprite.
///
/// Quantises to ≤ 16 colours, writes `{category}/{name}.4bpp` and `{category}/{name}.png`,
/// and optionally a matching JASC `.pal` file.
/// The source PNG must have ≤ 16 unique colours; colour index 0 is treated as transparent.
#[tauri::command]
pub fn import_png_sprite(
    project_path: String,
    source_png_b64: String,
    category: String,
    sprite_name: String,
) -> Result<Vec<PaletteColor>, String> {
    // Validate category
    if !["people", "misc", "pokemon"].contains(&category.as_str()) {
        return Err(format!("Invalid category '{}'", category));
    }
    // Decode source PNG from b64
    let png_bytes = B64
        .decode(&source_png_b64)
        .map_err(|e| format!("Bad base64: {}", e))?;

    // Decode with png crate
    let decoder = png::Decoder::new(png_bytes.as_slice());
    let mut reader = decoder
        .read_info()
        .map_err(|e| format!("PNG decode error: {}", e))?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let frame_info = reader
        .next_frame(&mut buf)
        .map_err(|e| format!("PNG frame error: {}", e))?;
    let info = reader.info();
    let width = info.width as usize;
    let height = info.height as usize;
    let color_type = frame_info.color_type;
    let bit_depth = frame_info.bit_depth;

    // Convert to RGBA pixels
    let raw = &buf[..frame_info.buffer_size()];
    let rgba = pixels_to_rgba(raw, width, height, color_type, bit_depth, info)?;

    // Collect unique colors for palette (max 16)
    // Color index 0 = transparent (first fully-transparent color or (0,0,0,0))
    let palette = build_palette(&rgba, width, height)?;

    // Map pixels to palette indices and pack into 4bpp
    let bpp_data = encode_4bpp(&rgba, width, height, &palette)?;

    // Write output files
    let pics_cat = pics_root(&project_path).join(&category);
    fs::create_dir_all(&pics_cat)
        .map_err(|e| format!("mkdir error: {}", e))?;

    let bpp_path = pics_cat.join(format!("{}.4bpp", sprite_name));
    fs::write(&bpp_path, &bpp_data)
        .map_err(|e| format!("Write .4bpp error: {}", e))?;

    // Write PNG copy
    let png_out_path = pics_cat.join(format!("{}.png", sprite_name));
    fs::write(&png_out_path, &png_bytes)
        .map_err(|e| format!("Write .png error: {}", e))?;

    // Write JASC pal
    let pal_colors: Vec<PaletteColor> = palette
        .iter()
        .map(|&(r, g, b, _)| PaletteColor { r, g, b })
        .collect();
    let pal_path = palettes_root(&project_path).join(format!("{}.pal", sprite_name));
    let _ = fs::write(&pal_path, render_jasc_pal(&pal_colors)); // best-effort

    Ok(pal_colors)
}

// ─── PNG Import Helpers ───────────────────────────────────────────────────────

type Rgba = (u8, u8, u8, u8);

/// Convert raw PNG byte buffer to a flat Vec of RGBA tuples.
fn pixels_to_rgba(
    raw: &[u8],
    width: usize,
    height: usize,
    color_type: png::ColorType,
    bit_depth: png::BitDepth,
    info: &png::Info,
) -> Result<Vec<Rgba>, String> {
    let n = width * height;
    let mut out = Vec::with_capacity(n);

    match (color_type, bit_depth) {
        (png::ColorType::Rgba, png::BitDepth::Eight) => {
            for i in 0..n {
                out.push((raw[i*4], raw[i*4+1], raw[i*4+2], raw[i*4+3]));
            }
        }
        (png::ColorType::Rgb, png::BitDepth::Eight) => {
            for i in 0..n {
                out.push((raw[i*3], raw[i*3+1], raw[i*3+2], 255));
            }
        }
        (png::ColorType::Indexed, png::BitDepth::Eight) => {
            let plte = info.palette.as_deref()
                .ok_or("Indexed PNG has no PLTE")?;
            let trns = info.trns.as_deref().unwrap_or(&[]);
            for i in 0..n {
                let idx = raw[i] as usize;
                let r = plte.get(idx*3).copied().unwrap_or(0);
                let g = plte.get(idx*3+1).copied().unwrap_or(0);
                let b = plte.get(idx*3+2).copied().unwrap_or(0);
                let a = trns.get(idx).copied().unwrap_or(255);
                out.push((r, g, b, a));
            }
        }
        (png::ColorType::Indexed, png::BitDepth::Four) => {
            let plte = info.palette.as_deref()
                .ok_or("Indexed PNG has no PLTE")?;
            let trns = info.trns.as_deref().unwrap_or(&[]);
            for i in 0..n {
                let byte = raw[i / 2];
                let nibble = if i % 2 == 0 { (byte >> 4) & 0xF } else { byte & 0xF };
                let idx = nibble as usize;
                let r = plte.get(idx*3).copied().unwrap_or(0);
                let g = plte.get(idx*3+1).copied().unwrap_or(0);
                let b = plte.get(idx*3+2).copied().unwrap_or(0);
                let a = trns.get(idx).copied().unwrap_or(255);
                out.push((r, g, b, a));
            }
        }
        (png::ColorType::Grayscale, png::BitDepth::Eight) => {
            for i in 0..n {
                let v = raw[i];
                out.push((v, v, v, 255));
            }
        }
        _ => return Err(format!("Unsupported PNG format: {:?} {:?}", color_type, bit_depth)),
    }

    Ok(out)
}

/// Build a palette from pixel data (up to 256 unique colors).
/// Index 0 is reserved for full transparency.
fn build_palette(pixels: &[Rgba], width: usize, height: usize) -> Result<Vec<Rgba>, String> {
    let n = width * height;
    let mut seen: Vec<Rgba> = Vec::new();

    // Slot 0 for transparent
    seen.push((0, 0, 0, 0));

    for i in 0..n {
        let px = pixels[i];
        // Treat alpha < 128 as transparent
        let key = if px.3 < 128 {
            (0, 0, 0, 0)
        } else {
            (px.0, px.1, px.2, 255)
        };
        if !seen.contains(&key) {
            seen.push(key);
        }
        if seen.len() > 256 {
            return Err(
                "Image has more than 256 unique colors. Please reduce the color count before importing.".to_string()
            );
        }
    }

    Ok(seen)
}

/// Build a mapping from LOCAL tile index → palette bank number by reading
/// a tileset's `metatiles.bin` (8 × u16 per metatile, palette bank in bits 12-15).
/// Counts how often each bank is used for each tile and picks the most common one.
///
/// `is_secondary`: when true, global tile indices >= 640 are local to this
/// tileset, so we subtract 640 when building the map.
fn build_tile_bank_map(tileset_dir: &Path, is_secondary: bool) -> std::collections::HashMap<u32, u8> {
    const PRIMARY_TILE_COUNT: u32 = 640;
    // Per-tile bank frequency counters: tile_idx → [count_for_bank_0, ..., count_for_bank_15]
    let mut counts: std::collections::HashMap<u32, [u32; 16]> = std::collections::HashMap::new();
    let Ok(bytes) = fs::read(tileset_dir.join("metatiles.bin")) else {
        return std::collections::HashMap::new();
    };
    for chunk in bytes.chunks_exact(16) {
        for i in (0..16usize).step_by(2) {
            let val = u16::from_le_bytes([chunk[i], chunk[i + 1]]);
            let global_tile = (val & 0x3FF) as u32;
            let bank = ((val >> 12) & 0xF) as usize;
            let local_tile = if is_secondary {
                if global_tile < PRIMARY_TILE_COUNT { continue; }
                global_tile - PRIMARY_TILE_COUNT
            } else {
                if global_tile >= PRIMARY_TILE_COUNT { continue; }
                global_tile
            };
            counts.entry(local_tile).or_insert([0u32; 16])[bank] += 1;
        }
    }
    // Pick the most-used bank for each tile
    counts.into_iter().map(|(tile, bank_counts)| {
        let best = bank_counts.iter().enumerate()
            .max_by_key(|&(_, &c)| c)
            .map(|(b, _)| b as u8)
            .unwrap_or(0);
        (tile, best)
    }).collect()
}


fn encode_4bpp(
    pixels: &[Rgba],
    width: usize,
    height: usize,
    palette: &[Rgba],
) -> Result<Vec<u8>, String> {
    let n = width * height;
    let mut bpp = Vec::with_capacity(n / 2);

    let index_of = |px: Rgba| -> u8 {
        let key = if px.3 < 128 {
            (0u8, 0u8, 0u8, 0u8)
        } else {
            (px.0, px.1, px.2, 255)
        };
        palette
            .iter()
            .position(|&c| c == key)
            .unwrap_or(0) as u8
    };

    let mut i = 0;
    while i + 1 <= n {
        let lo = index_of(pixels[i]) & 0xF;
        let hi = if i + 1 < n { index_of(pixels[i + 1]) & 0xF } else { 0 };
        bpp.push(lo | (hi << 4));
        i += 2;
    }

    Ok(bpp)
}

// ─── Pixel Editor Commands ────────────────────────────────────────────────────

#[derive(Serialize, Deserialize)]
pub struct IndexedImage {
    pub width: u32,
    pub height: u32,
    /// One palette index per pixel, row-major.
    pub indices: Vec<u8>,
    /// Palette slots as [r, g, b]. Up to 256 entries.
    pub palette: Vec<[u8; 3]>,
}

/// Load any PNG as an indexed-color image (palette index per pixel).
///
/// If a JASC `.pal` file exists adjacent to the PNG (same stem), that palette
/// is used directly; otherwise the palette is extracted from the image's unique
/// colors (up to 16). Index 0 is always transparent / the first color slot.
#[tauri::command]
pub fn read_png_indexed(
    project_path: String,
    rel_path: String,
) -> Result<IndexedImage, String> {
    let full = Path::new(&project_path).join(&rel_path);
    let png_bytes = fs::read(&full)
        .map_err(|e| format!("read png: {}", e))?;

    // Decode PNG
    let decoder = png::Decoder::new(png_bytes.as_slice());
    let mut reader = decoder.read_info()
        .map_err(|e| format!("png decode: {}", e))?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let frame_info = reader.next_frame(&mut buf)
        .map_err(|e| format!("png frame: {}", e))?;
    let info = reader.info().clone();
    let width = info.width as usize;
    let height = info.height as usize;
    let raw = &buf[..frame_info.buffer_size()];
    let n = width * height;

    // ── Fast path for indexed PNGs ────────────────────────────────────────────
    // Preserve the original palette indices from the PNG and load real palette
    // colors from external files (palettes/ directory, adjacent .pal, or PLTE).
    if frame_info.color_type == png::ColorType::Indexed {
        // Extract raw indices without expanding through PLTE
        let indices: Vec<u8> = match frame_info.bit_depth {
            png::BitDepth::Eight => raw[..n].to_vec(),
            png::BitDepth::Four => {
                let mut idxs = Vec::with_capacity(n);
                for i in 0..n {
                    let byte = raw[i / 2];
                    // PNG 4bpp: high nibble = first pixel in pair
                    let nibble = if i % 2 == 0 { (byte >> 4) & 0xF } else { byte & 0xF };
                    idxs.push(nibble);
                }
                idxs
            }
            _ => return Err(format!("Unsupported indexed bit depth: {:?}", frame_info.bit_depth)),
        };

        // Palette priority: palettes/ dir > adjacent .pal > PLTE from PNG
        let palettes_dir = full.parent().unwrap_or(Path::new("")).join("palettes");
        let palette: Vec<[u8; 3]> = if palettes_dir.exists() {
            // Combine all bank files palettes/00.pal, 01.pal, ...
            let mut combined: Vec<[u8; 3]> = Vec::new();
            for i in 0u8..=15 {
                let pal_path = palettes_dir.join(format!("{:02}.pal", i));
                match fs::read_to_string(&pal_path) {
                    Ok(text) => {
                        for c in parse_jasc_pal(&text) {
                            combined.push([c.r, c.g, c.b]);
                        }
                    }
                    Err(_) => break,
                }
            }
            combined
        } else {
            let pal_path = full.with_extension("pal");
            if pal_path.exists() {
                let text = fs::read_to_string(&pal_path)
                    .map_err(|e| format!("read .pal: {}", e))?;
                parse_jasc_pal(&text).iter().map(|c| [c.r, c.g, c.b]).collect()
            } else {
                // Fall back to PLTE embedded in the PNG
                let plte = info.palette.as_deref().ok_or("Indexed PNG has no PLTE")?;
                plte.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect()
            }
        };

        // For 4bpp tilesets that have a palettes/ dir: apply per-tile palette
        // bank assignments from metatiles.bin so that pixel values become
        // absolute indices (bank * 16 + within_bank) into the combined palette.
        let indices = if frame_info.bit_depth == png::BitDepth::Four && palettes_dir.exists() {
            let tileset_dir = full.parent().unwrap_or(Path::new(""));
            let is_secondary = rel_path.contains("/secondary/");
            let bank_map = build_tile_bank_map(tileset_dir, is_secondary);
            let tiles_per_row = (width / 8) as u32;
            // Only use banks that are actually loaded; secondary palette banks
            // (typically 7-15) aren't present in the primary palettes/ dir and
            // would produce out-of-bounds or misleading colors.
            let num_banks = ((palette.len() / 16) as u8).max(1);
            indices.iter().enumerate().map(|(i, &nibble)| {
                let px = (i % width) as u32;
                let py = (i / width) as u32;
                let tile_idx = (py / 8) * tiles_per_row + (px / 8);
                let bank = bank_map.get(&tile_idx).copied().unwrap_or(0);
                // If this tile uses a secondary palette bank we don't have,
                // fall back to bank 0 rather than referencing missing entries.
                let safe_bank = if bank < num_banks { bank } else { 0 };
                safe_bank * 16 + nibble
            }).collect()
        } else {
            indices
        };

        return Ok(IndexedImage {
            width: width as u32,
            height: height as u32,
            indices,
            palette,
        });
    }

    // ── Slow path for RGBA / RGB / Grayscale PNGs ─────────────────────────────
    let rgba = pixels_to_rgba(raw, width, height, frame_info.color_type, frame_info.bit_depth, &info)?;

    // Try to load adjacent .pal file (same directory, same stem)
    let pal_path = full.with_extension("pal");
    let supplied_palette: Option<Vec<Rgba>> = if pal_path.exists() {
        let text = fs::read_to_string(&pal_path).ok();
        text.map(|t| {
            parse_jasc_pal(&t)
                .iter()
                .map(|c| (c.r, c.g, c.b, 255u8))
                .collect()
        })
    } else {
        None
    };

    let palette_rgba = match supplied_palette {
        Some(p) => p,
        None => build_palette(&rgba, width, height)?,
    };

    // Map each RGBA pixel to a palette index
    let indices: Vec<u8> = rgba.iter().map(|&px| {
        let key = if px.3 < 128 { (0, 0, 0, 0) } else { (px.0, px.1, px.2, 255) };
        palette_rgba.iter().position(|&c| c == key).unwrap_or(0) as u8
    }).collect();

    let palette: Vec<[u8; 3]> = palette_rgba.iter()
        .map(|&(r, g, b, _)| [r, g, b])
        .collect();

    Ok(IndexedImage {
        width: width as u32,
        height: height as u32,
        indices,
        palette,
    })
}

/// Write an indexed-color image back to a PNG (and .4bpp + .pal for overworld sprites).
///
/// `rel_path` determines what extra files are written:
/// - Under `graphics/object_events/pics/` → also writes `.4bpp` and `.pal`
/// - All other paths → only the PNG is updated
#[tauri::command]
pub fn write_png_indexed(
    project_path: String,
    rel_path: String,
    indices: Vec<u8>,
    palette: Vec<[u8; 3]>,
    width: u32,
    height: u32,
) -> Result<(), String> {
    let n = (width * height) as usize;
    if indices.len() != n {
        return Err(format!("indices length {} != {}×{}={}", indices.len(), width, height, n));
    }
    if palette.is_empty() {
        return Err("palette cannot be empty".to_string());
    }

    // Reconstruct RGBA pixels from indices + palette
    let max_idx = (palette.len() - 1) as u8;
    let rgba: Vec<Rgba> = indices.iter().map(|&idx| {
        let [r, g, b] = palette[idx.min(max_idx) as usize];
        let a = if idx == 0 { 0u8 } else { 255u8 };
        (r, g, b, a)
    }).collect();

    // Encode to PNG bytes
    let mut png_out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png_out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header()
            .map_err(|e| format!("png header: {}", e))?;
        let raw: Vec<u8> = rgba.iter().flat_map(|&(r, g, b, a)| [r, g, b, a]).collect();
        writer.write_image_data(&raw)
            .map_err(|e| format!("png data: {}", e))?;
    }

    // Write PNG
    let full = Path::new(&project_path).join(&rel_path);
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir: {}", e))?;
    }
    fs::write(&full, &png_out)
        .map_err(|e| format!("write png: {}", e))?;

    // For overworld sprites: also write .4bpp and .pal
    if rel_path.contains("graphics/object_events/pics/") {
        let pal_colors: Vec<PaletteColor> = palette.iter()
            .map(|&[r, g, b]| PaletteColor { r, g, b })
            .collect();
        let pal_rgba: Vec<Rgba> = pal_colors.iter()
            .enumerate()
            .map(|(i, c)| (c.r, c.g, c.b, if i == 0 { 0u8 } else { 255u8 }))
            .collect();
        let bpp = encode_4bpp(&rgba, width as usize, height as usize, &pal_rgba)?;
        let bpp_path = full.with_extension("4bpp");
        fs::write(&bpp_path, &bpp)
            .map_err(|e| format!("write .4bpp: {}", e))?;
        let pal_path = full.with_extension("pal");
        fs::write(&pal_path, render_jasc_pal(&pal_colors))
            .map_err(|e| format!("write .pal: {}", e))?;
    }

    Ok(())
}
