# Crea (o con -Quitar, borra) el acceso directo que arranca la app al iniciar sesión en Windows.
# Es el mismo acceso que crea la opción «Iniciar con Windows» del icono de la bandeja.
param([switch]$Quitar)

$proyecto = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $proyecto 'node_modules\electron\dist\electron.exe'
$inicio = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $inicio 'Escritorio en grupos.lnk'

if ($Quitar) {
    Remove-Item $lnk -ErrorAction SilentlyContinue
    Write-Output "Quitado: $lnk"
    return
}

if (-not (Test-Path $electron)) { throw "No encuentro Electron en $electron. Ejecuta 'npm install' en el proyecto." }

$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($lnk)
# Arranca a traves del vigilante, sin ventana: si la app se cae, la vuelve a abrir.
$s.TargetPath = Join-Path $env:SystemRoot 'System32\conhost.exe'
$s.Arguments = '--headless cmd.exe /c "' + (Join-Path $PSScriptRoot 'vigilante.cmd') + '"'
$s.IconLocation = $electron + ',0'
$s.WorkingDirectory = $proyecto
$s.Description = 'Escritorio en grupos'
$s.Save()
Write-Output "Creado: $lnk"
