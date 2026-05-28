/**
 * species.rs — Phase 3 species/Pokédex editor commands
 *
 * Commands:
 *   read_species_list(project_path)     → Vec<SpeciesEntry>
 *   read_species_constants(project_path) → SpeciesConstants
 *   read_species(project_path, key)     → SpeciesData
 *   write_species(project_path, key, data) → ()
 */
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::command;

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SpeciesEntry {
    pub key: String,            // "SPECIES_BULBASAUR"
    pub name: String,           // "Bulbasaur"
    pub index: u32,             // 1
    pub icon_b64: Option<String>, // icon.png base64, first frame is 32×32
    pub front_b64: Option<String>, // front.png base64, 64×64
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ConstantEntry {
    pub key: String,  // "TYPE_GRASS"
    pub name: String, // "Grass"
    pub value: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SpeciesConstants {
    pub types: Vec<ConstantEntry>,
    pub abilities: Vec<ConstantEntry>,
    pub moves: Vec<ConstantEntry>,
    pub growth_rates: Vec<ConstantEntry>,
    pub egg_groups: Vec<ConstantEntry>,
    pub items: Vec<ConstantEntry>,
    pub evo_methods: Vec<String>, // EVO_LEVEL, EVO_ITEM, …
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LearnsetMove {
    pub level: u32,
    pub move_key: String,  // "MOVE_TACKLE"
    pub move_name: String, // "Tackle"
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct EvolutionEntry {
    pub method: String, // "EVO_LEVEL"
    pub param: String,  // "16" or "ITEM_THUNDER_STONE"
    pub target: String, // "SPECIES_IVYSAUR"
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SpeciesData {
    pub key: String,
    pub name: String,
    // Stats
    pub base_hp: u32,
    pub base_attack: u32,
    pub base_defense: u32,
    pub base_speed: u32,
    pub base_sp_attack: u32,
    pub base_sp_defense: u32,
    // Types
    pub type1: String,
    pub type2: String,
    // Misc
    pub catch_rate: u32,
    pub exp_yield: u32,
    // EV yields
    pub ev_hp: u32,
    pub ev_attack: u32,
    pub ev_defense: u32,
    pub ev_speed: u32,
    pub ev_sp_attack: u32,
    pub ev_sp_defense: u32,
    // Held items
    pub item_common: String,
    pub item_rare: String,
    // Breeding / misc
    pub gender_ratio: String, // raw string e.g. "PERCENT_FEMALE(12.5)" or "MON_GENDERLESS"
    pub egg_cycles: u32,
    pub friendship: u32,
    pub growth_rate: String,
    pub egg_group1: String,
    pub egg_group2: String,
    // Abilities
    pub ability1: String,
    pub ability2: String,
    // Sprites (base64 PNG)
    pub icon_b64: Option<String>,
    pub front_b64: Option<String>,
    pub back_b64: Option<String>,
    // Learnset / evolutions
    pub learnset: Vec<LearnsetMove>,
    pub evolutions: Vec<EvolutionEntry>,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/// Parse `#define KEY value` lines into a HashMap<String, u32>.
/// Lines where the value is not a plain integer are skipped.
fn parse_defines(text: &str) -> HashMap<String, u32> {
    let mut map = HashMap::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with("#define ") {
            continue;
        }
        let parts: Vec<&str> = trimmed.splitn(3, char::is_whitespace).collect();
        if parts.len() < 3 {
            continue;
        }
        let key = parts[1].trim();
        let val_str = parts[2].trim();
        if let Ok(v) = val_str.parse::<u32>() {
            map.insert(key.to_string(), v);
        }
    }
    map
}

/// Convert a `#define` identifier to a display name.
///   "SPECIES_BULBASAUR" (prefix="SPECIES_") → "Bulbasaur"
///   "TYPE_GRASS"        (prefix="TYPE_")    → "Grass"
fn define_to_name(key: &str, prefix: &str) -> String {
    let stripped = key.strip_prefix(prefix).unwrap_or(key);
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

/// Convert a `SPECIES_BULBASAUR` key to the graphics directory name `bulbasaur`.
fn species_key_to_dir(key: &str) -> String {
    key.strip_prefix("SPECIES_")
        .unwrap_or(key)
        .to_lowercase()
}

/// Get a field value from a C designated-initializer block.
/// e.g. get_field(".baseHP", block) → Some("45")
fn get_field<'a>(field: &str, block: &'a str) -> Option<&'a str> {
    // find `.fieldName` followed by `=` then value up to `,` or `\n`
    let pattern = format!(".{} ", field.trim_start_matches('.'));
    let pos = block.find(&format!(".{}", field.trim_start_matches('.')))?;
    let after = &block[pos..];
    let eq = after.find('=')?;
    let value_start = &after[eq + 1..].trim_start();
    // value ends at comma or newline (handling nested expressions)
    let end = value_start
        .char_indices()
        .find(|(_, c)| *c == ',')
        .map(|(i, _)| i)
        .unwrap_or(value_start.len());
    let _ = pattern;
    Some(value_start[..end].trim())
}

/// Get a pair field like `.types = {TYPE_GRASS, TYPE_POISON}` → ("TYPE_GRASS", "TYPE_POISON")
fn get_pair_field(field: &str, block: &str) -> Option<(String, String)> {
    let pat = format!(".{}", field.trim_start_matches('.'));
    let pos = block.find(&pat)?;
    let after = &block[pos..];
    let open = after.find('{')?;
    let close = after.find('}')?;
    let inner = &after[open + 1..close];
    let parts: Vec<&str> = inner.splitn(2, ',').collect();
    if parts.len() == 2 {
        Some((parts[0].trim().to_string(), parts[1].trim().to_string()))
    } else if parts.len() == 1 {
        let v = parts[0].trim().to_string();
        Some((v.clone(), v))
    } else {
        None
    }
}

/// Extract the `[SPECIES_KEY] = { ... }` block from species_info.h.
/// Returns (block_start_byte, block_end_byte_exclusive, inner_block_text).
fn extract_species_block(text: &str, species_key: &str) -> Option<(usize, usize, String)> {
    // Match `[SPECIES_KEY]` followed by optional whitespace/newline and `=`
    let marker = format!("[{}]", species_key);
    let start = text.find(&marker)?;

    // Find opening `{` after the `=`
    let after_marker = &text[start..];
    let eq_off = after_marker.find('=')?;
    let brace_off = after_marker[eq_off..].find('{')?;
    let abs_brace = start + eq_off + brace_off;

    // Track brace depth to find matching close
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

    // end points at the closing `}`. We want to include `},` if present.
    let tail = &text[end..];
    let block_end = if tail.starts_with("},") {
        end + 2
    } else if tail.starts_with('}') {
        end + 1
    } else {
        end + 1
    };

    let inner = text[abs_brace + 1..end].to_string();
    Some((start, block_end, inner))
}

/// Parse the learnset pointer file to find the array variable name for a species.
/// Returns e.g. "sBulbasaurLevelUpLearnset"
fn find_learnset_array_name(pointers_text: &str, species_key: &str) -> Option<String> {
    let needle = format!("[{}]", species_key);
    let pos = pointers_text.find(&needle)?;
    let after = &pointers_text[pos..];
    let eq = after.find('=')?;
    let val = after[eq + 1..].trim_start();
    let end = val
        .char_indices()
        .find(|(_, c)| *c == ',' || *c == ';' || c.is_whitespace())
        .map(|(i, _)| i)
        .unwrap_or(val.len());
    Some(val[..end].trim().to_string())
}

/// Extract the contents of a `static const u16 NAME[] = { ... };` array.
fn extract_learnset_array(learnsets_text: &str, array_name: &str) -> Option<(usize, usize)> {
    let needle = format!("{}[]", array_name);
    let pos = learnsets_text.find(&needle)?;
    let after = &learnsets_text[pos..];
    let brace = after.find('{')?;
    let abs_brace = pos + brace;
    let close = learnsets_text[abs_brace..].find("};")?;
    Some((abs_brace, abs_brace + close + 2))
}

/// Parse LEVEL_UP_MOVE entries from learnset block text.
fn parse_learnset_entries(
    block: &str,
    move_map: &HashMap<String, u32>,
) -> Vec<LearnsetMove> {
    let mut moves = Vec::new();
    for line in block.lines() {
        let t = line.trim();
        if !t.starts_with("LEVEL_UP_MOVE") {
            continue;
        }
        // LEVEL_UP_MOVE(lvl, MOVE_NAME),
        if let (Some(open), Some(close)) = (t.find('('), t.rfind(')')) {
            let args: Vec<&str> = t[open + 1..close].splitn(2, ',').collect();
            if args.len() == 2 {
                let level = args[0].trim().parse::<u32>().unwrap_or(0);
                let move_key = args[1].trim().to_string();
                let move_name = define_to_name(&move_key, "MOVE_");
                let _ = move_map;
                moves.push(LearnsetMove {
                    level,
                    move_key,
                    move_name,
                });
            }
        }
    }
    moves
}

/// Return the byte range (start, end) of the `[SPECIES_KEY] = {...},\n` line
/// inside evolution.h, where start is the first char of that line and end is
/// the char after the trailing newline.
fn extract_evo_block_range(text: &str, species_key: &str) -> Option<(usize, usize)> {
    let marker = format!("[{}]", species_key);
    let pos = text.find(&marker)?;
    let line_start = text[..pos].rfind('\n').map(|p| p + 1).unwrap_or(0);

    let brace_off = text[pos..].find('{')?;
    let abs_brace = pos + brace_off;

    let mut depth = 0usize;
    let mut close = abs_brace;
    for (i, ch) in text[abs_brace..].char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    close = abs_brace + i;
                    break;
                }
            }
            _ => {}
        }
    }

    // Include trailing `,` and newline
    let tail = &text[close..];
    let line_end = if tail.starts_with("},\r\n") {
        close + 4
    } else if tail.starts_with("},\n") {
        close + 3
    } else if tail.starts_with("},") {
        close + 2
    } else {
        close + 1
    };

    Some((line_start, line_end))
}

