<#
.SYNOPSIS
  Bảng điều khiển vận hành IOC: trạng thái, khởi động, dừng, nhật ký, sao lưu, khôi phục,
  đối chiếu migration và đổi nhánh mã nguồn.

.DESCRIPTION
  Chạy qua ioc.cmd ở thư mục gốc. Không kèm lệnh: mở bảng chọn. Kèm lệnh: làm đúng việc đó
  rồi thoát, dùng được trong cửa sổ lệnh hay lịch chạy tự động.

    ioc.cmd                           Bảng chọn
    ioc.cmd status                    Trạng thái chi tiết, có kiểm tra bản mới trên GitHub
    ioc.cmd start [-SkipBuild] [-NoUpdate] [-NoAI] [-NoBrowser]
    ioc.cmd stop [-KeepDocker] [-KeepAI] [-NoAutostart] [-CheckOnly]
    ioc.cmd restart [api|web|db|chatbot]      Khởi động lại một dịch vụ hoặc cả hệ thống
    ioc.cmd logs [api|web|db|chatbot] [-Lines 200] [-Follow]
    ioc.cmd backup                    Sao lưu cơ sở dữ liệu vào thư mục backups
    ioc.cmd backups                   Danh sách bản sao lưu
    ioc.cmd restore [tệp] [-Yes]      Khôi phục cơ sở dữ liệu từ một bản sao lưu
    ioc.cmd migrations                Đối chiếu migration giữa mã nguồn và cơ sở dữ liệu
    ioc.cmd branch [nhánh] [-Yes] [-NoAI] [-NoBrowser]
                                      Đổi nhánh mã nguồn rồi dựng lại hệ thống
    ioc.cmd check                     Kiểm tra máy, không thay đổi gì
    ioc.cmd open                      Mở trang web

  Mọi thao tác chỉ tác động tới bản cài nằm trong thư mục chứa ioc.cmd.

  Khôi phục theo thứ tự: kiểm tra tệp, tự sao lưu dữ liệu hiện tại, nạp bản sao lưu vào một cơ
  sở dữ liệu tạm, dừng API rồi đổi tên để thay thế trong một giao dịch, bật lại và chờ API áp
  dụng migration. API không lên được với dữ liệu mới thì tự trả lại dữ liệu cũ.

  Mã thoát: 0 = xong, 1 = lỗi, 2 = cần người dùng xử lý, 3 = người dùng huỷ, 64 = sai cú pháp.

.PARAMETER Yes
  Bỏ qua câu xác nhận của restore và branch, dùng khi chạy tự động. Khôi phục vẫn tự sao lưu
  dữ liệu hiện tại trước khi thay.

.NOTES
  File này PHẢI được lưu dạng UTF-8 có BOM (xem scripts/ioc-common.ps1).
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)] [string]$Command = '',
  [Parameter(Position = 1)] [string]$Target = '',
  [ValidateRange(1, 100000)] [int]$Lines = 200,
  [switch]$Follow,
  [switch]$Yes,
  [switch]$SkipBuild,
  [switch]$NoUpdate,
  [switch]$NoAI,
  [switch]$NoBrowser,
  [switch]$KeepDocker,
  [switch]$KeepAI,
  [switch]$NoAutostart,
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'ioc-common.ps1')
Initialize-IocConsole

$envPath = Join-Path $repoRoot '.env'
$backupDir = Join-Path $repoRoot 'backups'
$opsLogPath = Join-Path $backupDir 'nhat-ky-van-hanh.log'
$migrationsDir = Join-Path $repoRoot 'apps\api\prisma\migrations'
$migrationsGitPath = 'apps/api/prisma/migrations'
$coreServices = @('postgres', 'api', 'web')
$serviceNames = [ordered]@{ postgres = 'Cơ sở dữ liệu'; api = 'API'; web = 'Web'; chatbot = 'Hỏi đáp và phân loại phản ánh' }
$backupReasons = @{
  'thu-cong' = 'thủ công'
  'truoc-khoi-phuc' = 'tự động, trước khi khôi phục'
  'truoc-doi-nhanh' = 'tự động, trước khi đổi nhánh'
  'truoc-migration' = 'tự động, trước khi áp dụng migration'
  'truoc-thay-du-lieu-mau' = 'tự động, trước khi thay dữ liệu mẫu'
}
$script:dockerCli = $null

# ===========================================================================
#  Tiện ích chung
# ===========================================================================

# Đọc thuộc tính có thể không tồn tại mà không vấp Set-StrictMode.
function Get-IocValue($Object, [string]$Name) {
  if ($null -eq $Object) { return $null }
  $property = $Object.PSObject.Properties[$Name]
  if ($property) { return $property.Value }
  return $null
}

function Format-IocSize([double]$Bytes) {
  if ($Bytes -ge 1GB) { return ('{0:N1} GB' -f ($Bytes / 1GB)) }
  if ($Bytes -ge 1MB) { return ('{0:N1} MB' -f ($Bytes / 1MB)) }
  return ('{0:N0} KB' -f [math]::Max(1, [math]::Ceiling($Bytes / 1KB)))
}

function Format-IocAge([datetime]$Since) {
  $span = (Get-Date) - $Since
  if ($span.TotalDays -ge 1) { return ('{0} ngày' -f [math]::Floor($span.TotalDays)) }
  if ($span.TotalHours -ge 1) { return ('{0} giờ' -f [math]::Floor($span.TotalHours)) }
  if ($span.TotalMinutes -ge 1) { return ('{0} phút' -f [math]::Floor($span.TotalMinutes)) }
  return 'dưới 1 phút'
}

function Write-IocField([string]$Label, [string]$Value, [ConsoleColor]$Color = [ConsoleColor]::Gray) {
  Write-Host ('    {0,-18}' -f $Label) -NoNewline
  Write-Host $Value -ForegroundColor $Color
}

function Write-IocList([string[]]$Items, [int]$Max = 12) {
  foreach ($item in @($Items | Select-Object -First $Max)) { Write-Note "· $item" }
  if ($Items.Count -gt $Max) { Write-Note "· và $($Items.Count - $Max) mục khác" }
}

# Nhật ký vận hành: mỗi thao tác thay đổi hệ thống một dòng, để tra lại khi cần.
function Write-IocOpsLog([string]$Message) {
  try {
    if (-not (Test-Path -LiteralPath $backupDir)) { [void](New-Item -ItemType Directory -Path $backupDir) }
    $line = ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $Message) + [Environment]::NewLine
    [IO.File]::AppendAllText($opsLogPath, $line, (New-Object System.Text.UTF8Encoding $false))
  } catch {
    # Chỉ để tra cứu: ghi không được thì thao tác chính vẫn tiếp tục.
  }
}

function Wait-IocEnter([string]$Message = 'Nhấn Enter để quay lại bảng chọn') {
  if (Test-Interactive) {
    Write-Host ''
    [void](Read-Host "  $Message")
  }
}

# Xác nhận thao tác thay dữ liệu: phải gõ đúng một từ; Enter trống là huỷ.
function Confirm-IocTyped([string]$Expected) {
  if ($Yes) {
    Write-Note 'Đã xác nhận bằng tham số -Yes.'
    return $true
  }
  if (-not (Test-Interactive)) {
    Write-Problem 'Thao tác này cần xác nhận: chạy trong cửa sổ có bàn phím, hoặc thêm tham số -Yes.'
    return $false
  }
  $answer = [string](Read-Host "    ?  Gõ $Expected để xác nhận, Enter để huỷ")
  return ($answer.Trim() -ceq $Expected)
}

function Read-IocChoice([string]$Title, [string[]]$Options) {
  Write-Host ''
  Write-Host "  $Title" -ForegroundColor White
  for ($i = 0; $i -lt $Options.Count; $i++) { Write-Host ('    {0}  {1}' -f ($i + 1), $Options[$i]) }
  Write-Host '    0  Quay lại' -ForegroundColor Gray
  while ($true) {
    $answer = ([string](Read-Host '  Chọn')).Trim()
    $value = 0
    if ([int]::TryParse($answer, [ref]$value) -and $value -ge 0 -and $value -le $Options.Count) { return $value }
    Write-Note 'Lựa chọn không có trong danh sách.'
  }
}

# Chạy start-ioc.ps1 / stop-ioc.ps1 trong cùng cửa sổ và lấy mã thoát. Không dùng
# Start-Process -Wait: trên PowerShell 5.1 lệnh đó chờ cả những tiến trình mà trình khởi
# động bật lên rồi để chạy tiếp (Docker Desktop, Ollama) nên sẽ treo mãi.
function Invoke-IocScript([string]$Name, [string[]]$Arguments) {
  $path = Join-Path $PSScriptRoot $Name
  if (-not (Test-Path -LiteralPath $path)) { throw "Không thấy scripts\$Name." }
  $argumentLine = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $path
  if ($Arguments -and $Arguments.Count -gt 0) { $argumentLine += ' ' + ($Arguments -join ' ') }
  $process = Start-Process -FilePath 'powershell.exe' -ArgumentList $argumentLine -NoNewWindow -PassThru
  $null = $process.Handle
  $process.WaitForExit()
  return [int]$process.ExitCode
}

# ===========================================================================
#  Docker và trạng thái dịch vụ
# ===========================================================================

