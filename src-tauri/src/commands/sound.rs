use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SongInfo {
    /// Constant name, e.g. "MUS_CELADON"
    pub name: String,
    /// Numeric ID from songs.h
    pub id: u16,
    /// Original JP internal name from comment, e.g. "MUS_GUREN"
    pub internal_name: String,
    /// Whether sound/songs/midi/{snake_name}.mid exists
    pub has_midi: bool,
    /// "BGM" for MUS_ entries, "SE" for SE_ entries
    pub category: String,
}

/// Parse include/constants/songs.h and return all song constants.
#[tauri::command]
pub fn list_songs(project_path: String) -> Vec<SongInfo> {
    let songs_h = Path::new(&project_path)
        .join("include/constants/songs.h");
    let midi_dir = Path::new(&project_path)
        .join("sound/songs/midi");

    let text = match std::fs::read_to_string(&songs_h) {
        Ok(t) => t,
        Err(_) => return vec![],
    };

    let mut songs = Vec::new();

    for line in text.lines() {
        let line = line.trim();
        if !line.starts_with("#define ") {
            continue;
        }
        let rest = &line[8..]; // after "#define "
        let parts: Vec<&str> = rest.splitn(2, |c: char| c.is_whitespace()).collect();
        if parts.len() < 2 {
            continue;
        }
        let name = parts[0].trim().to_string();
        if !name.starts_with("MUS_") && !name.starts_with("SE_") {
            continue;
        }
        // Parse the rest: "  279 // MUS_GUREN"
        let remainder = parts[1].trim();
        let (num_part, comment_part) = match remainder.find("//") {
            Some(idx) => (remainder[..idx].trim(), remainder[idx + 2..].trim()),
            None => (remainder, ""),
        };
        let id: u16 = match num_part.trim().parse() {
            Ok(n) => n,
            Err(_) => continue,
        };
        let internal_name = comment_part.trim().to_string();
        let snake_name = name.to_lowercase();
        let midi_path = midi_dir.join(format!("{}.mid", snake_name));
        let has_midi = midi_path.exists();
        let category = if name.starts_with("MUS_") { "BGM" } else { "SE" }.to_string();

        songs.push(SongInfo { name, id, internal_name, has_midi, category });
    }

    // Sort by id
    songs.sort_by_key(|s| s.id);
    songs
}

/// Return the raw .mid file for a song as a base64 data URL.
/// `song_name` should be the lowercase constant name, e.g. "mus_celadon".
#[tauri::command]
pub fn get_song_midi(project_path: String, song_name: String) -> Option<String> {
    let snake = song_name.to_lowercase();
    let path = Path::new(&project_path)
        .join("sound/songs/midi")
        .join(format!("{}.mid", snake));

    let bytes = std::fs::read(&path).ok()?;
    let b64 = B64.encode(&bytes);
    Some(format!("data:audio/midi;base64,{}", b64))
}
