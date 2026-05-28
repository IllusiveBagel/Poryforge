use std::fs;
use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use tauri::command;

// ── JSON shape mirrors wild_encounters.json exactly ──────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WildMon {
    pub min_level: u8,
    pub max_level: u8,
    pub species: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WildTable {
    pub encounter_rate: u8,
    pub mons: Vec<WildMon>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rates: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncounterEntry {
    pub map: String,
    pub base_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub land_mons: Option<WildTable>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water_mons: Option<WildTable>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rock_smash_mons: Option<WildTable>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fishing_mons: Option<WildTable>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct EncounterListEntry {
    pub map: String,
    pub base_label: String,
}

// Top-level file shape — we only care about the first group (gWildMonHeaders)
#[derive(Debug, Serialize, Deserialize)]
struct WildEncounterGroup {
    pub label: String,
    #[serde(default)]
    pub for_maps: bool,
    #[serde(default)]
    pub fields: serde_json::Value,
    pub encounters: Vec<EncounterEntry>,
}

#[derive(Debug, Serialize, Deserialize)]
struct WildEncounterFile {
    pub wild_encounter_groups: Vec<WildEncounterGroup>,
}

fn encounters_path(project_path: &str) -> PathBuf {
    PathBuf::from(project_path)
        .join("src")
        .join("data")
        .join("wild_encounters.json")
}

fn read_file(project_path: &str) -> Result<WildEncounterFile, String> {
    let path = encounters_path(project_path);
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read wild_encounters.json: {e}"))?;
    serde_json::from_str::<WildEncounterFile>(&text)
        .map_err(|e| format!("Cannot parse wild_encounters.json: {e}"))
}

fn write_file(project_path: &str, file: &WildEncounterFile) -> Result<(), String> {
    let path = encounters_path(project_path);
    let text = serde_json::to_string_pretty(file)
        .map_err(|e| format!("Cannot serialize encounters: {e}"))?;
    fs::write(&path, text).map_err(|e| format!("Cannot write wild_encounters.json: {e}"))
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// Returns the flat list of {map, base_label} for the map-picker sidebar.
#[command]
pub fn read_encounter_list(project_path: String) -> Result<Vec<EncounterListEntry>, String> {
    let file = read_file(&project_path)?;
    // Use the first group that has for_maps == true; fall back to index 0.
    let group = file
        .wild_encounter_groups
        .into_iter()
        .find(|g| g.for_maps)
        .ok_or("No for_maps encounter group found")?;

    Ok(group
        .encounters
        .into_iter()
        .map(|e| EncounterListEntry {
            map: e.map,
            base_label: e.base_label,
        })
        .collect())
}

/// Returns the full EncounterEntry for a specific map name.
#[command]
pub fn read_encounter(project_path: String, map: String) -> Result<EncounterEntry, String> {
    let file = read_file(&project_path)?;
    let group = file
        .wild_encounter_groups
        .into_iter()
        .find(|g| g.for_maps)
        .ok_or("No for_maps encounter group found")?;

    group
        .encounters
        .into_iter()
        .find(|e| e.map == map)
        .ok_or_else(|| format!("No encounter entry for map '{map}'"))
}

/// Writes back a modified EncounterEntry, replacing the matching entry in the file.
#[command]
pub fn write_encounter(project_path: String, entry: EncounterEntry) -> Result<(), String> {
    let mut file = read_file(&project_path)?;

    let group = file
        .wild_encounter_groups
        .iter_mut()
        .find(|g| g.for_maps)
        .ok_or("No for_maps encounter group found")?;

    let slot = group
        .encounters
        .iter_mut()
        .find(|e| e.map == entry.map)
        .ok_or_else(|| format!("No encounter entry for map '{}'", entry.map))?;

    *slot = entry;

    write_file(&project_path, &file)
}

/// Adds a brand-new (empty) encounter entry for `map_id` to the for_maps group.
/// Returns an error if an entry for that map already exists.
#[command]
pub fn create_encounter(
    project_path: String,
    map_id: String,
    base_label: String,
) -> Result<(), String> {
    let mut file = read_file(&project_path)?;

    let group = file
        .wild_encounter_groups
        .iter_mut()
        .find(|g| g.for_maps)
        .ok_or("No for_maps encounter group found")?;

    if group.encounters.iter().any(|e| e.map == map_id) {
        return Err(format!("Encounter entry for '{}' already exists", map_id));
    }

    group.encounters.push(EncounterEntry {
        map: map_id,
        base_label,
        land_mons: None,
        water_mons: None,
        rock_smash_mons: None,
        fishing_mons: None,
    });

    write_file(&project_path, &file)
}
