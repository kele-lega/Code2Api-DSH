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
!include "FileFunc.nsh"
!define APP "Code2Api DSH"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\Code2ApiDSH"
!define MUI_ICON "app.ico"
!define MUI_UNICON "app.ico"
!define MUI_ABORTWARNING
Name "${APP} ${VERSION} (${ARCH})"
OutFile "${WORK}/Code2ApiPackage.exe"
InstallDir "$LOCALAPPDATA\C2ADSH"
InstallDirRegKey HKCU "${UNINSTALL}" "InstallRoot"
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "${APP}"
VIAddVersionKey FileDescription "Code2Api DSH Setup (${ARCH})"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "Code2Api DSH contributors. Includes DeepSeek Harness under MIT."
ShowInstDetails nevershow
ShowUninstDetails nevershow
Var Stage
Var OldRoot
Var OldVersion
Var OldSize
!define MUI_WELCOMEPAGE_TITLE "$(WelcomeTitle)"
!define MUI_WELCOMEPAGE_TEXT "$(WelcomeBody)"
!insertmacro MUI_PAGE_WELCOME
!define MUI_DIRECTORYPAGE_TEXT_TOP "$(DirectoryHint)"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE LeaveDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\program\Code2ApiDSH.exe"
!define MUI_FINISHPAGE_RUN_TEXT "$(OpenWorkbench)"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

LangString WelcomeTitle ${LANG_SIMPCHINESE} "安装 Code2Api DSH"
LangString WelcomeTitle ${LANG_ENGLISH} "Install Code2Api DSH"
LangString WelcomeBody ${LANG_SIMPCHINESE} "本机 AI 编程工作台 · ${VERSION} · ${ARCH}$\r$\n$\r$\n将为当前 Windows 用户安装运行环境和应用，并添加开始菜单快捷方式。安装过程无需下载依赖。$\r$\n$\r$\n升级前请先退出正在运行的工作台。项目和个人设置将保留。"
LangString WelcomeBody ${LANG_ENGLISH} "AI coding workspace · ${VERSION} · ${ARCH}$\r$\n$\r$\nSetup installs the app and runtime for your Windows account and adds a Start menu shortcut. All dependencies are included.$\r$\n$\r$\nTo upgrade, quit Code2Api DSH first. Your projects and settings will stay in place."
LangString DirectoryHint ${LANG_SIMPCHINESE} "选择 Code2Api DSH 的安装位置。可单击「浏览」更换磁盘或文件夹。升级时可以更换位置，项目和个人设置仍保留在原处。"
LangString DirectoryHint ${LANG_ENGLISH} "Choose where to install Code2Api DSH. Browse to change the drive or folder. You can move the app when upgrading. Your projects and settings stay where they are."
LangString InvalidFolder ${LANG_SIMPCHINESE} "请选择可写的本地文件夹。请避开磁盘根目录、链接和已有程序文件，或选择原安装位置。"
LangString InvalidFolder ${LANG_ENGLISH} "Choose a writable local folder or your existing install location. Avoid drive roots, links and folders containing another program."
LangString LongFolder ${LANG_SIMPCHINESE} "安装路径过长。请选择较短的目录（最多 ${MAX_ROOT} 个字符），例如 D:\Code2Api DSH。"
LangString LongFolder ${LANG_ENGLISH} "Choose a shorter installation path (up to ${MAX_ROOT} characters), such as D:\Code2Api DSH."
LangString OpenWorkbench ${LANG_SIMPCHINESE} "打开 Code2Api DSH"
LangString OpenWorkbench ${LANG_ENGLISH} "Open Code2Api DSH"
LangString SetupRunning ${LANG_SIMPCHINESE} "另一个安装程序正在运行。"
LangString SetupRunning ${LANG_ENGLISH} "Another installer is running. Wait for it to finish and try again."
LangString AppRunning ${LANG_SIMPCHINESE} "请先退出 Code2Api DSH，然后重新运行安装或卸载程序。"
LangString AppRunning ${LANG_ENGLISH} "Quit Code2Api DSH, then run the installer or uninstaller again."
LangString AppLocked ${LANG_SIMPCHINESE} "请退出 Code2Api DSH 并关闭正在访问其文件的程序，然后重试。"
LangString AppLocked ${LANG_ENGLISH} "Quit Code2Api DSH and close any apps using its files, then try again."
LangString WindowsVersion ${LANG_SIMPCHINESE} "请使用 64 位 Windows 10 或 Windows 11。"
LangString WindowsVersion ${LANG_ENGLISH} "Use a 64-bit version of Windows 10 or Windows 11."
!if "${ARCH}" == "arm64"
  LangString WrongProcessor ${LANG_SIMPCHINESE} "此安装程序适用于 Windows on Arm。Intel 或 AMD 电脑请下载 x64 版本。"
  LangString WrongProcessor ${LANG_ENGLISH} "This installer requires Windows on Arm. For Intel or AMD, download the x64 installer."
