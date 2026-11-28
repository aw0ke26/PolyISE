# POLY//ISE

A Y2K-styled, ISE-like script editor and tester for many languages: PowerShell, Python, C#, JavaScript/TypeScript, Go, Rust, Bash and HTML/CSS.

## Install (users)

Run `POLY-ISE-Setup-<version>.exe`. Installing the app and its runtimes needs no admin rights. On first launch the **Setup wizard** offers the language runtimes and IntelliSense servers, with the recommended ones pre-checked. You can reopen it any time from **Servers → Setup wizard**.

Requirements:
- Windows 10 or 11, 64-bit.
- Learning mode needs **Windows Sandbox**, which is only in Windows 10/11 **Pro, Enterprise or Education** (not Home), with virtualization enabled. Turning the feature on is a one-time step that needs an administrator and a restart; POLY-ISE offers to do it.
- Switching to Live mode shows a Windows UAC prompt (see below).

Where things go:
- The app installs to `%LOCALAPPDATA%\Programs\POLY-ISE` (or the folder you pick).
- Runtimes, language servers, settings and your own library commands go to `%LOCALAPPDATA%\POLY-ISE-Data`, so updates and uninstalls don't touch them.
- Portable mode: put an empty file named `portable` next to `POLY-ISE.exe` and everything stays beside the exe.

Nothing else needs to be installed for the app itself:
- PowerShell uses the Windows PowerShell that ships with Windows.
- The music bar uses a PowerShell script (`tools/media-helper.ps1`), so no .NET is needed.
- JS/TS and HTML/CSS IntelliSense are built into the editor.

## Learning and Live mode

- **Learning** (default every launch): F5 and F8 run inside Windows Sandbox, offline. Scripts can't change this PC, the network or Active Directory, with one deliberate exception: the `practice\output` folder is writable (see Practice folders). Pressing F5 never saves your file; the sandbox runs a copy of what's in the editor. On Windows 11 24H2 and later the sandbox starts hidden at launch with the `wsb` tool, and runs take about 1.5–4 seconds once it's warm (a couple of minutes after launch). On older Windows the classic Windows Sandbox is used, which is slower to hand jobs over.
- **Live**: runs on the real PC, **as you, not as administrator**. Switching asks you to confirm in POLY-ISE, then shows a Windows UAC prompt (labelled cmd.exe) as a second check; no admin rights are kept afterwards. Scripts that need admin (services, some AD tasks) will get "access denied" — run those from an elevated PowerShell. Live lasts until the app closes. Like PowerShell ISE, F5 in Live saves an opened file before running it.
- **IntelliSense runs outside the sandbox.** Language servers (PowerShell Editor Services, Pyright, OmniSharp, gopls, rust-analyzer, bash-language-server) run on this PC in both modes, so they can read your files and, for PowerShell, load modules to offer completions. POLY-ISE only lets the editor ask them for completions, hover, signatures and definitions. rust-analyzer starts with build scripts, proc macros and check-on-save turned off, and gopls can't download a different Go toolchain, so opening a file from a downloaded project doesn't build or run that project. Still, treat a project you don't trust as untrusted: open the script you want, not the whole folder of someone else's code.
- In Learning mode, C# compiles offline with the SDK's compiler, so NuGet packages aren't available.
- The HTML/CSS preview is static: scripts inside the page don't run (the preview frame is sandboxed on purpose).


## Practice folders

The installer ships sample test data, and the first launch sets up these folders with no extra steps:

| Folder (installed copy) | Learning mode | Live mode | Variable |
| --- | --- | --- | --- |
| `%LOCALAPPDATA%\POLY-ISE-Data\practice\testdata` | `C:\poly\data`, read-only | same folder, writable | `POLY_DATA` |
| `%LOCALAPPDATA%\POLY-ISE-Data\practice\output` | `C:\poly\output`, writable | same folder | `POLY_OUTPUT` |
| `%LOCALAPPDATA%\POLY-ISE-Data\practice\solutions` | not mapped | same folder | - |

Use the variables so one script works in both modes: `Import-Csv "$env:POLY_DATA\students.csv"`. Files written to `POLY_OUTPUT` stay on this PC after the sandbox is wiped, so treat that folder's contents as untrusted: a Learning script can put any file there. Delete a test file to get the original back on the next launch. Portable installs keep `practice\` next to POLY-ISE.exe instead.

## Skins and settings

The gear button opens Settings: sound and typing-sound volume, skin, accent colour, editor font size, word wrap and minimap. Skins: Chrome, Aqua Ice, Bubblegum and Key Lime (light), Graphite, Midnight, Ember and Abyss (dark), and Sentry, a 90s-movie hacker look borrowed from QuickSentry. All sounds are synthesized in code; there are no audio files.

