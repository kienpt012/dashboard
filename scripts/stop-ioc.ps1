<#
.SYNOPSIS
  Dừng toàn bộ IOC Lái Thiêu, trả lại RAM và GPU cho máy. Dữ liệu PostgreSQL được giữ nguyên.

.DESCRIPTION
  Chạy qua stop-ioc.cmd ở thư mục gốc. Mặc định dừng hết, không hỏi lại:
    1. Container web, API và PostgreSQL của IOC (không xoá volume dữ liệu).
    2. Tiến trình chạy từ thư mục dự án và các worktree của nó: máy chủ dev, Vite,
       kiểm thử, Prisma, trình duyệt chụp màn hình, script Python.
    3. Ollama: gỡ model khỏi bộ nhớ, dừng máy chủ và tiến trình chạy model.
    4. Docker Desktop cùng máy ảo WSL (tiến trình vmmem giữ RAM).
  Cuối cùng kiểm tra cổng, tiến trình còn sót, RAM trống và bộ nhớ GPU.

.PARAMETER KeepDocker
  Chỉ dừng IOC, tiến trình của dự án và Ollama; để nguyên Docker Desktop và WSL.

.PARAMETER KeepAI
  Để nguyên Ollama.

.PARAMETER NoAutostart
  Tắt luôn chế độ tự chạy cùng Windows của Docker Desktop và Ollama. start-ioc.cmd
  vẫn tự mở hai ứng dụng này khi cần.

.PARAMETER NoPause
  Không dừng chờ nhấn phím trước khi đóng cửa sổ.
#>
[CmdletBinding()]
param(
  [switch]$KeepDocker,
  [switch]$KeepAI,
  [switch]$NoAutostart,
  [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'ioc-common.ps1')
Initialize-IocConsole

$composeRoot = $repoRoot
$envPath = Join-Path $repoRoot '.env'
$ollamaUrl = 'http://127.0.0.1:11434'
$ollamaModels = @('qwen3:4b-instruct-2507-q4_K_M', 'bge-m3:latest')
# API dev, Vite dev và Vite preview khi chạy ngoài Docker.
$devPorts = @(3100, 5173, 4173)
$dockerPattern = '^(Docker Desktop|com\.docker\..+|docker|docker-compose|docker-agent|docker-sandbox|vpnkit)$'
$ollamaPattern = '^(ollama.*|llama-server)$'
# Chỉ những chương trình này mới bị dừng khi dòng lệnh của chúng trỏ vào thư mục dự án.
# Trình soạn thảo, Git và cửa sổ dòng lệnh mở trống của người dùng không bị đụng tới.
$projectExecutables = @(
  'node.exe', 'npm.exe', 'npx.exe', 'esbuild.exe', 'python.exe', 'pythonw.exe', 'py.exe',
  'bash.exe', 'sh.exe', 'psql.exe', 'pg_dump.exe', 'pg_restore.exe', 'tesseract.exe', 'ffmpeg.exe',
  'chrome.exe', 'msedge.exe', 'powershell.exe', 'pwsh.exe', 'cmd.exe'
)

$script:dockerStopped = $false
$script:freeBefore = $null

function Get-FreeMemoryGb {
  try {
    return [math]::Round((Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).FreePhysicalMemory / 1MB, 1)
  } catch {
    return $null
  }
}

function Test-DockerEngine {
  if (-not (Get-Command docker.exe -ErrorAction SilentlyContinue)) { return $false }
  $result = Invoke-IocNative 'docker' @('info', '--format', '{{.ServerVersion}}')
  return ($result.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($result.Text))
}

function Get-DockerDesktopProcesses {
  return @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match $dockerPattern })
}

function Get-OllamaProcesses {
  return @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match $ollamaPattern })
}

# Chính script này và các tiến trình cha (cmd của stop-ioc.cmd, cửa sổ đã gọi nó) không
# bao giờ bị dừng, dù dòng lệnh của chúng có đường dẫn dự án.
function Get-SelfChain {
  $ids = New-Object 'System.Collections.Generic.HashSet[int]'
  $current = $PID
  for ($depth = 0; $depth -lt 12 -and $current; $depth++) {
    if (-not $ids.Add([int]$current)) { break }
    try {
      $current = (Get-CimInstance Win32_Process -Filter "ProcessId=$current" -ErrorAction Stop).ParentProcessId
    } catch {
      break
    }
  }
  return , $ids
}

