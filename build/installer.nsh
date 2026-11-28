; Before installing/uninstalling, stop POLY-ISE and anything still running from the install
; folder (language servers, .NET build servers, the music helper), instead of failing with
; "POLY-ISE cannot be closed". Only processes whose exe lives in $INSTDIR are stopped, so a
; portable copy running from another folder is left alone (L10).
!macro customCheckAppRunning
  DetailPrint "Closing POLY-ISE and its background tools..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$$d = [IO.Path]::GetFullPath(''$INSTDIR'').TrimEnd(''\'') + ''\''; Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"'
  Pop $0
  Sleep 1000
!macroend
