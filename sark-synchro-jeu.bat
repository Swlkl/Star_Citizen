@echo off
title SARK MAGELAN - synchro du journal Star Citizen
setlocal
rem Chrome / Edge / Opera refusent d'ouvrir les fichiers de "C:\Program Files".
rem Ce petit programme copie Game.log toutes les 3 secondes dans Documents\SARK MAGELAN,
rem un dossier que le site peut lire. Rien n'est modifie dans le jeu.

set "SRC="
for %%P in (
  "C:\Program Files\Roberts Space Industries\StarCitizen\LIVE\Game.log"
  "D:\Program Files\Roberts Space Industries\StarCitizen\LIVE\Game.log"
  "E:\Program Files\Roberts Space Industries\StarCitizen\LIVE\Game.log"
  "C:\Roberts Space Industries\StarCitizen\LIVE\Game.log"
  "D:\Roberts Space Industries\StarCitizen\LIVE\Game.log"
  "E:\Roberts Space Industries\StarCitizen\LIVE\Game.log"
  "D:\StarCitizen\LIVE\Game.log"
  "E:\StarCitizen\LIVE\Game.log"
) do if not defined SRC if exist %%P set "SRC=%%~P"

if not defined SRC (
  echo Game.log introuvable automatiquement.
  echo Dans le launcher RSI : Parametres ^> Dossier d'installation, puis ouvre le dossier LIVE.
  set /p "SRC=Colle ici le chemin complet de ton Game.log puis appuie sur Entree : "
)
set "SRC=%SRC:"=%"
if not exist "%SRC%" goto introuvable

echo.
echo  Journal du jeu : %SRC%
echo  Sur le site (Calendrier ^> Synchronisation avec le jeu), choisis le fichier :
echo     Documents\SARK MAGELAN\Game.log
echo.
echo  Laisse cette fenetre ouverte pendant que tu joues. Ferme-la pour arreter.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s=$env:SRC; $dir=Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'SARK MAGELAN'; New-Item -ItemType Directory -Path $dir -Force | Out-Null;" ^
  "$d=Join-Path $dir 'Game.log'; $t=$d+'.tmp'; $last=-1; Write-Host ('  Copie lisible  : '+$d); Write-Host '';" ^
  "if(-not (Test-Path $d)){ New-Item -ItemType File -Path $d -Force | Out-Null };" ^
  "while($true){ try { $i=Get-Item -LiteralPath $s -ErrorAction Stop; $k=$i.Length*1000+$i.LastWriteTime.Ticks%%1000;" ^
  "if($k -ne $last){ $in=[IO.File]::Open($s,'Open','Read','ReadWrite,Delete'); $out=[IO.File]::Open($t,'Create','Write','None'); $in.CopyTo($out); $out.Close(); $in.Close(); Move-Item -LiteralPath $t -Destination $d -Force; $last=$k } } catch { Start-Sleep -Seconds 2 }; Start-Sleep -Seconds 3 }"
exit /b 0

:introuvable
echo Fichier introuvable : "%SRC%"
pause
exit /b 1
