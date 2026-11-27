; 安装向导自定义页：让用户在安装前就把「数据目录」定下来
;
; 为什么要有这一页：Electron 默认把设置、题库、进度、浏览器缓存全写进
; %APPDATA%\<应用名>（即 C 盘）。题库加缓存能到一百多 MB，装完就悄悄占系统盘
; 并不合适。这里选好的路径会写进 $INSTDIR\data-dir.txt，主进程在 app ready
; 之前读它并 setPath('userData')，所以从头到尾不会在 C 盘建数据目录。
;
; 兼容：静默安装（/S）不显示页面，但 customInit 里仍会算出默认值并写文件。

!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "TextFunc.nsh"

; 卸载器那一趟编译不需要这些页面（build 会把它当未引用函数报警告，进而按错误中止）
!ifndef BUILD_UNINSTALLER

Var DataDirPath
Var DataDirEditCtl
Var DataDirBrowseCtl

; 默认目录：装在哪块盘就放哪块盘；装在 C 盘就找别的固定盘；都没有才回退到「文档」
Function ComputeDefaultDataDir
  StrCpy $0 $INSTDIR 1
  ${If} $0 != ""
  ${AndIf} $0 != "C"
    StrCpy $DataDirPath "$0:\FlashSprintData"
    Return
  ${EndIf}

  ${If} ${FileExists} "D:\*.*"
    StrCpy $DataDirPath "D:\FlashSprintData"
    Return
  ${ElseIf} ${FileExists} "E:\*.*"
    StrCpy $DataDirPath "E:\FlashSprintData"
    Return
  ${ElseIf} ${FileExists} "F:\*.*"
    StrCpy $DataDirPath "F:\FlashSprintData"
    Return
  ${ElseIf} ${FileExists} "G:\*.*"
    StrCpy $DataDirPath "G:\FlashSprintData"
    Return
  ${EndIf}

  StrCpy $DataDirPath "$DOCUMENTS\FlashSprintData"
FunctionEnd

!macro customInit
  StrCpy $DataDirPath ""
  ; 升级安装时沿用上一次的选择，别让用户重选一遍
  ${If} ${FileExists} "$INSTDIR\data-dir.txt"
    FileOpen $0 "$INSTDIR\data-dir.txt" r
    FileRead $0 $DataDirPath
    FileClose $0
    ${TrimNewLines} "$DataDirPath" $DataDirPath
  ${EndIf}
  ${If} $DataDirPath == ""
    Call ComputeDefaultDataDir
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Page custom DataDirPageCreate DataDirPageLeave
!macroend

Function DataDirPageCreate
  ; 卸载器那一趟编译不加载 MUI2，这个宏不存在，跳过页头文字即可
  !ifmacrodef MUI_HEADER_TEXT
    !insertmacro MUI_HEADER_TEXT "选择数据目录" "题库、复习进度、设置和缓存都会放在这里"
  !endif
  ${If} $DataDirPath == ""
    Call ComputeDefaultDataDir
  ${EndIf}

  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 26u "软件的数据（题库、复习进度、设置、缓存）会存放在下面的目录。建议放在空间大的数据盘，避免占满系统盘（C 盘）。装好之后也可以在软件设置里再改。"
  Pop $0

  ${NSD_CreateDirRequest} 0 32u 78% 12u "$DataDirPath"
  Pop $DataDirEditCtl

  ${NSD_CreateBrowseButton} 79% 32u 21% 12u "浏览…"
  Pop $DataDirBrowseCtl
  ${NSD_OnClick} $DataDirBrowseCtl DataDirBrowseClick

  ${NSD_CreateLabel} 0 50u 100% 26u "提示：选一个单独的文件夹，例如 E:\FlashSprintData。不要选安装目录本身，也不要选磁盘根目录。"
  Pop $0

  nsDialogs::Show
FunctionEnd

Function DataDirBrowseClick
  ${NSD_GetText} $DataDirEditCtl $0
  nsDialogs::SelectFolderDialog "选择数据目录" "$0"
  Pop $0
  ${If} $0 != error
    ${NSD_SetText} $DataDirEditCtl "$0"
  ${EndIf}
FunctionEnd

Function DataDirPageLeave
  ${NSD_GetText} $DataDirEditCtl $DataDirPath
  ${If} $DataDirPath == ""
    MessageBox MB_ICONEXCLAMATION "请先选择一个数据目录。"
    Abort
  ${EndIf}
  ${If} $DataDirPath == $INSTDIR
    MessageBox MB_ICONEXCLAMATION "数据目录不能和安装目录相同，换一个吧。"
    Abort
  ${EndIf}
FunctionEnd

; 文件复制完再写指针，避免中途失败留下一个指向空目录的记录
!macro customInstall
  ${If} $DataDirPath == ""
    Call ComputeDefaultDataDir
  ${EndIf}
  CreateDirectory "$DataDirPath"
  FileOpen $0 "$INSTDIR\data-dir.txt" w
  FileWrite $0 "$DataDirPath"
  FileClose $0
!macroend

!endif ; BUILD_UNINSTALLER
