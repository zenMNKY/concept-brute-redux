# agents.md

Instructions for AI agents working in this repository.

## Hard rule: do not compile anything locally

**Do not compile, build, install, or generate anything locally.** The only actions an agent may take are:

1. edit files (source text only)
2. commit the changes
3. push them

Never do any of the following:

- Run `npm install`, or any `npm run` command (`dev`, `build`, `preview`).
- Run Vite or any bundler (`npx vite ...`, `vite build`, etc.).
- Run `rustc` or any Rust/WASM toolchain to rebuild `src/wasm/canvas_core.wasm` or regenerate `src/wasm/wasmBinary.js` (see `src/wasm/WASM_ARCHITECTURE.txt`).
- Rebuild or regenerate `STANDALONE_v.1.1.html` (it is a pre-built single-file bundle and lags behind the source).
- Run formatters, linters, type checkers, test runners, dev servers, or any other build/dev tool.
- Create or modify generated/prebuilt artifacts: `STANDALONE_v.1.1.html`, `src/wasm/canvas_core.wasm`, `src/wasm/wasmBinary.js`, `build/`, `dist/`, `node_modules/`.

## Project overview

Concept Brute is a browser-based WebGL2 painting application (oil / sumi-e / dry media / watercolors / wireframe / default stamp brushes, smudges, procedural color spaces, timelapse, camera perspective helpers, programmable ("scratch"-like) brushes, IndexDB project storage). It runs in the browser; no toolchain is required to run it.

## Repository layout

- `index.html` – entry page; loads `./src/main.js` as an ES module and `./src/index.css`.
- `src/` – application source: top-level JS modules, `src/engine/`, `src/tools/`, plus static assets (`src/env/` images).
- `src/wasm/` – prebuilt Rust WASM (`canvas_core.wasm`, `wasmBinary.js`, `wasmBridge.js`) and Rust source in `src/wasm/src/lib.rs`. Do not rebuild.
- `STANDALONE_v.1.1.html` – pre-built single-file bundle. Do not edit or rebuild.
- `imgs/`, `README.md`, `package.json` – images, docs, and npm scripts (Vite only).
- `capacitor.config.json` – [Capacitor](https://capacitorjs.com) config (`appId`, `webDir: dist`) used to package the web build as an Android app.
- `.github/workflows/release.yml` – GitHub Actions workflow that builds the signed, 64-bit Android APK. The native `android/` project is generated during CI (by `npx cap add android`), so it is not committed.
- `.gitignore` – excludes `node_modules/`, `build/`, `dist/`, `coverage/`, `*.log`, `tsconfig.json`, `vite.config.ts`, `package-lock.json`, `ref`, `public`, `android/`, `ios/`, `*.keystore`, `*.jks`, `keystore.properties`.

## Workflow

1. Edit files only (plain source text; the code uses ES modules with `.js` import extensions).
2. Stage and commit the changed files, e.g. `git add <files>` then `git commit -m "..."`.
3. Push: `git push`.

Work on the `main` branch; the remote is `origin` (https://github.com/zenMNKY/concept-brute-redux).

## Android APK download (after every successful build)

This environment runs on the user's phone: `/storage/emulated/0/Download/` is mounted and writable. **After every successful CI build (compile), download the APK artifact to the phone's Download folder** by running:

```bash
scripts/download-apk.sh
```

This fetches the latest successful run's `concept-brute-apk-*` artifact via the GitHub API (token from `GH_TOKEN` or `~/.git-credentials`), unpacks it, and saves `Brute-run<run-id>-arm64-v8a.apk` plus `Brute-latest-arm64-v8a.apk` into `/storage/emulated/0/Download/`. Run it automatically once a build is confirmed green; report the saved path to the user. Optionally pass a specific run id: `scripts/download-apk.sh <run-id>`.
