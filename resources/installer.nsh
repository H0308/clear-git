; ClearGit NSIS custom installer/uninstaller hooks
; Shows an optional checkbox during manual uninstall so users can choose
; whether to also remove local settings and cache data.

!define removeDefaultUninstallWelcomePage
!define UNINSTALL_SECTION_NAME "${PRODUCT_NAME}"

!macro customHeader
  LangString removeUserDataSection ${LANG_ENGLISH} "Remove user settings and cache data"
  LangString removeUserDataSection ${LANG_SIMPCHINESE} "同时删除用户配置与缓存数据"
!macroend

!macro customUnInstallSection
  ; /o makes this checkbox unchecked by default so settings are preserved unless opted in
  Section /o "un.$(removeUserDataSection)"
    ${IfNot} ${Silent}
      ${ifNot} ${isUpdated}
        ${if} $installMode == "all"
          SetShellVarContext current
        ${endif}
        RMDir /r "$APPDATA\ClearGit"
        RMDir /r "$APPDATA\cleargit"
        RMDir /r "$LOCALAPPDATA\ClearGit"
        RMDir /r "$LOCALAPPDATA\cleargit"
        RMDir /r "$LOCALAPPDATA\cleargit-updater"
        ${if} $installMode == "all"
          SetShellVarContext all
        ${endif}
      ${endif}
    ${EndIf}
  SectionEnd
!macroend