function Resolve-IocDocker {
  if ($script:dockerCli) { return $script:dockerCli }
  $command = Get-Command docker.exe -ErrorAction SilentlyContinue
  if ($command) {
    $script:dockerCli = $command.Source
  } else {
    $candidate = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'
    if (Test-Path -LiteralPath $candidate) {
      # Cửa sổ mở từ trước khi cài Docker thì PATH chưa có thư mục này.
      $env:Path = "$(Split-Path -Parent $candidate);$env:Path"
      $script:dockerCli = $candidate
    }
  }
  return $script:dockerCli
}

function Test-IocDockerEngine {
  if (-not (Resolve-IocDocker)) { return $false }
  return ((Invoke-IocNative 'docker' @('info', '--format', '{{.ServerVersion}}')).ExitCode -eq 0)
}

function Assert-IocInstalled {
  if (-not (Test-Path -LiteralPath $envPath)) {
    throw 'Thư mục này chưa được cài đặt (chưa có tệp .env). Chọn Khởi động / cập nhật trước.'
  }
}

function Assert-IocDockerRunning {
  Assert-IocInstalled
  if (-not (Test-IocDockerEngine)) { throw 'Docker chưa chạy. Chọn Khởi động / cập nhật để bật hệ thống trước.' }
}

function ConvertFrom-IocDockerTime([string]$Text) {
  # Docker ghi thời điểm theo RFC 3339 với 9 chữ số lẻ của giây; .NET chỉ đọc tối đa 7.
  $normalized = $Text.Trim() -replace '(\.\d{7})\d+', '$1'
  $value = [datetime]::MinValue
  $styles = [Globalization.DateTimeStyles]::AssumeUniversal -bor [Globalization.DateTimeStyles]::AdjustToUniversal
  if (-not [datetime]::TryParse($normalized, [Globalization.CultureInfo]::InvariantCulture, $styles, [ref]$value)) { return $null }
  if ($value.Year -lt 2000) { return $null }
  return $value.ToLocalTime()
}

# Trạng thái từng dịch vụ của bản cài này: service -> State, Health, Container, StartedAt.
function Get-IocServiceStates {
  $states = @{}
  $result = Get-IocComposeOutput $repoRoot @('ps', '--all', '--format', '{{.Service}}|{{.State}}|{{.Health}}|{{.Name}}')
  if ($result.ExitCode -ne 0) { return $states }
  foreach ($line in ($result.Text -split "`n")) {
    $parts = @($line.Trim() -split '\|')
    if ($parts.Count -ne 4 -or -not $serviceNames.Contains($parts[0])) { continue }
    $states[$parts[0]] = [pscustomobject]@{ State = $parts[1]; Health = $parts[2]; Container = $parts[3]; StartedAt = $null }
  }
  if ($states.Count -gt 0) {
    $containers = @($states.Values | ForEach-Object { $_.Container })
    $inspect = Invoke-IocNative 'docker' (@('inspect', '--format', '{{.Name}}|{{.State.StartedAt}}') + $containers)
    if ($inspect.ExitCode -eq 0) {
      foreach ($line in ($inspect.Text -split "`n")) {
        $parts = @($line.Trim().TrimStart('/') -split '\|')
        if ($parts.Count -ne 2) { continue }
        foreach ($state in $states.Values) {
          if ($state.Container -eq $parts[0]) { $state.StartedAt = ConvertFrom-IocDockerTime $parts[1] }
        }
      }
    }
  }
  return $states
}

function Format-IocServiceState($State) {
  if (-not $State) { return 'chưa tạo' }
  $text = switch ($State.State) {
    'running' {
      if ($State.Health -eq 'healthy') { 'đang chạy, ổn định' }
      elseif ($State.Health -eq 'starting') { 'đang khởi động' }
      elseif ($State.Health -eq 'unhealthy') { 'đang chạy nhưng không ổn định' }
      else { 'đang chạy' }
    }
    'restarting' { 'khởi động lại liên tục' }
    'exited' { 'đã dừng' }
    'created' { 'đã tạo, chưa chạy' }
    'paused' { 'tạm dừng' }
    'dead' { 'lỗi' }
    default { [string]$State.State }
  }
  if ($State.State -eq 'running' -and $State.StartedAt) { $text = "$text · chạy được $(Format-IocAge $State.StartedAt)" }
  return $text
}

function Get-IocServiceColor($State) {
  if (-not $State) { return [ConsoleColor]::Gray }
  if ($State.State -eq 'running' -and $State.Health -in @('healthy', '')) { return [ConsoleColor]::Green }
  if ($State.State -in @('exited', 'created')) { return [ConsoleColor]::Gray }
  return [ConsoleColor]::Yellow
}

function Get-IocSystemSummary {
  $summary = [pscustomobject]@{ Text = ''; Color = [ConsoleColor]::Gray; Running = $false }
  if (-not (Test-Path -LiteralPath $envPath)) {
    $summary.Text = 'chưa cài đặt'
    $summary.Color = [ConsoleColor]::Yellow
    return $summary
  }
  if (-not (Test-IocDockerEngine)) {
    $summary.Text = 'đang dừng, Docker chưa chạy'
    return $summary
  }
  $states = Get-IocServiceStates
  # Dịch vụ hỏi đáp có trạng thái riêng, không ảnh hưởng kết quả kiểm tra ba dịch vụ chính.
  $running = @($coreServices | Where-Object { $states[$_] -and $states[$_].State -eq 'running' })
  $healthy = @($running | Where-Object { $states[$_].Health -in @('healthy', '') }).Count
  $total = $coreServices.Count
  if ($running.Count -eq 0) {
    $summary.Text = 'đang dừng'
  } elseif ($healthy -eq $total) {
    $summary.Text = "đang chạy, ổn định ($healthy/$total dịch vụ)"
    $summary.Color = [ConsoleColor]::Green
    $summary.Running = $true
  } else {
    $summary.Text = "chưa ổn định ($healthy/$total dịch vụ ổn định)"
    $summary.Color = [ConsoleColor]::Yellow
    $summary.Running = $true
  }
  return $summary
}

# Chờ API (đã áp dụng migration, truy vấn được cơ sở dữ liệu) và web cùng phản hồi.
function Wait-IocReady([int]$Minutes = 3) {
  $ports = Get-IocPorts (Read-IocDotEnv $envPath)
  $apiUrl = "http://127.0.0.1:$($ports.Api)/api/health"
  $webUrl = "http://127.0.0.1:$($ports.Web)/"
  $deadline = (Get-Date).AddMinutes($Minutes)
  while ((Get-Date) -lt $deadline) {
    if ((Test-IocEndpoint $apiUrl) -and (Test-IocEndpoint $webUrl)) { return $true }
    $api = (Get-IocServiceStates)['api']
    if ($api -and $api.State -in @('exited', 'dead')) { return $false }
    Start-Sleep -Seconds 3
  }
  return $false
}

function Resolve-IocService([string]$Name) {
  switch -Regex ($Name.Trim().ToLowerInvariant()) {
    '^(all)?$' { return '' }
    '^api$' { return 'api' }
    '^web$' { return 'web' }
    '^chatbot$' { return 'chatbot' }
    '^(db|postgres|database)$' { return 'postgres' }
  }
  throw "Không có dịch vụ '$Name'. Dùng api, web, db, chatbot hoặc bỏ trống để chọn cả hệ thống."
}

function Assert-IocChatbotCreated([string]$Service) {
  if ($Service -eq 'chatbot' -and -not (Get-IocServiceStates)['chatbot']) {
    throw 'Chưa tạo dịch vụ hỏi đáp. Kiểm tra TTHC_DATA_DIR và khởi động lại IOC.'
  }
}

function Restart-IocService([string]$Name) {
  Assert-IocDockerRunning
  $service = Resolve-IocService $Name
  Assert-IocChatbotCreated $service
  $label = switch ($service) { '' { 'cả hệ thống' } 'postgres' { 'cơ sở dữ liệu' } default { $serviceNames[$service] } }
  Write-Step "Khởi động lại $label"
  $arguments = @('restart')
  if ($service) { $arguments += $service }
  if ((Invoke-IocCompose $repoRoot $arguments) -ne 0) { throw 'Docker Compose không khởi động lại được (xem thông báo ở trên).' }
  if ($service -eq 'chatbot') {
    Write-IocOpsLog "Khởi động lại $label"
    Write-Note 'Đã gửi lệnh khởi động lại. Xem trạng thái bằng ioc.cmd status.'
    return
  }
  if (-not (Wait-IocReady 3)) {
    throw 'Hệ thống chưa sẵn sàng sau 3 phút. Xem nhật ký API (mục Nhật ký dịch vụ).'
  }
  Write-Ok "Đã khởi động lại $label, hệ thống sẵn sàng"
  Write-IocOpsLog "Khởi động lại $label"
}

function Show-IocLogs([string]$Name, [int]$Count, [bool]$Live) {
  Assert-IocDockerRunning
  $service = Resolve-IocService $Name
  Assert-IocChatbotCreated $service
  $arguments = @('logs', '--no-color', '--tail', "$Count")
  if ($Live) { $arguments += '--follow' }
  if ($service) { $arguments += $service }
  if ($Live) { Write-Note 'Đang theo dõi nhật ký. Nhấn Ctrl+C để dừng.' }
  [void](Invoke-IocCompose $repoRoot $arguments)
}