!else
  LangString WrongProcessor ${LANG_SIMPCHINESE} "此安装程序适用于 Intel 或 AMD 64 位电脑。Windows on Arm 请下载 ARM64 版本。"
  LangString WrongProcessor ${LANG_ENGLISH} "This installer requires a 64-bit Intel or AMD processor. For Windows on Arm, download the ARM64 installer."
!endif
LangString InstallFailed ${LANG_SIMPCHINESE} "未能安装。请确认工作台已经退出、磁盘空间足够且当前用户有目录写入权限。"
LangString InstallFailed ${LANG_ENGLISH} "Installation failed. Quit Code2Api DSH and check your free disk space and write access to the installation folder."
LangString FolderBusy ${LANG_SIMPCHINESE} "无法使用安装目录。请检查目录权限，已有文件会保留。"
LangString FolderBusy ${LANG_ENGLISH} "Setup cannot use the installation folder. Check your access permissions. Existing files are unchanged."
LangString UninstallLocked ${LANG_SIMPCHINESE} "应用文件仍在使用中。请退出工作台后再试。"
LangString UninstallLocked ${LANG_ENGLISH} "Some files are still in use. Quit Code2Api DSH and try again."

!macro CheckIdle
  SetShellVarContext current
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\Code2ApiDSH.Setup") p.r0 ?e'
  Pop $1
  ${If} $1 == 183
    MessageBox MB_OK|MB_ICONSTOP "$(SetupRunning)" /SD IDOK
    Abort
  ${EndIf}
  System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "Local\Code2ApiDSH.Workbench") p.r0'
  ${If} $0 != 0
    System::Call 'kernel32::CloseHandle(p r0)'
    MessageBox MB_OK|MB_ICONSTOP "$(AppRunning)" /SD IDOK
    Abort
  ${EndIf}
!macroend

!macro CheckExecutable ROOT
  ; Existing Electron windows hold their executable open. Probe write access without modifying it.
  ${If} ${FileExists} "${ROOT}\program\Code2ApiDSH.exe"
    System::Call 'kernel32::CreateFileW(w "${ROOT}\program\Code2ApiDSH.exe", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r0'
    ${If} $0 == -1
      MessageBox MB_OK|MB_ICONSTOP "$(AppLocked)" /SD IDOK
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
!macroend

; Use the recorded program directory, including versions before InstallRoot.
; A directory picked in the wizard never grants permission to remove a tree.
!macro ReadInstallation
  StrCpy $OldRoot ""
  ReadRegStr $0 HKCU "${UNINSTALL}" "InstallLocation"
  StrCmp $0 "" noInstall
  GetFullPathName $1 "$0"
  StrCmp $0 $1 0 noInstall
  ${GetParent} "$0" $1
  StrCmp $0 "$1\program" 0 noInstall
  StrLen $2 $1
  IntCmp $2 4 +1 noInstall +1
  System::Call 'kernel32::GetFileAttributesW(w r1) i.r2'
  IntOp $2 $2 & 0x400
  StrCmp $2 0 0 noInstall
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r2'
  IntOp $2 $2 & 0x400
  StrCmp $2 0 0 noInstall
  IfFileExists "$0\Code2ApiDSH.exe" 0 noInstall
  IfFileExists "$0\Uninstall.exe" 0 noInstall
  ReadRegStr $OldVersion HKCU "${UNINSTALL}" "DisplayVersion"
  ReadRegDWORD $OldSize HKCU "${UNINSTALL}" "EstimatedSize"
  ClearErrors
  FileOpen $2 "$0\code2api-install.txt" r
  IfErrors noInstall
  FileRead $2 $3
  FileClose $2
  StrCmp $3 "${APP} $OldVersion win-${ARCH}$\n" 0 noInstall
  StrCpy $OldRoot "$1"
noInstall:
!macroend

Function CheckDirectory
  StrCpy $1 "$INSTDIR" 2 1
  StrCmp $1 ":\" 0 invalid
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i.r1'
  StrCmp $1 0 invalid
  IntCmp $1 ${NSIS_MAX_STRLEN} tooLong +1 tooLong
  StrCpy $1 $0 1 -1
  StrCmp $1 "\" 0 +2
  StrCpy $0 $0 -1
  StrLen $1 $0
  IntCmp $1 4 +1 invalid +1
  IntCmp $1 ${MAX_ROOT} +1 +1 tooLong
  StrCpy $INSTDIR "$0"
  ; Reject junctions and destinations inside a tree being replaced.
parent:
  StrCmp $0 "$OldRoot\program" invalid
  StrCmp $0 "$OldRoot\previous" invalid
  System::Call 'kernel32::GetFileAttributesW(w r0) i.r1'
  StrCmp $1 -1 next
  IntOp $1 $1 & 0x410
  IntCmp $1 16 next invalid invalid
next:
  ${GetParent} "$0" $0
  StrLen $1 $0
  IntCmp $1 3 +1 +1 parent
  StrCmp $INSTDIR $OldRoot valid
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR\program") i.r1'
  StrCmp $1 -1 valid invalid
