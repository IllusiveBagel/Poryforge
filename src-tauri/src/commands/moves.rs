/**
 * moves.rs — Phase 5 move editor commands
 *
 * Commands:
 *   read_move_list(project_path)          → Vec<MoveEntry>
 *   read_move(project_path, key)          → MoveData
 *   write_move(project_path, key, data)   → ()
 *
 * Data source: src/data/battle_moves.h
 * Format: C designated-initializer  [MOVE_POUND] = { .power = 40, ... },
 */
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::command;

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MoveEntry {
    pub key: String,   // "MOVE_POUND"
    pub name: String,  // "Pound"
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct MoveData {
    pub key: String,
    pub name: String,
    pub effect: String,
    pub power: u8,
    pub move_type: String,
    pub accuracy: u8,
    pub pp: u8,
    pub secondary_effect_chance: u8,
    pub target: String,
    pub priority: i8,
    pub flags: Vec<String>,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

fn key_to_name(key: &str) -> String {
    let stripped = key.strip_prefix("MOVE_").unwrap_or(key);
    stripped
        .split('_')
        .map(|w| {
            let mut c = w.chars();
            match c.next() {
                None => String::new(),
                Some(f) => f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Read a simple field from a C designated-initializer block.
/// e.g. get_field("power", block) → "40"
fn get_field<'a>(field: &str, block: &'a str) -> Option<&'a str> {
    let pat = format!(".{}", field);
    let pos = block.find(&pat)?;
    let after = &block[pos + pat.len()..];
    let eq = after.find('=')?;
    let val = after[eq + 1..].trim_start();
    let end = val
        .char_indices()
        .find(|(_, c)| *c == ',' || *c == '\n')
        .map(|(i, _)| i)
        .unwrap_or(val.len());
    Some(val[..end].trim())
}

/// Extract a `[MOVE_KEY] = { ... },` block.
fn extract_move_block(text: &str, key: &str) -> Option<(usize, usize, String)> {
    let marker = format!("[{}]", key);
    let start = text.find(&marker)?;
    let after = &text[start..];
    let eq_off = after.find('=')?;
    let brace_off = after[eq_off..].find('{')?;
    let abs_brace = start + eq_off + brace_off;

    let mut depth = 0usize;
    let mut end = abs_brace;
    for (i, ch) in text[abs_brace..].char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    end = abs_brace + i;
                    break;
                }
            }
            _ => {}
        }
    }

    // Include the trailing `},` if present
    let tail = &text[end..];
    let block_end = if tail.starts_with("},") {
        end + 2
    } else {
        end + 1
    };

    let inner = text[abs_brace + 1..end].to_string();
    Some((start, block_end, inner))
}

/// Parse all move keys from battle_moves.h (lines containing `[MOVE_`)
fn parse_move_list(text: &str) -> Vec<String> {
    let mut keys = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix('[') {
            if rest.starts_with("MOVE_") {
                if let Some(end) = rest.find(']') {
                    let key = &rest[..end];
                    if key != "MOVE_NONE" {
                        keys.push(key.to_string());
                    }
                }
            }
        }
    }
    keys
}

/// Parse pipe-separated flags from `.flags = FLAG_A | FLAG_B`
fn parse_flags(flags_str: &str) -> Vec<String> {
    if flags_str.trim() == "0" || flags_str.trim().is_empty() {
        return vec![];
    }
    flags_str
        .split('|')
        .map(|f| f.trim().to_string())
        .filter(|f| !f.is_empty())
        .collect()
}

// ─── Build a constants map from include/constants/moves.h ─────────────────────

fn _load_move_indices(project_path: &PathBuf) -> HashMap<String, u32> {
    let path = project_path.join("include/constants/moves.h");
    let Ok(text) = fs::read_to_string(&path) else {
        return HashMap::new();
    };
    let mut map = HashMap::new();
    for line in text.lines() {
        let t = line.trim();
        if !t.starts_with("#define ") {
            continue;
        }
        let parts: Vec<&str> = t.splitn(3, char::is_whitespace).collect();
        if parts.len() < 3 {
            continue;
        }
        if let Ok(v) = parts[2].trim().parse::<u32>() {
            map.insert(parts[1].to_string(), v);
        }
    }
    map
}