# Theo dõi nhật ký trong cửa sổ riêng để bảng chọn vẫn dùng được.
function Open-IocLogWindow([string]$Name) {
  Assert-IocDockerRunning
  $service = Resolve-IocService $Name
  Assert-IocChatbotCreated $service
  $label = if ($service) { $service } else { 'tat ca' }
  [void](Resolve-IocDocker)
  $argumentLine = "/k title IOC - nhat ky $label & docker compose logs --follow --tail 100 $service"
  Start-Process -FilePath 'cmd.exe' -ArgumentList $argumentLine -WorkingDirectory $repoRoot
  Write-Ok 'Đã mở cửa sổ theo dõi nhật ký. Đóng cửa sổ đó khi xem xong.'
}

function Open-IocWeb {
  Assert-IocInstalled
  $ports = Get-IocPorts (Read-IocDotEnv $envPath)
  Start-Process "http://localhost:$($ports.Web)"
}

# ===========================================================================
#  Mã nguồn (Git)
# ===========================================================================

function Invoke-IocGit([string[]]$Arguments) {
  return Invoke-IocNative 'git' (@('-C', $repoRoot) + $Arguments)
}

function Test-IocGitRepository {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return $false }
  $inside = Invoke-IocGit @('rev-parse', '--is-inside-work-tree')
  return ($inside.ExitCode -eq 0 -and $inside.Text -eq 'true')
}

function Get-IocSourceInfo {
  if (-not (Test-IocGitRepository)) { return $null }
  $branch = (Invoke-IocGit @('rev-parse', '--abbrev-ref', 'HEAD')).Text
  $parts = @((Invoke-IocGit @('log', '-1', '--format=%h|%cd|%s', '--date=format:%d/%m/%Y')).Text -split '\|', 3)
  $info = [pscustomobject]@{
    Branch = $branch
    Hash = $parts[0]
    Date = $(if ($parts.Count -gt 1) { $parts[1] } else { '' })
    Subject = $(if ($parts.Count -gt 2) { $parts[2] } else { '' })
    Upstream = $null
    Ahead = $null
    Behind = $null
  }
  $upstream = Invoke-IocGit @('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}')
  if ($upstream.ExitCode -eq 0 -and $upstream.Text) {
    $info.Upstream = $upstream.Text
    $counts = Invoke-IocGit @('rev-list', '--left-right', '--count', 'HEAD...@{u}')
    $numbers = @($counts.Text.Trim() -split '\s+')
    if ($counts.ExitCode -eq 0 -and $numbers.Count -eq 2) {
      $info.Ahead = [int]$numbers[0]
      $info.Behind = [int]$numbers[1]
    }
  }
  return $info
}

function Update-IocRemoteRefs {
  $previous = $env:GIT_TERMINAL_PROMPT
  $env:GIT_TERMINAL_PROMPT = '0'
  try {
    $fetch = Invoke-IocGit @('-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=20', 'fetch', '--quiet', '--prune')
  } finally {
    $env:GIT_TERMINAL_PROMPT = $previous
  }
  return ($fetch.ExitCode -eq 0)
}