/// Build the `    [SPECIES_KEY] = {{…}},\n` text for evolution.h.
/// Returns an empty string when `evolutions` is empty (caller should remove
/// the existing block or skip inserting one).
fn build_evo_block(species_key: &str, evolutions: &[EvolutionEntry]) -> String {
    if evolutions.is_empty() {
        return String::new();
    }
    let entries: Vec<String> = evolutions
        .iter()
        .map(|e| format!("{{{}, {}, {}}}", e.method, e.param, e.target))
        .collect();
    format!("    [{}] = {{{}}},\n", species_key, entries.join(", "))
}

/// Parse evolution entries for a given species from evolution.h.
fn parse_evolutions(evo_text: &str, species_key: &str) -> Vec<EvolutionEntry> {
    let marker = format!("[{}]", species_key);
    let Some(pos) = evo_text.find(&marker) else {
        return vec![];
    };
    let line_start = evo_text[..pos].rfind('\n').map(|p| p + 1).unwrap_or(0);
    // Find end of this logical line (up to next `[` or closing of the block)
    let after = &evo_text[pos..];
    // Find the opening `{` with depth tracking
    let Some(brace_off) = after.find('{') else {
        return vec![];
    };
    let abs_brace = pos + brace_off;
    let mut depth = 0usize;
    let mut end = abs_brace;
    for (i, ch) in evo_text[abs_brace..].char_indices() {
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
    let inner = &evo_text[abs_brace + 1..end];
    let _ = line_start;

    let mut result = Vec::new();
    // Each evolution is {EVO_METHOD, param, SPECIES_TARGET}
    // Find all inner `{...}` groups
    let mut d = 0usize;
    let mut entry_start = 0usize;
    for (i, ch) in inner.char_indices() {
        match ch {
            '{' => {
                if d == 0 {
                    entry_start = i + 1;
                }
                d += 1;
            }
            '}' => {
                d -= 1;
                if d == 0 {
                    let entry = &inner[entry_start..i];
                    let parts: Vec<&str> = entry.splitn(3, ',').collect();
                    if parts.len() == 3 {
                        result.push(EvolutionEntry {
                            method: parts[0].trim().to_string(),
                            param: parts[1].trim().to_string(),
                            target: parts[2].trim().to_string(),
                        });
                    }
                }
            }
            _ => {}
        }
    }
    result
}

/// Reconstruct a species block string from SpeciesData.
fn build_species_block(d: &SpeciesData) -> String {
    format!(
        r#"[{key}] =
    {{
        .baseHP        = {hp},
        .baseAttack    = {atk},
        .baseDefense   = {def},
        .baseSpeed     = {spd},
        .baseSpAttack  = {spa},
        .baseSpDefense = {spd2},
        .types = {{{t1}, {t2}}},
        .catchRate = {cr},
        .expYield = {ey},
        .evYield_HP        = {ev_hp},
        .evYield_Attack    = {ev_atk},
        .evYield_Defense   = {ev_def},
        .evYield_Speed     = {ev_spd},
        .evYield_SpAttack  = {ev_spa},
        .evYield_SpDefense = {ev_spd2},
        .itemCommon = {ic},
        .itemRare = {ir},
        .genderRatio = {gr},
        .eggCycles = {ec},
        .friendship = {fr},
        .growthRate = {grr},
        .eggGroups = {{{eg1}, {eg2}}},
        .abilities = {{{ab1}, {ab2}}},
        .safariZoneFleeRate = 0,
        .bodyColor = BODY_COLOR_BLACK,
        .noFlip = FALSE,
    }},"#,
        key = d.key,
        hp = d.base_hp,
        atk = d.base_attack,
        def = d.base_defense,
        spd = d.base_speed,
        spa = d.base_sp_attack,
        spd2 = d.base_sp_defense,
        t1 = d.type1,
        t2 = d.type2,
        cr = d.catch_rate,
        ey = d.exp_yield,
        ev_hp = d.ev_hp,
        ev_atk = d.ev_attack,
        ev_def = d.ev_defense,
        ev_spd = d.ev_speed,
        ev_spa = d.ev_sp_attack,
        ev_spd2 = d.ev_sp_defense,
        ic = d.item_common,
        ir = d.item_rare,
        gr = d.gender_ratio,
        ec = d.egg_cycles,
        fr = d.friendship,
        grr = d.growth_rate,
        eg1 = d.egg_group1,
        eg2 = d.egg_group2,
        ab1 = d.ability1,
        ab2 = d.ability2,
    )
}

/// Reconstruct a learnset array body from a Vec<LearnsetMove>.
fn build_learnset_body(array_name: &str, moves: &[LearnsetMove]) -> String {
    let mut lines = vec![format!("static const u16 {}[] = {{", array_name)];
    for m in moves {
        lines.push(format!(
            "    LEVEL_UP_MOVE({}, {}),",
            m.level, m.move_key
        ));
    }
    lines.push("    LEVEL_UP_END".to_string());
    lines.push("};".to_string());
    lines.join("\n")
}

// ─── Commands ─────────────────────────────────────────────────────────────────

/// Return a sorted list of all species defined in include/constants/species.h.
#[command]
pub fn read_species_list(project_path: String) -> Result<Vec<SpeciesEntry>, String> {
    let path = PathBuf::from(&project_path)
        .join("include/constants/species.h");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read species.h: {e}"))?;

    let base = PathBuf::from(&project_path);
    let defines = parse_defines(&text);
    let mut entries: Vec<SpeciesEntry> = defines
        .iter()
        .filter(|(k, _)| {
            k.starts_with("SPECIES_")
                && *k != "SPECIES_NONE"
                && *k != "SPECIES_EGG"
                && !k.contains("OLD_UNOWN")
                && !k.contains("UNOWN_") // skip form variants
                && !k.starts_with("NUM_")
        })
        .map(|(k, &v)| {
            let icon_b64 = fs::read(
                base.join("graphics/pokemon")
                    .join(species_key_to_dir(k))
                    .join("icon.png"),
            )
            .ok()
            .map(|b| base64::engine::general_purpose::STANDARD.encode(b));
            let front_b64 = fs::read(
                base.join("graphics/pokemon")
                    .join(species_key_to_dir(k))
                    .join("front.png"),
            )
            .ok()
            .map(|b| base64::engine::general_purpose::STANDARD.encode(b));
            SpeciesEntry {
                name: define_to_name(k, "SPECIES_"),
                key: k.clone(),
                index: v,
                icon_b64,
                front_b64,
            }
        })
        .collect();

    entries.sort_by_key(|e| e.index);
    Ok(entries)
}

/// Return constants needed for dropdowns: types, abilities, moves, growth rates, egg groups.
#[command]
pub fn read_species_constants(project_path: String) -> Result<SpeciesConstants, String> {
    let base = PathBuf::from(&project_path);

    let types_text = fs::read_to_string(base.join("include/constants/pokemon.h"))
        .map_err(|e| format!("Cannot read pokemon.h: {e}"))?;
    let abilities_text = fs::read_to_string(base.join("include/constants/abilities.h"))
        .map_err(|e| format!("Cannot read abilities.h: {e}"))?;
    let moves_text = fs::read_to_string(base.join("include/constants/moves.h"))
        .map_err(|e| format!("Cannot read moves.h: {e}"))?;

    // Items — may not exist; fall back to empty
    let items_text = fs::read_to_string(base.join("include/constants/items.h")).unwrap_or_default();

    fn make_entries(text: &str, prefix: &str) -> Vec<ConstantEntry> {
        let mut v: Vec<ConstantEntry> = parse_defines(text)
            .into_iter()
            .filter(|(k, _)| k.starts_with(prefix) && !k.starts_with("NUM_"))
            .map(|(k, val)| ConstantEntry {
                name: define_to_name(&k, prefix),
                key: k,
                value: val,
            })
            .collect();
        v.sort_by_key(|e| e.value);
        v
    }

    let types = make_entries(&types_text, "TYPE_");
    let abilities = make_entries(&abilities_text, "ABILITY_");
    let moves = make_entries(&moves_text, "MOVE_");
    let items = make_entries(&items_text, "ITEM_");

    // Growth rates and egg groups from pokemon.h
    let growth_rates = make_entries(&types_text, "GROWTH_");
    let egg_groups = make_entries(&types_text, "EGG_GROUP_");

    // Evolution methods (EVO_* excluding EVO_MODE_*)
    let mut evo_methods_raw: Vec<(u32, String)> = parse_defines(&types_text)
        .into_iter()
        .filter(|(k, _)| k.starts_with("EVO_") && !k.starts_with("EVO_MODE_"))
        .map(|(k, v)| (v, k))
        .collect();
    evo_methods_raw.sort_by_key(|(v, _)| *v);
    let evo_methods: Vec<String> = evo_methods_raw.into_iter().map(|(_, k)| k).collect();

    Ok(SpeciesConstants {
        types,
        abilities,
        moves,
        growth_rates,
        egg_groups,
        items,
        evo_methods,
    })
}

/// Load full data for a single species.
#[command]
pub fn read_species(
    project_path: String,
    species_key: String,
) -> Result<SpeciesData, String> {
    let base = PathBuf::from(&project_path);

    // ── species_info.h ─────────────────────────────────────────────────────
    let info_path = base.join("src/data/pokemon/species_info.h");
    let info_text = fs::read_to_string(&info_path)
        .map_err(|e| format!("Cannot read species_info.h: {e}"))?;

    let (_, _, block) = extract_species_block(&info_text, &species_key)
        .ok_or_else(|| format!("Species {} not found in species_info.h", species_key))?;

    // Pull out fields
    let base_hp = get_field("baseHP", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let base_attack = get_field("baseAttack", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let base_defense = get_field("baseDefense", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let base_speed = get_field("baseSpeed", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let base_sp_attack = get_field("baseSpAttack", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let base_sp_defense = get_field("baseSpDefense", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let (type1, type2) = get_pair_field("types", &block)
        .unwrap_or_else(|| ("TYPE_NORMAL".into(), "TYPE_NORMAL".into()));

    let catch_rate = get_field("catchRate", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let exp_yield = get_field("expYield", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let ev_hp = get_field("evYield_HP", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let ev_attack = get_field("evYield_Attack", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let ev_defense = get_field("evYield_Defense", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let ev_speed = get_field("evYield_Speed", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let ev_sp_attack = get_field("evYield_SpAttack", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let ev_sp_defense = get_field("evYield_SpDefense", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let item_common = get_field("itemCommon", &block)
        .unwrap_or("ITEM_NONE")
        .to_string();
    let item_rare = get_field("itemRare", &block)
        .unwrap_or("ITEM_NONE")
        .to_string();
    let gender_ratio = get_field("genderRatio", &block)
        .unwrap_or("MON_GENDERLESS")
        .to_string();
    let egg_cycles = get_field("eggCycles", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let friendship = get_field("friendship", &block)
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let growth_rate = get_field("growthRate", &block)
        .unwrap_or("GROWTH_MEDIUM_FAST")
        .to_string();

    let (egg_group1, egg_group2) = get_pair_field("eggGroups", &block)
        .unwrap_or_else(|| ("EGG_GROUP_UNDISCOVERED".into(), "EGG_GROUP_UNDISCOVERED".into()));

    let (ability1, ability2) = get_pair_field("abilities", &block)
        .unwrap_or_else(|| ("ABILITY_NONE".into(), "ABILITY_NONE".into()));

    // ── Learnset ──────────────────────────────────────────────────────────
    let ptrs_path = base.join("src/data/pokemon/level_up_learnset_pointers.h");
    let learnsets_path = base.join("src/data/pokemon/level_up_learnsets.h");
    let ptrs_text = fs::read_to_string(&ptrs_path).unwrap_or_default();
    let learnsets_text = fs::read_to_string(&learnsets_path).unwrap_or_default();

    let learnset = if let Some(array_name) = find_learnset_array_name(&ptrs_text, &species_key) {
        if let Some((start, end)) = extract_learnset_array(&learnsets_text, &array_name) {
            let body = &learnsets_text[start..end];
            parse_learnset_entries(body, &HashMap::new())
        } else {
            vec![]
        }
    } else {
        vec![]
    };

    // ── Evolutions ────────────────────────────────────────────────────────
    let evo_path = base.join("src/data/pokemon/evolution.h");
    let evo_text = fs::read_to_string(&evo_path).unwrap_or_default();
    let evolutions = parse_evolutions(&evo_text, &species_key);

    // ── Sprite ────────────────────────────────────────────────────────────
    let sprite_dir = base
        .join("graphics/pokemon")
        .join(species_key_to_dir(&species_key));

    let icon_b64 = fs::read(sprite_dir.join("icon.png"))
        .ok()
        .map(|b| base64::engine::general_purpose::STANDARD.encode(b));
    let front_b64 = fs::read(sprite_dir.join("front.png"))
        .ok()
        .map(|b| base64::engine::general_purpose::STANDARD.encode(b));
    let back_b64 = fs::read(sprite_dir.join("back.png"))
        .ok()
        .map(|b| base64::engine::general_purpose::STANDARD.encode(b));

    let name = define_to_name(&species_key, "SPECIES_");

    Ok(SpeciesData {
        key: species_key,
        name,
        base_hp,
        base_attack,
        base_defense,
        base_speed,
        base_sp_attack,
        base_sp_defense,
        type1,
        type2,
        catch_rate,
        exp_yield,
        ev_hp,
        ev_attack,
        ev_defense,
        ev_speed,
        ev_sp_attack,
        ev_sp_defense,
        item_common,
        item_rare,
        gender_ratio,
        egg_cycles,
        friendship,
        growth_rate,
        egg_group1,
        egg_group2,
        ability1,
        ability2,
        icon_b64,
        front_b64,
        back_b64,
        learnset,
        evolutions,
    })
}

/// Write species data back to species_info.h and the learnset file.
#[command]
pub fn write_species(
    project_path: String,
    species_key: String,
    data: SpeciesData,
) -> Result<(), String> {
    let base = PathBuf::from(&project_path);

    // ── Patch species_info.h ──────────────────────────────────────────────
    let info_path = base.join("src/data/pokemon/species_info.h");
    let mut info_text = fs::read_to_string(&info_path)
        .map_err(|e| format!("Cannot read species_info.h: {e}"))?;

    let (start, end, _) = extract_species_block(&info_text, &species_key)
        .ok_or_else(|| format!("Species {} not found in species_info.h", species_key))?;

    let new_block = build_species_block(&data);
    info_text.replace_range(start..end, &new_block);
    fs::write(&info_path, &info_text)
        .map_err(|e| format!("Cannot write species_info.h: {e}"))?;

    // ── Patch level_up_learnsets.h ────────────────────────────────────────
    let ptrs_path = base.join("src/data/pokemon/level_up_learnset_pointers.h");
    let learnsets_path = base.join("src/data/pokemon/level_up_learnsets.h");

    if let Ok(ptrs_text) = fs::read_to_string(&ptrs_path) {
        if let Some(array_name) = find_learnset_array_name(&ptrs_text, &species_key) {
            let mut learnsets_text = fs::read_to_string(&learnsets_path)
                .map_err(|e| format!("Cannot read level_up_learnsets.h: {e}"))?;
            if let Some((start, end)) = extract_learnset_array(&learnsets_text, &array_name) {
                let new_body = build_learnset_body(&array_name, &data.learnset);
                learnsets_text.replace_range(start..end, &new_body);
                fs::write(&learnsets_path, &learnsets_text)
                    .map_err(|e| format!("Cannot write level_up_learnsets.h: {e}"))?;
            }
        }
    }

    // ── Patch evolution.h ─────────────────────────────────────────────────
    let evo_path = base.join("src/data/pokemon/evolution.h");
    if let Ok(mut evo_text) = fs::read_to_string(&evo_path) {
        if let Some((start, end)) = extract_evo_block_range(&evo_text, &species_key) {
            if data.evolutions.is_empty() {
                evo_text.replace_range(start..end, "");
            } else {
                let new_block = build_evo_block(&species_key, &data.evolutions);
                evo_text.replace_range(start..end, &new_block);
            }
            fs::write(&evo_path, &evo_text)
                .map_err(|e| format!("Cannot write evolution.h: {e}"))?;
        } else if !data.evolutions.is_empty() {
            // Species has no existing evo entry — insert before the closing `};`
            if let Some(close_pos) = evo_text.rfind("};") {
                let new_block = build_evo_block(&species_key, &data.evolutions);
                evo_text.insert_str(close_pos, &new_block);
                fs::write(&evo_path, &evo_text)
                    .map_err(|e| format!("Cannot write evolution.h: {e}"))?;
            }
        }
    }

    Ok(())
}

/// Overwrite a single sprite PNG for a species.
/// `sprite_type` must be one of: "front", "back", "icon".
/// `png_b64` is the raw PNG file encoded as standard base64.
#[command]
pub fn write_species_sprite(
    project_path: String,
    species_key: String,
    sprite_type: String,
    png_b64: String,
) -> Result<(), String> {
    let sprite_dir = PathBuf::from(&project_path)
        .join("graphics/pokemon")
        .join(species_key_to_dir(&species_key));

    fs::create_dir_all(&sprite_dir)
        .map_err(|e| format!("Cannot create sprite directory: {e}"))?;

    let filename = match sprite_type.as_str() {
        "front" => "front.png",
        "back" => "back.png",
        "icon" => "icon.png",
        other => return Err(format!("Unknown sprite type: '{other}'")),
    };

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(&png_b64)
        .map_err(|e| format!("Invalid base64: {e}"))?;

    fs::write(sprite_dir.join(filename), &bytes)
        .map_err(|e| format!("Cannot write {filename}: {e}"))?;

    Ok(())
}

// ─── Convert SPECIES_BULBASAUR → "sBulbasaurLevelUpLearnset" ─────────────────
fn species_key_to_learnset_name(key: &str) -> String {
    let base = key.strip_prefix("SPECIES_").unwrap_or(key);
    let camel: String = base
        .split('_')
        .map(|w| {
            let mut c = w.chars();
            match c.next() {
                None => String::new(),
                Some(f) => f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase(),
            }
        })
        .collect::<Vec<_>>()
        .join("");
    format!("s{}LevelUpLearnset", camel)
}

/// Create a brand-new species entry across all relevant source files.
/// `key_name` is the part after "SPECIES_", e.g. "GARBODOR".
/// Returns the full species key on success ("SPECIES_GARBODOR").
#[command]
pub fn add_species(project_path: String, key_name: String) -> Result<String, String> {
    let key_name = key_name.trim().to_uppercase();

    // Validate: only uppercase letters, digits, underscores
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

    let species_key = format!("SPECIES_{}", key_name);
    let base = PathBuf::from(&project_path);

    // ── 1. include/constants/species.h ───────────────────────────────────────
    let species_h_path = base.join("include/constants/species.h");
    let mut species_text = fs::read_to_string(&species_h_path)
        .map_err(|e| format!("Cannot read species.h: {e}"))?;

    if species_text.contains(&format!("SPECIES_{} ", key_name))
        || species_text.contains(&format!("SPECIES_{}\n", key_name))
    {
        return Err(format!("SPECIES_{} already exists", key_name));
    }

    // Find "#define SPECIES_EGG <N>" and get the current EGG value
    let egg_prefix = "#define SPECIES_EGG ";
    let egg_pos = species_text
        .find(egg_prefix)
        .ok_or("Cannot find SPECIES_EGG in species.h")?;
    let after_egg = &species_text[egg_pos + egg_prefix.len()..];
    let egg_val_end = after_egg
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(after_egg.len());
    let egg_val: u32 = after_egg[..egg_val_end]
        .parse()
        .map_err(|_| "Cannot parse SPECIES_EGG value")?;

    // The new species gets egg_val; EGG moves up to egg_val + 1
    let line_start = species_text[..egg_pos]
        .rfind('\n')
        .map(|p| p + 1)
        .unwrap_or(0);
    let line_end = egg_pos
        + species_text[egg_pos..]
            .find('\n')
            .map(|p| p + 1)
            .unwrap_or(species_text.len() - egg_pos);
    let new_lines = format!(
        "#define {} {}\n#define SPECIES_EGG {}\n",
        species_key,
        egg_val,
        egg_val + 1
    );
    species_text.replace_range(line_start..line_end, &new_lines);
    fs::write(&species_h_path, &species_text)
        .map_err(|e| format!("Cannot write species.h: {e}"))?;

    // ── 2. src/data/pokemon/species_info.h ───────────────────────────────────
    let info_path = base.join("src/data/pokemon/species_info.h");
    let mut info_text = fs::read_to_string(&info_path)
        .map_err(|e| format!("Cannot read species_info.h: {e}"))?;

    let close_pos = info_text
        .rfind("};")
        .ok_or("Cannot find closing }; in species_info.h")?;

    let default_block = format!(
        r#"
    [{key}] =
    {{
        .baseHP        = 50,
        .baseAttack    = 50,
        .baseDefense   = 50,
        .baseSpeed     = 50,
        .baseSpAttack  = 50,
        .baseSpDefense = 50,
        .types = {{TYPE_NORMAL, TYPE_NORMAL}},
        .catchRate = 45,
        .expYield = 64,
        .evYield_HP        = 0,
        .evYield_Attack    = 0,
        .evYield_Defense   = 0,
        .evYield_Speed     = 0,
        .evYield_SpAttack  = 0,
        .evYield_SpDefense = 0,
        .itemCommon = ITEM_NONE,
        .itemRare = ITEM_NONE,
        .genderRatio = PERCENT_FEMALE(50),
        .eggCycles = 20,
        .friendship = 70,
        .growthRate = GROWTH_MEDIUM_FAST,
        .eggGroups = {{EGG_GROUP_NO_EGGS_DISCOVERED, EGG_GROUP_NO_EGGS_DISCOVERED}},
        .abilities = {{ABILITY_NONE, ABILITY_NONE}},
        .safariZoneFleeRate = 0,
        .bodyColor = BODY_COLOR_BLACK,
        .noFlip = FALSE,
    }},
"#,
        key = species_key
    );
    info_text.insert_str(close_pos, &default_block);
    fs::write(&info_path, &info_text)
        .map_err(|e| format!("Cannot write species_info.h: {e}"))?;

    // ── 3. src/data/pokemon/level_up_learnsets.h ─────────────────────────────
    let learnsets_path = base.join("src/data/pokemon/level_up_learnsets.h");
    let mut learnsets_text = fs::read_to_string(&learnsets_path)
        .map_err(|e| format!("Cannot read level_up_learnsets.h: {e}"))?;
    let array_name = species_key_to_learnset_name(&species_key);
    let learnset_block = format!(
        "\nstatic const u16 {}[] = {{\n    LEVEL_UP_END\n}};\n",
        array_name
    );
    learnsets_text.push_str(&learnset_block);
    fs::write(&learnsets_path, &learnsets_text)
        .map_err(|e| format!("Cannot write level_up_learnsets.h: {e}"))?;

    // ── 4. src/data/pokemon/level_up_learnset_pointers.h ─────────────────────
    let ptrs_path = base.join("src/data/pokemon/level_up_learnset_pointers.h");
    let mut ptrs_text = fs::read_to_string(&ptrs_path)
        .map_err(|e| format!("Cannot read level_up_learnset_pointers.h: {e}"))?;
    let ptrs_close = ptrs_text
        .rfind("};")
        .ok_or("Cannot find closing }; in level_up_learnset_pointers.h")?;
    let ptr_entry = format!("    [{}] = {},\n", species_key, array_name);
    ptrs_text.insert_str(ptrs_close, &ptr_entry);
    fs::write(&ptrs_path, &ptrs_text)
        .map_err(|e| format!("Cannot write level_up_learnset_pointers.h: {e}"))?;

    Ok(species_key)
}
