// ---------------------------------------------------------------------------
// ROM & toolchain types (mirror Rust structs)
// ---------------------------------------------------------------------------

export interface RomInfo {
    sha1: string;
    game_code: string;
    game_title: string;
    rom_version: number;
    verified: boolean;
    known_game: string | null;
}

export interface ToolInfo {
    found: boolean;
    version: string | null;
    path: string | null;
}

export interface ToolchainStatus {
    git: ToolInfo;
    make: ToolInfo;
    arm_gcc: ToolInfo;
    /** arm-none-eabi-as from binutils-arm-none-eabi */
    arm_as: ToolInfo;
    all_present: boolean;
}

// ---------------------------------------------------------------------------
// Project config (stored in poryforge.json + runtime state)
// ---------------------------------------------------------------------------

export interface ProjectConfig {
    version: number;
    project_path: string;
    rom_path: string;
    game_code: string;
    rom_sha1: string;
    created_at: string;
}

export interface RecentProject {
    project_path: string;
    game_code: string;
    name: string; // derived: last path segment
}

// ---------------------------------------------------------------------------
// Wizard step state
// ---------------------------------------------------------------------------

export type WizardStep = 1 | 2 | 3 | 4;

export interface WizardState {
    step: WizardStep;
    romPath: string;
    romInfo: RomInfo | null;
    projectDir: string;
    cloneLog: string[];
    setupLog: string[];
    error: string | null;
}

// ---------------------------------------------------------------------------
// Map editor types (mirror Rust structs in commands/map.rs)
// ---------------------------------------------------------------------------

export interface MapEntry {
    id: string;
    name: string;
}

export interface MapData {
    name: string;
    layout_id: string;
    width: number;
    height: number;
    /** Flat array of u16 map blocks, length = width × height.
     *  Bits 0-9: metatile index. Bits 10-11: collision. Bits 12-15: elevation. */
    grid: number[];
    border_grid: number[];
    primary_tileset: string;
    secondary_tileset: string;
    // Metadata
    music: string;
    region_map_section: string;
    requires_flash: boolean;
    weather: string;
    map_type: string;
    allow_cycling: boolean;
    allow_escaping: boolean;
    allow_running: boolean;
    show_map_name: boolean;
    floor_number: number;
    battle_scene: string;
    // Events
    object_events: ObjectEvent[];
    warps: WarpEvent[];
    coord_events: CoordEvent[];
    bg_events: BgEvent[];
    connections: Connection[];
}

export interface WarpEvent {
    x: number;
    y: number;
    elevation: number;
    dest_map: string;
    dest_warp_id: string;
}

export interface ObjectEvent {
    type: "object";
    local_id: string;
    graphics_id: string;
    x: number;
    y: number;
    elevation: number;
    movement_type: string;
    movement_range_x: number;
    movement_range_y: number;
    trainer_type: string;
    trainer_sight_or_berry_tree_id: string;
    script: string;
    flag: string;
}

export type BgEvent = BgEventSign | BgEventHiddenItem;

export interface BgEventSign {
    type: "sign";
    x: number;
    y: number;
    elevation: number;
    player_facing_dir: string;
    script: string;
}

export interface BgEventHiddenItem {
    type: "hidden_item";
    x: number;
    y: number;
    elevation: number;
    item: string;
    flag: string;
    quantity: number;
    underfoot: boolean;
}

export interface CoordEvent {
    type: "trigger";
    x: number;
    y: number;
    elevation: number;
    var: string;
    var_value: string;
    script: string;
}

export interface Connection {
    direction: "up" | "down" | "left" | "right";
    map: string;
    offset: number;
}

// ── Wild Encounter types ─────────────────────────────────────────────────────

export interface WildMon {
    min_level: number;
    max_level: number;
    species: string;
}

export interface WildTable {
    encounter_rate: number;
    mons: WildMon[];
    rates?: number[];
}

export interface EncounterEntry {
    map: string;
    base_label: string;
    land_mons?: WildTable;
    water_mons?: WildTable;
    rock_smash_mons?: WildTable;
    fishing_mons?: WildTable;
}

export interface EncounterListEntry {
    map: string;
    base_label: string;
}

// ── Text editor types ─────────────────────────────────────────────────────────

export interface TextFileInfo {
    rel_path: string;
    display_name: string;
    kind: "global" | "map";
}

export interface TextEntry {
    label: string;
    /** Raw .string segment contents, last one ends with $ */
    segments: string[];
}

export interface CharmapEntry {
    token: string;
    byte_val: number;
}