# Tệp đã theo dõi đang bị sửa (bỏ qua dòng cảnh báo CRLF mà Git ghi ra stderr).
function Get-IocModifiedFiles {
  # Không đọc "git status --porcelain": Invoke-IocNative cắt khoảng trắng đầu đầu ra nên dòng
  # " M tệp" đầu tiên bị lệch cột và lọt qua. So trực tiếp với HEAD (cả đã và chưa stage).
  $diff = Invoke-IocGit @('diff', '--name-only', 'HEAD', '--')
  if ($diff.ExitCode -ne 0 -or -not $diff.Text) { return @() }
  return @($diff.Text -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^(warning|error|fatal):' })
}

function Get-IocBranches {
  $format = '--format=%(refname:short)|%(committerdate:format:%d/%m/%Y)|%(subject)'
  $result = New-Object System.Collections.Generic.List[object]
  $localNames = @{}
  foreach ($line in ((Invoke-IocGit @('for-each-ref', $format, 'refs/heads')).Text -split "`n")) {
    $parts = @($line.Trim() -split '\|', 3)
    if ($parts.Count -lt 3 -or -not $parts[0]) { continue }
    $localNames[$parts[0]] = $true
    $result.Add([pscustomobject]@{ Name = $parts[0]; Date = $parts[1]; Subject = $parts[2]; Ref = $parts[0]; Local = $true })
  }
  foreach ($line in ((Invoke-IocGit @('for-each-ref', $format, 'refs/remotes/origin')).Text -split "`n")) {
    $parts = @($line.Trim() -split '\|', 3)
    if ($parts.Count -lt 3 -or -not $parts[0].StartsWith('origin/')) { continue }
    $name = $parts[0].Substring('origin/'.Length)
    if ($name -eq 'HEAD' -or $localNames.ContainsKey($name)) { continue }
    $result.Add([pscustomobject]@{ Name = $name; Date = $parts[1]; Subject = $parts[2]; Ref = $parts[0]; Local = $false })
  }
  return $result.ToArray()
}

# Thư mục khác (worktree) đang mở nhánh này, nếu có: Git không cho mở một nhánh ở hai nơi.
function Get-IocBranchWorktree([string]$Branch) {
  $list = Invoke-IocGit @('worktree', 'list', '--porcelain')
  if ($list.ExitCode -ne 0) { return $null }
  $here = Get-IocCanonicalPath $repoRoot
  $path = $null
  foreach ($raw in ($list.Text -split "`n")) {
    $line = $raw.Trim()
    if ($line.StartsWith('worktree ')) { $path = $line.Substring(9); continue }
    if ($line -eq "branch refs/heads/$Branch" -and $path -and (Get-IocCanonicalPath $path) -ne $here) { return $path }
  }
  return $null
}

# ===========================================================================
#  Cơ sở dữ liệu và migration
# ===========================================================================

# Tên người dùng và cơ sở dữ liệu được ghép thẳng vào câu SQL (CREATE/ALTER DATABASE không
# nhận tham số), nên chỉ chấp nhận tên an toàn.
function Get-IocDatabaseSettings {
  $settings = Read-IocDotEnv $envPath
  $result = [pscustomobject]@{
    User = (Get-IocSetting $settings 'POSTGRES_USER' 'ioc_admin')
    Database = (Get-IocSetting $settings 'POSTGRES_DB' 'ioc_laithieu')
  }
  foreach ($value in @($result.User, $result.Database)) {
    if ($value -cnotmatch '^[a-z_][a-z0-9_]{0,39}$') {
      throw "Tên '$value' (POSTGRES_USER/POSTGRES_DB trong .env) chỉ được gồm chữ thường không dấu, số, dấu gạch dưới, tối đa 40 ký tự."
    }
  }
  return $result
}

# psql chạy trong container PostgreSQL qua socket cục bộ nên không cần mật khẩu. Câu SQL
# không được chứa dấu nháy kép (PowerShell 5.1 làm rơi khi truyền tham số, xem Invoke-IocNative).
function Invoke-IocSql([string]$Sql, [string]$Database) {
  $db = Get-IocDatabaseSettings
  if (-not $Database) { $Database = $db.Database }
  return Get-IocComposeOutput $repoRoot @(
    'exec', '-T', 'postgres', 'psql', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1',
    '-U', $db.User, '-d', $Database, '-c', $Sql
  )
}

function Invoke-IocSqlValue([string]$Sql, [string]$Database, [string]$Purpose) {
  $result = Invoke-IocSql $Sql $Database
  if ($result.ExitCode -ne 0) { throw "$Purpose thất bại: $($result.Text)" }
  $lines = @($result.Text -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  if ($lines.Count -eq 0) { return '' }
  return $lines[-1]
}

function Get-IocAppliedMigrations([string]$Database) {
  $sql = "SELECT migration_name || '|' || CASE WHEN rolled_back_at IS NOT NULL THEN 'rolled_back' WHEN finished_at IS NULL THEN 'failed' ELSE 'applied' END FROM _prisma_migrations ORDER BY started_at"
  $result = Invoke-IocSql $sql $Database
  if ($result.ExitCode -ne 0) {
    # Cơ sở dữ liệu trống: chưa có bảng migration.
    if ($result.Text -match '_prisma_migrations') { return [pscustomobject]@{ Applied = @(); Failed = @() } }
    throw "Không đọc được bảng migration: $($result.Text)"
  }
  $applied = New-Object System.Collections.Generic.List[string]
  $failed = New-Object System.Collections.Generic.List[string]
  foreach ($line in ($result.Text -split "`n")) {
    $match = [regex]::Match($line.Trim(), '^([^|\s]+)\|(applied|failed|rolled_back)$')
    if (-not $match.Success) { continue }
    $name = $match.Groups[1].Value
    if ($match.Groups[2].Value -eq 'applied') { if (-not $applied.Contains($name)) { $applied.Add($name) } }
    elseif ($match.Groups[2].Value -eq 'failed') { $failed.Add($name) }
  }
  # Migration lỗi rồi được chạy lại thành công thì không còn tính là lỗi.
  $stillFailed = @($failed | Where-Object { -not $applied.Contains($_) } | Select-Object -Unique)
  return [pscustomobject]@{ Applied = @($applied.ToArray()); Failed = $stillFailed }
}

# Migration có trong mã nguồn: của thư mục hiện tại, hoặc của một nhánh/commit khác.
function Get-IocCodeMigrations([string]$Ref) {
  if ($Ref) {
    $result = Invoke-IocGit @('ls-tree', '-d', '--name-only', "$($Ref):$migrationsGitPath")
    if ($result.ExitCode -ne 0) { return @() }
    return @($result.Text -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ } | Sort-Object)
  }
  if (-not (Test-Path -LiteralPath $migrationsDir)) { return @() }
  return @(Get-ChildItem -LiteralPath $migrationsDir -Directory | Sort-Object Name | ForEach-Object { $_.Name })
}

function Assert-IocDatabaseRunning {
  Assert-IocDockerRunning
  $state = (Get-IocServiceStates)['postgres']
  if (-not $state -or $state.State -ne 'running') {
    throw 'Cơ sở dữ liệu đang dừng. Chọn Khởi động / cập nhật trước.'
  }
}

function Show-IocMigrations {
  Assert-IocDatabaseRunning
  $code = @(Get-IocCodeMigrations)
  $db = Get-IocAppliedMigrations
  $pending = @($code | Where-Object { $db.Applied -notcontains $_ })
  $unknown = @($db.Applied | Where-Object { $code -notcontains $_ })
  $source = Get-IocSourceInfo

  Write-Step 'Đối chiếu migration'
  $branchText = if ($source) { ", nhánh $($source.Branch)" } else { '' }
  Write-IocField 'Mã nguồn' "$($code.Count) migration$branchText"
  Write-IocField 'Cơ sở dữ liệu' "$($db.Applied.Count) migration đã áp dụng"
  if ($pending.Count -eq 0 -and $unknown.Count -eq 0 -and $db.Failed.Count -eq 0) {
    Write-Ok 'Khớp: cơ sở dữ liệu đúng lược đồ của mã nguồn hiện tại'
    return
  }
  if ($db.Failed.Count -gt 0) {
    Write-Problem "$($db.Failed.Count) migration lỗi dở dang; API không khởi động được cho tới khi xử lý:"
    Write-IocList $db.Failed
  }
  if ($pending.Count -gt 0) {
    Write-Caution "$($pending.Count) migration chưa áp dụng; API tự áp dụng khi khởi động lại:"
    Write-IocList $pending
  }
  if ($unknown.Count -gt 0) {
    Write-Caution "$($unknown.Count) migration có trong cơ sở dữ liệu nhưng mã nguồn nhánh này không có:"
    Write-IocList $unknown
    Write-Note 'Thường do vừa chạy một nhánh mới hơn. Mã nguồn hiện tại có thể lỗi khi ghi dữ liệu;'
    Write-Note 'muốn về đúng trạng thái cũ thì khôi phục bản sao lưu tạo trước khi đổi nhánh.'
  }
  if ($pending.Count -gt 0 -and $db.Failed.Count -eq 0 -and (Test-Interactive)) {
    $api = (Get-IocServiceStates)['api']
    if ($api -and $api.State -eq 'running' -and
      (Confirm-IocChoice -Question 'Sao lưu rồi áp dụng ngay (khởi động lại API)?' -DefaultYes $true)) {
      [void](Backup-IocData 'truoc-migration')
      Restart-IocService 'api'
    }
  }
}

# ===========================================================================
#  Sao lưu
# ===========================================================================

function Get-IocManifestPath($File) {
  return [IO.Path]::ChangeExtension($File.FullName, '.json')
}

function Read-IocManifest($File) {
  $path = Get-IocManifestPath $File
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  try {
    return ([IO.File]::ReadAllText($path) | ConvertFrom-Json)
  } catch {
    return $null
  }
}

# Danh sách bản sao lưu, mới nhất trước. Tên tệp: <cơ sở dữ liệu>-<lý do>-<yyyyMMdd-HHmmss>.dump
function Get-IocBackups {
  if (-not (Test-Path -LiteralPath $backupDir)) { return @() }
  $items = New-Object System.Collections.Generic.List[object]
  foreach ($file in @(Get-ChildItem -LiteralPath $backupDir -Filter '*.dump' -File)) {
    $time = $file.LastWriteTime
    $reason = ''
    $match = [regex]::Match($file.Name, '^[a-z0-9_]+-(?<reason>.+)-(?<stamp>\d{8}-\d{6})\.dump$')
    if ($match.Success) {
      $reason = $match.Groups['reason'].Value
      $parsed = [datetime]::MinValue
      if ([datetime]::TryParseExact($match.Groups['stamp'].Value, 'yyyyMMdd-HHmmss',
          [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$parsed)) {
        $time = $parsed
      }
    }
    $label = if ($backupReasons.ContainsKey($reason)) { $backupReasons[$reason] } elseif ($reason) { $reason -replace '-', ' ' } else { 'không rõ' }
    $items.Add([pscustomobject]@{ File = $file; Time = $time; Label = $label; Manifest = (Read-IocManifest $file) })
  }
  return @($items.ToArray() | Sort-Object Time -Descending)
}

function Show-IocBackupList([object[]]$Backups, [int]$Max = 20) {
  Write-Step 'Bản sao lưu'
  if (-not $Backups -or $Backups.Count -eq 0) {
    Write-Note 'Chưa có bản sao lưu nào trong thư mục backups.'
    return
  }
  $total = 0
  foreach ($backup in $Backups) { $total += $backup.File.Length }
  $shown = @($Backups | Select-Object -First $Max)
  for ($i = 0; $i -lt $shown.Count; $i++) {
    $backup = $shown[$i]
    $branch = [string](Get-IocValue $backup.Manifest 'branch')
    $origin = if ($branch) { "  ·  nhánh $branch" } else { '' }
    Write-Host ('    {0,3}  {1:dd/MM/yyyy HH:mm}  {2,9}  {3}{4}' -f ($i + 1), $backup.Time, (Format-IocSize $backup.File.Length), $backup.Label, $origin)
  }
  if ($Backups.Count -gt $Max) { Write-Note "Còn $($Backups.Count - $Max) bản cũ hơn không hiện ở đây." }
  Write-Note "Tổng $($Backups.Count) bản, $(Format-IocSize $total), lưu tại $backupDir"
}

# pg_dump định dạng custom (nén, khôi phục chọn lọc được) chạy trong container, rồi chép ra
# máy bằng docker compose cp: dữ liệu nhị phân không đi qua đường ống của PowerShell.
function Backup-IocData([string]$Reason = 'thu-cong') {
  Assert-IocDatabaseRunning
  $db = Get-IocDatabaseSettings
  if (-not (Test-Path -LiteralPath $backupDir)) { [void](New-Item -ItemType Directory -Path $backupDir) }
  $name = '{0}-{1}-{2:yyyyMMdd-HHmmss}.dump' -f $db.Database, $Reason, (Get-Date)
  $target = Join-Path $backupDir $name
  $staging = "/tmp/$name"

  Write-Step "Sao lưu cơ sở dữ liệu $($db.Database)"
  try {
    $dump = Get-IocComposeOutput $repoRoot @('exec', '-T', 'postgres', 'pg_dump', '-U', $db.User, '--format=custom', '--file', $staging, $db.Database)
    if ($dump.ExitCode -ne 0) { throw "pg_dump báo lỗi: $($dump.Text)" }
    # Đọc lại mục lục ngay: tệp hỏng thì biết ngay lúc này, không đợi tới khi cần khôi phục.
    $check = Get-IocComposeOutput $repoRoot @('exec', '-T', 'postgres', 'pg_restore', '--list', $staging)
    if ($check.ExitCode -ne 0) { throw "Bản sao lưu vừa tạo không đọc lại được: $($check.Text)" }
    $copy = Get-IocComposeOutput $repoRoot @('cp', "postgres:$staging", $target)
    if ($copy.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $target)) { throw "Không chép được bản sao lưu ra máy: $($copy.Text)" }
  } finally {
    [void](Get-IocComposeOutput $repoRoot @('exec', '-T', 'postgres', 'rm', '-f', $staging))
  }

  # Tệp mô tả đi kèm: nguồn gốc (nhánh, commit), migration đã áp dụng và mã kiểm tra SHA-256,
  # để lúc khôi phục phát hiện tệp hỏng và cảnh báo khi lệch lược đồ.
  $file = Get-Item -LiteralPath $target
  $source = Get-IocSourceInfo
  $manifest = [ordered]@{
    format = 1
    database = $db.Database
    createdAt = (Get-Date).ToString("yyyy-MM-dd'T'HH:mm:sszzz", [Globalization.CultureInfo]::InvariantCulture)
    reason = $Reason
    branch = $(if ($source) { $source.Branch } else { '' })
    commit = $(if ($source) { (Invoke-IocGit @('rev-parse', 'HEAD')).Text } else { '' })
    postgres = (Invoke-IocSqlValue 'SHOW server_version' '' 'Đọc phiên bản PostgreSQL')
    sizeBytes = $file.Length
    sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash.ToLowerInvariant()
    migrations = @((Get-IocAppliedMigrations).Applied)
  }
  Write-IocTextFile (Get-IocManifestPath $file) ($manifest | ConvertTo-Json -Depth 3)
  Write-Ok "Đã sao lưu: backups\$name ($(Format-IocSize $file.Length))"
  Write-IocOpsLog "Sao lưu ($Reason): $name, $(Format-IocSize $file.Length)"
  return $file
}

# ===========================================================================
#  Khôi phục
# ===========================================================================

function Select-IocBackupFile([string]$Path) {
  if ($Path) {
    $candidates = if ([IO.Path]::IsPathRooted($Path)) { @($Path) } else {
      @((Join-Path (Get-Location).ProviderPath $Path), (Join-Path $backupDir $Path), (Join-Path $repoRoot $Path))
    }
    foreach ($candidate in $candidates) {
      if (Test-Path -LiteralPath $candidate -PathType Leaf) { return (Get-Item -LiteralPath $candidate) }
    }
    throw "Không tìm thấy tệp sao lưu: $Path"
  }
  $backups = @(Get-IocBackups)
  if ($backups.Count -eq 0) { throw 'Chưa có bản sao lưu nào trong thư mục backups.' }
  if (-not (Test-Interactive)) { throw 'Chưa chọn tệp sao lưu. Ví dụ: ioc.cmd restore <tên tệp trong thư mục backups>' }
  $max = 40
  Show-IocBackupList $backups $max
  $answer = ([string](Read-Host '    ?  Số thứ tự bản cần khôi phục, Enter để huỷ')).Trim()
  if (-not $answer) { return $null }
  $index = 0
  if (-not [int]::TryParse($answer, [ref]$index) -or $index -lt 1 -or $index -gt [math]::Min($max, $backups.Count)) {
    throw "Không có bản số $answer trong danh sách."
  }
  return $backups[$index - 1].File
}

# Đổi tên hai cơ sở dữ liệu trong cùng một giao dịch: đổi cả hai hoặc không đổi gì. Kiểm tra
# sức khoẻ của PostgreSQL thỉnh thoảng mở kết nối ngắn, nên thử lại vài lần.
function Switch-IocDatabaseNames([string]$Current, [string]$Parked, [string]$Incoming) {
  $kick = "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname IN ('$Current', '$Incoming') AND pid <> pg_backend_pid()"
  $swap = "ALTER DATABASE $Current RENAME TO $Parked; ALTER DATABASE $Incoming RENAME TO $Current;"
  for ($attempt = 1; $attempt -le 6; $attempt++) {
    [void](Invoke-IocSql $kick 'postgres')
    $result = Invoke-IocSql $swap 'postgres'
    if ($result.ExitCode -eq 0) { return }
    if ($result.Text -notmatch 'being accessed by other users') { throw "Không đổi được tên cơ sở dữ liệu: $($result.Text)" }
    Start-Sleep -Seconds 1
  }
  throw 'Cơ sở dữ liệu vẫn còn kết nối khác sau nhiều lần thử; chưa thay dữ liệu.'
}

function Restore-IocData([string]$Path) {
  Assert-IocDatabaseRunning
  $db = Get-IocDatabaseSettings
  $file = Select-IocBackupFile $Path
  if (-not $file) {
    Write-Note 'Đã huỷ.'
    return $false
  }
  $manifest = Read-IocManifest $file

  Write-Step "Kiểm tra bản sao lưu $($file.Name)"
  $expectedHash = [string](Get-IocValue $manifest 'sha256')
  if ($expectedHash) {
    $actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
      throw 'Tệp sao lưu không khớp mã kiểm tra ghi lúc tạo (đã bị sửa hoặc chép thiếu). Dừng lại, dữ liệu hiện tại giữ nguyên.'
    }
    Write-Ok 'Mã kiểm tra khớp với lúc tạo'
  }

  $staging = '/tmp/ioc-khoi-phuc.dump'
  $copy = Get-IocComposeOutput $repoRoot @('cp', $file.FullName, "postgres:$staging")
  if ($copy.ExitCode -ne 0) { throw "Không chép được tệp vào container cơ sở dữ liệu: $($copy.Text)" }
  try {
    $toc = Get-IocComposeOutput $repoRoot @('exec', '-T', 'postgres', 'pg_restore', '--list', $staging)
    if ($toc.ExitCode -ne 0) { throw "Tệp không phải bản sao lưu PostgreSQL hợp lệ: $($toc.Text)" }
    if ($toc.Text -notmatch 'TABLE\s+public\s+_prisma_migrations\s') {
      throw 'Tệp không phải bản sao lưu của IOC (không có bảng _prisma_migrations).'
    }
    Write-Ok 'Tệp đọc được và đúng cấu trúc IOC'

    $recorded = Get-IocValue $manifest 'migrations'
    if ($null -ne $recorded) {
      $backupMigrations = @($recorded)
      $code = @(Get-IocCodeMigrations)
      $newer = @($backupMigrations | Where-Object { $code -notcontains $_ })
      $pending = @($code | Where-Object { $backupMigrations -notcontains $_ })
      if ($newer.Count -gt 0) {
        Write-Caution "Bản sao lưu có $($newer.Count) migration mà mã nguồn đang chạy không có (tạo từ một nhánh mới hơn):"
        Write-IocList $newer
        Write-Note 'Sau khi khôi phục nên đổi sang đúng nhánh đã tạo bản sao lưu.'
      }
      if ($pending.Count -gt 0) { Write-Note "Sau khi khôi phục, API tự áp dụng thêm $($pending.Count) migration của mã nguồn hiện tại." }
    }

    Write-Host ''
    $created = [string](Get-IocValue $manifest 'createdAt')
    $createdText = if ($created) { ([datetime]$created).ToString('dd/MM/yyyy HH:mm') } else { $file.LastWriteTime.ToString('dd/MM/yyyy HH:mm') }
    Write-IocField 'Bản sao lưu' "$($file.Name), $(Format-IocSize $file.Length), tạo lúc $createdText"
    $branch = [string](Get-IocValue $manifest 'branch')
    if ($branch) { Write-IocField 'Tạo từ' "nhánh $branch" }
    $currentSize = Invoke-IocSqlValue 'SELECT pg_size_pretty(pg_database_size(current_database()))' '' 'Đọc dung lượng cơ sở dữ liệu'
    Write-IocField 'Sẽ thay thế' "toàn bộ cơ sở dữ liệu $($db.Database) hiện tại ($currentSize)" Yellow
    Write-Note 'Dữ liệu hiện tại được tự sao lưu trước khi thay.'
    if (-not (Confirm-IocTyped $db.Database)) {
      Write-Note 'Đã huỷ, dữ liệu giữ nguyên.'
      return $false
    }

    $safety = Backup-IocData 'truoc-khoi-phuc'

    Write-Step 'Nạp bản sao lưu vào cơ sở dữ liệu tạm'
    $temp = "$($db.Database)_khoiphuc"
    [void](Invoke-IocSqlValue "DROP DATABASE IF EXISTS $temp" 'postgres' 'Dọn cơ sở dữ liệu tạm')
    [void](Invoke-IocSqlValue "CREATE DATABASE $temp OWNER $($db.User)" 'postgres' 'Tạo cơ sở dữ liệu tạm')
    $restore = Get-IocComposeOutput $repoRoot @(
      'exec', '-T', 'postgres', 'pg_restore', '-U', $db.User, '-d', $temp,
      '--no-owner', '--no-privileges', '--single-transaction', '--exit-on-error', $staging
    )
    if ($restore.ExitCode -ne 0) {
      [void](Invoke-IocSql "DROP DATABASE IF EXISTS $temp" 'postgres')
      throw "Nạp bản sao lưu thất bại, dữ liệu hiện tại giữ nguyên: $($restore.Text)"
    }
    $tables = Invoke-IocSqlValue "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'" $temp 'Kiểm tra dữ liệu vừa nạp'
    Write-Ok "Đã nạp xong ($tables bảng)"

    Write-Step 'Thay cơ sở dữ liệu'
    if ((Invoke-IocCompose $repoRoot @('stop', 'web', 'api')) -ne 0) {
      [void](Invoke-IocSql "DROP DATABASE IF EXISTS $temp" 'postgres')
      [void](Invoke-IocCompose $repoRoot @('up', '--detach', '--no-build', 'api', 'web'))
      throw 'Không dừng được API để thay dữ liệu; dữ liệu hiện tại giữ nguyên.'
    }
    $parked = '{0}_cu_{1:yyyyMMddHHmmss}' -f $db.Database, (Get-Date)
    try {
      Switch-IocDatabaseNames -Current $db.Database -Parked $parked -Incoming $temp
    } catch {
      [void](Invoke-IocSql "DROP DATABASE IF EXISTS $temp" 'postgres')
      [void](Invoke-IocCompose $repoRoot @('up', '--detach', '--no-build', 'api', 'web'))
      throw
    }
    Write-Ok 'Đã thay; đang bật lại API (migration tự áp dụng nếu cần)'

    if ((Invoke-IocCompose $repoRoot @('up', '--detach', '--no-build', 'api', 'web')) -eq 0 -and (Wait-IocReady 3)) {
      [void](Invoke-IocSql "DROP DATABASE IF EXISTS $parked" 'postgres')
      Write-Ok "Đã khôi phục từ $($file.Name)"
      Write-Note "Dữ liệu trước khi khôi phục: backups\$($safety.Name)"
      Write-IocOpsLog "Khôi phục từ $($file.Name); dữ liệu trước đó: $($safety.Name)"
      return $true
    }

    # API không chạy được với dữ liệu vừa khôi phục: trả lại đúng cơ sở dữ liệu cũ.
    Write-Problem 'API không khởi động được với dữ liệu vừa khôi phục. Đang trả lại dữ liệu cũ...'
    $null = Invoke-IocCompose $repoRoot @('logs', '--no-color', '--tail', '40', 'api')
    [void](Invoke-IocCompose $repoRoot @('stop', 'web', 'api'))
    $rejected = '{0}_loi_{1:yyyyMMddHHmmss}' -f $db.Database, (Get-Date)
    Switch-IocDatabaseNames -Current $db.Database -Parked $rejected -Incoming $parked
    [void](Invoke-IocSql "DROP DATABASE IF EXISTS $rejected" 'postgres')
    [void](Invoke-IocCompose $repoRoot @('up', '--detach', '--no-build', 'api', 'web'))
    if (Wait-IocReady 3) {
      Write-Ok 'Đã trả lại dữ liệu cũ; hệ thống chạy như trước khi khôi phục.'
    } else {
      Write-Problem "Hệ thống chưa lên lại. Dữ liệu cũ còn nguyên trong backups\$($safety.Name)."
    }
    Write-IocOpsLog "Khôi phục từ $($file.Name) không thành công, đã trả lại dữ liệu cũ"
    throw 'Khôi phục không thành công (xem nhật ký API ở trên).'
  } finally {
    [void](Get-IocComposeOutput $repoRoot @('exec', '-T', 'postgres', 'rm', '-f', $staging))
  }
}

