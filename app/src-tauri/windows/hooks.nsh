; Extra steps for Tauri's NSIS installer.

; The browser keeps the native messaging host running while the extension is connected, and a
; running program can't be replaced. It is ours and keeps no state; the extension starts it again.
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM tmdm-native-host.exe'
  Pop $0
!macroend

; Windows keeps showing the icon it remembers for the shortcuts: SHCNE_ASSOCCHANGED makes it look
; again, so a new logo shows after an update.
!macro NSIS_HOOK_POSTINSTALL
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend

; Uninstalling takes the browser registrations with it: they would point at a file that is gone.
; TM Download Manager registers again every time it starts.
!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM tmdm-native-host.exe'
  Pop $0
  nsExec::Exec '"$INSTDIR\tmdm-native-host.exe" unregister'
  Pop $0
!macroend
