<#
.SYNOPSIS
  Dừng toàn bộ IOC Lái Thiêu, trả lại RAM và GPU cho máy. Dữ liệu PostgreSQL được giữ nguyên.

.DESCRIPTION
  Chạy qua stop-ioc.cmd ở thư mục gốc. Mặc định dừng hết, không hỏi lại:
    1. Các container IOC, gồm dịch vụ hỏi đáp nếu có (không xoá volume dữ liệu).
    2. Tiến trình chạy từ thư mục dự án và các worktree của nó: máy chủ dev, Vite,
       kiểm thử, Prisma, trình duyệt chụp màn hình, script Python; Word chạy ngầm còn sót
       lại của bước xuất PDF hướng dẫn. Word đang mở cửa sổ không bị đụng tới.
    3. Ollama: gỡ model khỏi bộ nhớ, dừng máy chủ và tiến trình chạy model.
    4. Docker Desktop cùng máy ảo WSL (tiến trình vmmem giữ RAM).
  Một bước không xong thì vẫn làm tiếp các bước sau. Cuối cùng quét lại cổng, tiến trình,
  máy ảo WSL, RAM và GPU; còn sót thứ gì thì báo tên và trả mã thoát 1.

.PARAMETER KeepDocker
  Chỉ dừng IOC, tiến trình của dự án và Ollama; để nguyên Docker Desktop và WSL.

.PARAMETER KeepAI
  Để nguyên Ollama.

.PARAMETER NoAutostart
  Tắt luôn chế độ tự chạy cùng Windows của Docker Desktop và Ollama. start-ioc.cmd
  vẫn tự mở hai ứng dụng này khi cần.

.PARAMETER CheckOnly
  Chỉ liệt kê những gì sẽ dừng, không dừng gì.

.PARAMETER NoPause
  Không dừng chờ nhấn phím trước khi đóng cửa sổ.