# ===========================================================================
#  Đổi nhánh
# ===========================================================================

# Trả về 'switched', 'unchanged' hoặc 'cancelled'.
function Switch-IocBranch([string]$Name) {
  $source = Get-IocSourceInfo
  if (-not $source) { throw 'Thư mục này không phải bản clone Git nên không đổi nhánh được.' }

  Write-Step 'Lấy danh sách nhánh trên GitHub'
  if (Update-IocRemoteRefs) { Write-Ok 'Đã cập nhật danh sách nhánh' } else { Write-Caution 'Không kết nối được GitHub; dùng danh sách nhánh đã biết trên máy.' }
  $branches = @(Get-IocBranches)
  if ($branches.Count -eq 0) { throw 'Không đọc được danh sách nhánh.' }

  $entry = $null
  if ($Name) {
    $wanted = $Name.Trim()
    if ($wanted.StartsWith('origin/')) { $wanted = $wanted.Substring('origin/'.Length) }
    $entry = @($branches | Where-Object { $_.Name -eq $wanted }) | Select-Object -First 1
    if (-not $entry) { throw "Không có nhánh '$Name' trên máy hay trên GitHub." }
  } else {
    if (-not (Test-Interactive)) { throw 'Chưa ghi tên nhánh. Ví dụ: ioc.cmd branch main' }
    Write-Host ''
    for ($i = 0; $i -lt $branches.Count; $i++) {
      $item = $branches[$i]
      $isCurrent = $item.Name -eq $source.Branch
      $mark = if ($isCurrent) { '   (đang dùng)' } elseif (-not $item.Local) { '   (chỉ có trên GitHub)' } else { '' }
      $color = if ($isCurrent) { [ConsoleColor]::Green } else { [ConsoleColor]::White }
      Write-Host ('    {0,3}  {1}{2}' -f ($i + 1), $item.Name, $mark) -ForegroundColor $color
      Write-Host ('         {0} · {1}' -f $item.Date, $item.Subject) -ForegroundColor DarkGray
    }
    $answer = ([string](Read-Host '    ?  Số thứ tự nhánh, Enter để huỷ')).Trim()
    if (-not $answer) {
      Write-Note 'Đã huỷ.'
      return 'cancelled'
    }
    $index = 0
    if (-not [int]::TryParse($answer, [ref]$index) -or $index -lt 1 -or $index -gt $branches.Count) { throw "Không có nhánh số $answer." }
    $entry = $branches[$index - 1]
  }

  if ($entry.Name -eq $source.Branch) {
    Write-Note "Đang ở nhánh $($entry.Name), không cần đổi."
    return 'unchanged'
  }

  $modified = @(Get-IocModifiedFiles)
  if ($modified.Count -gt 0) {
    Write-Problem "Có $($modified.Count) tệp mã nguồn đang sửa trong thư mục này; đổi nhánh sẽ lẫn các thay đổi đó:"
    Write-IocList $modified
    Write-Note 'Commit hoặc cất tạm (git stash) các thay đổi rồi đổi nhánh lại.'
    $script:exitCode = 2
    return 'cancelled'
  }
  $elsewhere = Get-IocBranchWorktree $entry.Name
  if ($elsewhere) { throw "Nhánh $($entry.Name) đang được mở ở thư mục $elsewhere; Git không cho mở một nhánh ở hai nơi." }

  # Mã sẽ chạy sau khi đổi là bản trên GitHub nếu có, vì start-ioc tự cập nhật lên bản đó.
  $remoteRef = "origin/$($entry.Name)"
  $hasRemote = (Invoke-IocGit @('rev-parse', '--verify', '--quiet', "refs/remotes/$remoteRef")).ExitCode -eq 0
  $targetRef = if ($hasRemote) { $remoteRef } else { $entry.Ref }

  # Đã cài thì phải sao lưu được trước khi đổi: cơ sở dữ liệu phải đang chạy.
  $installed = Test-Path -LiteralPath $envPath
  if ($installed) { Assert-IocDatabaseRunning }

  Write-Step "Đổi từ nhánh $($source.Branch) sang $($entry.Name)"
  if ($installed) {
    $applied = @((Get-IocAppliedMigrations).Applied)
    $incoming = @(Get-IocCodeMigrations $targetRef)
    $toApply = @($incoming | Where-Object { $applied -notcontains $_ })
    $ahead = @($applied | Where-Object { $incoming -notcontains $_ })
    if ($toApply.Count -gt 0) {
      Write-Caution "Nhánh $($entry.Name) có $($toApply.Count) migration mới, sẽ áp dụng vào cơ sở dữ liệu khi khởi động và không tự lùi được:"
      Write-IocList $toApply
    }
    if ($ahead.Count -gt 0) {
      Write-Caution "Cơ sở dữ liệu có $($ahead.Count) migration mà nhánh $($entry.Name) không có; mã nguồn nhánh đó có thể lỗi khi đọc, ghi dữ liệu:"
      Write-IocList $ahead
    }
    if ($toApply.Count -eq 0 -and $ahead.Count -eq 0) {
      Write-Ok 'Hai nhánh cùng lược đồ cơ sở dữ liệu; đổi nhánh không ảnh hưởng dữ liệu'
    } else {
      Write-Note 'Muốn về đúng trạng thái hiện tại: đổi lại nhánh cũ rồi khôi phục bản sao lưu tạo ngay sau đây.'
    }
  } else {
    Write-Note 'Thư mục chưa cài đặt, chưa có dữ liệu cần sao lưu.'
  }
  $hasConsole = (Invoke-IocGit @('cat-file', '-e', "$($targetRef):scripts/ioc.ps1")).ExitCode -eq 0
  if (-not $hasConsole) {
    Write-Caution "Nhánh $($entry.Name) chưa có bảng điều khiển này. Để quay lại nhánh $($source.Branch), mở cửa sổ lệnh tại $repoRoot và chạy:"
    Write-Host "           git switch $($source.Branch)" -ForegroundColor White
    Write-Host '           start-ioc.cmd' -ForegroundColor White
  }
  if (-not (Confirm-IocChoice -Question "Đổi sang nhánh $($entry.Name) và dựng lại hệ thống?" -DefaultYes $false -AssumeYes:$Yes)) {
    Write-Note 'Đã huỷ, giữ nguyên nhánh hiện tại.'
    return 'cancelled'
  }

  if ($installed) { [void](Backup-IocData 'truoc-doi-nhanh') }

  Write-Step "Chuyển mã nguồn sang nhánh $($entry.Name)"
  $switchArguments = if ($entry.Local) { @('switch', $entry.Name) } else { @('switch', '--track', $remoteRef) }
  $switch = Invoke-IocGit $switchArguments
  if ($switch.ExitCode -ne 0) { throw "Git không đổi được nhánh: $($switch.Text)" }
  $now = (Invoke-IocGit @('rev-parse', '--abbrev-ref', 'HEAD')).Text
  if ($now -ne $entry.Name) { throw "Sau khi đổi, thư mục đang ở '$now' chứ không phải '$($entry.Name)'." }
  Write-Ok "Đã chuyển sang nhánh $($entry.Name)"
  Write-IocOpsLog "Đổi nhánh $($source.Branch) -> $($entry.Name)"

  Write-Step 'Dựng lại hệ thống bằng mã nguồn của nhánh mới'
  $arguments = @('-NoPause')
  if ($NoAI) { $arguments += '-NoAI' }
  if ($NoBrowser) { $arguments += '-NoBrowser' }
  $exit = Invoke-IocScript 'start-ioc.ps1' $arguments
  if ($exit -ne 0) {
    Write-Caution "Trình khởi động kết thúc với mã $exit (xem thông báo ở trên)."
    $script:exitCode = $exit
  }
  return 'switched'
}

