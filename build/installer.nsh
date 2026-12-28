!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Devtonic"
  !define MUI_WELCOMEPAGE_TEXT "Set up your workspace for coding with AI.$\r$\n$\r$\nChoose an installation folder, then launch Devtonic. The setup assistant will check for Hermes Agent, offer to download it if needed, and help you connect a model provider.$\r$\n$\r$\nYou can also open a project offline. Nothing is sent to a model during installation."
  !insertmacro MUI_PAGE_WELCOME
!macroend

; electron-builder inserts this in both setup and the generated uninstaller.
; Only 603 means not running. Fail closed on a reopened app or a lookup error.
!macro customCheckAppRunning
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
