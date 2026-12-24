!include "getProcessInfo.nsh"
Var pid

# Asks the running app to end its processes in order. What is left after that is closed in the usual way.
!macro customCheckAppRunning
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit'
    Pop $0
  ${endIf}
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro customUnInit
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/S" $R1
  ${if} ${Errors}
  ${andIfNot} ${isUpdated}
    MessageBox MB_OK|MB_ICONINFORMATION "卸载不会删除你的账本。$\r$\n$\r$\n账目、原始账单和备份还在这个文件夹里，重新安装后可以接着用：$\r$\n$APPDATA\Home Ledger$\r$\n$\r$\n如果不再需要，请自己删除这个文件夹。"
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    # The entry of 开机时启动.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${APP_ID}"
  ${endIf}
!macroend