# ===========================================================================
#  Trạng thái
# ===========================================================================

function Get-IocDataState {
  $result = Get-IocComposeOutput $repoRoot @('exec', '-T', 'api', './docker-entrypoint.sh', 'demo-status')
  if ($result.ExitCode -ne 0) { return $null }
  $line = @($result.Text -split "`n" | Where-Object { $_ -match '^IOC_DATA ' }) | Select-Object -Last 1
  if (-not $line) { return $null }
  $parts = @($line.Trim() -split '\s+')
  if ($parts.Count -lt 2) { return $null }
  switch ($parts[1]) {
    'real' { return 'dữ liệu thật của địa phương' }
    'empty' { return 'trống' }
    'demo' {
      $text = if ($parts.Count -gt 2) { "bộ dữ liệu mẫu, phiên bản $($parts[2])" } else { 'bộ dữ liệu mẫu' }
      if ($parts.Count -gt 3 -and $parts[3] -ne $parts[2]) { $text += " (đã có bản $($parts[3]))" }
      return $text
    }
  }
  return $parts[1]
}

function Get-IocAiState {
  try {
    $tags = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 3 -UseBasicParsing
    $models = @(@(Get-IocValue $tags 'models') | Where-Object { $_ } | ForEach-Object { [string](Get-IocValue $_ 'name') })
    if ($models.Count -eq 0) { return 'Ollama đang chạy, chưa có model' }
    return "Ollama đang chạy, model: $($models -join ', ')"
  } catch {
    return 'Ollama không chạy; trích xuất văn bản dùng bộ luật'
  }
}