// ---------------------------------------------------------------------------
// Graphics Workbench types (Phase 11)
// ---------------------------------------------------------------------------

export interface SpriteEntry {
    name: string;
    category: "people" | "misc" | "pokemon";
    rel_path: string;
    width: number;
    height: number;
}

export interface PaletteColor {
    r: number;
    g: number;
    b: number;
}

// ---------------------------------------------------------------------------
// Cross-reference & Navigation types (Phase 13)
// ---------------------------------------------------------------------------

export interface WarpEdge {
    src_map: string;
    src_warp_idx: number;
    src_x: number;
    src_y: number;
    dest_map: string;
    dest_warp_id: string;
}

export interface ConnectionEdge {
    map_name: string;
    direction: string;
    connected_map: string;
    offset: number;
}

export interface ScriptSymbol {
    label: string;
    file: string;
    line: number;
}

export interface MapScriptRef {
    map_name: string;
    kind: string;
    label: string;
}

export interface XrefIndex {
    warp_edges: WarpEdge[];
    connection_edges: ConnectionEdge[];
    script_symbols: ScriptSymbol[];
    map_script_refs: MapScriptRef[];
}

/** Pre-rendered atlas PNG of all metatiles (16×16 px each, ATLAS_COLS per row). */
export interface TilesetAtlas {
    primary_count: number;
    metatile_count: number;
    /** Base64-encoded RGBA PNG */
    atlas_b64: string;
    /** Metatiles per row in the atlas (= 16) */
    cols: number;
}

// ---------------------------------------------------------------------------
// Species editor types (mirror Rust structs in commands/species.rs)
// ---------------------------------------------------------------------------

export interface SpeciesEntry {
    key: string; // "SPECIES_BULBASAUR"
    name: string; // "Bulbasaur"
    index: number; // 1
    icon_b64: string | null; // first frame of icon.png (32×32)
    front_b64: string | null; // front sprite (64×64)
    back_b64: string | null; // back sprite (64×64)
}

export interface ConstantEntry {
    key: string; // "TYPE_GRASS"
    name: string; // "Grass"
    value: number;
}

export interface SpeciesConstants {
    types: ConstantEntry[];
    abilities: ConstantEntry[];
    moves: ConstantEntry[];
    growth_rates: ConstantEntry[];
    egg_groups: ConstantEntry[];
    items: ConstantEntry[];
    evo_methods: string[]; // ["EVO_FRIENDSHIP", "EVO_LEVEL", …]
}

export interface LearnsetMove {
    level: number;
    move_key: string; // "MOVE_TACKLE"
    move_name: string; // "Tackle"
}

export interface EvolutionEntry {
    method: string; // "EVO_LEVEL"
    param: string; // "16" or "ITEM_THUNDER_STONE"
    target: string; // "SPECIES_IVYSAUR"
}

export interface SpeciesData {
    key: string;
    name: string;
    // Stats
    base_hp: number;
    base_attack: number;
    base_defense: number;
    base_speed: number;
    base_sp_attack: number;
    base_sp_defense: number;
    // Types
    type1: string;
    type2: string;
    // Misc
    catch_rate: number;
    exp_yield: number;
    // EV yields
    ev_hp: number;
    ev_attack: number;
    ev_defense: number;
    ev_speed: number;
    ev_sp_attack: number;
    ev_sp_defense: number;
    // Held items
    item_common: string;
    item_rare: string;
    // Breeding
    gender_ratio: string;
    egg_cycles: number;
    friendship: number;
    growth_rate: string;
    egg_group1: string;
    egg_group2: string;
    // Abilities
    ability1: string;
    ability2: string;
    // Sprites (base64 PNG, null if not found)
    icon_b64: string | null;
    front_b64: string | null;
    back_b64: string | null;
    // Learnset / evolutions
    learnset: LearnsetMove[];
    evolutions: EvolutionEntry[];
}

// ---------------------------------------------------------------------------
// Script editor types (mirror Rust structs in commands/scripts.rs)
// ---------------------------------------------------------------------------

export interface ScriptFile {
    rel_path: string; // "data/scripts/aide.inc"
    name: string; // "aide.inc" or "PalletTown/scripts.inc"
}

export interface ScriptFolder {
    label: string; // "Global Scripts" | "Map Scripts"
    files: ScriptFile[];
}

// ---------------------------------------------------------------------------
// Move editor types (mirror Rust structs in commands/moves.rs)
// ---------------------------------------------------------------------------

export interface MoveEntry {
    key: string; // "MOVE_POUND"
    name: string; // "Pound"
}

