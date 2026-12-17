# Albireo

[日本語](README.md)

Albireo is a desktop app where an AI assistant does work on your PC for you when you ask by voice or text.
"While the AI works, you don't have to stop what you're doing." The AI talks you through it in a window on screen.

<p>
  <img src="docs/images/panel-light.png" width="280" alt="Panel (light)">
  <img src="docs/images/panel-working.png" width="280" alt="Driving a browser in the background (light)">
  <img src="docs/images/panel-dark.png" width="280" alt="Driving a browser in the background (dark)">
</p>

## What it does

- A small star stays in the bottom-right corner of the screen. Click it to open a panel with the character (Albireo) and an input box. You can talk to it by voice or by typing.
- It drives browsers in the background (agent-browser) and operates desktop apps by clicking their elements directly. It only borrows the mouse when an element can't be reached.
- Replies appear as the character's subtitles and in a speech bubble. Things it looked up open in a preview window.
- You can stop a running task with the stop button.
- The default model is Fireworks Ultra-fast (`deepseek-v4p1-flash-1214-ultrafast`). Put your API key in Settings under Secrets; it is stored encrypted with the OS safeStorage.
- It checks for new versions automatically (electron-updater).

<p>
  <img src="docs/images/orb.png" width="280" alt="Star and speech bubble">
</p>

## Install

Get 0.1.0 from [Releases](https://github.com/tekalu1/albireo/releases).

| OS | File |
|---|---|
| Windows 10/11 (x64) | `Albireo-0.1.0-win-x64.exe` (installer) |
| macOS (Apple Silicon / Intel) | `Albireo-0.1.0-mac-arm64.dmg` or `Albireo-0.1.0-mac-x64.dmg` |

The 0.1.0 builds are **not code-signed** (neither Windows nor macOS). Your OS will block them the first time you open them. Follow the steps below.

### Windows (SmartScreen prompt)

When you double-click the installer, Windows may show the blue "Windows protected your PC" SmartScreen screen, because the app is not signed.

1. Click **More info**.
2. Click the **Run anyway** button that appears.
3. Follow the installer.

(On a Japanese Windows screen: **詳細情報** → **実行**.)

### macOS (opening an unsigned app)

Open the dmg, drag Albireo into your Applications folder, then double-click Albireo.
Because the app is neither signed nor notarized, macOS says it cannot verify the developer and blocks it. Follow Apple's guidance ([Open a Mac app from an unidentified developer](https://support.apple.com/en-us/102445)) to open it (macOS Catalina and later; current macOS works the same way):

1. Try to open Albireo once (macOS blocks it and it closes).
2. Open **System Settings**.
3. Click **Privacy & Security**, scroll down, and click **Open Anyway**.
4. The warning prompt appears again; click **Open**.

The app is then saved as an exception to your security settings and opens normally from then on.
On recent macOS (15 Sequoia and later), right-clicking and choosing Open is no longer part of Apple's documented steps; use **Open Anyway**.

If you would rather not open an unsigned app, you can build it yourself from source (see "Run from source" below).

## Usage (minimal)

1. Launch Albireo. A star appears in the bottom-right corner of the screen.
2. Click the star. The panel opens with the character and the input box.
3. Type a request and press Enter (or click the microphone and speak; macOS and Windows ask for microphone permission the first time).
   For example: "Look up my schedule for next Tuesday in the browser" or "Write today's date in Notepad".
4. The AI operates the browser or apps and explains what it is doing in subtitles and a speech bubble. Things it looked up appear in a preview window.
5. In Settings (the sliders button at the top-right of the panel) you can change API keys (Fireworks, etc.), the model, voice, and updates.

## Run from source

Requires Windows 10/11 and Node.js 22.16 or later. Building the macOS packages requires macOS 14 or later with the Swift toolchain.

```bash
npm ci
npm run dev        # development build (a star appears bottom-right; click it to open the panel)
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the development build (reloads on changes) |
| `npm run build` | Build into `out/` |
| `npm start` | Start the built app |
| `npm run lint` | UI rules (`tools/lint-ui.py`), publish checks (`tools/lint-publish.py`), magic-number check, and typecheck |
| `npm test` | Unit tests (vitest) |
| `npm run test:smoke` | Launch the built app and check star → panel → input → reply with screenshots (written to `docs/shots/smoke/`; do not commit them) |
| `npm run dist:win` | Build the Windows installer (`release/` gets the `.exe` and `latest.yml`) |
| `npm run dist:mac` | Build the macOS dmg and zip (`release/` gets the `.dmg`, `.zip`, and `latest-mac.yml`) |

Only the development build also reads keys from environment variables (for example `FIREWORKS_API_KEY`).

## Documents

- [docs/releases.md](docs/releases.md): how releases are made, signing, and auto-update (Japanese)
- [docs/brand-icons.md](docs/brand-icons.md): icon sources (Japanese)
- [README.md](README.md): 日本語

## License

[Apache License 2.0](LICENSE).

Albireo reuses code from [Pleiad](https://github.com/OzEngineJP/pleiad) (Copyright 2026 tekalu, Apache License 2.0), by the same author. The copy lives under `src/pleiad/`, and the macOS computer-use helper and some other files are modified from Pleiad. Copyright and third-party notices are in [NOTICE](NOTICE).
