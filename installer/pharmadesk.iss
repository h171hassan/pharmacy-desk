; PharmaDesk — مثبّت ويندوز (Inno Setup 6).
;
;   ISCC.exe installer\pharmadesk.iss /DMyAppVersion=1.0.0 /DSourceDir=dist\pharmadesk-trial
;
; بيعمل كل حاجة من غير أي أوامر: نسخ الملفات (ومعاها node.exe)، مجلد البيانات،
; فتح البورتات على الشبكة الخاصة، تسجيل السيرفر يشتغل مع بدء التشغيل،
; اختصارات في قائمة ابدأ وسطح المكتب، ومدخل في «إضافة وإزالة البرامج».
; البيانات (C:\PharmaDeskData) مش بتتشال مع الإزالة إلا لو المستخدم علّم على كده.

#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\pharmadesk-trial"
#endif

#define MyAppName "PharmaDesk"
#define MyAppNameAr "فارما ديسك"
#define MyAppPublisher "PharmaDesk"
#define MyAppExeName "pharmacy_native.exe"
#define AppGuid "{{9F1C2A54-3B7D-4C2E-9A11-7D5E6B8C4A21}"

[Setup]
AppId={#AppGuid}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputBaseFilename=PharmaDesk-Setup-{#MyAppVersion}
OutputDir=..\dist
SetupIconFile=..\app\windows\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\app\{#MyAppExeName}
UninstallDisplayName={#MyAppName} {#MyAppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=no
AllowNoIcons=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#SourceDir}\config\server.json"; DestDir: "{app}\config"; Flags: ignoreversion

[Dirs]
Name: "{sd}\PharmaDeskData"
Name: "{sd}\PharmaDeskData\backups"
Name: "{sd}\PharmaDeskData\logs"
Name: "{app}\config"
Name: "{app}\data"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\app\{#MyAppExeName}"; WorkingDir: "{app}\app"
Name: "{group}\{#MyAppName} — مجلد البيانات"; Filename: "{sd}\PharmaDeskData"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\app\{#MyAppExeName}"; WorkingDir: "{app}\app"; Tasks: desktopicon

[Run]
; البورتات + السيرفر يشتغل مع بدء التشغيل (السكربت بيتنفّذ هنا، المستخدم مش بيكتب حاجة).
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\installer\install-service.ps1"" -InstallDir ""{app}"""; StatusMsg: "بنجهّز السيرفر المحلي على الشبكة..."; Flags: runhidden waituntilterminated
Filename: "{app}\app\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; WorkingDir: "{app}\app"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\installer\uninstall-service.ps1"""; Flags: runhidden waituntilterminated; RunOnceId: "StopServer"


[Code]
var
  DeleteDataOnUninstall: Boolean;

/// بنسأل وقت إلغاء التثبيت نفسه (مش وقت التثبيت): هل يمسح بيانات الصيدلية؟
function InitializeUninstall(): Boolean;
var
  answer: Integer;
begin
  Result := True;
  answer := MsgBox('هل تحب تمسح بيانات الصيدلية كمان؟' + #13#10 +
    ExpandConstant('{sd}') + '\PharmaDeskData' + #13#10 + #13#10 +
    'النسخ الاحتياطية واللوج جواه. لو مش متأكد اختار «لا» — تقدر تمسحها بإيدك بعدين.',
    mbConfirmation, MB_YESNO);
  DeleteDataOnUninstall := answer = IDYES;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and DeleteDataOnUninstall then
    DelTree(ExpandConstant('{sd}\PharmaDeskData'), True, True, True);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  cfg: String;
  dataDir: String;
  dataJson: String;
begin
  if CurStep = ssPostInstall then
  begin
    // مسار البيانات على قرص النظام الفعلي (مش بالضرورة C:).
    dataDir := ExpandConstant('{sd}\PharmaDeskData');
    cfg := ExpandConstant('{app}\config\server.json');
    ForceDirectories(dataDir);
    // في JSON الشرطة العكسية لازم تكون مضاعفة.
    dataJson := dataDir;
    StringChangeEx(dataJson, '\', '\\', True);
    SaveStringToFile(
      cfg,
      '{' + #13#10 +
      '  "host": "0.0.0.0",' + #13#10 +
      '  "port": 8787,' + #13#10 +
      '  "dataDir": "' + dataJson + '",' + #13#10 +
      '  "backupTargets": []' + #13#10 +
      '}' + #13#10,
      False);
  end;
end;