function Show-IocStatus([switch]$Fetch) {
  Write-Step 'Mã nguồn'
  $source = Get-IocSourceInfo
  if (-not $source) {
    Write-Note 'Thư mục không phải bản clone Git; không theo dõi được phiên bản.'
  } else {
    if ($Fetch -and $source.Upstream) {
      if (Update-IocRemoteRefs) { $source = Get-IocSourceInfo } else { Write-Caution 'Không kết nối được GitHub; số liệu bên dưới theo lần kiểm tra trước.' }
    }
    $branchText = if ($source.Branch -eq 'HEAD') { 'không ở nhánh nào' } elseif ($source.Upstream) { "$($source.Branch), theo dõi $($source.Upstream)" } else { "$($source.Branch), không theo dõi nhánh nào trên GitHub" }
    Write-IocField 'Nhánh' $branchText
    Write-IocField 'Bản đang có' "$($source.Hash) · $($source.Date) · $($source.Subject)"
    if ($null -ne $source.Behind) {
      if ($source.Behind -gt 0) {
        Write-IocField 'Bản mới' "có $($source.Behind) thay đổi trên GitHub, chọn Khởi động / cập nhật để nhận" Yellow
      } else {
        Write-IocField 'Bản mới' 'đang ở bản mới nhất' Green
      }
      if ($source.Ahead -gt 0) { Write-IocField 'Commit riêng' "$($source.Ahead) commit trên máy chưa có trên GitHub" Yellow }
    }
    $modified = @(Get-IocModifiedFiles)
    if ($modified.Count -gt 0) { Write-IocField 'Tệp đang sửa' "$($modified.Count) tệp (start-ioc sẽ không tự cập nhật)" Yellow }
  }

  Write-Step 'Hệ thống'
  $states = @{}
  if (-not (Test-Path -LiteralPath $envPath)) {
    Write-IocField 'Cài đặt' 'chưa cài (chưa có tệp .env)' Yellow
  } elseif (-not (Test-IocDockerEngine)) {
    Write-IocField 'Docker' 'chưa chạy' Gray
  } else {
    $states = Get-IocServiceStates
    foreach ($key in $serviceNames.Keys) {
      $state = $states[$key]
      Write-IocField $serviceNames[$key] (Format-IocServiceState $state) (Get-IocServiceColor $state)
    }
    $settings = Read-IocDotEnv $envPath
    $ports = Get-IocPorts $settings
    Write-IocField 'Địa chỉ' "http://localhost:$($ports.Web)"
    if ((Get-IocSetting $settings 'WEB_BIND_ADDRESS' '0.0.0.0') -eq '0.0.0.0') {
      $lan = @(Get-IocLanAddresses)
      if ($lan.Count -gt 0) { Write-IocField 'Trong mạng nội bộ' "http://$($lan[0]):$($ports.Web)" }
    }
  }

  Write-Step 'Dữ liệu'
  $postgres = $states['postgres']
  if ($postgres -and $postgres.State -eq 'running') {
    $db = Get-IocDatabaseSettings
    Write-IocField 'Cơ sở dữ liệu' "$($db.Database), $(Invoke-IocSqlValue 'SELECT pg_size_pretty(pg_database_size(current_database()))' '' 'Đọc dung lượng')"
    $api = $states['api']
    if ($api -and $api.State -eq 'running') {
      $dataState = Get-IocDataState
      if ($dataState) { Write-IocField 'Loại dữ liệu' $dataState }
    }
    $code = @(Get-IocCodeMigrations)
    $applied = Get-IocAppliedMigrations
    $pending = @($code | Where-Object { $applied.Applied -notcontains $_ }).Count
    $unknown = @($applied.Applied | Where-Object { $code -notcontains $_ }).Count
    if ($applied.Failed.Count -gt 0) {
      Write-IocField 'Migration' "$($applied.Failed.Count) migration lỗi dở dang (xem mục Đối chiếu migration)" Red
    } elseif ($pending -eq 0 -and $unknown -eq 0) {
      Write-IocField 'Migration' "khớp mã nguồn ($($applied.Applied.Count) migration)" Green
    } else {
      Write-IocField 'Migration' "$pending chưa áp dụng, $unknown không có trong mã nguồn (xem mục Đối chiếu migration)" Yellow
    }
  } else {
    Write-Note 'Cơ sở dữ liệu đang dừng.'
  }
  $backups = @(Get-IocBackups)
  if ($backups.Count -gt 0) {
    $total = 0
    foreach ($backup in $backups) { $total += $backup.File.Length }
    Write-IocField 'Sao lưu gần nhất' ('{0:dd/MM/yyyy HH:mm}, {1}' -f $backups[0].Time, $backups[0].Label)
    Write-IocField 'Kho sao lưu' "$($backups.Count) bản, $(Format-IocSize $total)"
  } else {
    Write-IocField 'Sao lưu' 'chưa có bản nào' Yellow
  }

  Write-Step 'AI cục bộ'
  Write-IocField 'Trạng thái' (Get-IocAiState)

  Write-Step 'Máy'
  $drive = Get-PSDrive -Name $repoRoot.Substring(0, 1) -PSProvider FileSystem -ErrorAction SilentlyContinue
  if ($drive) { Write-IocField "Ổ $($drive.Name):" "còn trống $(Format-IocSize $drive.Free)" }
  $os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
  if ($os) {
    Write-IocField 'Bộ nhớ' ('còn trống {0} / {1}' -f (Format-IocSize ($os.FreePhysicalMemory * 1KB)), (Format-IocSize ($os.TotalVisibleMemorySize * 1KB)))
  }
}

# ===========================================================================
#  Bảng chọn
# ===========================================================================

function Show-IocUsage {
  Write-Host ''
  Write-Host 'IOC — bảng điều khiển vận hành' -ForegroundColor White
  Write-Host ''
  Write-Host '  ioc.cmd                           Mở bảng chọn'
  Write-Host '  ioc.cmd status                    Trạng thái chi tiết'
  Write-Host '  ioc.cmd start [-SkipBuild] [-NoUpdate] [-NoAI] [-NoBrowser]'
  Write-Host '  ioc.cmd stop [-KeepDocker] [-KeepAI] [-NoAutostart] [-CheckOnly]'
  Write-Host '  ioc.cmd restart [api|web|db|chatbot]      Khởi động lại dịch vụ'
  Write-Host '  ioc.cmd logs [api|web|db|chatbot] [-Lines 200] [-Follow]'
  Write-Host '  ioc.cmd backup                    Sao lưu cơ sở dữ liệu'
  Write-Host '  ioc.cmd backups                   Danh sách bản sao lưu'
  Write-Host '  ioc.cmd restore [tệp] [-Yes]      Khôi phục từ bản sao lưu'
  Write-Host '  ioc.cmd migrations                Đối chiếu migration'
  Write-Host '  ioc.cmd branch [nhánh] [-Yes] [-NoAI] [-NoBrowser]   Đổi nhánh mã nguồn'
  Write-Host '  ioc.cmd check                     Kiểm tra máy'
  Write-Host '  ioc.cmd open                      Mở trang web'
  Write-Host ''
}

