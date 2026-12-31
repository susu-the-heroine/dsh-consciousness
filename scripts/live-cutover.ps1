param([int]$DelaySec = 75)
# 本机 live 停写切窗：等一会儿 -> 杀 DSH/旧写入 -> 等旧根安静 -> 装 0.8.0 -> 摘掉旧 shitai-dsh -> 清测试新根 -> 启动新 DSH -> 验收并写报告
$ErrorActionPreference = 'Continue'
$root = 'C:\Users\Administrator\Desktop\dsh-consciousness2-work'
$log = Join-Path $root 'experiments\panel-v04-real\live-cutover.log'
$res = Join-Path $root 'experiments\panel-v04-real\live-cutover-result.md'
$dshHome = Join-Path $env:USERPROFILE '.dsh'
$prof = Join-Path $dshHome 'profiles\desktop'
$oldRoot = Join-Path $dshHome 'consciousness-seas'
$newRoot = Join-Path $dshHome 'consciousness'
$exe = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe'
$cli = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
$tgz = Join-Path $root 'dsh-consciousness2-0.8.0.tgz'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
function L($m) { $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m"; Add-Content -Path $log -Value $line -Encoding UTF8; Write-Output $line }
Set-Content -Path $log -Value "# live cutover $stamp" -Encoding UTF8
L "armed; will start after ${DelaySec}s"
Start-Sleep -Seconds $DelaySec

# 1) 停 DSH + 所有 node（旧插件/后端/预览/守护都停；不用 WMI/CIM，这台机子上会卡）
L "killing DSH..."
& taskkill.exe /IM "DeepSeek Harness.exe" /F /T 2>&1 | Out-Null
Start-Sleep -Seconds 4
Get-Process | Where-Object { $_.ProcessName -match 'DeepSeek Harness' } | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Get-Process node -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
$left = (Get-Process | Where-Object { $_.ProcessName -match 'DeepSeek Harness|node' } | ForEach-Object { $_.ProcessName }) -join ','
L "stopped; remaining DSH/node: [$left]"

# 2) 等旧根安静 >= 35s
$watch = @((Join-Path $oldRoot 'main\data.json'), (Join-Path $dshHome 'consciousness-heart.json'), (Join-Path $dshHome 'consciousness-audit.log'), (Join-Path $dshHome 'consciousness-pick-log.jsonl'))
$last = [datetime]::MinValue; $stable = 0
for ($i = 0; $i -lt 70; $i++) {
  Start-Sleep -Seconds 1
  $m = [datetime]::MinValue
  foreach ($f in $watch) { if (Test-Path $f) { $t = (Get-Item $f).LastWriteTimeUtc; if ($t -gt $m) { $m = $t } } }
  if ($m -eq $last) { $stable++ } else { $stable = 0; $last = $m }
  if ($stable -ge 35) { break }
}
L "old root quiet for ${stable}s"
$oldDataBefore = if (Test-Path (Join-Path $oldRoot 'main\data.json')) { Get-Item (Join-Path $oldRoot 'main\data.json') } else { $null }
$oldMtime = if ($oldDataBefore) { $oldDataBefore.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') } else { 'missing' }
$oldSize = if ($oldDataBefore) { $oldDataBefore.Length } else { 0 }
L "old main data: $oldSize B @ $oldMtime"

# 3) 修 profile + 安装 0.8.0（DSH 已停，文件锁释放）
$plugDir = Join-Path $prof 'node_modules\dsh-consciousness2'
L "cleaning old plugin dir..."
if (Test-Path $plugDir) { Remove-Item $plugDir -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path $plugDir) { & cmd.exe /c "rmdir /s /q `"$plugDir`"" 2>&1 | Out-Null; Start-Sleep -Milliseconds 500 }
if (Test-Path $plugDir) { try { Rename-Item $plugDir ("dsh-consciousness2.old-" + $stamp) -ErrorAction Stop } catch { L "rename old plugin dir failed: $($_.Exception.Message)" } }
$installed = ''
if (Test-Path $cli) {
  L "dsh plugin add tgz..."
  try {
    $pcli = Start-Process -FilePath $cli -ArgumentList @('plugin', '--profile', 'desktop', 'add', $tgz) -PassThru -WindowStyle Hidden -RedirectStandardOutput (Join-Path $root 'experiments\panel-v04-real\live-cutover-cli.out.log') -RedirectStandardError (Join-Path $root 'experiments\panel-v04-real\live-cutover-cli.err.log')
    if (-not $pcli.WaitForExit(150000)) { L "dsh CLI timeout; killing"; Stop-Process -Id $pcli.Id -Force -ErrorAction SilentlyContinue } else { L "dsh CLI exit=$($pcli.ExitCode)" }
  } catch { L "dsh CLI launch error: $($_.Exception.Message)" }
  Get-Process | Where-Object { $_.ProcessName -match 'DeepSeek Harness' } | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2
  $pjp = Join-Path $prof 'node_modules\dsh-consciousness2\package.json'
  if (Test-Path $pjp) { try { $installed = (Get-Content $pjp -Raw -Encoding UTF8 | ConvertFrom-Json).version } catch { $installed = 'parse-error' } }
}
if ($installed -ne '0.8.0') {
  L "dsh CLI install ended with version=[$installed]; trying manual unpack fallback"
  $tmp = Join-Path $env:TEMP ('c2-unpack-' + $stamp); New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  & tar.exe -xzf $tgz -C $tmp 2>> $log
  if (Test-Path (Join-Path $tmp 'package')) { Copy-Item (Join-Path $tmp 'package') $plugDir -Recurse -Force -ErrorAction SilentlyContinue }
  if (Test-Path $pjp) { try { $installed = (Get-Content $pjp -Raw -Encoding UTF8 | ConvertFrom-Json).version } catch { $installed = 'parse-error' } }
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  L "manual unpack -> version=[$installed]"
}
if ($installed -ne '0.8.0') {
  L "FATAL: 0.8.0 install failed; rolling profile back to old 0.7.7 and relaunching old DSH"
  $bk = Get-ChildItem (Join-Path $dshHome 'consciousness-backups') -Directory -Filter 'profile-pre-0.8.0-*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
  if ($bk) { foreach ($f in 'package.json', 'pnpm-lock.yaml', 'cordis.patch.yml') { Copy-Item (Join-Path $bk.FullName $f) (Join-Path $prof $f) -Force -ErrorAction SilentlyContinue } }
  $oldTgz = Join-Path $root 'dsh-consciousness2-0.7.7.tgz'
  if (Test-Path $oldTgz) {
    $tmp2 = Join-Path $env:TEMP ('c2-old-' + $stamp); New-Item -ItemType Directory -Force -Path $tmp2 | Out-Null
    & tar.exe -xzf $oldTgz -C $tmp2 2>> $log
    if (Test-Path (Join-Path $tmp2 'package')) { Copy-Item (Join-Path $tmp2 'package') $plugDir -Recurse -Force -ErrorAction SilentlyContinue }
    Remove-Item $tmp2 -Recurse -Force -ErrorAction SilentlyContinue
  }
  Start-Process -FilePath $exe
  "status: ROLLED_BACK\nreason: install failed\n$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Set-Content -Path $res -Encoding UTF8
  exit 1
}
L "installed version=$installed"

# 4) 摘掉旧 shitai-dsh bundle（新包已内置识胎工具与面板）
$profPj = Join-Path $prof 'package.json'
try {
  $j = Get-Content $profPj -Raw -Encoding UTF8 | ConvertFrom-Json
  $j.dsh.profile.bundles = @($j.dsh.profile.bundles | Where-Object { $_ -ne 'shitai-dsh' })
  [System.IO.File]::WriteAllText($profPj, ($j | ConvertTo-Json -Depth 12), (New-Object System.Text.UTF8Encoding($false)))
  L "bundles: $($j.dsh.profile.bundles -join ', ')"
} catch { L "bundle edit failed: $($_.Exception.Message)" }

# 5) 清测试新根（整目录挪走）
if (Test-Path $newRoot) {
  $nb = Join-Path $dshHome ("consciousness.pre-cutover-" + $stamp)
  Move-Item $newRoot $nb -Force -ErrorAction SilentlyContinue
  L "moved test new root -> $nb"
}
L "new root exists before launch: $(Test-Path $newRoot)"

# 6) 启动新 DSH
Start-Sleep -Seconds 1
L "launching DSH..."
Start-Process -FilePath $exe
Start-Sleep -Seconds 38

# 7) 验收
$dshProc = @(Get-Process | Where-Object { $_.ProcessName -match 'DeepSeek Harness' })
if ($dshProc.Count -eq 0) {
  L "no DSH process after 38s; relaunching once"
  Start-Process -FilePath $exe
  Start-Sleep -Seconds 20
  $dshProc = @(Get-Process | Where-Object { $_.ProcessName -match 'DeepSeek Harness' })
}
$bootPath = Join-Path $newRoot 'state\bootstrap.json'
$boot = if (Test-Path $bootPath) { Get-Content $bootPath -Raw -Encoding UTF8 } else { '' }
$newData = Join-Path $newRoot 'seas\main\data.json'
$newSize = if (Test-Path $newData) { (Get-Item $newData).Length } else { 0 }
$newPins = Test-Path (Join-Path $newRoot 'pins.json')
$newBind = Test-Path (Join-Path $newRoot 'state\bindings.json')
$oldAfter = if (Test-Path (Join-Path $oldRoot 'main\data.json')) { Get-Item (Join-Path $oldRoot 'main\data.json') } else { $null }
$oldMtimeAfter = if ($oldAfter) { $oldAfter.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') } else { 'missing' }
$oldSizeAfter = if ($oldAfter) { $oldAfter.Length } else { 0 }
$backupDir = Get-ChildItem (Join-Path $dshHome 'consciousness-backups') -Directory -Filter 'auto-migrate-*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
$portOk = $false
$nodePids = @(Get-Process node -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
if ($nodePids.Count -gt 0) {
  $ls = & netstat.exe -ano 2>$null | Select-String 'LISTENING'
  foreach ($line in $ls) { if ($line.Line -match '\s+(\d+)\s*$' -and ($nodePids -contains [int]$Matches[1])) { $portOk = $true } }
}
$shot = Join-Path $root 'experiments\panel-v04-real\live-cutover-after.png'
try { Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save($shot, [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose() } catch {}
$oldBackup = Get-ChildItem (Join-Path $dshHome 'consciousness-backups') -Directory -Filter 'profile-pre-0.8.0-*' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
$md = @(
  '# live 切窗结果（' + $stamp + '）'
  ''
  '- 时间：' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
  '- 旧根安静等待：' + ${stable} + 's'
  '- 旧 main data 切窗前：' + $oldSize + ' B @ ' + $oldMtime
  '- 旧 main data 切窗后：' + $oldSizeAfter + ' B @ ' + $oldMtimeAfter + '（应不变）'
  '- 新根 state/bootstrap.json：' + $boot
  '- 新根 main data：' + $newSize + ' B（应约等于旧根）'
  '- 新根 pins.json：' + $newPins + '；bindings：' + $newBind
  '- 自动备份目录：' + $(if ($backupDir) { $backupDir.FullName } else { '未找到' })
  '- DSH 进程数：' + $dshProc.Count + '；监听新端口：' + $portOk
  '- 截图：' + $shot
  '- 日志：' + $log
  ''
  '## 回滚'
  '- 旧根未动：' + $oldRoot + '；旧胎 ~/.dsh/.shitai 未动。'
  '- profile 旧版备份：' + $(if ($oldBackup) { $oldBackup.FullName } else { '未找到' })
  '- 回滚：完全退出 DSH 后，用 dsh plugin --profile desktop add ' + (Join-Path $root 'dsh-consciousness2-0.7.7.tgz') + '，并把 ~/.dsh/consciousness 挪走；旧根照旧读。'
) -join "`n"
Set-Content -Path $res -Value $md -Encoding UTF8
L "DONE: version=$installed boot=$(if($boot){'yes'}else{'no'}) newData=$newSize oldMtimeSame=$(if($oldMtime -eq $oldMtimeAfter){'yes'}else{'no'}) dshProcs=$($dshProc.Count) port=$portOk"
