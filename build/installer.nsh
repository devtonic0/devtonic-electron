!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Devtonic"
  !define MUI_WELCOMEPAGE_TEXT "Set up your workspace for coding with AI.$\r$\n$\r$\nChoose an installation folder, then launch Devtonic. The setup assistant will check for Hermes Agent, offer to download it if needed, and help you connect a model provider.$\r$\n$\r$\nYou can also open a project offline. Nothing is sent to a model during installation."
  !insertmacro MUI_PAGE_WELCOME
!macroend

; /D does not control uninstallOldVersion. Check what this process will read,
; before assisted setup can elevate, and again before uninstalling anything.
!macro checkUpdateTarget
  ReadEnvStr $R0 DEVTONIC_UPDATE_DIRECTORY
  ReadEnvStr $R1 DEVTONIC_UPDATE_VERSION
  ReadRegStr $R2 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $R3 HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ReadRegStr $R4 HKCU "${UNINSTALL_REGISTRY_KEY}" UninstallString
  StrCpy $R5 '"$INSTDIR\${UNINSTALL_FILENAME}" /currentuser'
  ReadRegStr $R6 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $R7 HKLM "${UNINSTALL_REGISTRY_KEY}" UninstallString
  ${If} $installMode != "CurrentUser"
  ${OrIf} $hasPerMachineInstallation != "0"
  ${OrIf} $R0 != $INSTDIR
  ${OrIf} $R1 == ""
  ${OrIf} $R2 != $INSTDIR
  ${OrIf} $R3 != $R1
  ${OrIf} $R4 != $R5
  ${OrIf} $R6 != ""
  ${OrIf} $R7 != ""
    SetErrorLevel 3
    Quit
  ${EndIf}
  ClearErrors
!macroend

; An older uninstaller can recursively delete the entire installation folder.
; Check the registered target, not /D. An all-users setup also removes HKCU.
!macro checkPreviousInstall root mode
  ReadRegStr $R0 ${root} "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $R1 ${root} "${UNINSTALL_REGISTRY_KEY}" UninstallString
  !ifdef UNINSTALL_REGISTRY_KEY_2
    ${If} $R1 == ""
      ReadRegStr $R1 ${root} "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
    ${EndIf}
  !endif
  ${If} $R0 != ""
  ${OrIf} $R1 != ""
    StrCpy $R2 '"$R0\${UNINSTALL_FILENAME}" ${mode}'
    ${If} $R0 == ""
    ${OrIf} $R1 != $R2
      Goto unsafePreviousInstall
    ${EndIf}
    ReadRegStr $R3 ${root} "${INSTALL_REGISTRY_KEY}" InventorySHA256
    ReadRegStr $R4 ${root} "${INSTALL_REGISTRY_KEY}" UninstallerSHA256
    StrLen $R5 $R3
    StrLen $R6 $R4
    ${If} $R5 != 64
    ${OrIf} $R6 != 64
      Goto unsafePreviousInstall
    ${EndIf}
    ${StdUtils.HashFile} $R5 "SHA2-256" "$R0\resources\windows-files.txt"
    ${StdUtils.HashFile} $R6 "SHA2-256" "$R0\${UNINSTALL_FILENAME}"
    ${If} $R3 != $R5
    ${OrIf} $R4 != $R6
      Goto unsafePreviousInstall
    ${EndIf}
  ${EndIf}
!macroend

!macro checkPreviousInstalls
  !insertmacro checkPreviousInstall HKCU /currentuser
  !insertmacro checkPreviousInstall HKLM /allusers
  Goto previousInstallsChecked
  unsafePreviousInstall:
    MessageBox MB_OK|MB_ICONEXCLAMATION "Setup cannot safely replace the older Devtonic copy. First back up your files from its installation folder to a different location. Then uninstall the older copy manually and install this version." /SD IDOK
    SetErrorLevel 3
    Quit
  previousInstallsChecked:
  ClearErrors
!macroend

!macro customInit
  !insertmacro checkPreviousInstalls
  ${If} ${isUpdated}
    !insertmacro checkUpdateTarget
  ${EndIf}
!macroend

; The builder otherwise continues on launch errors and can show a blocking
; dialog on nonzero exit even when Setup was launched silently.
!macro checkRemovalResult
  ${If} ${Errors}
  ${OrIf} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Could not remove the previous Devtonic installation. Close any open files and try again." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customUnInstallCheck
  !insertmacro checkRemovalResult
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro checkRemovalResult
!macroend