#>
[CmdletBinding()]
param(
  [switch]$KeepDocker,
  [switch]$KeepAI,
  [switch]$NoAutostart,
  [switch]$CheckOnly,
  [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'ioc-common.ps1')
Initialize-IocConsole

# Cửa sổ mở từ trước khi cài Docker hay Ollama giữ PATH cũ; không thấy docker.exe thì sẽ
# tưởng nhầm là Docker đang tắt. Đọc lại PATH của Windows và thêm các thư mục cài mặc định.
$env:Path = @(
  $env:Path
  [Environment]::GetEnvironmentVariable('Path', 'Machine')
  [Environment]::GetEnvironmentVariable('Path', 'User')
  (Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin')
  (Join-Path $env:LOCALAPPDATA 'Programs\Ollama')
) -join ';'

$composeRoot = $repoRoot
$envPath = Join-Path $repoRoot '.env'
$ollamaUrl = 'http://127.0.0.1:11434'
# API dev, Vite dev và Vite preview khi chạy ngoài Docker.
$devPorts = @(3100, 5173, 4173)
# com.docker.service là dịch vụ quyền SYSTEM, chỉ nằm chờ nên không tính là còn chạy.
$dockerPattern = '^(Docker Desktop|com\.docker\.(?!service$).+|docker(-[\w-]+)?|vpnkit)$'
$ollamaPattern = '^(ollama.*|llama-server)$'
# Chỉ những chương trình này mới bị dừng khi dòng lệnh của chúng trỏ vào thư mục dự án.
# Trình soạn thảo, Git và cửa sổ dòng lệnh mở trống của người dùng không bị đụng tới.
$projectExecutables = @(
  'node.exe', 'npm.exe', 'npx.exe', 'esbuild.exe', 'python.exe', 'pythonw.exe', 'py.exe',
  'bash.exe', 'sh.exe', 'psql.exe', 'pg_dump.exe', 'pg_restore.exe', 'tesseract.exe', 'ffmpeg.exe',
  'powershell.exe', 'pwsh.exe', 'cmd.exe'
)
# Trình duyệt chỉ bị dừng khi chạy bằng hồ sơ tạm của công cụ chụp màn hình: Edge đang mở
# tệp PDF hướng dẫn trong thư mục dự án là cửa sổ của người dùng.
$browserExecutables = @('chrome.exe', 'msedge.exe', 'chrome-headless-shell.exe')

$script:freeBefore = $null

function Get-FreeMemoryGb {
  try {
    return [math]::Round((Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).FreePhysicalMemory / 1MB, 1)
  } catch {
    return $null
  }
}

# Chạy chương trình ngoài có giới hạn thời gian: Docker hoặc WSL bị treo thì bỏ qua để làm
# tiếp bước sau, không đứng chờ mãi.
function Invoke-IocTimed([string]$FilePath, [string]$ArgumentLine, [int]$Seconds) {
  $info = New-Object System.Diagnostics.ProcessStartInfo $FilePath, $ArgumentLine
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  $process = [System.Diagnostics.Process]::Start($info)
  $output = $process.StandardOutput.ReadToEndAsync()
  $errors = $process.StandardError.ReadToEndAsync()
  if (-not $process.WaitForExit($Seconds * 1000)) {
    try { $process.Kill() } catch { }
    return [pscustomobject]@{ ExitCode = 124; Text = "quá $Seconds giây không trả lời" }
  }
  $process.WaitForExit()
  return [pscustomobject]@{ ExitCode = $process.ExitCode; Text = ($output.Result + $errors.Result).Trim() }
}

function Test-DockerEngine {
  $docker = Get-Command docker.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $docker) { return $false }
  return ((Invoke-IocTimed $docker.Source 'info --format {{.ServerVersion}}' 20).ExitCode -eq 0)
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
    if (-not $path) { continue }
    # Git Bash ghi F:\du-an thành /f/du-an.
    $bashPath = $path -replace '^([a-z]):\\', '\$1\'
    foreach ($form in @($path, $bashPath)) { if (-not $roots.Contains($form)) { $roots.Add($form) } }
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

# Lệnh gõ bằng đường dẫn tương đối (node apps/api/dist/main.js, python docs/…/build.py) không
# mang tên thư mục dự án; nhận ra chúng qua thư mục đang đứng. Chỉ xét khi dòng lệnh trỏ vào
# mã nguồn, để tiến trình của công cụ khác tình cờ mở ở thư mục này không bị dừng nhầm.
$relativeExecutables = @('node.exe', 'python.exe', 'pythonw.exe', 'py.exe', 'esbuild.exe')
$relativePattern = '(^|[\s"''=\\])(\.\\)?(apps|scripts|services|docs|deploy|dist|src|test|prisma|node_modules)\\\S'
$workingFolderSource = @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class IocWorkingFolder {
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr handle, out bool wow64);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr handle, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr handle, int infoClass, [Out] IntPtr[] info, int size, out int length);
  static byte[] Read(IntPtr handle, long address, int size) {
    byte[] buffer = new byte[size]; IntPtr read;
    return ReadProcessMemory(handle, new IntPtr(address), buffer, new IntPtr(size), out read) && read.ToInt64() == size ? buffer : null;
  }
  // Tiến trình 64-bit của chính người dùng; đọc không được thì trả về null.
  public static string Get(int pid) {
    if (IntPtr.Size != 8) return null;
    IntPtr handle = OpenProcess(0x0410, false, pid);
    if (handle == IntPtr.Zero) return null;
    try {
      bool wow64; IntPtr[] basic = new IntPtr[6]; int length;
      if (!IsWow64Process(handle, out wow64) || wow64) return null;
      if (NtQueryInformationProcess(handle, 0, basic, IntPtr.Size * 6, out length) != 0) return null;
      byte[] parameters = Read(handle, basic[1].ToInt64() + 0x20, 8); if (parameters == null) return null;
      byte[] path = Read(handle, BitConverter.ToInt64(parameters, 0) + 0x38, 16); if (path == null) return null;
      int bytes = BitConverter.ToUInt16(path, 0); if (bytes == 0) return null;
      byte[] text = Read(handle, BitConverter.ToInt64(path, 8), bytes);
      return text == null ? null : Encoding.Unicode.GetString(text);
    } finally { CloseHandle(handle); }
  }
}
'@
$script:canReadFolder = $true
try {
  if (-not ('IocWorkingFolder' -as [type])) { Add-Type -TypeDefinition $workingFolderSource -Language CSharp -ErrorAction Stop }
} catch {
  $script:canReadFolder = $false
}