function Show-IocHeader {
  $source = Get-IocSourceInfo
  $system = Get-IocSystemSummary
  $backups = @(Get-IocBackups)
  Write-Host ''
  Write-Host '  ==============================================================' -ForegroundColor DarkCyan
  Write-Host '    IOC LÁI THIÊU  ·  BẢNG ĐIỀU KHIỂN VẬN HÀNH' -ForegroundColor White
  Write-Host '  ==============================================================' -ForegroundColor DarkCyan
  if ($source) {
    $sourceText = if ($source.Branch -eq 'HEAD') { "không ở nhánh nào · bản $($source.Hash)" } else { "nhánh $($source.Branch) · bản $($source.Hash), $($source.Date)" }
    if ($source.Behind -gt 0) { $sourceText += " · có $($source.Behind) thay đổi mới" }
    Write-IocField 'Mã nguồn' $sourceText
  }
  Write-IocField 'Hệ thống' $system.Text $system.Color
  if ($system.Running) {
    $ports = Get-IocPorts (Read-IocDotEnv $envPath)
    Write-IocField 'Địa chỉ' "http://localhost:$($ports.Web)"
  }
  if ($backups.Count -gt 0) {
    Write-IocField 'Sao lưu gần nhất' ('{0:dd/MM/yyyy HH:mm} · {1} · tổng {2} bản' -f $backups[0].Time, $backups[0].Label, $backups.Count)
  } else {
    Write-IocField 'Sao lưu gần nhất' 'chưa có' Yellow
  }
  Write-Host '  --------------------------------------------------------------' -ForegroundColor DarkCyan
}

function Show-IocMenuItems {
  Write-Host '   VẬN HÀNH' -ForegroundColor Cyan
  Write-Host '      1  Khởi động / cập nhật'
  Write-Host '      2  Khởi động lại dịch vụ'
  Write-Host '      3  Dừng hệ thống'
  Write-Host '      4  Trạng thái chi tiết'
  Write-Host '      5  Nhật ký dịch vụ'
  Write-Host '   DỮ LIỆU' -ForegroundColor Cyan
  Write-Host '      6  Sao lưu ngay'
  Write-Host '      7  Khôi phục từ bản sao lưu'
  Write-Host '      8  Danh sách bản sao lưu'
  Write-Host '      9  Đối chiếu migration'
  Write-Host '   MÃ NGUỒN VÀ MÁY' -ForegroundColor Cyan
  Write-Host '     10  Đổi nhánh mã nguồn'
  Write-Host '     11  Kiểm tra máy'
  Write-Host '     12  Mở trang web'
  Write-Host ''
  Write-Host '      0  Thoát' -ForegroundColor Gray
  Write-Host ''
}

# Trả về 'pause' (chờ Enter rồi vẽ lại bảng chọn), 'redraw' hoặc 'exit'.
function Invoke-IocMenuAction([string]$Choice) {
  switch ($Choice) {
    '1' {
      $pick = Read-IocChoice 'Khởi động' @(
        'Khởi động và cập nhật bản mới từ GitHub',
        'Khởi động nhanh, dùng image đã build',
        'Khởi động bản đang có, không cập nhật'
      )
      if ($pick -eq 0) { return 'redraw' }
      $arguments = New-Object System.Collections.Generic.List[string]
      $arguments.Add('-NoPause')
      if ($pick -eq 2) { $arguments.Add('-SkipBuild') }
      if ($pick -eq 3) { $arguments.Add('-NoUpdate') }
      [void](Invoke-IocScript 'start-ioc.ps1' $arguments.ToArray())
      return 'pause'
    }
    '2' {
      $pick = Read-IocChoice 'Khởi động lại' @('Cả hệ thống', 'API', 'Web', 'Cơ sở dữ liệu', $serviceNames['chatbot'])
      if ($pick -eq 0) { return 'redraw' }
      Restart-IocService (@('', 'api', 'web', 'postgres', 'chatbot')[$pick - 1])
      return 'pause'
    }
    '3' {
      $pick = Read-IocChoice 'Dừng hệ thống (dữ liệu giữ nguyên)' @(
        'Dừng hẳn, giải phóng toàn bộ tài nguyên máy',
        'Dừng hẳn và tắt tự chạy cùng Windows',
        'Chỉ dừng IOC, giữ Docker và AI chạy'
      )
      if ($pick -eq 0) { return 'redraw' }
      $arguments = New-Object System.Collections.Generic.List[string]
      $arguments.Add('-NoPause')
      if ($pick -eq 2) { $arguments.Add('-NoAutostart') }
      if ($pick -eq 3) { $arguments.Add('-KeepDocker'); $arguments.Add('-KeepAI') }
      [void](Invoke-IocScript 'stop-ioc.ps1' $arguments.ToArray())
      if ($pick -eq 3) { return 'pause' }
      return 'exit'
    }
    '4' { Show-IocStatus -Fetch; return 'pause' }
    '5' {
      $pick = Read-IocChoice 'Nhật ký dịch vụ' @('API', 'Web', 'Cơ sở dữ liệu', 'Tất cả', $serviceNames['chatbot'])
      if ($pick -eq 0) { return 'redraw' }
      $service = @('api', 'web', 'postgres', '', 'chatbot')[$pick - 1]
      $mode = Read-IocChoice 'Cách xem' @('200 dòng gần nhất', 'Theo dõi liên tục trong cửa sổ riêng')
      if ($mode -eq 0) { return 'redraw' }
      if ($mode -eq 1) { Show-IocLogs $service 200 $false } else { Open-IocLogWindow $service }
      return 'pause'
    }
    '6' { [void](Backup-IocData 'thu-cong'); return 'pause' }
    '7' { [void](Restore-IocData ''); return 'pause' }
    '8' { Show-IocBackupList @(Get-IocBackups) 40; return 'pause' }
    '9' { Show-IocMigrations; return 'pause' }
    '10' {
      if ((Switch-IocBranch '') -eq 'switched') {
        Write-Note 'Mã nguồn đã đổi: mở lại ioc.cmd để dùng bảng điều khiển của nhánh mới.'
        return 'exit'
      }
      return 'pause'
    }
    '11' { [void](Invoke-IocScript 'start-ioc.ps1' @('-CheckOnly', '-NoPause')); return 'pause' }
    '12' { Open-IocWeb; return 'redraw' }
  }
  return 'redraw'
}

function Start-IocMenu {
  if (-not (Test-Interactive)) {
    Show-IocUsage
    Write-Note 'Bảng chọn cần cửa sổ có bàn phím; khi chạy tự động hãy ghi rõ lệnh.'
    return 64
  }
  while ($true) {
    try { Clear-Host } catch { }
    Show-IocHeader
    Show-IocMenuItems
    $choice = ([string](Read-Host '  Chọn')).Trim()
    if ($choice -eq '0') { return 0 }
    if (-not $choice) { continue }
    $next = 'pause'
    try {
      $next = [string](@(Invoke-IocMenuAction $choice)[-1])
    } catch {
      Write-Host ''
      Write-Problem $_.Exception.Message
    }
    if ($next -eq 'exit') {
      Wait-IocEnter 'Nhấn Enter để đóng'
      return 0
    }
    if ($next -eq 'pause') { Wait-IocEnter }
  }
}

function Invoke-IocCommand([string]$Name) {
  switch ($Name.ToLowerInvariant()) {
    'status' { Show-IocStatus -Fetch; return 0 }
    'start' {
      $arguments = New-Object System.Collections.Generic.List[string]
      $arguments.Add('-NoPause')
      foreach ($flag in @('SkipBuild', 'NoUpdate', 'NoAI', 'NoBrowser')) {
        if ((Get-Variable -Name $flag -ValueOnly).IsPresent) { $arguments.Add("-$flag") }
      }
      return (Invoke-IocScript 'start-ioc.ps1' $arguments.ToArray())
    }
    'stop' {
      $arguments = New-Object System.Collections.Generic.List[string]
      $arguments.Add('-NoPause')
      foreach ($flag in @('KeepDocker', 'KeepAI', 'NoAutostart', 'CheckOnly')) {
        if ((Get-Variable -Name $flag -ValueOnly).IsPresent) { $arguments.Add("-$flag") }
      }
      return (Invoke-IocScript 'stop-ioc.ps1' $arguments.ToArray())
    }
    'restart' { Restart-IocService $Target; return 0 }
    'logs' { Show-IocLogs $Target $Lines $Follow.IsPresent; return 0 }
    'backup' { [void](Backup-IocData 'thu-cong'); return 0 }
    'backups' { Show-IocBackupList @(Get-IocBackups) 1000; return 0 }
    'restore' { if (Restore-IocData $Target) { return 0 }; return 3 }
    'migrations' { Show-IocMigrations; return 0 }
    'branch' {
      $outcome = Switch-IocBranch $Target
      if ($outcome -eq 'cancelled') { if ($script:exitCode -eq 2) { return 2 }; return 3 }
      return $script:exitCode
    }
    'check' { return (Invoke-IocScript 'start-ioc.ps1' @('-CheckOnly', '-NoPause')) }
    'open' { Open-IocWeb; return 0 }
    { $_ -in @('help', '-h', '--help', '/?', '?') } { Show-IocUsage; return 0 }
  }
  Write-Problem "Lệnh không hợp lệ: $Name"
  Show-IocUsage
  return 64
}

# ===========================================================================
#  Chạy
# ===========================================================================

$script:exitCode = 0
$launchedFromExplorer = Test-LaunchedFromExplorer
try {
  try { $Host.UI.RawUI.WindowTitle = 'IOC Lái Thiêu · Bảng điều khiển' } catch { }
  if ($Command) {
    $script:exitCode = [int](@(Invoke-IocCommand $Command)[-1])
  } else {
    $script:exitCode = [int](@(Start-IocMenu)[-1])
  }
} catch {
  Write-Host ''
  Write-Problem $_.Exception.Message
  $script:exitCode = 1
  if ($launchedFromExplorer) { [void](Read-Host 'Nhấn Enter để đóng cửa sổ') }
}

exit $script:exitCode
