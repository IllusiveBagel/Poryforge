/**
 * items.rs — Phase 5 item editor commands
 *
 * Commands:
 *   read_item_list(project_path)             → Vec<ItemEntry>
 *   write_item(project_path, key, data)      → ()
 *
 * Data source: src/data/items.json
 * Format: JSON array of item objects
 */
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::command;

// ─── Types ────────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ItemEntry {
    pub item_id: String,         // "ITEM_MASTER_BALL"
    pub name: String,            // "MASTER BALL"
    pub price: u32,
    pub pocket: String,
    pub hold_effect: String,
    pub hold_effect_param: u32,
    pub description: String,
    pub battle_usage: u32,
    pub field_use_func: String,
    pub battle_use_func: String,
    pub secondary_id: u32,
    pub importance: u32,
}

// ─── Commands ─────────────────────────────────────────────────────────────────

#[command]
pub fn read_item_list(project_path: String) -> Result<Vec<ItemEntry>, String> {
    let path = PathBuf::from(&project_path).join("src/data/items.json");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read items.json: {e}"))?;

    let json: Value = serde_json::from_str(&text)
        .map_err(|e| format!("Cannot parse items.json: {e}"))?;

    let items_array = json["items"]
        .as_array()
        .ok_or("items.json is missing 'items' array")?;

    let mut entries = Vec::new();
    for item in items_array {
        let item_id = item["itemId"]
            .as_str()
            .unwrap_or("")
            .to_string();
        if item_id.is_empty() || item_id == "ITEM_NONE" {
            continue;
        }
        entries.push(ItemEntry {
            item_id,
            name: item["english"].as_str().unwrap_or("").to_string(),
            price: item["price"].as_u64().unwrap_or(0) as u32,
            pocket: item["pocket"].as_str().unwrap_or("").to_string(),
            hold_effect: item["holdEffect"].as_str().unwrap_or("HOLD_EFFECT_NONE").to_string(),
            hold_effect_param: item["holdEffectParam"].as_u64().unwrap_or(0) as u32,
            description: item["description_english"].as_str().unwrap_or("").to_string(),
            battle_usage: item["battleUsage"].as_u64().unwrap_or(0) as u32,
            field_use_func: item["fieldUseFunc"].as_str().unwrap_or("NULL").to_string(),
            battle_use_func: item["battleUseFunc"].as_str().unwrap_or("NULL").to_string(),
            secondary_id: item["secondaryId"].as_u64().unwrap_or(0) as u32,
            importance: item["importance"].as_u64().unwrap_or(0) as u32,
        });
    }

    Ok(entries)
}

#[command]
pub fn write_item(project_path: String, data: ItemEntry) -> Result<(), String> {
    let path = PathBuf::from(&project_path).join("src/data/items.json");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("Cannot read items.json: {e}"))?;

    let mut json: Value = serde_json::from_str(&text)
        .map_err(|e| format!("Cannot parse items.json: {e}"))?;

    let items_array = json["items"]
        .as_array_mut()
        .ok_or("items.json is missing 'items' array")?;

    let target_id = &data.item_id;
    for item in items_array.iter_mut() {
        if item["itemId"].as_str() == Some(target_id.as_str()) {
            item["price"] = Value::from(data.price);
            item["english"] = Value::from(data.name.as_str());
            item["pocket"] = Value::from(data.pocket.as_str());
            item["holdEffect"] = Value::from(data.hold_effect.as_str());
            item["holdEffectParam"] = Value::from(data.hold_effect_param);
            item["description_english"] = Value::from(data.description.as_str());
            item["battleUsage"] = Value::from(data.battle_usage);
            item["fieldUseFunc"] = Value::from(data.field_use_func.as_str());
            item["battleUseFunc"] = Value::from(data.battle_use_func.as_str());
            item["secondaryId"] = Value::from(data.secondary_id);
            item["importance"] = Value::from(data.importance);
            break;
        }
    }

    let new_text = serde_json::to_string_pretty(&json)
        .map_err(|e| format!("Cannot serialize items.json: {e}"))?;
    fs::write(&path, new_text).map_err(|e| format!("Cannot write items.json: {e}"))?;
    Ok(())
}

/// Create a brand-new item entry in items.h and items.json.
/// `key_name` is the part after "ITEM_", e.g. "SUPER_POTION".
/// Returns the full item key ("ITEM_SUPER_POTION").
#[command]
pub fn add_item(project_path: String, key_name: String) -> Result<String, String> {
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

    let item_key = format!("ITEM_{}", key_name);
    let base = PathBuf::from(&project_path);

    // ── 1. include/constants/items.h ─────────────────────────────────────────
    let items_h_path = base.join("include/constants/items.h");
    let mut items_text = fs::read_to_string(&items_h_path)
        .map_err(|e| format!("Cannot read items.h: {e}"))?;

    if items_text.contains(&format!("ITEM_{} ", key_name))
        || items_text.contains(&format!("ITEM_{}\n", key_name))
    {
        return Err(format!("ITEM_{} already exists", key_name));
    }

    // Find "#define ITEMS_COUNT N" and extract N
    let count_prefix = "#define ITEMS_COUNT ";
    let count_pos = items_text
        .find(count_prefix)
        .ok_or("Cannot find ITEMS_COUNT in items.h")?;
    let after_count = &items_text[count_pos + count_prefix.len()..];
    let count_end = after_count
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(after_count.len());
    let count_val: u32 = after_count[..count_end]
        .parse()
        .map_err(|_| "Cannot parse ITEMS_COUNT value")?;

    let line_start = items_text[..count_pos]
        .rfind('\n')
        .map(|p| p + 1)
        .unwrap_or(0);
    let line_end = count_pos
        + items_text[count_pos..]
            .find('\n')
            .map(|p| p + 1)
            .unwrap_or(items_text.len() - count_pos);

    let new_lines = format!(
        "#define {} {}\n#define ITEMS_COUNT {}\n",
        item_key,
        count_val,
        count_val + 1
    );
    items_text.replace_range(line_start..line_end, &new_lines);
    fs::write(&items_h_path, &items_text)
        .map_err(|e| format!("Cannot write items.h: {e}"))?;

    // ── 2. src/data/items.json ───────────────────────────────────────────────
    let json_path = base.join("src/data/items.json");
    let json_text = fs::read_to_string(&json_path)
        .map_err(|e| format!("Cannot read items.json: {e}"))?;
    let mut json: Value = serde_json::from_str(&json_text)
        .map_err(|e| format!("Cannot parse items.json: {e}"))?;

    let items_array = json["items"]
        .as_array_mut()
        .ok_or("items.json is missing 'items' array")?;

    // Display name: "MY_ITEM" → "MY ITEM"
    let display_name = key_name.replace('_', " ");

    let new_item = serde_json::json!({
        "itemId": item_key,
        "english": display_name,
        "price": 100,
        "pocket": "POCKET_ITEMS",
        "type": "ITEM_TYPE_BAG_MENU",
        "holdEffect": "HOLD_EFFECT_NONE",
        "holdEffectParam": 0,
        "description_english": "",
        "importance": 0,
        "registrability": 0,
        "fieldUseFunc": "NULL",
        "battleUsage": 0,
        "battleUseFunc": "NULL",
        "secondaryId": 0
    });
    items_array.push(new_item);

    let new_json_text = serde_json::to_string_pretty(&json)
        .map_err(|e| format!("Cannot serialize items.json: {e}"))?;
    fs::write(&json_path, new_json_text)
        .map_err(|e| format!("Cannot write items.json: {e}"))?;

    Ok(item_key)
}
