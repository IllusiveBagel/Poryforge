use std::fs;
use std::path::Path;

// ─── CRC32 (IEEE 802.3, no external dependency) ───────────────────────────────

fn crc32(data: &[u8]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        let mut t = [0u32; 256];
        for i in 0u32..256 {
            let mut c = i;
            for _ in 0..8 {
                if c & 1 != 0 { c = 0xEDB88320 ^ (c >> 1); } else { c >>= 1; }
            }
            t[i as usize] = c;
        }
        t
    });

    let mut crc = !0u32;
    for &b in data {
        crc = table[((crc ^ b as u32) & 0xFF) as usize] ^ (crc >> 8);
    }
    !crc
}

// ─── IPS ─────────────────────────────────────────────────────────────────────

/// Generate an IPS patch from `source` → `target`.
///
/// Spec constraints:
/// - Offsets are 24-bit big-endian (max 16 MiB). Unchanged in FRLG (≤16 MiB).
/// - Record offset 0x454F46 is reserved as the EOF marker; any diff at that
///   exact position is folded into the next record.
/// - Data-length of 0x0000 means RLE: followed by u16 run-length + u8 value.
/// - Records split at 0xFFFF data bytes maximum.
fn generate_ips(source: &[u8], target: &[u8]) -> Vec<u8> {
    let len = target.len();
    let src_len = source.len();

    let mut patch = b"PATCH".to_vec();
    let mut i = 0usize;

    while i < len {
        // Skip matching bytes
        let src_byte = |pos: usize| -> u8 { if pos < src_len { source[pos] } else { 0 } };
        if target[i] == src_byte(i) {
            i += 1;
            continue;
        }

        // Start of a changed run
        let run_start = i;

        // Collect changed bytes — stop at 0xFFFF to stay within record size, and
        // skip the reserved EOF-marker offset (0x454F46 = 4538182).
        let mut data: Vec<u8> = Vec::new();
        while i < len && data.len() < 0xFFFF {
            // Avoid writing a record that starts exactly at the EOF marker offset
            if run_start == 0x454F46 {
                i += 1;
                break;
            }
            if target[i] == src_byte(i) && data.len() >= 4 {
                // Stop at a run of ≥4 equal bytes (not worth including)
                break;
            }
            data.push(target[i]);
            i += 1;
        }

        if data.is_empty() {
            continue;
        }

        let offset = run_start as u32;

        // Attempt RLE compression if all bytes are the same value
        if data.len() >= 4 && data.windows(2).all(|w| w[0] == w[1]) {
            let val = data[0];
            let run_len = data.len() as u16;
            // RLE record: offset(3) | 0x0000(2) | run_len(2) | val(1)
            patch.push((offset >> 16) as u8);
            patch.push((offset >> 8) as u8);
            patch.push(offset as u8);
            patch.push(0x00);
            patch.push(0x00);
            patch.push((run_len >> 8) as u8);
            patch.push(run_len as u8);
            patch.push(val);
        } else {
            let data_len = data.len() as u16;
            patch.push((offset >> 16) as u8);
            patch.push((offset >> 8) as u8);
            patch.push(offset as u8);
            patch.push((data_len >> 8) as u8);
            patch.push(data_len as u8);
            patch.extend_from_slice(&data);
        }
    }

    patch.extend_from_slice(b"EOF");
    patch
}

// ─── BPS ─────────────────────────────────────────────────────────────────────

/// Variable-length integer encoding used by BPS.
/// Encodes n as: while n >= 0x80: write (n & 0x7F | 0x80), n >>= 7; write n.
fn bps_vint(out: &mut Vec<u8>, mut n: u64) {
    loop {
        let byte = n & 0x7F;
        n >>= 7;
        if n == 0 {
            out.push(byte as u8);
            break;
        } else {
            out.push((byte | 0x80) as u8);
        }
    }
}

