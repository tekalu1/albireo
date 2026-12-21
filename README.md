<h1 align="center">
  <img src="build/icon-512.png" width="104" alt=""><br>
  Albireo
</h1>

<p align="center">Talk or type to the little star on your desktop.<br>
  <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/tekalu1/albireo/releases"><img src="https://img.shields.io/github/v/release/tekalu1/albireo" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/tekalu1/albireo" alt="License"></a>
</p>

![Animated walkthrough built from Albireo's real UI, not a screen recording. The pricing pages are screenshots of the real sites; the document and the Gmail-style email are made up. The person asks the star to price out Notion, Slack and Zoom for the team. Albireo checks the pricing pages in its own Chrome, pastes a price table into the document, circles the total as it reads it out, then circles "billed monthly" and asks "Monthly, or yearly?". The person boxes the price column on the screen and answers "Yearly."; Albireo borrows the mouse and switches the table to yearly prices. It drafts an email to the team while the person keeps writing, then circles "3 months" in the notes and changes it to 12 when asked. Waiting is sped up and marked ×2.](docs/images/demo-en.webp)

Albireo is an AI companion for Windows and macOS that lives in the corner of your desktop.
Ask it to price out your team's tools and it looks up the prices, adds a table to your document and circles the numbers as it talks, pointing at what it needs you to decide. Box part of your screen and say a word to answer or change it, or keep writing while it drafts an email; it may also mark a line in your notes and ask before changing it.

## Features

- **Talk or type.** Hover over the star in the bottom right to reveal Draw on screen, Settings and the sleep button above it, plus a microphone and text field to the left. Click the star to type, then press Enter or click ↑ to send. You can drag the star anywhere; the controls open toward the middle of the screen.
- **Follow a task.** The bubble header shows the current task and elapsed time. Hover over a truncated title to read it in full. Click ■ to stop and **Continue** to resume.
- **Browse and use apps.** Albireo can look things up in its own browser or work in an app you have open. If it borrows your mouse, move it to take back control.
- **Point out a detail.** Draw on your screen or on an image or document preview, and send your marks and comments with your next request.
- **Take meeting notes.** Record the microphone and computer audio, transcribe the conversation by speaker and get a summary.
- **Faster responses.** Speed up how Albireo routes tasks, checks the screen and detects when you finish speaking.

<p align="center">
  <a href="docs/images/screenshot-hover-en.png"><img src="docs/images/screenshot-hover-en.png" width="49%" alt="Hovering over the star reveals the controls and a request to add a red flashlight"></a>
  <a href="docs/images/screenshot-working-en.png"><img src="docs/images/screenshot-working-en.png" width="49%" alt="While Albireo edits the checklist, the bubble shows the task, elapsed time and stop button"></a>
  <br>
  <a href="docs/images/screenshot-stopped-en.png"><img src="docs/images/screenshot-stopped-en.png" width="49%" alt="After the task stops, Continue appears in the header"></a>
  <a href="docs/images/screenshot-reply-en.png"><img src="docs/images/screenshot-reply-en.png" width="49%" alt="The reply below the request confirms that the red flashlight was added"></a>
</p>

> [!NOTE]
> The interface and controls may change during the 0.1 series. See **Settings → Update** for the latest changes and earlier release notes.

## Install

Download the file for your computer from the [latest release](https://github.com/tekalu1/albireo/releases/latest).

- **Windows (x64)** — Run the installer ending in `-win-x64.exe`. Windows builds are unsigned. When SmartScreen shows a warning on first launch, select **More info** → **Run anyway**.
- **macOS** — Mac builds are signed and notarized. Open the file ending in `-mac-arm64.dmg` for Apple Silicon or `-mac-x64.dmg` for Intel and drag Albireo to Applications. Controlling Mac apps requires macOS 14 or later and permission for Accessibility and Screen Recording.

Albireo downloads updates automatically. When an update is ready, click **Restart to update** above the text field.

## Settings

Choose an agent during setup. If you're signed in to Claude Code, it's selected initially. You can change your choice later in **Settings** above the star.

- **Agents** lets you use your existing Claude Code or Codex sign-in, or connect Pleiad Agent with an API key. For Fireworks, Albireo defaults to `deepseek-v4p1-flash-1214-ultrafast` with a pay-as-you-go key and uses the Nexus router with a Nexus plan key.
- **Faster responses** is optional. Turn it on after connecting your agent during setup or later in **Settings → Agents**. Download a model on a supported computer or use an OpenRouter API key.
- **Secrets** lets you manage API keys and website logins.

## Run from source

Use Node.js 22.16 or later. Run these commands from the repository root.

```bash
npm ci
npm run dev
```

- Build with `npm run build` and launch with `npm start`.
- Use `npm run lint` to check UI rules, sensitive information, hardcoded numbers, release notes and types.
- Run the Vitest suite with `npm test`.
- After building, use `npm run test:smoke` to capture the star, text field and reply in `docs/shots/smoke/`.
- Package the app with `npm run dist:win` on Windows or `npm run dist:mac` on macOS.

## Documentation

Detailed documentation is in Japanese.

- [Releases, signing and automatic updates](docs/releases.md)
- [User interface guidelines](docs/ui-rules.md)
- [Icon credits](docs/brand-icons.md)

## Security

Albireo encrypts API keys and website passwords using Electron's `safeStorage` and saves them in `secrets.json` in the app's user data directory. If encryption is unavailable, Albireo won't save them.

Your chosen AI provider receives your requests, attached images and any meeting transcripts you ask it to summarize. If you choose OpenRouter for **Faster responses**, Albireo also sends screenshots to OpenRouter for screen checks.

## License

[Apache License 2.0](LICENSE). Albireo includes code derived from [Pleiad](https://github.com/OzEngineJP/pleiad). See [NOTICE](NOTICE) for copyright and third-party notices.
