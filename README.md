# poryforge

A desktop editor for [pokefirered](https://github.com/pret/pokefirered) ROM hacks, built with Tauri v2 + React + TypeScript.

> Early development — not yet feature-complete.

## Features

- **Sprite / pixel editor** — edit species, trainer, and overworld sprites with palette support
- **Tileset viewer** — view primary and secondary tilesets with correct per-tile palette bank colors
- **Map editor** — view and navigate maps using metatile data

## Requirements

- [Rust](https://rustup.rs/) (stable)
- [Node.js](https://nodejs.org/) 18+
- A pokefirered decomp project folder to open

## Development

```bash
npm install
npm run tauri:dev
```

> **Linux note:** the `tauri:dev` npm script includes workarounds for WebKit sandbox issues on some distros. If you run `npx tauri dev` directly and see a blank window, use `npm run tauri:dev` instead.

## Build

```bash
npm run tauri build
```

The compiled binary will be in `src-tauri/target/release/`.

## Project structure

```
src/               React + TypeScript frontend
src-tauri/         Rust backend (Tauri commands, PNG I/O, palette parsing)
  src/commands/    graphics.rs, map.rs, tileset.rs, ...
```

## Contributing

Contributions are welcome — feel free to open issues or PRs. The project is in early development so large changes are best discussed in an issue first.