/// Generate a BPS patch (Beat Patch System v1) from `source` → `target`.
///
/// Uses SourceRead for spans where source == target and TargetRead for changed
/// spans. This is not size-optimal but produces a fully conformant patch.
fn generate_bps(source: &[u8], target: &[u8]) -> Vec<u8> {
    let src_len = source.len();
    let tgt_len = target.len();

    let src_byte = |pos: usize| -> u8 { if pos < src_len { source[pos] } else { 0x00 } };

    // ── Encode actions into a temp buffer ──
    let mut actions: Vec<u8> = Vec::new();
    let mut i = 0usize;

    while i < tgt_len {
        // Measure matching run (SourceRead)
        let match_start = i;
        while i < tgt_len && target[i] == src_byte(i) {
            i += 1;
        }
        let match_len = i - match_start;

        if match_len > 0 {
            // Emit SourceRead: action = (length - 1) << 2 | 0
            bps_vint(&mut actions, ((match_len as u64 - 1) << 2) | 0);
        }

        if i >= tgt_len {
            break;
        }

        // Measure differing run (TargetRead)
        let diff_start = i;
        while i < tgt_len && target[i] != src_byte(i) {
            i += 1;
        }
        let diff_len = i - diff_start;

        if diff_len > 0 {
            // Emit TargetRead: action = (length - 1) << 2 | 1, followed by data
            bps_vint(&mut actions, ((diff_len as u64 - 1) << 2) | 1);
            actions.extend_from_slice(&target[diff_start..diff_start + diff_len]);
        }
    }

    // ── Assemble patch ──
    let mut patch: Vec<u8> = Vec::new();

    // Header
    patch.extend_from_slice(b"BPS1");

    // Source size, target size, metadata size (0)
    bps_vint(&mut patch, src_len as u64);
    bps_vint(&mut patch, tgt_len as u64);
    bps_vint(&mut patch, 0); // no metadata

    // Actions
    patch.extend_from_slice(&actions);

    // Checksums (4 bytes each, LE u32)
    let src_crc = crc32(source);
    let tgt_crc = crc32(target);
    let patch_crc = crc32(&patch); // over everything so far

    patch.extend_from_slice(&src_crc.to_le_bytes());
    patch.extend_from_slice(&tgt_crc.to_le_bytes());
    patch.extend_from_slice(&patch_crc.to_le_bytes());

    patch
}

// ─── Command ──────────────────────────────────────────────────────────────────

/// Generate an IPS or BPS patch file.
///
/// `base_rom_path`: path to the original, unmodified ROM.
/// `format`: `"ips"` or `"bps"`.
/// `dest_path`: where to write the output patch.
///
/// The built ROM is always `{project_path}/pokefirered.gba`.
#[tauri::command]
pub fn create_patch(
    project_path: String,
    base_rom_path: String,
    format: String,
    dest_path: String,
) -> Result<PatchInfo, String> {
    // Validate format early
    if format != "ips" && format != "bps" {
        return Err(format!("Unknown patch format '{}'", format));
    }

    let built_rom = Path::new(&project_path).join("pokefirered.gba");

    let source = fs::read(&base_rom_path)
        .map_err(|e| format!("Failed to read base ROM: {}", e))?;
    let target = fs::read(&built_rom)
        .map_err(|e| format!("Failed to read built ROM: {}", e))?;

    if source.len() > 0x1000000 && format == "ips" {
        return Err("IPS format only supports ROMs up to 16 MiB".to_string());
    }

    let patch_bytes = match format.as_str() {
        "ips" => generate_ips(&source, &target),
        "bps" => generate_bps(&source, &target),
        _ => unreachable!(),
    };

    let patch_size = patch_bytes.len();
    fs::write(&dest_path, patch_bytes)
        .map_err(|e| format!("Failed to write patch: {}", e))?;

    // Count modified bytes for the summary
    let modified = source
        .iter()
        .zip(target.iter())
        .filter(|(a, b)| a != b)
        .count()
        + target.len().saturating_sub(source.len());

    Ok(PatchInfo {
        format,
        patch_size,
        modified_bytes: modified,
    })
}

#[derive(serde::Serialize)]
pub struct PatchInfo {
    pub format: String,
    pub patch_size: usize,
    pub modified_bytes: usize,
}
