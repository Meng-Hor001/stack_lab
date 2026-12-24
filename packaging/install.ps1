# Installs or updates StackLab on 64-bit Windows for the current user.
#   powershell -ExecutionPolicy Bypass -c "irm https://github.com/Meng-Hor001/stack_lab/releases/latest/download/install.ps1 | iex"
# Set $env:STACKLAB_VERSION to 0.1.0, for example, to pick a release.
# Keep this file plain ASCII. Windows PowerShell 5.1 misreads other characters.
function Install-StackLab {
    $ErrorActionPreference = 'Stop'
    # The progress bar makes downloads many times slower in Windows PowerShell 5.1.
    $ProgressPreference = 'SilentlyContinue'
    $releases = 'https://github.com/Meng-Hor001/stack_lab/releases'

    if ($env:OS -ne 'Windows_NT') { throw 'This script is for Windows. Use install.sh on Linux and macOS.' }
    $cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if ($cpu -ne 'AMD64') { throw "StackLab for Windows is x64 only. This computer is $cpu." }
    if (Get-Process -Name 'stacklab' -ErrorAction SilentlyContinue) { throw 'Close StackLab first, then run this again.' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $version = "$env:STACKLAB_VERSION" -replace '^v', ''
    if ($version -and $version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a version such as 0.1.0.' }
    $from = if ($version) { "$releases/download/v$version" } else { "$releases/latest/download" }

    $work = Join-Path ([IO.Path]::GetTempPath()) ('stacklab-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work | Out-Null
    try {
        $sums = Join-Path $work 'SHA256SUMS'
        try { Invoke-WebRequest -UseBasicParsing -Uri "$from/SHA256SUMS" -OutFile $sums }
        catch { throw 'The release could not be found. Check your connection and the version.' }
        $line = @(Get-Content $sums | Where-Object { $_ -match '^[0-9a-f]{64}  StackLab_\d+\.\d+\.\d+_x64-setup\.exe$' })
        if ($line.Count -ne 1) { throw 'The release list could not be read.' }
        $expected, $file = $line[0] -split '  '
        $found = $file -replace '^StackLab_(.+)_x64-setup\.exe$', '$1'
        if ($version -and $version -ne $found) { throw 'The release list is for another version.' }

        Write-Host "Downloading StackLab $found"
        $setup = Join-Path $work $file
        try { Invoke-WebRequest -UseBasicParsing -Uri "$releases/download/v$found/$file" -OutFile $setup }
        catch { throw 'The download did not finish. Check your connection and try again.' }
        if ((Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash -ne $expected) {
            throw 'The download does not match its published SHA-256. Nothing was changed.'
        }
        Write-Host 'Installing for this user'
        $run = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
        if ($run.ExitCode -ne 0) { throw "Setup stopped with code $($run.ExitCode)." }
        Write-Host "Installed StackLab $found. Open it from the Start menu."
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }
}
Install-StackLab