function Test-IocRelativeLaunch([string]$Name, [int]$Id, [string]$CommandLine, [string[]]$Roots) {
  if (-not $script:canReadFolder -or $relativeExecutables -notcontains $Name) { return $false }
  if ($CommandLine.Replace('/', '\') -notmatch $relativePattern) { return $false }
  return (Test-IocProjectText ([string][IocWorkingFolder]::Get($Id)) $Roots)
}

function Get-IocProjectProcesses([string[]]$Roots, $Exclude) {
  $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  $found = New-Object System.Collections.Generic.List[object]
  $ids = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($process in $all) {
    $id = [int]$process.ProcessId
    if ($Exclude.Contains($id)) { continue }
    $name = ([string]$process.Name).ToLowerInvariant()
    $commandLine = [string]$process.CommandLine
    $matched = if ($browserExecutables -contains $name) {
      $commandLine.Replace('/', '\').ToLowerInvariant().Contains('\ioc-shot-')
    } else {
      (Test-IocProjectText ([string]$process.ExecutablePath) $Roots) -or
      (($projectExecutables -contains $name) -and (Test-IocProjectText $commandLine $Roots)) -or
      (Test-IocRelativeLaunch $name $id $commandLine $Roots)
    }
    if ($matched -and $ids.Add($id)) { $found.Add($process) }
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
  Write-Step 'Dừng web, API, PostgreSQL và các dịch vụ tùy chọn của IOC'

  if (-not (Test-DockerEngine)) {
    if (@(Get-DockerDesktopProcesses).Count -gt 0) {
      Write-Caution 'Docker Desktop đang mở nhưng không trả lời; container IOC sẽ tắt cùng Docker ở bước sau.'
    } else {
      Write-Ok 'Docker đang tắt — các container IOC đã dừng sẵn'
    }
    return
  }

  # PostgreSQL dừng nhanh khi nhận tín hiệu dừng (image đặt STOPSIGNAL SIGINT); 20 giây là
  # đủ để ghi xong dữ liệu mà không bắt người dùng chờ lâu.
  $code = if (Test-Path -LiteralPath $envPath) { Invoke-IocCompose $composeRoot @('--profile', '*', 'stop', '--timeout', '20') } else { 1 }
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

# Word do trình xuất PDF hướng dẫn mở ngầm qua COM. Tiến trình này không thuộc cây tiến trình
# của script nên còn lại khi script bị dừng giữa chừng. Word có cửa sổ là của người dùng.
function Get-IocHiddenWord {
  return @(Get-CimInstance Win32_Process -Filter "Name='WINWORD.EXE'" -ErrorAction SilentlyContinue | Where-Object {
      $window = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
      ([string]$_.CommandLine) -like '*/Automation*' -and $window -and $window.MainWindowHandle -eq [IntPtr]::Zero
    })
}

function Stop-IocHiddenWord {
  $words = @(Get-IocHiddenWord)
  if ($words.Count -eq 0) { return }
  Write-Step 'Dừng Word chạy ngầm'
  Stop-IocProcessTree $words
  Write-Ok "Đã dừng Word chạy ngầm: $($words.Count) tiến trình"
}

function Stop-OllamaRuntime {
  Write-Step 'Gỡ model AI khỏi bộ nhớ và dừng Ollama'

  if ($KeepAI) {
    Write-Note 'Để nguyên Ollama theo tham số -KeepAI.'
    return
  }

  $running = @(Get-OllamaProcesses).Count -gt 0
  $ollama = Get-Command ollama.exe -ErrorAction SilentlyContinue
  if ($ollama -and (Test-IocEndpoint "$ollamaUrl/api/version" 2)) {
    $models = Get-IocModels (Read-IocDotEnv $envPath) -IncludeChatbot
    foreach ($model in $models) {
      $null = Invoke-IocNative $ollama.Source @('stop', $model.Name)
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
  } elseif ($running) {
    Write-Ok 'Đã dừng Ollama, RAM và bộ nhớ GPU của model đã được trả lại'
  } else {
    Write-Ok 'Ollama không chạy'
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
  $running = Invoke-IocTimed $wsl.Source '--list --running --quiet' 20
  if ($running.ExitCode -ne 0) { return @() }
  return @($running.Text -split "`n" | ForEach-Object { $_.Replace([string][char]0, '').Trim() } | Where-Object { $_ })
}

function Stop-DockerDesktopRuntime {
  Write-Step 'Dừng Docker Desktop và máy ảo WSL'

  if ($KeepDocker) {
    Write-Note 'Để nguyên Docker Desktop theo tham số -KeepDocker.'
    return
  }

  $running = @(Get-DockerDesktopProcesses).Count -gt 0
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
    $null = Invoke-IocTimed $wsl.Source '--shutdown' 60
    for ($attempt = 0; $attempt -lt 20 -and @(Get-Process -Name 'vmmem*' -ErrorAction SilentlyContinue).Count -gt 0; $attempt++) {
      Start-Sleep -Milliseconds 500
    }
  }

  $remaining = @(Get-DockerDesktopProcesses)
  if ($remaining.Count -gt 0) {
    throw "Docker Desktop vẫn còn chạy: $(($remaining | ForEach-Object { $_.ProcessName } | Sort-Object -Unique) -join ', ')"
  }
  if ($others.Count -gt 0) { Write-Note "Đã tắt cả bản Linux đang mở: $($others -join ', ')" }
  if ($running) { Write-Ok 'Đã dừng Docker Desktop và máy ảo WSL' } else { Write-Ok 'Docker Desktop không chạy, máy ảo WSL đã tắt' }
}

# Mục đã tắt trong Task Manager vẫn nằm ở khoá Run hay thư mục Startup; Windows ghi riêng
# trạng thái ở StartupApproved, byte đầu là số lẻ khi mục đang tắt.
function Test-IocAutostartOff([string]$List, [string]$Name) {
  $states = Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\$List" -ErrorAction SilentlyContinue
  $state = if ($states) { $states.PSObject.Properties[$Name] } else { $null }
  return $null -ne $state -and @($state.Value).Count -gt 0 -and (@($state.Value)[0] -band 1) -eq 1
}

# Mục tự chạy cùng Windows của Docker Desktop và Ollama.
function Get-IocAutostartEntries {
  $entries = New-Object System.Collections.Generic.List[object]
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $values = Get-ItemProperty -Path $runKey -ErrorAction SilentlyContinue
  if ($values) {
    foreach ($property in $values.PSObject.Properties) {
      if ($property.Name -match '^(Docker Desktop|Ollama)' -and -not (Test-IocAutostartOff 'Run' $property.Name)) {
        $entries.Add([pscustomobject]@{ Kind = 'Run'; Name = $property.Name; Location = $runKey })
      }
    }
  }
  $startup = [Environment]::GetFolderPath('Startup')
  foreach ($link in @(Get-ChildItem -LiteralPath $startup -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -match '^(Docker|Ollama)' })) {
    if (Test-IocAutostartOff 'StartupFolder' $link.Name) { continue }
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

# Quét lại sau cùng: những gì đáng lẽ đã dừng mà vẫn còn.
function Get-IocLeftovers {
  $left = New-Object System.Collections.Generic.List[string]
  foreach ($process in @(Get-IocProjectProcesses (Get-IocProjectRoots) (Get-SelfChain))) { $left.Add("$($process.Name) (PID $($process.ProcessId))") }
  foreach ($process in @(Get-IocHiddenWord)) { $left.Add("Word chạy ngầm (PID $($process.ProcessId))") }
  if (-not $KeepAI) {
    foreach ($process in @(Get-OllamaProcesses)) { $left.Add("$($process.ProcessName) (PID $($process.Id))") }
  }
  if (-not $KeepDocker) {
    foreach ($process in @(Get-DockerDesktopProcesses)) { $left.Add("$($process.ProcessName) (PID $($process.Id))") }
    if (@(Get-Process -Name 'vmmem*' -ErrorAction SilentlyContinue).Count -gt 0) { $left.Add('máy ảo WSL (vmmem)') }
  }
  return $left.ToArray()
}

# Trả về số thứ sẽ dừng; dùng cho -CheckOnly.
function Show-IocStopPlan {
  $count = 0
  Write-Step 'Container đang chạy'
  $containers = @()
  if (Test-DockerEngine) {
    $listed = Invoke-IocNative 'docker' @('ps', '--format', '{{.Names}}')
    if ($listed.ExitCode -eq 0) { $containers = @($listed.Text -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
    if ($KeepDocker) {
      $foreign = @(Get-ForeignContainers)
      $containers = @($containers | Where-Object { $foreign -notcontains $_ })
    }
  }
  if ($containers.Count -gt 0) { Write-Note ($containers -join ', ') } else { Write-Note 'Không có.' }
  $count += $containers.Count

  Write-Step 'Tiến trình của dự án'
  $processes = @(Get-IocProjectProcesses (Get-IocProjectRoots) (Get-SelfChain)) + @(Get-IocHiddenWord)
  foreach ($process in $processes) {
    $commandLine = [string]$process.CommandLine
    if ($commandLine.Length -gt 110) { $commandLine = $commandLine.Substring(0, 107) + '...' }
    Write-Note "$($process.Name) (PID $($process.ProcessId))  $commandLine"
  }
  if ($processes.Count -eq 0) { Write-Note 'Không có.' }
  $count += $processes.Count

  Write-Step 'Ollama, Docker Desktop và máy ảo WSL'
  $names = @()
  if (-not $KeepAI) { $names += @(Get-OllamaProcesses | ForEach-Object { $_.ProcessName }) }
  if (-not $KeepDocker) { $names += @((@(Get-DockerDesktopProcesses) + @(Get-Process -Name 'vmmem*' -ErrorAction SilentlyContinue)) | ForEach-Object { $_.ProcessName }) }
  if ($names.Count -gt 0) { Write-Note (@($names | Sort-Object -Unique) -join ', ') } else { Write-Note 'Không có.' }
  return ($count + $names.Count)
}

function Test-IocReleased {
  Write-Step 'Kiểm tra tài nguyên đã được trả lại'

  $left = @(Get-IocLeftovers)
  # Windows cần thêm vài giây để thu hồi máy ảo và tiến trình vừa bị dừng.
  for ($attempt = 0; $attempt -lt 5 -and $left.Count -gt 0; $attempt++) {
    Start-Sleep -Seconds 2
    $left = @(Get-IocLeftovers)
  }
  if ($left.Count -gt 0) { throw "Vẫn còn chạy: $($left -join ', ')" }
  Write-Ok 'Không còn tiến trình nào của hệ thống'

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
    if ($KeepDocker) {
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

  if ($CheckOnly) {
    $total = [int](@(Show-IocStopPlan)[-1])
    Write-Host ''
    if ($total -gt 0) { Write-Host 'Chỉ liệt kê, chưa dừng gì. Chạy lại không kèm -CheckOnly để dừng.' -ForegroundColor Gray }
    else { Write-Host 'Không còn gì đang chạy.' -ForegroundColor Green }
    exit 0
  }

  $steps = @('Stop-IocContainers', 'Stop-IocProjectProcesses', 'Stop-IocHiddenWord', 'Stop-OllamaRuntime', 'Stop-DockerDesktopRuntime')
  if ($NoAutostart) { $steps += 'Disable-IocAutostart' }
  foreach ($step in $steps) {
    try { & $step } catch { Write-Problem $_.Exception.Message }
  }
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