## Command library

Each language has its own library of drag-and-drop snippets in `library/<lang>.json`. The **+** button at the top of the library adds your own command (name, description, category, code). Your commands are tagged **MINE**, can be edited or deleted with ✎, and are saved in `POLY-ISE-Data\data\custom-library.json`.

## Build (developers)

Needs Node.js 20 or newer.

```powershell
npm ci
npm test           # checks every JSON profile/library/catalog, JS syntax and the safety rules
npm start          # run from source (data stays in the project folder)
npm run dist       # builds dist\POLY-ISE-Setup-<version>.exe
```

Or run `scripts\Build-PolyISE.ps1`, which does the same from this clone. Build the installer on Windows; on Linux the NSIS step needs Wine, and `npm run dist` deletes a partial installer instead of leaving a stub.

`scripts/library_additions.py` is the script that added the expanded library entries; it skips names that already exist, so it's safe to rerun.

## How downloads stay safe

`catalog/catalog.json` looks up current versions at install time, together with the vendor's own published checksum:

| Item | Version from | Checksum from |
|---|---|---|
| Node.js | nodejs.org release index (LTS) | nodejs.org `SHASUMS256.txt` |
| Go | go.dev/dl JSON | go.dev (same JSON) |
| .NET SDK | Microsoft's release metadata for the 10.0 channel | SHA-512 in that metadata |
| Rust | static.rust-lang.org stable channel manifest | SHA-256 in that manifest |
| GitHub-hosted (PowerShell Editor Services, OmniSharp, rust-analyzer, PortableGit, PowerShell 7) | latest GitHub release | GitHub's asset `digest` |
| Python | python.org | python.org's release API |
| pip (`get-pip.py`) | pinned to one commit of pypa/get-pip | pinned SHA-256 |
| Pyright, bash-language-server | pinned npm version | npm integrity hashes (installed with `--ignore-scripts`) |
| gopls | pinned version (`go install ...@v0.24.0`) | Go checksum database |

Rules:
- A file whose checksum doesn't match is deleted and not installed.
- If a vendor publishes no checksum for a file, POLY-ISE asks you first, showing the URL and the file's SHA-256. Nothing unhashed installs silently.
- Downloads must be HTTPS, including after redirects. Archives are checked so nothing unpacks outside the install folder.
- An install unpacks into a new folder and only replaces the old one once everything succeeded.
- Caches (npm, Go, pip, NuGet) stay inside `POLY-ISE-Data\cache`, not your user profile.
- To pin an exact version, add `"pin": { "version", "url", "sha256" }` inside an entry's `source`. Each install writes `.installed.json` (version, URL, checksum, where it came from) into its folder.
- Versions that come from "latest" lookups change when the vendor releases; pins don't.

## Tested

Tested on a Windows 11 24H2 PC in both modes: PowerShell, Python, C#, JavaScript, Go, Rust, Bash and the HTML preview, plus IntelliSense, the Setup wizard, Server Manager, music controls, force-stop and custom library commands. Not yet tested: Windows 10, Windows 11 before 24H2 (classic sandbox path), and a clean PC with nothing installed.

Logs are in `POLY-ISE-Data\data\logs\`.

## Folder layout

```
main.js, preload.js        Electron main process + safe bridge
src/main/                  runner (F5/F8/sessions), lsp client, server manager, resolvers, downloads, media
renderer/                  UI: index.html, styles.css (skins), app.js, lsp-bridge.js, sounds.js
languages/*.json           one profile per language (the plug-in system)
library/*.json             command library per language
catalog/catalog.json       where runtimes/servers come from (moves to GitHub later)
tools/media-helper.ps1     music controls
src/main/sandbox.js        Learning mode: the Windows Sandbox agent and job runner
build/                     installer icon, NSIS include, afterPack hook
runtimes/  servers/  data/ created at runtime (in POLY-ISE-Data when installed)
```

## Adding a language

1. Copy a file in `languages/` and change `id`, `name`, `extensions`, `monaco` (Monaco language id), `runtime`, `run`, `repl`, `lsp`.
2. Add `library/<lang>.json`.
3. Add catalog entries for its runtime/server, plus an item in `setup`.
4. Restart.

Optional remote catalog: set `config.json → catalogUrl` to an HTTPS URL **and** `catalogSha256` to that file's SHA-256. The remote file can only give existing entries a newer pinned version (with its checksum) or newer pinned npm/Go package versions; it can't add entries, commands or install types. Set `catalogRepo` so "Request a language" opens an issue there.

## License

The project license hasn't been chosen yet, so for now the code is all rights reserved. Bundled third-party software and fonts are listed with their licenses in `THIRD_PARTY_NOTICES.md`.
