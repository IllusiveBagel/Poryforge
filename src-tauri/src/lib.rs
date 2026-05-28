mod commands;

use commands::build_rom::{run_make, export_rom};
use commands::map::{read_map, read_map_list, read_tileset_atlas, write_map, create_map, delete_map, list_map_groups, list_tilesets_available, get_region_map_data, get_map_thumbnail, resize_map};
use commands::species::{add_species, read_species, read_species_constants, read_species_list, write_species, write_species_sprite};
use commands::scripts::{create_script_file, read_script_file, read_script_tree, write_script_file};
use commands::moves::{add_move, read_move_list, read_move, write_move};
use commands::items::{add_item, read_item_list, write_item};
use commands::trainers::{add_trainer, read_trainer_list, read_trainer, write_trainer, write_trainer_sprite};
use commands::encounters::{read_encounter_list, read_encounter, write_encounter, create_encounter};
use commands::text::{read_text_tree, read_text_file, write_text_file, read_font_atlas, read_charmap};
use commands::graphics::{list_sprites, read_sprite_png, list_palettes, read_palette, write_palette, import_png_sprite, read_png_indexed, write_png_indexed, list_trainer_sprites};
use commands::patch::create_patch;
use commands::xref::build_xref_index;
use commands::emulator::{detect_mgba, get_emulator_config, save_emulator_config, launch_mgba, rom_exists};
use commands::analysis::build_analysis_report;
use commands::tileset::{list_tilesets, get_tileset_tiles_image, get_tileset_metatiles, get_tileset_attributes, save_tileset_attributes, save_tileset_metatiles, get_tileset_palettes, get_behavior_labels};
use commands::sound::{list_songs, get_song_midi};
use commands::diff::{git_log, git_status, git_file_diff, diff_rom_files};
use commands::menus::{read_menu_strings, write_menu_strings, write_menu_image, read_text_window_palette, write_text_window_palette};
use commands::project::{
    clone_pokefirered, open_project, setup_project, verify_rom, verify_toolchain,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            verify_rom,
            verify_toolchain,
            clone_pokefirered,
            setup_project,
            open_project,
            run_make,
            export_rom,
            read_map_list,
            read_map,
            read_tileset_atlas,
            write_map,
            list_map_groups,
            list_tilesets_available,
            create_map,
            delete_map,
            get_region_map_data,
            get_map_thumbnail,
            resize_map,
            read_species_list,
            read_species_constants,
            read_species,
            write_species,
            write_species_sprite,
            add_species,
            read_script_tree,
            read_script_file,
            write_script_file,
            create_script_file,
            read_move_list,
            read_move,
            write_move,
            add_move,
            read_item_list,
            write_item,
            add_item,
            read_trainer_list,
            read_trainer,
            write_trainer,
            add_trainer,
            write_trainer_sprite,
            read_encounter_list,
            read_encounter,
            write_encounter,
            create_encounter,
            read_text_tree,
            read_text_file,
            write_text_file,
            read_font_atlas,
            read_charmap,
            list_sprites,
            read_sprite_png,
            list_trainer_sprites,
            list_palettes,
            read_palette,
            write_palette,
            import_png_sprite,
            read_png_indexed,
            write_png_indexed,
            create_patch,
            build_xref_index,
            detect_mgba,
            get_emulator_config,
            save_emulator_config,
            launch_mgba,
            rom_exists,
            build_analysis_report,
            list_tilesets,
            get_tileset_tiles_image,
            get_tileset_metatiles,
            get_tileset_attributes,
            save_tileset_attributes,
            save_tileset_metatiles,
            get_tileset_palettes,
            get_behavior_labels,
            list_songs,
            get_song_midi,
            git_log,
            git_status,
            git_file_diff,
            diff_rom_files,
            read_menu_strings,
            write_menu_strings,
            write_menu_image,
            read_text_window_palette,
            write_text_window_palette,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
