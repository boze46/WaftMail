; Show every language in the Unicode installer and help users before a locale is selected.
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_LANGDLL_WINDOWTITLE "Waftmail · 安装语言 / Installer language"
!define MUI_LANGDLL_INFO "请选择语言 / Choose a language"

!macro NSIS_HOOK_POSTINSTALL
  ; Only an interactive installation supplies an initial language for the app.
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode != 1
  ${AndIf} $UpdateMode != 1
    WriteRegDWORD HKCU "Software\${BUNDLEID}" "InstallerLanguage" $LANGUAGE
  ${EndIf}
  ; Register the unpackaged notification sender before Waft checks its permission.
  WriteRegStr SHCTX "Software\Classes\AppUserModelId\${BUNDLEID}" "DisplayName" "${PRODUCTNAME}"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode != 1
    DeleteRegValue HKCU "Software\${BUNDLEID}" "InstallerLanguage"
    DeleteRegKey /ifempty HKCU "Software\${BUNDLEID}"
  ${EndIf}
  DeleteRegValue SHCTX "Software\Classes\AppUserModelId\${BUNDLEID}" "DisplayName"
  DeleteRegKey /ifempty SHCTX "Software\Classes\AppUserModelId\${BUNDLEID}"
!macroend