// ─── Commands ─────────────────────────────────────────────────────────────────

#[command]
pub fn read_move_list(project_path: String) -> Result<Vec<MoveEntry>, String> {
    let path = PathBuf::from(&project_path).join("src/data/battle_moves.h");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read battle_moves.h: {e}"))?;

    let keys = parse_move_list(&text);
    let entries = keys
        .into_iter()
        .map(|key| {
            let name = key_to_name(&key);
            MoveEntry { key, name }
        })
        .collect();

    Ok(entries)
}

#[command]
pub fn read_move(project_path: String, key: String) -> Result<MoveData, String> {
    let path = PathBuf::from(&project_path).join("src/data/battle_moves.h");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read battle_moves.h: {e}"))?;

    let (_, _, block) = extract_move_block(&text, &key)
        .ok_or_else(|| format!("Move key not found: {key}"))?;

    let effect = get_field("effect", &block).unwrap_or("EFFECT_HIT").to_string();
    let power = get_field("power", &block)
        .and_then(|v| v.parse::<u8>().ok())
        .unwrap_or(0);
    let move_type = get_field("type", &block).unwrap_or("TYPE_NORMAL").to_string();
    let accuracy = get_field("accuracy", &block)
        .and_then(|v| v.parse::<u8>().ok())
        .unwrap_or(100);
    let pp = get_field("pp", &block)
        .and_then(|v| v.parse::<u8>().ok())
        .unwrap_or(0);
    let secondary_effect_chance = get_field("secondaryEffectChance", &block)
        .and_then(|v| v.parse::<u8>().ok())
        .unwrap_or(0);
    let target = get_field("target", &block).unwrap_or("MOVE_TARGET_SELECTED").to_string();
    let priority = get_field("priority", &block)
        .and_then(|v| v.parse::<i8>().ok())
        .unwrap_or(0);

    // flags field: may contain `|` pipes or a plain `0`
    let flags = if let Some(flags_str) = get_flags_field(&block) {
        parse_flags(&flags_str)
    } else {
        vec![]
    };

    Ok(MoveData {
        key,
        name: key_to_name(&effect), // will show effect-based name; overridden by move key name below
        effect,
        power,
        move_type,
        accuracy,
        pp,
        secondary_effect_chance,
        target,
        priority,
        flags,
    })
}

/// Get a flags field that may contain `|` — can't use simple get_field because value ends at comma
/// but flags look like `FLAG_A | FLAG_B | FLAG_C,` which our get_field handles fine via comma termination.
fn get_flags_field(block: &str) -> Option<String> {
    let pat = ".flags";
    let pos = block.find(pat)?;
    let after = &block[pos + pat.len()..];
    let eq = after.find('=')?;
    let val = after[eq + 1..].trim_start();
    let end = val
        .char_indices()
        .find(|(_, c)| *c == ',')
        .map(|(i, _)| i)
        .unwrap_or(val.len());
    Some(val[..end].trim().to_string())
}

#[command]
pub fn write_move(project_path: String, key: String, data: MoveData) -> Result<(), String> {
    let path = PathBuf::from(&project_path).join("src/data/battle_moves.h");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read battle_moves.h: {e}"))?;

    let (block_start, block_end, _old_inner) = extract_move_block(&text, &key)
        .ok_or_else(|| format!("Move key not found: {key}"))?;

    // Build flags string
    let flags_str = if data.flags.is_empty() {
        "0".to_string()
    } else {
        data.flags.join(" | ")
    };

    let new_block = format!(
        "[{key}] = {{\n\
        \t.effect = {effect},\n\
        \t.power = {power},\n\
        \t.type = {move_type},\n\
        \t.accuracy = {accuracy},\n\
        \t.pp = {pp},\n\
        \t.secondaryEffectChance = {sec},\n\
        \t.target = {target},\n\
        \t.priority = {priority},\n\
        \t.flags = {flags},\n\
        }},",
        key = key,
        effect = data.effect,
        power = data.power,
        move_type = data.move_type,
        accuracy = data.accuracy,
        pp = data.pp,
        sec = data.secondary_effect_chance,
        target = data.target,
        priority = data.priority,
        flags = flags_str,
    );

    let new_text = format!("{}{}{}", &text[..block_start], new_block, &text[block_end..]);
    fs::write(&path, new_text).map_err(|e| format!("Cannot write battle_moves.h: {e}"))?;
    Ok(())
}

