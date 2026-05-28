/**
 * analysis.rs — Phase 15 Balance & Analysis Tools
 *
 * Command:
 *   build_analysis_report(project_path) → AnalysisReport
 *
 * Produces:
 *   1. Encounter heatmap  — per-map species diversity + avg-level
 *   2. Level curve        — all trainer mons sorted by trainer index
 *   3. Type coverage      — per-type offensive slot counts across all trainers
 *   4. Encounter species  — global species appearance frequency in the wild
 */
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

// ─── Output types ─────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct EncounterMapStat {
    pub map: String,
    /// Encounter rate (0-100) from land_mons; 0 if only water/fishing
    pub land_rate: u8,
    /// Unique species count across all slot types
    pub unique_species: usize,
    /// Average level across all slots (rounded)
    pub avg_level: u8,
    /// Min level seen
    pub min_level: u8,
    /// Max level seen
    pub max_level: u8,
    /// Distinct species list (sorted)
    pub species: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LevelCurvePoint {
    /// Trainer key e.g. "TRAINER_BROCK_1"
    pub trainer_key: String,
    /// Display name e.g. "BROCK"
    pub trainer_name: String,
    /// Pokémon species
    pub species: String,
    pub level: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct WildSpeciesFreq {
    pub species: String,
    pub appearances: u32,
    /// Maps where this species appears
    pub maps: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TrainerCount {
    pub trainer_key: String,
    pub trainer_name: String,
    pub party_size: usize,
    pub avg_level: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct AnalysisReport {
    pub encounter_stats: Vec<EncounterMapStat>,
    pub level_curve: Vec<LevelCurvePoint>,
    pub wild_species_freq: Vec<WildSpeciesFreq>,
    pub trainer_counts: Vec<TrainerCount>,
    pub total_trainers: usize,
    pub total_encounter_maps: usize,
}

// ─── Internal parsing types ───────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
struct WildMon {
    min_level: u8,
    max_level: u8,
    species: String,
}

#[derive(Debug, Deserialize)]
struct WildTable {
    encounter_rate: u8,
    mons: Vec<WildMon>,
}

#[derive(Debug, Deserialize)]
struct EncounterEntry {
    map: String,
    #[serde(default)] land_mons: Option<WildTable>,
    #[serde(default)] water_mons: Option<WildTable>,
    #[serde(default)] rock_smash_mons: Option<WildTable>,
    #[serde(default)] fishing_mons: Option<WildTable>,
}

#[derive(Debug, Deserialize)]
struct EncounterGroup {
    #[serde(default)] for_maps: bool,
    encounters: Vec<EncounterEntry>,
}

#[derive(Debug, Deserialize)]
struct EncounterFile {
    wild_encounter_groups: Vec<EncounterGroup>,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/// Parse trainer list from src/data/trainers.h + src/data/trainer_parties.h.
/// Returns Vec<(key, name, Vec<(species, level)>)>.
fn read_all_trainers(project_path: &str) -> Vec<(String, String, Vec<(String, u8)>)> {
    let trainers_h = PathBuf::from(project_path).join("src/data/trainers.h");
    let parties_h  = PathBuf::from(project_path).join("src/data/trainer_parties.h");

    let Ok(trainers_text) = fs::read_to_string(&trainers_h) else { return vec![]; };
    let Ok(parties_text)  = fs::read_to_string(&parties_h)  else { return vec![]; };

    // Build array_name → Vec<(species, level)> from trainer_parties.h
    // We look for patterns like:
    //   static const struct TrainerMonNoItem sParty_Brock1[] = {
    //     {.iv = 0, .lvl = 12, .species = SPECIES_GEODUDE},
    // Re: species/level extraction only — ignore ivs/items/moves.
    let mut party_map: HashMap<String, Vec<(String, u8)>> = HashMap::new();
    let mut current_array = String::new();
    let mut current_level: u8 = 1;
    for line in parties_text.lines() {
        let t = line.trim();
        // Array declaration: `static const struct TrainerMonXxx sParty_Name[] = {`
        if (t.contains("static const struct") || t.contains("static struct")) && t.contains("[]") {
            // Take the token immediately before `[]`
            if let Some(bracket) = t.find("[]") {
                let before = t[..bracket].trim();
                let arr: String = before.chars().rev()
                    .take_while(|c| c.is_alphanumeric() || *c == '_')
                    .collect::<String>()
                    .chars().rev().collect();
                if !arr.is_empty() {
                    current_array = arr;
                    current_level = 1;
                }
            }
        }
        if !current_array.is_empty() {
            // Track level on its own line: `.lvl = 12,`
            if let Some(lvl) = extract_field(t, ".lvl").or_else(|| extract_field(t, ".level")) {
                current_level = lvl as u8;
            }
            // Species line: `.species = SPECIES_GEODUDE,`
            if t.contains(".species") {
                let species = extract_str_field(t, ".species").unwrap_or_default();
                if !species.is_empty() && species != "SPECIES_NONE" {
                    party_map.entry(current_array.clone()).or_default().push((species, current_level));
                }
            }
        }
    }

    // Now parse trainers.h for trainer key/name/party_array
    // Pattern: `[TRAINER_X] = { .trainerName = _("NAME"), .partyType = ..., .party = { .NoItemDefaultMoves = sParty_X } }`
    let mut result: Vec<(String, String, Vec<(String, u8)>)> = vec![];
    let mut in_block = false;
    let mut key = String::new();
    let mut block_buf = String::new();

    for line in trainers_text.lines() {
        let t = line.trim();
        if t.starts_with('[') && t.contains("TRAINER_") {
            if let Some(end) = t.find(']') {
                key = t[1..end].to_string();
                in_block = true;
                block_buf.clear();
            }
        }
        if in_block {
            block_buf.push(' ');
            block_buf.push_str(t);
        }
        // End of block — only a standalone `},` line closes a trainer entry
        if in_block && t == "}," {
            // Extract name
            let tname = extract_quoted(&block_buf, ".trainerName")
                .unwrap_or_else(|| key.strip_prefix("TRAINER_").unwrap_or(&key).to_string());
            // Extract party array name
            let party = extract_party_array(&block_buf)
                .and_then(|arr| party_map.get(&arr))
                .cloned()
                .unwrap_or_default();
            result.push((key.clone(), tname, party));
            in_block = false;
            block_buf.clear();
        }
    }
    result
}

fn extract_field(line: &str, field: &str) -> Option<u32> {
    let pos = line.find(field)?;
    let rest = &line[pos + field.len()..];
    let num_str: String = rest.trim_start_matches(|c: char| c == ' ' || c == '=')
        .chars().take_while(|c| c.is_ascii_digit()).collect();
    num_str.parse().ok()
}

fn extract_str_field(line: &str, field: &str) -> Option<String> {
    let pos = line.find(field)?;
    let rest = line[pos + field.len()..].trim_start_matches(|c: char| c == ' ' || c == '=');
    let val: String = rest.chars().take_while(|c| !c.is_whitespace() && *c != ',' && *c != '}').collect();
    Some(val)
}

fn extract_quoted(block: &str, field: &str) -> Option<String> {
    let pos = block.find(field)?;
    let rest = &block[pos + field.len()..];
    let open = rest.find('"')?;
    let close = rest[open + 1..].find('"')?;
    Some(rest[open + 1..open + 1 + close].to_string())
}

fn extract_party_array(block: &str) -> Option<String> {
    // Match `.party = NO_ITEM_DEFAULT_MOVES(sParty_X)` or any variant macro
    // The macro always ends with `(sParty_Name)` so we look for `.party =` then
    // extract the identifier inside the last `(...)` before the closing `)}`.
    let party_pos = block.find(".party =")?;
    let rest = &block[party_pos + 8..];
    // Find opening paren of the macro argument
    let open = rest.find('(')?;
    let close = rest[open + 1..].find(')')?;
    let arr: String = rest[open + 1..open + 1 + close]
        .chars()
        .take_while(|c| c.is_alphanumeric() || *c == '_')
        .collect();
    if arr.is_empty() { None } else { Some(arr) }
}

// ─── Command ──────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn build_analysis_report(project_path: String) -> Result<AnalysisReport, String> {
    // 1. Load wild encounters
    let enc_path = PathBuf::from(&project_path).join("src/data/wild_encounters.json");
    let enc_text = fs::read_to_string(&enc_path)
        .map_err(|e| format!("Cannot read wild_encounters.json: {e}"))?;
    let enc_file: EncounterFile = serde_json::from_str(&enc_text)
        .map_err(|e| format!("Cannot parse wild_encounters.json: {e}"))?;

    let encounters: Vec<EncounterEntry> = enc_file.wild_encounter_groups
        .into_iter()
        .find(|g| g.for_maps)
        .map(|g| g.encounters)
        .unwrap_or_default();

    // 2. Build encounter_stats + wild species frequency
    let mut encounter_stats: Vec<EncounterMapStat> = Vec::new();
    let mut species_maps: HashMap<String, Vec<String>> = HashMap::new(); // species → [maps]
    let mut species_count: HashMap<String, u32> = HashMap::new();

    for enc in &encounters {
        let all_tables: Vec<&WildTable> = [
            enc.land_mons.as_ref(),
            enc.water_mons.as_ref(),
            enc.rock_smash_mons.as_ref(),
            enc.fishing_mons.as_ref(),
        ].into_iter().flatten().collect();

        if all_tables.is_empty() { continue; }

        let land_rate = enc.land_mons.as_ref().map(|t| t.encounter_rate).unwrap_or(0);

        let mut levels: Vec<u8> = Vec::new();
        let mut unique: std::collections::HashSet<String> = std::collections::HashSet::new();

        for table in &all_tables {
            for mon in &table.mons {
                levels.push(mon.min_level);
                levels.push(mon.max_level);
                unique.insert(mon.species.clone());
                *species_count.entry(mon.species.clone()).or_insert(0) += 1;
                species_maps.entry(mon.species.clone()).or_default().push(enc.map.clone());
            }
        }

        let (min_level, max_level, avg_level) = if levels.is_empty() {
            (0, 0, 0)
        } else {
            let min = *levels.iter().min().unwrap();
            let max = *levels.iter().max().unwrap();
            let avg = (levels.iter().map(|&l| l as u32).sum::<u32>() / levels.len() as u32) as u8;
            (min, max, avg)
        };

        let mut species_sorted: Vec<String> = unique.into_iter().collect();
        species_sorted.sort();

        let map_display = enc.map.replace("MAP_", "");

        encounter_stats.push(EncounterMapStat {
            map: map_display,
            land_rate,
            unique_species: species_sorted.len(),
            avg_level,
            min_level,
            max_level,
            species: species_sorted,
        });
    }

    encounter_stats.sort_by(|a, b| a.map.cmp(&b.map));

    // Build wild_species_freq
    let mut wild_species_freq: Vec<WildSpeciesFreq> = species_count
        .iter()
        .map(|(species, &appearances)| {
            let mut maps = species_maps.get(species).cloned().unwrap_or_default();
            maps.sort();
            maps.dedup();
            WildSpeciesFreq {
                species: species.replace("SPECIES_", ""),
                appearances,
                maps,
            }
        })
        .collect();
    wild_species_freq.sort_by(|a, b| b.appearances.cmp(&a.appearances).then(a.species.cmp(&b.species)));

    // 3. Load trainers
    let trainer_data = read_all_trainers(&project_path);
    let total_trainers = trainer_data.len();

    // Build level_curve
    let mut level_curve: Vec<LevelCurvePoint> = Vec::new();
    let mut trainer_counts: Vec<TrainerCount> = Vec::new();

    for (key, tname, party) in &trainer_data {
        if party.is_empty() { continue; }

        let avg_level = if party.is_empty() {
            0
        } else {
            (party.iter().map(|(_, l)| *l as u32).sum::<u32>() / party.len() as u32) as u8
        };

        trainer_counts.push(TrainerCount {
            trainer_key: key.clone(),
            trainer_name: tname.clone(),
            party_size: party.len(),
            avg_level,
        });

        for (species, level) in party {
            level_curve.push(LevelCurvePoint {
                trainer_key: key.clone(),
                trainer_name: tname.clone(),
                species: species.replace("SPECIES_", ""),
                level: *level,
            });
        }
    }

    // Sort level curve by trainer index (insertion order from file is already stable)
    // trainer_counts: sort by avg_level desc for "toughest trainers" view
    trainer_counts.sort_by(|a, b| b.avg_level.cmp(&a.avg_level));

    Ok(AnalysisReport {
        encounter_stats,
        level_curve,
        wild_species_freq,
        trainer_counts,
        total_trainers,
        total_encounter_maps: encounters.len(),
    })
}