!macro customUnInit
  ; NSIS also passes --updated for user-initiated upgrades.
  ReadEnvStr $R0 DEVTONIC_UPDATE_DIRECTORY
  ${If} $R0 != ""
    !insertmacro checkUpdateTarget
  ${EndIf}
  ClearErrors
!macroend

!macro customInstall
  ; Bind the inventory and generated uninstaller to this installation.
  ${StdUtils.HashFile} $R0 "SHA2-256" "$INSTDIR\resources\windows-files.txt"
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InventorySHA256 "$R0"
  ${StdUtils.HashFile} $R0 "SHA2-256" "$INSTDIR\${UNINSTALL_FILENAME}"
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" UninstallerSHA256 "$R0"
!macroend

; Only FILE_NOT_FOUND and PATH_NOT_FOUND are safe to skip during repair.
!macro ownedAttributes ownedPath failure
  StrCpy $0 "${ownedPath}"
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r1 ?e'
  Pop $2
  ${If} $1 == -1
  ${AndIf} $2 != 2
  ${AndIf} $2 != 3
    Goto ${failure}
  ${EndIf}
!macroend

!macro checkOwnedDirectory directory
  !insertmacro ownedAttributes "${directory}" removalFailed
  ${If} $1 != -1
    IntOp $1 $1 & 0x410 ; FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY
    ${If} $1 != 16
      Goto removalFailed
    ${EndIf}
  ${EndIf}
!macroend

; Create a new directory on the same volume. Never reuse an existing folder,
; junction or an incomplete rollback. $4 counts only successful renames.
!macro beginOwnedFiles
  StrCpy $3 "$INSTDIR\.devtonic-rollback"
  System::Call 'kernel32::CreateDirectoryW(w r3, p 0) i .r1'
  ${If} $1 == 0
    Goto removalFailed
  ${EndIf}
  StrCpy $4 0
!macroend

!macro stageOwnedFile target
  !insertmacro ownedAttributes "${target}" rollbackOwnedFiles
  ${If} $1 != -1
    IntOp $1 $1 & 0x411 ; reparse point, directory or read-only file
    ${If} $1 != 0
      Goto rollbackOwnedFiles
    ${EndIf}
    ClearErrors
    Rename "$0" "$3\$4"
    IfErrors rollbackOwnedFiles
    Push $0
    IntOp $4 $4 + 1
  ${EndIf}
!macroend

!macro finishOwnedFiles
  ; No live file is deleted until all names have been moved successfully.
  ${While} $4 > 0
    Pop $0
    IntOp $4 $4 - 1
    Delete "$3\$4"
  ${EndWhile}
  RMDir "$3"
  Goto removalCommitted

  rollbackOwnedFiles:
    ${While} $4 > 0
      Pop $0
      IntOp $4 $4 - 1
      Rename "$3\$4" "$0"
    ${EndWhile}
    ; If a restore failed, keep the remaining backups for recovery.
    RMDir "$3"
  removalFailed:
    MessageBox MB_OK|MB_ICONEXCLAMATION "Devtonic could not be removed safely. Close any open files and check the installation folder for .devtonic-rollback before retrying." /SD IDOK
    SetErrorLevel 3
    Quit
  removalCommitted:
!macroend

; Replace electron-builder's recursive move/delete, even on manual uninstall.
; Check the directories before any deletions, then remove only shipped names.
!macro customRemoveFiles
  SetOutPath $TEMP
  !insertmacro checkOwnedDirectory "$INSTDIR"
  !include "${PROJECT_DIR}\release\windows-remove.nsh"
  RMDir "$INSTDIR"
  ClearErrors
!macroend

; electron-builder inserts this in both setup and the generated uninstaller.
; Only 603 means not running. Fail closed on a reopened app or a lookup error.
!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    !insertmacro checkPreviousInstalls
    ${If} ${isUpdated}
      !insertmacro checkUpdateTarget
    ${EndIf}
  !endif
  Push $R0
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
  ${nsProcess::Unload}
  ${If} $R0 != 603
    MessageBox MB_OK|MB_ICONEXCLAMATION "Please close Devtonic and run setup again." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  Pop $R0
!macroend
