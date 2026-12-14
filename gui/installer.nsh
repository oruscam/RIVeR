; Custom NSIS hooks for electron-builder (see "nsis.include" in electron-builder.json5).
; Goal: faster, more reliable updates. river-cli holds ~90% of the app's files;
; deleting it in one shot avoids the per-file move + rollback that electron-builder's
; uninstaller does on update, which retries 5x and fails if any single file is busy
; (Defender / search indexer).

; A) Installer: wipe the OLD install's river-cli before the old uninstaller runs.
; An invisible page placed after the directory page, so it only runs once the user
; has clicked Install (cancelling earlier leaves the old install untouched).
!macro customPageAfterChangeDir
  Page custom riverWipeOldCli

  Function riverWipeOldCli
    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ; Only touch a folder that is clearly an existing RIVeR install.
    ${if} $0 != ""
    ${andIf} ${FileExists} "$0\${APP_EXECUTABLE_FILENAME}"
    ${andIf} ${FileExists} "$0\resources\river-cli\*.*"
      nsExec::Exec `"$SYSDIR\cmd.exe" /C rd /s /q "$0\resources\river-cli"`
      Pop $1 ; exit code ignored: leftovers are handled by the old uninstaller
    ${endIf}
    Abort ; skip the page, show nothing
  FunctionEnd
!macroend

; B) Uninstaller (used by FUTURE updates and normal uninstalls): plain delete that
; tolerates busy files, instead of the atomic move-out-and-rollback.
!macro customRemoveFiles
  ${if} ${FileExists} "$INSTDIR\resources\river-cli\*.*"
    nsExec::Exec `"$SYSDIR\cmd.exe" /C rd /s /q "$INSTDIR\resources\river-cli"`
    Pop $0
  ${endIf}
  SetOutPath $TEMP ; leave $INSTDIR so it can be removed
  RMDir /r $INSTDIR
!macroend
