# Third-party notices

POLY//ISE bundles or uses the following third-party software. Each is the property of its
authors and is used under the license named here. Full license texts are in the linked files
or projects.

## Bundled in the app

| Component | License | Where the license text is |
|---|---|---|
| Electron | MIT | `LICENSE.electron.txt` in the installed app |
| Chromium (inside Electron) | BSD-3-Clause and others | `LICENSES.chromium.html` in the installed app |
| Monaco Editor (`monaco-editor`) | MIT | `node_modules/monaco-editor/LICENSE` (https://github.com/microsoft/monaco-editor) |
| DOMPurify (dependency of Monaco) | MPL-2.0 or Apache-2.0 | `node_modules/dompurify/LICENSE` |
| marked (dependency of Monaco) | MIT | `node_modules/marked/LICENSE.md` |
| Audiowide font | SIL Open Font License 1.1 | `renderer/fonts/OFL-Audiowide.txt` |
| VT323 font | SIL Open Font License 1.1 | `renderer/fonts/OFL-VT323.txt` |
| Chakra Petch font | SIL Open Font License 1.1 | `renderer/fonts/OFL-ChakraPetch.txt` |

The fonts are unmodified copies from https://github.com/google/fonts.

## Used to build (not shipped)

electron-builder (MIT) and resedit (MIT).

## Downloaded at your request

Language runtimes and servers installed by the Setup wizard or Server Manager (Node.js,
Python, pip, .NET SDK, Go, Rust, PortableGit, PowerShell 7, PowerShell Editor Services,
Pyright, OmniSharp, gopls, rust-analyzer, bash-language-server) are downloaded from their
vendors and are licensed by those vendors under their own terms.

## Project artwork and sounds

The app icon (`build/icon.*`, `renderer/icon.png`) was created for this project. UI sounds are
synthesized in code at runtime; no audio files are bundled. The music bar only controls the
Windows media session and plays no audio of its own.