/// Create a brand-new move entry in moves.h and battle_moves.h.
/// `key_name` is the part after "MOVE_", e.g. "HYPER_FANG".
/// Returns the full move key on success ("MOVE_HYPER_FANG").
#[command]
pub fn add_move(project_path: String, key_name: String) -> Result<String, String> {
    let key_name = key_name.trim().to_uppercase();

    if key_name.is_empty()
        || !key_name
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
    {
        return Err(
            "Key must be UPPER_SNAKE_CASE (uppercase letters, digits, underscores only)"
                .to_string(),
        );
    }

    let move_key = format!("MOVE_{}", key_name);
    let base = PathBuf::from(&project_path);

    // ── 1. include/constants/moves.h ─────────────────────────────────────────
    let moves_h_path = base.join("include/constants/moves.h");
    let mut moves_text = fs::read_to_string(&moves_h_path)
        .map_err(|e| format!("Cannot read moves.h: {e}"))?;

    if moves_text.contains(&format!("MOVE_{} ", key_name))
        || moves_text.contains(&format!("MOVE_{}\n", key_name))
    {
        return Err(format!("MOVE_{} already exists", key_name));
    }

    // Find "#define MOVES_COUNT N" and extract N
    let count_prefix = "#define MOVES_COUNT ";
    let count_pos = moves_text
        .find(count_prefix)
        .ok_or("Cannot find MOVES_COUNT in moves.h")?;
    let after_count = &moves_text[count_pos + count_prefix.len()..];
    let count_end = after_count
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(after_count.len());
    let count_val: u32 = after_count[..count_end]
        .parse()
        .map_err(|_| "Cannot parse MOVES_COUNT value")?;

    // New move index = current count; MOVES_COUNT increments by 1
    let line_start = moves_text[..count_pos]
        .rfind('\n')
        .map(|p| p + 1)
        .unwrap_or(0);
    let line_end = count_pos
        + moves_text[count_pos..]
            .find('\n')
            .map(|p| p + 1)
            .unwrap_or(moves_text.len() - count_pos);

    let new_lines = format!(
        "#define {} {}\n#define MOVES_COUNT {}\n",
        move_key,
        count_val,
        count_val + 1
    );
    moves_text.replace_range(line_start..line_end, &new_lines);
    fs::write(&moves_h_path, &moves_text)
        .map_err(|e| format!("Cannot write moves.h: {e}"))?;

    // ── 2. src/data/battle_moves.h ───────────────────────────────────────────
    let battle_path = base.join("src/data/battle_moves.h");
    let mut battle_text = fs::read_to_string(&battle_path)
        .map_err(|e| format!("Cannot read battle_moves.h: {e}"))?;

    let close_pos = battle_text
        .rfind("};")
        .ok_or("Cannot find closing }; in battle_moves.h")?;

    let default_block = format!(
        "\n    [{key}] =\n    {{\n\
        \t.effect = EFFECT_HIT,\n\
        \t.power = 50,\n\
        \t.type = TYPE_NORMAL,\n\
        \t.accuracy = 100,\n\
        \t.pp = 10,\n\
        \t.secondaryEffectChance = 0,\n\
        \t.target = MOVE_TARGET_SELECTED,\n\
        \t.priority = 0,\n\
        \t.flags = FLAG_PROTECT_AFFECTED | FLAG_MIRROR_MOVE_AFFECTED,\n\
    }},\n",
        key = move_key
    );
    battle_text.insert_str(close_pos, &default_block);
    fs::write(&battle_path, &battle_text)
        .map_err(|e| format!("Cannot write battle_moves.h: {e}"))?;

    Ok(move_key)
}
