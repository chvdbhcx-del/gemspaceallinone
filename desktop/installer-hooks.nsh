; Hivo Space was called Gemspace, then Hovi Space. An install under an old name lives in its own folder with
; its own shortcuts and uninstall entry; this removes those after the new one is installed. The accounts and
; logins are not touched: they live in the app data folder of the identifier app.gemspace.allinone,
; which all names share.
!macro NSIS_HOOK_POSTINSTALL
  IfFileExists "$LOCALAPPDATA\Gemspace\Gemspace.exe" 0 hivo_no_gemspace
    Delete "$LOCALAPPDATA\Gemspace\Gemspace.exe"
    Delete "$LOCALAPPDATA\Gemspace\uninstall.exe"
    RMDir /r "$LOCALAPPDATA\Gemspace\resources"
    RMDir "$LOCALAPPDATA\Gemspace"
    Delete "$DESKTOP\Gemspace.lnk"
    Delete "$SMPROGRAMS\Gemspace.lnk"
    RMDir /r "$SMPROGRAMS\Gemspace"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Gemspace"
  hivo_no_gemspace:
  ; the old exe may still be closing after the updater started this installer: try for a few seconds
  StrCpy $R9 0
  hivo_old_retry:
  IfFileExists "$LOCALAPPDATA\Hovi Space\Hovi Space.exe" 0 hivo_old_gone
    Delete "$LOCALAPPDATA\Hovi Space\Hovi Space.exe"
    IfFileExists "$LOCALAPPDATA\Hovi Space\Hovi Space.exe" 0 hivo_old_gone
    IntOp $R9 $R9 + 1
    IntCmp $R9 10 hivo_old_gone
    Sleep 500
    Goto hivo_old_retry
  hivo_old_gone:
  IfFileExists "$LOCALAPPDATA\Hovi Space\*.*" 0 hivo_no_hovi
    Delete "$LOCALAPPDATA\Hovi Space\uninstall.exe"
    RMDir /r "$LOCALAPPDATA\Hovi Space\resources"
    RMDir "$LOCALAPPDATA\Hovi Space"
  hivo_no_hovi:
  Delete "$DESKTOP\Hovi Space.lnk"
  Delete "$SMPROGRAMS\Hovi Space.lnk"
  RMDir /r "$SMPROGRAMS\Hovi Space"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Hovi Space"
  DeleteRegKey HKCU "Software\Hovi Space"
!macroend
