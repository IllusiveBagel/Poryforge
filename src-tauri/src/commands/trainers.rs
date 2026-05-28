/**
 * trainers.rs — Phase 5 trainer editor commands
 *
 * Commands:
 *   read_trainer_list(project_path)                  → Vec<TrainerEntry>
 *   read_trainer(project_path, key)                  → TrainerData
 *   write_trainer(project_path, key, data)           → ()
 *
 * Data sources:
 *   src/data/trainers.h        — trainer metadata + party macro/array name
 *   src/data/trainer_parties.h — party mon structs (4 possible struct types)
 */
use std::fs;
use std::path::PathBuf;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::command;

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrainerEntry {
    pub key: String,   // "TRAINER_LEADER_BROCK"
    pub name: String,  // "BROCK"
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum PartyType {
    NoItemDefaultMoves,
    NoItemCustomMoves,
    ItemDefaultMoves,
    ItemCustomMoves,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrainerMon {
    pub species: String,
    pub level: u8,
    pub iv: u8,
    pub held_item: Option<String>,
    pub moves: Option<[String; 4]>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrainerData {
    pub key: String,
    pub name: String,
    pub trainer_class: String,
    pub trainer_pic: String,
    pub encounter_music: String,
    pub double_battle: bool,
    pub ai_flags: Vec<String>,
    pub items: Vec<String>,
    pub party_type: String,
    pub party_array_name: String,
    pub party: Vec<TrainerMon>,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/// Extract the `[TRAINER_KEY] = { ... },` block from a C array.
fn extract_trainer_block(text: &str, key: &str) -> Option<(usize, usize, String)> {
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

    let tail = &text[end..];
    let block_end = if tail.starts_with("},") {
        end + 2
    } else {
        end + 1
    };

    let inner = text[abs_brace + 1..end].to_string();
    Some((start, block_end, inner))
}

/// Simple field extraction from a designated-initializer block.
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

/// Extract trainerName from `_("NAME")` form.
fn extract_trainer_name(block: &str) -> String {
    let pat = ".trainerName";
    let Some(pos) = block.find(pat) else { return String::new() };
    let after = &block[pos + pat.len()..];
    let Some(open) = after.find("_(\"") else { return String::new() };
    let name_start = open + 3;
    let after2 = &after[name_start..];
    let Some(close) = after2.find('"') else { return String::new() };
    after2[..close].to_string()
}

/// Extract `.items = {ITEM_A, ITEM_B}` list.
fn extract_trainer_items(block: &str) -> Vec<String> {
    let pat = ".items";
    let Some(pos) = block.find(pat) else { return vec![] };
    let after = &block[pos + pat.len()..];
    let Some(open) = after.find('{') else { return vec![] };
    let Some(close) = after[open..].find('}') else { return vec![] };
    let inner = &after[open + 1..open + close];
    inner
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Parse aiFlags (pipe-separated flags).
fn parse_ai_flags(flags_str: &str) -> Vec<String> {
    if flags_str.trim() == "0" || flags_str.trim().is_empty() {
        return vec![];
    }
    flags_str
        .split('|')
        .map(|f| f.trim().to_string())
        .filter(|f| !f.is_empty())
        .collect()
}

/// Extract party macro name and type from `.party = NO_ITEM_CUSTOM_MOVES(sParty_Brock)`.
fn extract_party_macro(block: &str) -> Option<(String, String)> {
    let pat = ".party";
    let pos = block.find(pat)?;
    let after = &block[pos + pat.len()..];
    let eq = after.find('=')?;
    let val = after[eq + 1..].trim_start();
    // val is like: NO_ITEM_CUSTOM_MOVES(sParty_LeaderBrock),
    let open = val.find('(')?;
    let close = val.find(')')?;
    let macro_name = val[..open].trim().to_string();
    let array_name = val[open + 1..close].trim().to_string();
    Some((macro_name, array_name))
}

/// Determine PartyType from macro name.
fn macro_to_party_type(macro_name: &str) -> PartyType {
    match macro_name {
        "NO_ITEM_CUSTOM_MOVES" => PartyType::NoItemCustomMoves,
        "ITEM_DEFAULT_MOVES" => PartyType::ItemDefaultMoves,
        "ITEM_CUSTOM_MOVES" => PartyType::ItemCustomMoves,
        _ => PartyType::NoItemDefaultMoves, // NO_ITEM_DEFAULT_MOVES or unknown
    }
}

#[allow(dead_code)]
fn party_type_to_macro(pt: &PartyType) -> &'static str {
    match pt {
        PartyType::NoItemDefaultMoves => "NO_ITEM_DEFAULT_MOVES",
        PartyType::NoItemCustomMoves => "NO_ITEM_CUSTOM_MOVES",
        PartyType::ItemDefaultMoves => "ITEM_DEFAULT_MOVES",
        PartyType::ItemCustomMoves => "ITEM_CUSTOM_MOVES",
    }
}

fn party_type_to_struct(pt: &PartyType) -> &'static str {
    match pt {
        PartyType::NoItemDefaultMoves => "TrainerMonNoItemDefaultMoves",
        PartyType::NoItemCustomMoves => "TrainerMonNoItemCustomMoves",
        PartyType::ItemDefaultMoves => "TrainerMonItemDefaultMoves",
        PartyType::ItemCustomMoves => "TrainerMonItemCustomMoves",
    }
}

/// Parse all party mons from the array body text.
fn parse_party_mons(array_body: &str, party_type: &PartyType) -> Vec<TrainerMon> {
    // Each mon is a `{ ... }` block within the array
    let mut mons = Vec::new();
    let mut depth = 0usize;
    let mut block_start = None;

    for (i, ch) in array_body.char_indices() {
        match ch {
            '{' => {
                depth += 1;
                if depth == 1 {
                    block_start = Some(i + 1);
                }
            }
            '}' => {
                depth -= 1;
                if depth == 0 {
                    if let Some(start) = block_start {
                        let block = &array_body[start..i];
                        if let Some(mon) = parse_single_mon(block, party_type) {
                            mons.push(mon);
                        }
                        block_start = None;
                    }
                }
            }
            _ => {}
        }
    }
    mons
}

fn parse_single_mon(block: &str, party_type: &PartyType) -> Option<TrainerMon> {
    let species = get_field("species", block)?.to_string();
    let level = get_field("lvl", block)
        .and_then(|v| v.parse::<u8>().ok())
        .unwrap_or(1);
    let iv = get_field("iv", block)
        .and_then(|v| v.parse::<u8>().ok())
        .unwrap_or(0);

    let held_item = match party_type {
        PartyType::ItemDefaultMoves | PartyType::ItemCustomMoves => {
            Some(get_field("heldItem", block).unwrap_or("ITEM_NONE").to_string())
        }
        _ => None,
    };

    let moves = match party_type {
        PartyType::NoItemCustomMoves | PartyType::ItemCustomMoves => {
            Some(parse_moves_field(block))
        }
        _ => None,
    };

    Some(TrainerMon {
        species,
        level,
        iv,
        held_item,
        moves,
    })
}

/// Parse `.moves = {MOVE_A, MOVE_B, MOVE_C, MOVE_D}` → [String; 4]
fn parse_moves_field(block: &str) -> [String; 4] {
    let pat = ".moves";
    let Some(pos) = block.find(pat) else {
        return ["MOVE_NONE".to_string(), "MOVE_NONE".to_string(),
                "MOVE_NONE".to_string(), "MOVE_NONE".to_string()];
    };
    let after = &block[pos + pat.len()..];
    let Some(open) = after.find('{') else {
        return ["MOVE_NONE".to_string(), "MOVE_NONE".to_string(),
                "MOVE_NONE".to_string(), "MOVE_NONE".to_string()];
    };
    let Some(close) = after[open..].find('}') else {
        return ["MOVE_NONE".to_string(), "MOVE_NONE".to_string(),
                "MOVE_NONE".to_string(), "MOVE_NONE".to_string()];
    };
    let inner = &after[open + 1..open + close];
    let parts: Vec<&str> = inner.splitn(4, ',').collect();
    let get = |i: usize| {
        parts.get(i).map(|s| s.trim().to_string()).unwrap_or_else(|| "MOVE_NONE".to_string())
    };
    [get(0), get(1), get(2), get(3)]
}

/// Find party array declaration + body in trainer_parties.h.
/// Returns (header_line_start, semicolon_end, body_text, party_type).
fn find_party_array(parties_text: &str, array_name: &str) -> Option<(usize, usize, String, PartyType)> {
    // Match `static const struct TrainerMonXxx array_name[]`
    let needle = format!("{array_name}[]");
    let start = parties_text.find(&needle)?;

    // Find the struct type on the same line (scan backward to line start)
    let line_start = parties_text[..start].rfind('\n').map(|p| p + 1).unwrap_or(0);
    let line = &parties_text[line_start..];
    let party_type = if line.contains("NoItemCustomMoves") {
        PartyType::NoItemCustomMoves
    } else if line.contains("ItemCustomMoves") {
        PartyType::ItemCustomMoves
    } else if line.contains("ItemDefaultMoves") {
        PartyType::ItemDefaultMoves
    } else {
        PartyType::NoItemDefaultMoves
    };

    // Find opening `{`
    let after_array = &parties_text[start..];
    let brace_off = after_array.find('{')?;
    let abs_brace = start + brace_off;

    // Find matching `};`
    let mut depth = 0usize;
    let mut end = abs_brace;
    for (i, ch) in parties_text[abs_brace..].char_indices() {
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

    let body = parties_text[abs_brace + 1..end].to_string();
    // end+1 should be `;}` or `};`
    let block_end = end + 2; // skip `};`

    Some((line_start, block_end, body, party_type))
}

// ─── Commands ─────────────────────────────────────────────────────────────────

#[command]
pub fn read_trainer_list(project_path: String) -> Result<Vec<TrainerEntry>, String> {
    let path = PathBuf::from(&project_path).join("src/data/trainers.h");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read trainers.h: {e}"))?;

    let mut entries = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix('[') {
            if rest.starts_with("TRAINER_") {
                if let Some(end) = rest.find(']') {
                    let key = rest[..end].to_string();
                    if key == "TRAINER_NONE" {
                        continue;
                    }
                    // Scan ahead in the original text for trainerName
                    // We'll just record key → name will be filled by read_trainer
                    entries.push(TrainerEntry {
                        name: String::new(), // placeholder
                        key,
                    });
                }
            }
        }
    }

    // For efficiency, parse names inline
    let mut result = Vec::with_capacity(entries.len());
    for entry in entries {
        if let Some((_, _, block)) = extract_trainer_block(&text, &entry.key) {
            let name = extract_trainer_name(&block);
            result.push(TrainerEntry { key: entry.key, name });
        }
    }

    Ok(result)
}

#[command]
pub fn read_trainer(project_path: String, key: String) -> Result<TrainerData, String> {
    let trainers_path = PathBuf::from(&project_path).join("src/data/trainers.h");
    let parties_path = PathBuf::from(&project_path).join("src/data/trainer_parties.h");

    let trainers_text = fs::read_to_string(&trainers_path)
        .map_err(|e| format!("Cannot read trainers.h: {e}"))?;
    let parties_text = fs::read_to_string(&parties_path)
        .map_err(|e| format!("Cannot read trainer_parties.h: {e}"))?;

    let (_, _, block) = extract_trainer_block(&trainers_text, &key)
        .ok_or_else(|| format!("Trainer key not found: {key}"))?;

    let name = extract_trainer_name(&block);
    let trainer_class = get_field("trainerClass", &block).unwrap_or("").to_string();
    let trainer_pic = get_field("trainerPic", &block).unwrap_or("").to_string();
    let encounter_music = get_field("encounterMusic_gender", &block).unwrap_or("").to_string();
    let double_battle = get_field("doubleBattle", &block).unwrap_or("FALSE") == "TRUE";
    let ai_flags_str = get_ai_flags_field(&block).unwrap_or_default();
    let ai_flags = parse_ai_flags(&ai_flags_str);
    let items = extract_trainer_items(&block);

    let (macro_name, party_array_name) = extract_party_macro(&block)
        .unwrap_or_else(|| ("NO_ITEM_DEFAULT_MOVES".to_string(), String::new()));
    let _party_type = macro_to_party_type(&macro_name);

    let party = if !party_array_name.is_empty() {
        if let Some((_, _, body, detected_type)) = find_party_array(&parties_text, &party_array_name) {
            parse_party_mons(&body, &detected_type)
        } else {
            vec![]
        }
    } else {
        vec![]
    };

    Ok(TrainerData {
        key,
        name,
        trainer_class,
        trainer_pic,
        encounter_music,
        double_battle,
        ai_flags,
        items,
        party_type: macro_name,
        party_array_name,
        party,
    })
}

/// Get aiFlags field value (pipe-separated)
fn get_ai_flags_field(block: &str) -> Option<String> {
    let pat = ".aiFlags";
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
pub fn write_trainer(project_path: String, key: String, data: TrainerData) -> Result<(), String> {
    let trainers_path = PathBuf::from(&project_path).join("src/data/trainers.h");
    let parties_path = PathBuf::from(&project_path).join("src/data/trainer_parties.h");

    // ── Write trainers.h ──────────────────────────────────────────────────────
    let trainers_text = fs::read_to_string(&trainers_path)
        .map_err(|e| format!("Cannot read trainers.h: {e}"))?;

    let (block_start, block_end, _) = extract_trainer_block(&trainers_text, &key)
        .ok_or_else(|| format!("Trainer key not found: {key}"))?;

    let ai_flags_str = if data.ai_flags.is_empty() {
        "0".to_string()
    } else {
        data.ai_flags.join(" | ")
    };

    let items_str = if data.items.is_empty() {
        "{}".to_string()
    } else {
        format!("{{{}}}", data.items.join(", "))
    };

    let double_str = if data.double_battle { "TRUE" } else { "FALSE" };

    let new_trainer_block = format!(
        "[{key}] = {{\n\
        \t\t.trainerClass = {trainer_class},\n\
        \t\t.encounterMusic_gender = {enc_music},\n\
        \t\t.trainerPic = {trainer_pic},\n\
        \t\t.trainerName = _(\"{name}\"),\n\
        \t\t.items = {items},\n\
        \t\t.doubleBattle = {double_battle},\n\
        \t\t.aiFlags = {ai_flags},\n\
        \t\t.party = {party_macro}({party_array}),\n\
        \t}},",
        key = key,
        trainer_class = data.trainer_class,
        enc_music = data.encounter_music,
        trainer_pic = data.trainer_pic,
        name = data.name,
        items = items_str,
        double_battle = double_str,
        ai_flags = ai_flags_str,
        party_macro = data.party_type,
        party_array = data.party_array_name,
    );

    let new_trainers_text = format!(
        "{}{}{}",
        &trainers_text[..block_start],
        new_trainer_block,
        &trainers_text[block_end..]
    );
    fs::write(&trainers_path, new_trainers_text)
        .map_err(|e| format!("Cannot write trainers.h: {e}"))?;

    // ── Write trainer_parties.h ───────────────────────────────────────────────
    if data.party_array_name.is_empty() {
        return Ok(());
    }

    let parties_text = fs::read_to_string(&parties_path)
        .map_err(|e| format!("Cannot read trainer_parties.h: {e}"))?;

    // Determine party type from the macro name
    let party_type_enum = macro_to_party_type(&data.party_type);
    let struct_name = party_type_to_struct(&party_type_enum);

    if let Some((arr_start, arr_end, _, _)) = find_party_array(&parties_text, &data.party_array_name) {
        // Build new mons
        let mut mons_text = String::new();
        for mon in &data.party {
            mons_text.push_str("    {\n");
            mons_text.push_str(&format!("        .iv = {},\n", mon.iv));
            mons_text.push_str(&format!("        .lvl = {},\n", mon.level));
            mons_text.push_str(&format!("        .species = {},\n", mon.species));
            if let Some(item) = &mon.held_item {
                mons_text.push_str(&format!("        .heldItem = {},\n", item));
            }
            if let Some(moves) = &mon.moves {
                mons_text.push_str(&format!(
                    "        .moves = {{{}, {}, {}, {}}},\n",
                    moves[0], moves[1], moves[2], moves[3]
                ));
            }
            mons_text.push_str("    },\n");
        }

        let new_array = format!(
            "static const struct {struct_name} {array_name}[] = {{\n{mons}}};",
            struct_name = struct_name,
            array_name = data.party_array_name,
            mons = mons_text,
        );

        let new_parties_text = format!(
            "{}{}{}",
            &parties_text[..arr_start],
            new_array,
            &parties_text[arr_end..]
        );
        fs::write(&parties_path, new_parties_text)
            .map_err(|e| format!("Cannot write trainer_parties.h: {e}"))?;
    }

    Ok(())
}

/// Derive a CamelCase party array name from an UPPER_SNAKE_CASE key part.
/// e.g. "BUG_CATCHER_RICK" → "sParty_BugCatcherRick"
fn trainer_party_name(key_part: &str) -> String {
    let camel: String = key_part
        .split('_')
        .filter(|s| !s.is_empty())
        .map(|word| {
            let mut chars = word.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => {
                    first.to_uppercase().collect::<String>() + &chars.as_str().to_lowercase()
                }
            }
        })
        .collect();
    format!("sParty_{}", camel)
}

/// Create a new trainer in opponents.h, trainers.h, and trainer_parties.h.
/// `key_name` is the part after "TRAINER_", e.g. "BUG_CATCHER_RICK".
/// Returns the full trainer key ("TRAINER_BUG_CATCHER_RICK").
#[command]
pub fn add_trainer(project_path: String, key_name: String) -> Result<String, String> {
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

    let trainer_key = format!("TRAINER_{}", key_name);
    let base = PathBuf::from(&project_path);
    let party_array = trainer_party_name(&key_name);

    // ── 1. include/constants/opponents.h ─────────────────────────────────────
    let opponents_path = base.join("include/constants/opponents.h");
    let mut opponents_text = fs::read_to_string(&opponents_path)
        .map_err(|e| format!("Cannot read opponents.h: {e}"))?;

    if opponents_text.contains(&format!("{trainer_key} "))
        || opponents_text.contains(&format!("{trainer_key}\n"))
    {
        return Err(format!("{trainer_key} already exists"));
    }

    let count_prefix = "#define NUM_TRAINERS";
    let count_pos = opponents_text
        .find(count_prefix)
        .ok_or("Cannot find NUM_TRAINERS in opponents.h")?;
    let after_count = opponents_text[count_pos + count_prefix.len()..]
        .trim_start_matches(|c: char| c == ' ' || c == '\t');
    let count_end = after_count
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(after_count.len());
    let count_val: u32 = after_count[..count_end]
        .parse()
        .map_err(|_| "Cannot parse NUM_TRAINERS value")?;

    let line_start = opponents_text[..count_pos]
        .rfind('\n')
        .map(|p| p + 1)
        .unwrap_or(0);
    let line_end = count_pos
        + opponents_text[count_pos..]
            .find('\n')
            .map(|p| p + 1)
            .unwrap_or(opponents_text.len() - count_pos);

    let new_lines = format!(
        "#define {:<42} {}\n#define {:<42} {}\n",
        trainer_key,
        count_val,
        "NUM_TRAINERS",
        count_val + 1
    );
    opponents_text.replace_range(line_start..line_end, &new_lines);
    fs::write(&opponents_path, &opponents_text)
        .map_err(|e| format!("Cannot write opponents.h: {e}"))?;

    // ── 2. src/data/trainers.h ────────────────────────────────────────────────
    let trainers_path = base.join("src/data/trainers.h");
    let mut trainers_text = fs::read_to_string(&trainers_path)
        .map_err(|e| format!("Cannot read trainers.h: {e}"))?;

    let close = trainers_text
        .rfind("\n};")
        .ok_or("Cannot find end of gTrainers[] in trainers.h")?;

    let new_block = format!(
        "\n\t[{trainer_key}] = {{\n\
         \t\t.trainerClass = TRAINER_CLASS_NONE,\n\
         \t\t.encounterMusic_gender = TRAINER_ENCOUNTER_MUSIC_MALE,\n\
         \t\t.trainerPic = TRAINER_PIC_AQUA_LEADER_ARCHIE,\n\
         \t\t.trainerName = _(\"\"),\n\
         \t\t.items = {{}},\n\
         \t\t.doubleBattle = FALSE,\n\
         \t\t.aiFlags = AI_SCRIPT_CHECK_BAD_MOVE,\n\
         \t\t.party = NO_ITEM_DEFAULT_MOVES({party_array}),\n\
         \t}},"
    );
    trainers_text.insert_str(close, &new_block);
    fs::write(&trainers_path, &trainers_text)
        .map_err(|e| format!("Cannot write trainers.h: {e}"))?;

    // ── 3. src/data/trainer_parties.h ─────────────────────────────────────────
    let parties_path = base.join("src/data/trainer_parties.h");
    let mut parties_text = fs::read_to_string(&parties_path)
        .map_err(|e| format!("Cannot read trainer_parties.h: {e}"))?;

    let party_entry = format!(
        "\nstatic const struct TrainerMonNoItemDefaultMoves {party_array}[] = {{\n    {{\n        .iv = 0,\n        .lvl = 5,\n        .species = SPECIES_NONE,\n    }},\n}};\n"
    );
    parties_text.push_str(&party_entry);
    fs::write(&parties_path, &parties_text)
        .map_err(|e| format!("Cannot write trainer_parties.h: {e}"))?;

    Ok(trainer_key)
}

/// Overwrite a trainer front or back sprite PNG on disk.
/// `trainer_pic` is a constant like `TRAINER_PIC_LEADER_BROCK`.
/// `sprite_type` is `"front"` or `"back"`.
#[command]
pub fn write_trainer_sprite(
    project_path: String,
    trainer_pic: String,
    sprite_type: String,
    png_b64: String,
) -> Result<(), String> {
    let name = trainer_pic
        .strip_prefix("TRAINER_PIC_")
        .unwrap_or(&trainer_pic)
        .to_lowercase();

    let (subdir, filename) = match sprite_type.as_str() {
        "front" => (
            "graphics/trainers/front_pics",
            format!("{}_front_pic.png", name),
        ),
        "back" => (
            "graphics/trainers/back_pics",
            format!("{}_back_pic.png", name),
        ),
        other => return Err(format!("Unknown sprite type: '{other}'")),
    };

    let dir_path = PathBuf::from(&project_path).join(subdir);
    fs::create_dir_all(&dir_path)
        .map_err(|e| format!("Cannot create sprite directory: {e}"))?;

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&png_b64)
        .map_err(|e| format!("Invalid base64: {e}"))?;

    fs::write(dir_path.join(&filename), &bytes)
        .map_err(|e| format!("Cannot write {filename}: {e}"))?;

    Ok(())
}