export interface MoveData {
    key: string;
    name: string;
    effect: string;
    power: number;
    move_type: string;
    accuracy: number;
    pp: number;
    secondary_effect_chance: number;
    target: string;
    priority: number;
    flags: string[];
}

// ---------------------------------------------------------------------------
// Item editor types (mirror Rust structs in commands/items.rs)
// ---------------------------------------------------------------------------

export interface ItemEntry {
    item_id: string; // "ITEM_MASTER_BALL"
    name: string; // "MASTER BALL"
    price: number;
    pocket: string;
    hold_effect: string;
    hold_effect_param: number;
    description: string;
    battle_usage: number;
    field_use_func: string;
    battle_use_func: string;
    secondary_id: number;
    importance: number;
}

// ---------------------------------------------------------------------------
// Trainer editor types (mirror Rust structs in commands/trainers.rs)
// ---------------------------------------------------------------------------

export interface TrainerEntry {
    key: string; // "TRAINER_LEADER_BROCK"
    name: string; // "BROCK"
}

export interface TrainerMon {
    species: string;
    level: number;
    iv: number;
    held_item: string | null;
    moves: [string, string, string, string] | null;
}

export interface TrainerData {
    key: string;
    name: string;
    trainer_class: string;
    trainer_pic: string;
    encounter_music: string;
    double_battle: boolean;
    ai_flags: string[];
    items: string[];
    party_type: string;
    party_array_name: string;
    party: TrainerMon[];
}

// ---------------------------------------------------------------------------
// Emulator integration types (mirror Rust structs in commands/emulator.rs)
// ---------------------------------------------------------------------------

export interface TestWarp {
    map_name: string;
    warp_idx: number;
    x: number;
    y: number;
}

export interface EmulatorConfig {
    mgba_path: string | null;
    test_warp: TestWarp | null;
}

// ---------------------------------------------------------------------------
// Balance & Analysis types (mirror Rust structs in commands/analysis.rs)
// ---------------------------------------------------------------------------

export interface EncounterMapStat {
    map: string;
    land_rate: number;
    unique_species: number;
    avg_level: number;
    min_level: number;
    max_level: number;
    species: string[];
}

export interface LevelCurvePoint {
    trainer_key: string;
    trainer_name: string;
    species: string;
    level: number;
}

export interface WildSpeciesFreq {
    species: string;
    appearances: number;
    maps: string[];
}

export interface TrainerCount {
    trainer_key: string;
    trainer_name: string;
    party_size: number;
    avg_level: number;
}

export interface AnalysisReport {
    encounter_stats: EncounterMapStat[];
    level_curve: LevelCurvePoint[];
    wild_species_freq: WildSpeciesFreq[];
    trainer_counts: TrainerCount[];
    total_trainers: number;
    total_encounter_maps: number;
}

// ─── Phase 16: Tileset Editor ─────────────────────────────────────────────────

export interface TilesetInfo {
    name: string; // "General", "PalletTown"
    snake_name: string; // "general", "pallet_town"
    is_secondary: boolean;
    num_metatiles: number;
    has_tiles_image: boolean;
}

/** bits 0-9: tile_index, bit 10: h_flip, bit 11: v_flip, bits 12-15: palette */
export type TileRef = number;

/** Raw u32: bits 0-7 = behavior, bits 28-29 = layer_type */
export type MetatileAttr = number;

export type BehaviorLabels = Record<number, string>;

// ─── Phase 17: Sound Browser ──────────────────────────────────────────────────

export interface SongInfo {
    /** Constant name, e.g. "MUS_CELADON" */
    name: string;
    /** Numeric ID from songs.h */
    id: number;
    /** Original JP internal name from comment, e.g. "MUS_GUREN" */
    internal_name: string;
    /** Whether sound/songs/midi/{snake_name}.mid exists */
    has_midi: boolean;
    /** "BGM" or "SE" */
    category: string;
}

// ─── Phase 18: Diff / Changelog ───────────────────────────────────────────────

export interface GitCommit {
    hash: string;
    short_hash: string;
    author: string;
    relative_date: string;
    message: string;
    files_changed: number;
    insertions: number;
    deletions: number;
}

export interface GitFileChange {
    /** X/Y status code from git status --porcelain, e.g. "M", "??", "A" */
    status: string;
    path: string;
    old_path?: string;
}

export interface RomDiffRegion {
    offset: number;
    length: number;
}

export interface RomDiffResult {
    size_a: number;
    size_b: number;
    changed_bytes: number;
    changed_regions: RomDiffRegion[];
    percent_changed: number;
    error?: string;
}
