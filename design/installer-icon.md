# Installer icon — NSIS setup.exe now carries the app icon

Date: 2026-11-11. Build: local **dev-tree** NSIS bundle (`target/release/...`),
NOT published, NOT pushed. The public `v0.1.1` release asset is unchanged.

## Problem

The shipped installer (`Sucr_*_x64-setup.exe`) showed the **generic NSIS** icon
in Explorer, not the Sucr icon. Root cause: the generated
`installer.nsi` carried `!define INSTALLERICON ""`, so the
`!if "${INSTALLERICON}" != "" → !define MUI_ICON …` branch never fired and NSIS
fell back to its default. (`tauri-winres` embeds the icon into the *app exe*
regardless, so the app itself was always correct — only the installer's own
icon was missing.)

## Fix

One config edit — [tauri.conf.json](../app/src-tauri/tauri.conf.json)
`bundle.windows.nsis`:

```json
"installerIcon":   "icons/icon.ico",
"uninstallerIcon": "icons/icon.ico"
```

These map to the `NsisConfig.installerIcon` / `uninstallerIcon` schema keys and
fill `INSTALLERICON` / `UNINSTALLERICON` in the generated `installer.nsi`.

## Verification

Rebuilt the bundle with the proven invocation (see capture-step0-spikes §1.1 —
real `cargo` on PATH as `/h/tools/cargo/bin`, direct `node …/tauri.js build
--runner H:/tools/cargo/bin/cargo.exe --bundles nsis`). The regenerated
`installer.nsi:43` now reads
`!define INSTALLERICON "D:\RE\Sucr\app\src-tauri\icons\icon.ico"`, and
makensis produced `Sucr_0.1.1_x64-setup.exe` at **1 983 539 B** (the previous
iconless build was 1 962 752 B; +20 787 B is the embedded installer icon
resource, NSIS metadata — no exe-cost, the installer is outside the 5 MB exe
ceiling).

Icon comparison via `[System.Drawing.Icon]::ExtractAssociatedIcon(...).Save()`
then SHA-256 of the 766 B / 32×32 blobs (scratch/icocheck/):

| artifact | extracted-icon sha256 | verdict |
|---|---|---|
| new `Sucr_0.1.1-setup.exe` (rebuilt) | `9FEC815C47FB9185404DF8D5076D5D678834C4D264F3B0AE0D7A4B68C37A8381` | now the app icon |
| `icons/icon.ico` (source) | `9FEC815C…` | reference |
| `target/release/sucr.exe` (app) | `9FEC815C…` | matches |
| **old** `Sucr_0.1.0-setup.exe` (pre-fix control) | `62B78D235D9538149AE0ABEC255B459518F4E50F6D6ABB0FA373718053C18965` | generic NSIS icon |

- `writer:` this harness (`powershell` ExtractAssociatedIcon + Get-FileHash).
- `predicate:` if the rebuilt installer's blob had stayed `62B78D23…`, the fix
  would have failed; it reads `9FEC815C…`, equal to the source and the app exe,
  while the untouched pre-fix control stays `62B78D23…`.
- `evidence-noun:` the four hashes above; blobs saved under scratch/icocheck.

## Status

Config change is in the working tree (uncommitted). The fix is ready to ride
the next **manual** Alpha build the owner publishes; nothing was committed,
pushed, or released here. No exe-byte budget was consumed (installer is a
separate artifact).