# Thư mục dự án: bản checkout đang chạy script và mọi worktree của cùng kho git.
function Get-IocProjectRoots {
  $candidates = @($repoRoot)
  if (Get-Command git.exe -ErrorAction SilentlyContinue) {
    $list = Invoke-IocNative 'git' @('-C', $repoRoot, 'worktree', 'list', '--porcelain')
    if ($list.ExitCode -eq 0) {
      foreach ($line in ($list.Text -split "`n")) {
        if ($line -match '^worktree\s+(.+)$') { $candidates += $Matches[1].Trim() }
      }
    }
  }
  $roots = New-Object System.Collections.Generic.List[string]
  foreach ($candidate in $candidates) {
    $path = Get-IocCanonicalPath ($candidate -replace '/', '\')
    if ($path -and -not $roots.Contains($path)) { $roots.Add($path) }
  }
  return $roots.ToArray()
}

# Cụm Docker và .env thuộc về thư mục checkout chính; chạy từ một worktree thì tìm về đó.
function Get-IocComposeRoot {
  if (Test-Path -LiteralPath (Join-Path $repoRoot '.env')) { return $repoRoot }
  if (Get-Command git.exe -ErrorAction SilentlyContinue) {
    $common = Invoke-IocNative 'git' @('-C', $repoRoot, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    if ($common.ExitCode -eq 0 -and $common.Text) {
      $main = Split-Path -Parent ($common.Text.Trim() -replace '/', '\')
      if (Test-Path -LiteralPath (Join-Path $main '.env')) { return $main }
    }
  }
  return $repoRoot
}

# Dòng lệnh có trỏ vào một thư mục dự án (đúng thư mục, không nhầm F:\du-an với
# F:\du-an-sao-luu) hoặc vào hồ sơ trình duyệt tạm của công cụ chụp màn hình.
function Test-IocProjectText([string]$Text, [string[]]$Roots) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return $false }
  $normalized = $Text.Replace('/', '\').ToLowerInvariant()
  if ($normalized.Contains('\ioc-shot-')) { return $true }
  foreach ($root in $Roots) {
    $index = $normalized.IndexOf($root)
    while ($index -ge 0) {
      $after = $index + $root.Length
      if ($after -ge $normalized.Length -or '\" '''.Contains([string]$normalized[$after])) { return $true }
      $index = $normalized.IndexOf($root, $after)
    }
  }
  return $false
}

function Get-IocProjectProcesses([string[]]$Roots, $Exclude) {
  $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  $found = New-Object System.Collections.Generic.List[object]
  $ids = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($process in $all) {
    $id = [int]$process.ProcessId
    if ($Exclude.Contains($id)) { continue }
    $name = ([string]$process.Name).ToLowerInvariant()
    $fromProject = Test-IocProjectText ([string]$process.ExecutablePath) $Roots
    $launched = ($projectExecutables -contains $name) -and (Test-IocProjectText ([string]$process.CommandLine) $Roots)
    if (($fromProject -or $launched) -and $ids.Add($id)) { $found.Add($process) }
  }
  # Máy chủ dev Node còn giữ cổng dev dù được chạy từ một bản sao khác của dự án.
  foreach ($port in $devPorts) {
    $owner = Get-IocPortOwner $port
    if (-not $owner -or $owner.ProcessName -ne 'node') { continue }
    $id = [int]$owner.ProcessId
    if ($Exclude.Contains($id) -or -not $ids.Add($id)) { continue }
    $match = @($all | Where-Object { [int]$_.ProcessId -eq $id })
    if ($match.Count -gt 0) { $found.Add($match[0]) }
  }
  # PowerShell 5.1 báo "Argument types do not match" khi bọc @() quanh List chứa đối tượng CIM.
  return $found.ToArray()
}

function Stop-IocProcessTree($Processes) {
  foreach ($process in $Processes) {
    if (-not (Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue)) { continue }
    $null = Invoke-IocNative 'taskkill.exe' @('/PID', [string]$process.ProcessId, '/T', '/F')
  }
}

function Format-IocProcessGroups($Processes) {
  return (@($Processes | Group-Object { ([string]$_.Name) -replace '\.exe$', '' } | Sort-Object Count -Descending |
        ForEach-Object { if ($_.Count -gt 1) { "$($_.Name) ×$($_.Count)" } else { $_.Name } }) -join ', ')
}

function Stop-IocContainers {
  Write-Step 'Dừng web, API và PostgreSQL của IOC'

  if (-not (Test-DockerEngine)) {
    Write-Ok 'Docker đang tắt — các container IOC đã dừng sẵn'
    return
  }

  # PostgreSQL dừng nhanh khi nhận tín hiệu dừng (image đặt STOPSIGNAL SIGINT); 20 giây là
  # đủ để ghi xong dữ liệu mà không bắt người dùng chờ lâu.
  $code = if (Test-Path -LiteralPath $envPath) { Invoke-IocCompose $composeRoot @('stop', '--timeout', '20') } else { 1 }
  if ($code -ne 0) {
    # Compose không đọc được cấu hình (thường do .env bị xoá). Dừng thẳng theo nhãn dự
    # án. KHÔNG dùng "compose down": xoá container sẽ mất luôn bản cấu hình duy nhất
    # còn lại mà start-ioc.cmd cần để kết nối lại dữ liệu khi .env đã mất.
    Write-Caution 'Docker Compose không đọc được cấu hình. Dừng trực tiếp các container của dự án.'
    $projects = @(Get-IocDirectoryDeployments $composeRoot | ForEach-Object { $_.Project })
    if ($projects.Count -eq 0) { $projects = @(Get-IocComposeProjectName $composeRoot (Read-IocDotEnv $envPath)) }
    foreach ($project in $projects) {
      $ids = Invoke-IocNative 'docker' @('ps', '--quiet', '--filter', "label=com.docker.compose.project=$project")
      foreach ($id in @($ids.Text -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })) {
        $stopped = Invoke-IocNative 'docker' @('stop', '-t', '20', $id)
        if ($stopped.ExitCode -ne 0) { throw "Không dừng được container ${id}: $($stopped.Text)" }
      }
    }
  }
  Write-Ok 'Đã dừng container IOC. Volume dữ liệu PostgreSQL không bị xoá.'
}

function Stop-IocProjectProcesses {
  Write-Step 'Dừng tiến trình chạy từ thư mục dự án'

  $roots = Get-IocProjectRoots
  $exclude = Get-SelfChain
  $targets = @(Get-IocProjectProcesses $roots $exclude)
  if ($targets.Count -eq 0) {
    Write-Ok 'Không có tiến trình nào của dự án đang chạy'
    return
  }

  $names = Format-IocProcessGroups $targets
  Stop-IocProcessTree $targets
  Start-Sleep -Milliseconds 800
  $left = @(Get-IocProjectProcesses $roots $exclude)
  if ($left.Count -gt 0) {
    Stop-IocProcessTree $left
    Start-Sleep -Milliseconds 800
    $left = @(Get-IocProjectProcesses $roots $exclude)
  }
  if ($left.Count -gt 0) {
    Write-Caution "Chưa dừng được: $(@($left | ForEach-Object { "$($_.Name) (PID $($_.ProcessId))" }) -join ', ')"
  } else {
    Write-Ok "Đã dừng: $names"
  }
}

function Stop-OllamaRuntime {
  Write-Step 'Gỡ model AI khỏi bộ nhớ và dừng Ollama'

  if ($KeepAI) {
    Write-Note 'Để nguyên Ollama theo tham số -KeepAI.'
    return
  }

  $ollama = Get-Command ollama.exe -ErrorAction SilentlyContinue
  if ($ollama -and (Test-IocEndpoint "$ollamaUrl/api/version" 2)) {
    foreach ($model in $ollamaModels) {
      $null = Invoke-IocNative $ollama.Source @('stop', $model)
    }
  }

  foreach ($service in @(Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^Ollama' -or $_.DisplayName -match '^Ollama' })) {
    if ($service.Status -ne 'Stopped') { Stop-Service -InputObject $service -Force -ErrorAction SilentlyContinue }
  }

  for ($attempt = 0; $attempt -lt 3 -and @(Get-OllamaProcesses).Count -gt 0; $attempt++) {
    foreach ($process in @(Get-OllamaProcesses)) {
      $null = Invoke-IocNative 'taskkill.exe' @('/PID', [string]$process.Id, '/T', '/F')
    }
    Start-Sleep -Seconds 1
  }

  if (@(Get-OllamaProcesses).Count -gt 0) {
    Write-Caution "Ollama vẫn còn chạy: $(@(Get-OllamaProcesses | ForEach-Object { $_.ProcessName }) -join ', ')"
  } else {
    Write-Ok 'Đã dừng Ollama, RAM và bộ nhớ GPU của model đã được trả lại'
  }
}

# Container đang chạy không thuộc dự án IOC này — ví dụ cơ sở dữ liệu của dự án khác.
function Get-ForeignContainers {
  $project = Get-IocComposeProjectName $composeRoot (Read-IocDotEnv $envPath)
  # Không dùng {{.Label "..."}}: PowerShell 5.1 làm rơi nháy kép, mẫu hỏng và docker
  # trả lỗi. Lấy toàn bộ nhãn rồi tự tách nhãn dự án.
  $result = Invoke-IocNative 'docker' @('ps', '--format', '{{.Names}}|{{.Labels}}')
  if ($result.ExitCode -ne 0 -or [string]::IsNullOrWhiteSpace($result.Text)) { return @() }
  return @($result.Text -split "`n" | ForEach-Object {
      $line = $_.Trim()
      $separator = $line.IndexOf('|')
      if ($separator -lt 1) { return }
      $name = $line.Substring(0, $separator)
      $match = [regex]::Match($line.Substring($separator + 1), '(?:^|,)com\.docker\.compose\.project=([^,]*)')
      $owner = if ($match.Success) { $match.Groups[1].Value } else { '' }
      if ($owner -ne $project) { $name }
    })
}

function Get-RunningWslDistributions {
  $wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
  if (-not $wsl) { return @() }
  $running = Invoke-IocNative $wsl.Source @('--list', '--running', '--quiet')
  if ($running.ExitCode -ne 0) { return @() }
  return @($running.Text -split "`n" | ForEach-Object { $_.Replace([string][char]0, '').Trim() } | Where-Object { $_ })
}

function Stop-DockerDesktopRuntime {
  Write-Step 'Dừng Docker Desktop và máy ảo WSL'

  if ($KeepDocker) {
    Write-Note 'Để nguyên Docker Desktop theo tham số -KeepDocker.'
    return
  }

  if (Test-DockerEngine) {
    $foreign = @(Get-ForeignContainers)
    if ($foreign.Count -gt 0) {
      Write-Note "Container của dự án khác cũng dừng theo Docker: $($foreign -join ', ')"
      $null = Invoke-IocNative 'docker' @(@('stop', '-t', '20') + $foreign)
    }
  }

  $docker = Get-Command docker.exe -ErrorAction SilentlyContinue
  if ($docker -and @(Get-DockerDesktopProcesses).Count -gt 0) {
    $result = Invoke-IocNative $docker.Source @('desktop', 'stop', '--timeout', '45')
    if ($result.ExitCode -ne 0) {
      $null = Invoke-IocNative $docker.Source @('desktop', 'stop', '--force', '--timeout', '20')
    }
  }

  for ($attempt = 0; $attempt -lt 3 -and @(Get-DockerDesktopProcesses).Count -gt 0; $attempt++) {
    foreach ($process in @(Get-DockerDesktopProcesses)) {
      $null = Invoke-IocNative 'taskkill.exe' @('/PID', [string]$process.Id, '/T', '/F')
    }
    Start-Sleep -Seconds 1
  }

  # Tắt hẳn WSL: chỉ dừng bản Linux của Docker thì máy ảo (vmmem) vẫn giữ RAM thêm
  # khoảng một phút. Bản Linux khác của người dùng, nếu đang chạy, cũng được báo tên.
  $others = @(Get-RunningWslDistributions | Where-Object { $_ -notlike 'docker-desktop*' })
  $wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
  if ($wsl) {
    $null = Invoke-IocNative $wsl.Source @('--shutdown')
    for ($attempt = 0; $attempt -lt 20 -and @(Get-Process -Name 'vmmem*' -ErrorAction SilentlyContinue).Count -gt 0; $attempt++) {
      Start-Sleep -Milliseconds 500
    }
  }

  $remaining = @(Get-DockerDesktopProcesses)
  if ($remaining.Count -gt 0) {
    throw "Docker Desktop vẫn còn chạy: $(($remaining | ForEach-Object { $_.ProcessName } | Sort-Object -Unique) -join ', ')"
  }
  if (@(Get-Process -Name 'vmmem*' -ErrorAction SilentlyContinue).Count -gt 0) {
    Write-Caution 'Máy ảo WSL chưa tắt hẳn; Windows sẽ tự tắt sau ít giây.'
  }
  if ($others.Count -gt 0) { Write-Note "Đã tắt cả bản Linux đang mở: $($others -join ', ')" }
  Write-Ok 'Đã dừng Docker Desktop và máy ảo WSL'
  $script:dockerStopped = $true
}

# Mục tự chạy cùng Windows của Docker Desktop và Ollama.
function Get-IocAutostartEntries {
  $entries = New-Object System.Collections.Generic.List[object]
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $values = Get-ItemProperty -Path $runKey -ErrorAction SilentlyContinue
  if ($values) {
    foreach ($property in $values.PSObject.Properties) {
      if ($property.Name -match '^(Docker Desktop|Ollama)') {
        $entries.Add([pscustomobject]@{ Kind = 'Run'; Name = $property.Name; Location = $runKey })
      }
    }
  }
  $startup = [Environment]::GetFolderPath('Startup')
  foreach ($link in @(Get-ChildItem -LiteralPath $startup -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -match '^(Docker|Ollama)' })) {
    $entries.Add([pscustomobject]@{ Kind = 'Startup'; Name = $link.BaseName; Location = $link.FullName })
  }
  return $entries.ToArray()
}

function Disable-IocAutostart {
  Write-Step 'Tắt tự chạy cùng Windows'
  $entries = @(Get-IocAutostartEntries)
  $backup = Join-Path $env:LOCALAPPDATA 'IOC\tu-chay-cung-windows'
  foreach ($entry in $entries) {
    if ($entry.Kind -eq 'Run') {
      Remove-ItemProperty -Path $entry.Location -Name $entry.Name -ErrorAction SilentlyContinue
    } else {
      New-Item -ItemType Directory -Force $backup | Out-Null
      Move-Item -LiteralPath $entry.Location -Destination (Join-Path $backup (Split-Path -Leaf $entry.Location)) -Force
    }
    Write-Ok "Không tự chạy nữa: $($entry.Name)"
  }
  # Docker Desktop ghi lại mục tự chạy theo cài đặt của chính nó; tắt cả cài đặt đó.
  $settings = Join-Path $env:APPDATA 'Docker\settings-store.json'
  if (Test-Path -LiteralPath $settings) {
    $raw = [IO.File]::ReadAllText($settings)
    if ($raw -match '"AutoStart"\s*:\s*true') {
      Write-IocTextFile -Path $settings -Text ($raw -replace '"AutoStart"\s*:\s*true', '"AutoStart": false')
      Write-Ok 'Đã tắt "Start Docker Desktop when you sign in" trong cài đặt Docker'
    }
  }
  if ($entries.Count -eq 0) { Write-Ok 'Docker Desktop và Ollama không tự chạy cùng Windows' }
  else { Write-Note "start-ioc.cmd vẫn tự mở Docker và Ollama khi cần. Lối tắt Ollama cũ cất ở $backup" }
}

function Test-IocReleased {
  Write-Step 'Kiểm tra tài nguyên đã được trả lại'

  $ports = Get-IocPorts (Read-IocDotEnv $envPath)
  $held = New-Object System.Collections.Generic.List[string]
  foreach ($port in @($ports.Web, $ports.Api, $ports.Database)) {
    $owner = Get-IocPortOwner $port
    # Chỉ tính là IOC còn giữ cổng khi chính Docker đang giữ nó. Một PostgreSQL cài sẵn
    # trên máy chiếm 5432 không phải lỗi của việc dừng IOC.
    if ($owner -and (Test-IocDockerPortProcess $owner.ProcessName)) { $held.Add("$port") }
  }
  foreach ($port in $devPorts) {
    $owner = Get-IocPortOwner $port
    if ($owner -and $owner.ProcessName -eq 'node') { $held.Add("$port") }
  }
  if (-not $KeepAI -and (Get-IocPortOwner 11434)) { $held.Add('11434') }

  if ($held.Count -gt 0) {
    if ($KeepDocker -or -not $script:dockerStopped) {
      Write-Note "Cổng $($held -join ', ') vẫn mở vì Docker hoặc Ollama còn chạy theo lựa chọn của bạn."
    } else {
      throw "Cổng vẫn còn mở: $($held -join ', ')"
    }
  } else {
    Write-Ok "Các cổng $($ports.Web), $($ports.Api), $($ports.Database), $($devPorts -join ', ') đã đóng"
  }

  $gpu = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
  if ($gpu) {
    $apps = Invoke-IocNative $gpu.Source @('--query-compute-apps=process_name,used_memory', '--format=csv,noheader')
    $lines = @($apps.Text -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^No running' })
    if ($apps.ExitCode -eq 0 -and $lines.Count -eq 0) { Write-Ok 'GPU NVIDIA: không còn tiến trình tính toán nào giữ bộ nhớ' }
    elseif ($apps.ExitCode -eq 0) { Write-Note "GPU NVIDIA còn dùng bởi: $(($lines | ForEach-Object { Split-Path -Leaf (($_ -split ',')[0]) }) -join ', ')" }
  }

  $freeAfter = Get-FreeMemoryGb
  if ($null -ne $freeAfter -and $null -ne $script:freeBefore) {
    $gain = [math]::Round($freeAfter - $script:freeBefore, 1)
    $gainText = if ($gain -gt 0) { " (+$gain GB)" } else { '' }
    Write-Ok "RAM trống: $freeAfter GB$gainText"
  }

  if (-not $NoAutostart) {
    $entries = @(Get-IocAutostartEntries)
    if ($entries.Count -gt 0) {
      Write-Caution "Vẫn tự chạy khi bật máy: $(@($entries | ForEach-Object { $_.Name }) -join ', '). Tắt bằng: stop-ioc.cmd -NoAutostart"
    }
  }
}

$pauseAtEnd = (-not $NoPause) -and (Test-LaunchedFromExplorer)
$exitCode = 0

try {
  Write-Host ''
  Write-Host 'IOC Lái Thiêu — dừng toàn bộ hệ thống' -ForegroundColor White
  $script:freeBefore = Get-FreeMemoryGb
  $composeRoot = Get-IocComposeRoot
  $envPath = Join-Path $composeRoot '.env'

  Stop-IocContainers
  Stop-IocProjectProcesses
  Stop-OllamaRuntime
  Stop-DockerDesktopRuntime
  if ($NoAutostart) { Disable-IocAutostart }
  Test-IocReleased

  Write-Host ''
  Write-Host 'Đã dừng IOC. Dữ liệu vẫn nằm an toàn trong volume Docker.' -ForegroundColor Green
  Write-Host 'Chạy start-ioc.cmd khi muốn dùng lại.' -ForegroundColor Gray
} catch {
  Write-Host ''
  Write-Problem $_.Exception.Message
  $exitCode = 1
} finally {
  if ($pauseAtEnd) {
    Write-Host ''
    [void](Read-Host 'Nhấn Enter để đóng cửa sổ')
  }
}

exit $exitCode
