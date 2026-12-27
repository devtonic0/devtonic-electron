!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Devtonic"
  !define MUI_WELCOMEPAGE_TEXT "Set up your workspace for coding with AI.$\r$\n$\r$\nChoose an installation folder, then launch Devtonic. The setup assistant will check for Hermes Agent, offer to download it if needed, and help you connect a model provider.$\r$\n$\r$\nYou can also open a project offline. Nothing is sent to a model during installation."
  !insertmacro MUI_PAGE_WELCOME
!macroend
