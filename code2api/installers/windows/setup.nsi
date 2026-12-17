!if "${ARCH}" == "x64"
  Target amd64-unicode
!endif
Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 32
CRCCheck force
AllowSkipFiles off
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "LogicLib.nsh"
!define APP "Code2Api DSH"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\Code2ApiDSH"
!define MUI_ICON "app.ico"
!define MUI_UNICON "app.ico"
!define MUI_ABORTWARNING
Name "${APP} ${VERSION} (${ARCH})"
OutFile "${WORK}/Code2ApiPackage.exe"
InstallDir "$LOCALAPPDATA\C2ADSH"
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "${APP}"
VIAddVersionKey FileDescription "Code2Api DSH Setup (${ARCH})"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "Code2Api DSH contributors. Includes DeepSeek Harness under MIT."
ShowInstDetails nevershow
ShowUninstDetails nevershow
Var Stage
!define MUI_WELCOMEPAGE_TITLE "安装 Code2Api DSH"
!define MUI_WELCOMEPAGE_TEXT "本机 AI 编程工作台 · ${VERSION} · ${ARCH}$\r$\n$\r$\n将为当前 Windows 用户安装运行环境和应用，并添加开始菜单快捷方式。安装过程无需下载依赖。$\r$\n$\r$\n升级前请先退出正在运行的工作台。项目和个人设置将保留。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\program\Code2ApiDSH.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开 Code2Api DSH"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!define MUI_FINISHPAGE_SHOWREADME_TEXT "创建桌面快捷方式"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

!macro FixedPathAndIdle
  SetShellVarContext current
  ; Never trust a directory override when replacing an installation or uninstalling it.
  StrCpy $INSTDIR "$LOCALAPPDATA\C2ADSH"
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\Code2ApiDSH.Setup") p.r0 ?e'
  Pop $1
  ${If} $1 == 183
    MessageBox MB_OK|MB_ICONSTOP "另一个安装程序正在运行。" /SD IDOK
    Abort
  ${EndIf}
  System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "Local\Code2ApiDSH.Workbench") p.r0'
  ${If} $0 != 0
    System::Call 'kernel32::CloseHandle(p r0)'
    MessageBox MB_OK|MB_ICONSTOP "请先退出 Code2Api DSH，然后重新运行安装或卸载程序。" /SD IDOK
    Abort
  ${EndIf}
  ; Existing Electron windows hold their executable open. Probe write access without modifying it.
  ${If} ${FileExists} "$INSTDIR\program\Code2ApiDSH.exe"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\program\Code2ApiDSH.exe", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r0'
    ${If} $0 == -1
      MessageBox MB_OK|MB_ICONSTOP "请退出 Code2Api DSH 并关闭正在访问其文件的程序，然后重试。" /SD IDOK
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
!macroend

Function .onInit
  !insertmacro FixedPathAndIdle
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "请使用 64 位 Windows 10 或 Windows 11。" /SD IDOK
    Abort
  ${EndIf}
  !if "${ARCH}" == "arm64"
    ${IfNot} ${IsNativeARM64}
      MessageBox MB_OK|MB_ICONSTOP "此安装程序适用于 Windows on Arm。Intel 或 AMD 电脑请下载 x64 版本。" /SD IDOK
      Abort
    ${EndIf}
  !else
    ${IfNot} ${IsNativeAMD64}
      MessageBox MB_OK|MB_ICONSTOP "此安装程序适用于 Intel 或 AMD 64 位电脑。Windows on Arm 请下载 ARM64 版本。" /SD IDOK
      Abort
    ${EndIf}
  !endif
FunctionEnd

Function un.onInit
  !insertmacro FixedPathAndIdle
  IfFileExists "$INSTDIR\program\code2api-install.txt" +2 0
  Abort
FunctionEnd

Function DesktopShortcut
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\program\Code2ApiDSH.exe"
FunctionEnd

Function .onInstFailed
  ${If} $Stage != ""
    RMDir /r "$Stage"
  ${EndIf}
FunctionEnd

Section "Code2Api DSH"
  StrCpy $INSTDIR "$LOCALAPPDATA\C2ADSH"
  IfFileExists "$INSTDIR\previous\*.*" busy 0
  IfFileExists "$INSTDIR\program\code2api-install.txt" known 0
  IfFileExists "$INSTDIR\program\*.*" busy 0
known:
  CreateDirectory "$INSTDIR"
  ClearErrors
  GetTempFileName $Stage "$INSTDIR"
  IfErrors busy
  Delete "$Stage"
  CreateDirectory "$Stage"
  IfErrors busy
  SetOutPath "$Stage"
  File /r "payload/*.*"
  WriteUninstaller "$Stage\Uninstall.exe"
  IfErrors failed
  IfFileExists "$Stage\Code2ApiDSH.exe" +2 0
  Goto failed
  IfFileExists "$Stage\resources\app.asar" +2 0
  Goto failed
  IfFileExists "$Stage\node\node.exe" +2 0
  Goto failed
  IfFileExists "$Stage\app\desktop.mjs" +2 0
  Goto failed
  IfFileExists "$Stage\app\node_modules\.bin\pnpm.cmd" +2 0
  Goto failed
  SetOutPath "$INSTDIR"
  IfFileExists "$INSTDIR\program\code2api-install.txt" 0 switch
  ClearErrors
  Rename "$INSTDIR\program" "$INSTDIR\previous"
  IfErrors failed
switch:
  ClearErrors
  Rename "$Stage" "$INSTDIR\program"
  IfErrors restore
  StrCpy $Stage ""
  SetOutPath "$PROFILE"
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\program\Code2ApiDSH.exe"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL}" "Publisher" "Code2Api DSH"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\program\Code2ApiDSH.exe"
  WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "$INSTDIR\program"
  WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"$INSTDIR\program\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL}" "EstimatedSize" ${INSTALLED_SIZE}
  WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
  IfFileExists "$INSTDIR\previous\code2api-install.txt" 0 done
  RMDir /r "$INSTDIR\previous"
  Goto done
restore:
  IfFileExists "$INSTDIR\previous\code2api-install.txt" 0 failed
  Rename "$INSTDIR\previous" "$INSTDIR\program"
failed:
  SetOutPath "$PROFILE"
  MessageBox MB_OK|MB_ICONSTOP "未能安装。请确认工作台已经退出、磁盘空间足够且当前用户有目录写入权限。" /SD IDOK
  Abort
busy:
  MessageBox MB_OK|MB_ICONSTOP "无法使用安装目录。请检查目录权限，已有文件会保留。" /SD IDOK
  Abort
done:
SectionEnd

Section "Uninstall"
  SetOutPath "$PROFILE"
  IfFileExists "$INSTDIR\program\code2api-install.txt" 0 finished
  RMDir /r "$INSTDIR\program"
  IfFileExists "$INSTDIR\program\Code2ApiDSH.exe" 0 clean
  MessageBox MB_OK|MB_ICONSTOP "应用文件仍在使用中。请退出工作台后再试。" /SD IDOK
  Abort
clean:
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  DeleteRegKey HKCU "${UNINSTALL}"
  RMDir "$INSTDIR"
finished:
SectionEnd
