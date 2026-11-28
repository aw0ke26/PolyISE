First public release of POLY//ISE: a Y2K-styled, ISE-like script editor for Windows.

**Languages:** PowerShell, Python, C#, JavaScript/TypeScript, Go, Rust, Bash, HTML/CSS

**New in 0.1.34 (review fixes)**
- Learning mode no longer saves your file when you press F5; the sandbox runs a copy of the editor text.
- Switching to Live asks in POLY-ISE first, then Windows UAC. Live runs as you, not as administrator.
- Quitting or opening a second copy no longer closes other Windows Sandboxes.
- Every download is checked against the vendor's checksum; if none exists you're asked first. .NET now installs from Microsoft's hashed SDK zip; pip and gopls are pinned.
- Installs can't leave a half-finished runtime behind, and tool caches stay in POLY-ISE-Data.
- Bundled Y2K fonts, Monaco 0.58, visible keyboard focus, and many stability fixes.
- New Settings window (gear button): sound volume, typing sounds, skin, accent, editor font size, word wrap, minimap.
- More subtle sound effects, including soft typing ticks you can turn down or off.
- Six new skins: Bubblegum and Key Lime (light), Midnight, Ember and Abyss (dark), and Sentry, a 90s hacker look. Skins now cover buttons, tabs, console, dialogs and the editor colours too.
- Every button follows the skin, clicks are pitched to the size of the button, and each skin has its own sound flavour.
- Security hardening: the sandbox's shared jobs folder can't be used to write or read files elsewhere on this PC, rust-analyzer no longer runs a project's build scripts or proc macros, gopls can't fetch other Go toolchains, the window refuses every browser permission except the clipboard, and the page no longer allows `eval`.

**New in 0.1.33**
- Practice folders: sample test data ships with the installer and is set up on first launch in `POLY-ISE-Data\practice` (testdata, output, solutions). Learning mode maps testdata read-only and output writable, and `POLY_DATA` / `POLY_OUTPUT` work in both modes.
- Rust (from 0.1.30–0.1.32): the Setup wizard installs the stable Rust toolchain, hash-checked against rust-lang.org's channel manifest, and Rust scripts run in Learning mode with a warmed local copy of the compiler.

**Highlights**
- IntelliSense through language servers, managed from the Server Manager
- Setup wizard with one-click runtime and server installs, hash-checked downloads
- Learning mode (default): scripts run offline in Windows Sandbox; only the practice\\output folder can change on your PC. Runs take about 1.5–4 s once warm.
- Live mode: runs on the real PC, as you (not admin), after an in-app confirm and a UAC prompt
- Drag-and-drop command library with about 440 snippets, plus your own commands with the + button
- Per-tab force-stop, music controls, skins

**Install:** download `POLY-ISE-Setup-0.1.34.exe` and run it. No admin rights needed to install.
Learning mode needs Windows 10/11 Pro, Enterprise or Education with the Windows Sandbox feature turned on.

**Note:** the installer isn't code-signed yet, so Windows SmartScreen may warn. Choose **More info → Run anyway**.