tooLong:
  StrCpy $0 "$(LongFolder)"
  Return
invalid:
  StrCpy $0 "$(InvalidFolder)"
  Return
valid:
  StrCpy $0 ""
FunctionEnd

Function LeaveDirectory
  Call CheckDirectory
  ${If} $0 != ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "$0"
    Abort
  ${EndIf}
FunctionEnd

Function .onInit
  !insertmacro CheckIdle
  !insertmacro ReadInstallation
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "$(WindowsVersion)" /SD IDOK
    Abort
  ${EndIf}
  !if "${ARCH}" == "arm64"
    ${IfNot} ${IsNativeARM64}
      MessageBox MB_OK|MB_ICONSTOP "$(WrongProcessor)" /SD IDOK
      Abort
    ${EndIf}
  !else
    ${IfNot} ${IsNativeAMD64}
      MessageBox MB_OK|MB_ICONSTOP "$(WrongProcessor)" /SD IDOK
      Abort
    ${EndIf}
  !endif
FunctionEnd

Function un.onInit
  !insertmacro CheckIdle
  !insertmacro ReadInstallation
  ; NSIS starts the uninstaller with its original executable directory.
  ${If} $OldRoot == ""
  ${OrIf} $INSTDIR != "$OldRoot\program"
    MessageBox MB_OK|MB_ICONSTOP "$(InvalidFolder)" /SD IDOK
    Abort
  ${EndIf}
  StrCpy $INSTDIR "$OldRoot"
  !insertmacro CheckExecutable "$INSTDIR"
FunctionEnd

Function .onInstFailed
  ${If} $Stage != ""
    RMDir /r "$Stage"
  ${EndIf}
FunctionEnd

!macro Register ROOT VER SIZE
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "${ROOT}\program\Code2ApiDSH.exe"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UNINSTALL}" "Publisher" "Code2Api DSH"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "${ROOT}\program\Code2ApiDSH.exe"
  WriteRegStr HKCU "${UNINSTALL}" "InstallRoot" "${ROOT}"
  WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "${ROOT}\program"
  WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"${ROOT}\program\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL}" "EstimatedSize" ${SIZE}
  WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
!macroend

Section "Code2Api DSH"
  ; Silent installs skip the directory page.
  Call CheckDirectory
  ${If} $0 != ""
    MessageBox MB_OK|MB_ICONSTOP "$0" /SD IDOK
    Abort
  ${EndIf}
  ${If} $OldRoot != ""
    !insertmacro CheckExecutable "$OldRoot"
    IfFileExists "$OldRoot\previous\*.*" busy 0
  ${EndIf}
  ClearErrors
  CreateDirectory "$INSTDIR"
  IfErrors busy
  GetTempFileName $0 "$INSTDIR"
  IfErrors busy
  Delete "$0"
  System::Call 'kernel32::CreateDirectoryW(w r0, p 0) i.r1'
  StrCmp $1 0 busy
  StrCpy $Stage "$0"
  SetOutPath "$Stage"
  IfErrors failed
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
  SetOutPath "$PROFILE"
  ; Each rename stays on its own volume, including cross-drive upgrades.
  StrCmp $OldRoot "" switch
  ClearErrors
  Rename "$OldRoot\program" "$OldRoot\previous"
  IfErrors failed
switch:
  ClearErrors
  Rename "$Stage" "$INSTDIR\program"
  IfErrors restore
  !insertmacro Register "$INSTDIR" "${VERSION}" "${INSTALLED_SIZE}"
  IfErrors undo
  StrCpy $Stage ""
  ${If} $OldRoot != ""
    RMDir /r "$OldRoot\previous"
    RMDir "$OldRoot"
  ${EndIf}
  Goto done
undo:
  Rename "$INSTDIR\program" "$Stage"
  ${If} $OldRoot == ""
    Delete "$SMPROGRAMS\${APP}.lnk"
    DeleteRegKey HKCU "${UNINSTALL}"
    Goto failed
  ${EndIf}
  !insertmacro Register "$OldRoot" "$OldVersion" "$OldSize"
restore:
  StrCmp $OldRoot "" failed
  Rename "$OldRoot\previous" "$OldRoot\program"
failed:
  SetOutPath "$PROFILE"
  MessageBox MB_OK|MB_ICONSTOP "$(InstallFailed)" /SD IDOK
  Abort
busy:
  MessageBox MB_OK|MB_ICONSTOP "$(FolderBusy)" /SD IDOK
  Abort
done:
SectionEnd

Section "Uninstall"
  SetOutPath "$PROFILE"
  IfFileExists "$INSTDIR\program\code2api-install.txt" 0 finished
  RMDir /r "$INSTDIR\program"
  IfFileExists "$INSTDIR\program\Code2ApiDSH.exe" 0 clean
  MessageBox MB_OK|MB_ICONSTOP "$(UninstallLocked)" /SD IDOK
  Abort
clean:
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  DeleteRegKey HKCU "${UNINSTALL}"
  RMDir "$INSTDIR"
finished:
SectionEnd
