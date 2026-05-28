use std::fs;
use std::path::Path;
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use serde::{Deserialize, Serialize};

// ─── Types ───────────────────────────────────────────────────────────────────

/// RGB color used for palette editing.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PaletteColor {
    pub r: u8,
    pub g: u8,
    pub b: u8,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MenuStrings {
    // Main menu (title screen selection)
    pub new_game: String,
    pub continue_game: String,
    pub mystery_gift: String,
    // Continue screen labels
    pub player_label: String,
    pub time_label: String,
    pub pokedex_label: String,
    pub badges_label: String,
    // In-game start menu items
    pub menu_pokemon: String,
    pub menu_pokedex: String,
    pub menu_bag: String,
    pub menu_player: String,
    pub menu_save: String,
    pub menu_option: String,
    pub menu_exit: String,
    pub menu_retire: String,
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/// Extract the value from a line like: `const u8 gText_KEY[] = _("VALUE");`
fn read_string_value(content: &str, key: &str) -> String {
    let pattern = format!("const u8 {}[] = _(\"", key);
    if let Some(start) = content.find(&pattern) {
        let after_start = start + pattern.len();
        let after = &content[after_start..];
        if let Some(end) = after.find("\");") {
            return after[..end].to_string();
        }
    }
    String::new()
}

/// Replace the value in `const u8 gText_KEY[] = _("OLD");` with `new_value`.
fn write_string_value(content: &mut String, key: &str, new_value: &str) {
    let pattern = format!("const u8 {}[] = _(\"", key);
    if let Some(start) = content.find(&pattern) {
        let after_start = start + pattern.len();
        let after = &content[after_start..];
        if let Some(end) = after.find("\");") {
            let end_pos = after_start + end;
            content.replace_range(after_start..end_pos, new_value);
        }
    }
}

// ─── Commands ────────────────────────────────────────────────────────────────

/// Read all editable menu/UI strings from src/strings.c.
#[tauri::command]
pub fn read_menu_strings(project_path: String) -> Result<MenuStrings, String> {
    let path = Path::new(&project_path).join("src").join("strings.c");
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read strings.c: {}", e))?;

    Ok(MenuStrings {
        new_game:      read_string_value(&content, "gText_NewGame"),
        continue_game: read_string_value(&content, "gText_Continue"),
        mystery_gift:  read_string_value(&content, "gText_MysteryGift"),
        player_label:  read_string_value(&content, "gText_Player"),
        time_label:    read_string_value(&content, "gText_Time"),
        pokedex_label: read_string_value(&content, "gText_Pokedex"),
        badges_label:  read_string_value(&content, "gText_Badges"),
        menu_pokemon:  read_string_value(&content, "gText_MenuPokemon"),
        menu_pokedex:  read_string_value(&content, "gText_MenuPokedex"),
        menu_bag:      read_string_value(&content, "gText_MenuBag"),
        menu_player:   read_string_value(&content, "gText_MenuPlayer"),
        menu_save:     read_string_value(&content, "gText_MenuSave"),
        menu_option:   read_string_value(&content, "gText_MenuOption"),
        menu_exit:     read_string_value(&content, "gText_MenuExit"),
        menu_retire:   read_string_value(&content, "gText_MenuRetire"),
    })
}

/// Write updated menu/UI strings back to src/strings.c.
#[tauri::command]
pub fn write_menu_strings(project_path: String, data: MenuStrings) -> Result<(), String> {
    let path = Path::new(&project_path).join("src").join("strings.c");
    let mut content = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read strings.c: {}", e))?;

    write_string_value(&mut content, "gText_NewGame",     &data.new_game);
    write_string_value(&mut content, "gText_Continue",    &data.continue_game);
    write_string_value(&mut content, "gText_MysteryGift", &data.mystery_gift);
    write_string_value(&mut content, "gText_Player",      &data.player_label);
    write_string_value(&mut content, "gText_Time",        &data.time_label);
    write_string_value(&mut content, "gText_Pokedex",     &data.pokedex_label);
    write_string_value(&mut content, "gText_Badges",      &data.badges_label);
    write_string_value(&mut content, "gText_MenuPokemon", &data.menu_pokemon);
    write_string_value(&mut content, "gText_MenuPokedex", &data.menu_pokedex);
    write_string_value(&mut content, "gText_MenuBag",     &data.menu_bag);
    write_string_value(&mut content, "gText_MenuPlayer",  &data.menu_player);
    write_string_value(&mut content, "gText_MenuSave",    &data.menu_save);
    write_string_value(&mut content, "gText_MenuOption",  &data.menu_option);
    write_string_value(&mut content, "gText_MenuExit",    &data.menu_exit);
    write_string_value(&mut content, "gText_MenuRetire",  &data.menu_retire);

    fs::write(&path, content)
        .map_err(|e| format!("Failed to write strings.c: {}", e))?;
    Ok(())
}

// ─── Palette helpers (text_window) ───────────────────────────────────────────

fn parse_jasc_pal(data: &str) -> Vec<PaletteColor> {
    let mut colors = Vec::new();
    let lines: Vec<&str> = data.lines().collect();
    // Skip "JASC-PAL", "0100", "16" header lines
    let start = if lines.len() > 3 { 3 } else { 0 };
    for line in &lines[start..] {
        let parts: Vec<&str> = line.trim().split_whitespace().collect();
        if parts.len() >= 3 {
            if let (Ok(r), Ok(g), Ok(b)) = (
                parts[0].parse::<u8>(),
                parts[1].parse::<u8>(),
                parts[2].parse::<u8>(),
            ) {
                colors.push(PaletteColor { r, g, b });
            }
        }
        if colors.len() == 16 {
            break;
        }
    }
    while colors.len() < 16 {
        colors.push(PaletteColor { r: 0, g: 0, b: 0 });
    }
    colors
}

fn parse_gbapal(data: &[u8]) -> Vec<PaletteColor> {
    let mut colors = Vec::new();
    let count = (data.len() / 2).min(16);
    for i in 0..count {
        let val = u16::from_le_bytes([data[i * 2], data[i * 2 + 1]]);
        let r = ((val & 0x1F) << 3) as u8;
        let g = (((val >> 5) & 0x1F) << 3) as u8;
        let b = (((val >> 10) & 0x1F) << 3) as u8;
        colors.push(PaletteColor { r, g, b });
    }
    while colors.len() < 16 {
        colors.push(PaletteColor { r: 0, g: 0, b: 0 });
    }
    colors
}

fn render_jasc_pal(colors: &[PaletteColor]) -> String {
    let mut out = String::from("JASC-PAL\r\n0100\r\n16\r\n");
    for c in colors.iter().take(16) {
        out.push_str(&format!("{} {} {}\r\n", c.r, c.g, c.b));
    }
    out
}

fn to_gbapal(colors: &[PaletteColor]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(32);
    for c in colors.iter().take(16) {
        let r5 = (c.r as u16 >> 3) & 0x1F;
        let g5 = (c.g as u16 >> 3) & 0x1F;
        let b5 = (c.b as u16 >> 3) & 0x1F;
        let val: u16 = r5 | (g5 << 5) | (b5 << 10);
        buf.extend_from_slice(&val.to_le_bytes());
    }
    buf
}

/// Read a palette from `graphics/text_window/{name}.pal` (JASC) or `.gbapal` fallback.
#[tauri::command]
pub fn read_text_window_palette(
    project_path: String,
    pal_name: String,
) -> Result<Vec<PaletteColor>, String> {
    let base = Path::new(&project_path)
        .join("graphics")
        .join("text_window");

    let pal_path = base.join(format!("{}.pal", pal_name));
    if pal_path.exists() {
        let text = fs::read_to_string(&pal_path)
            .map_err(|e| format!("Failed to read .pal: {}", e))?;
        return Ok(parse_jasc_pal(&text));
    }

    let gbapal_path = base.join(format!("{}.gbapal", pal_name));
    if gbapal_path.exists() {
        let data = fs::read(&gbapal_path)
            .map_err(|e| format!("Failed to read .gbapal: {}", e))?;
        return Ok(parse_gbapal(&data));
    }

    Err(format!("No palette found for '{}'", pal_name))
}

/// Write a palette to `graphics/text_window/{name}.pal` AND `.gbapal`.
#[tauri::command]
pub fn write_text_window_palette(
    project_path: String,
    pal_name: String,
    colors: Vec<PaletteColor>,
) -> Result<(), String> {
    let base = Path::new(&project_path)
        .join("graphics")
        .join("text_window");

    let pal_path = base.join(format!("{}.pal", pal_name));
    fs::write(&pal_path, render_jasc_pal(&colors))
        .map_err(|e| format!("Failed to write .pal: {}", e))?;

    let gbapal_path = base.join(format!("{}.gbapal", pal_name));
    fs::write(&gbapal_path, to_gbapal(&colors))
        .map_err(|e| format!("Failed to write .gbapal: {}", e))?;

    Ok(())
}

/// Write a PNG image to a path relative to the project root.
/// Restricted to graphics/ paths only as a safety measure.
#[tauri::command]
pub fn write_menu_image(
    project_path: String,
    rel_path: String,
    png_b64: String,
) -> Result<(), String> {
    // Security: only allow writes inside the graphics/ directory
    if !rel_path.starts_with("graphics/") || !rel_path.ends_with(".png") {
        return Err(
            "Invalid path: must start with 'graphics/' and end with '.png'".to_string(),
        );
    }

    let bytes = B64
        .decode(&png_b64)
        .map_err(|e| format!("Invalid base64: {}", e))?;

    // Validate PNG magic bytes
    if !bytes.starts_with(b"\x89PNG") {
        return Err("File is not a valid PNG image".to_string());
    }

    let full_path = Path::new(&project_path).join(&rel_path);
    fs::write(&full_path, &bytes)
        .map_err(|e| format!("Failed to write image: {}", e))?;
    Ok(())
}
