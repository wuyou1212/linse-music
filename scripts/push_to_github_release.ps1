[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "  Linse 音乐播放器 · GitHub 一键云编译 & 自动发版 (Android)" -ForegroundColor Cyan
Write-Host "================================================================" -ForegroundColor Cyan
Write-Host ""

$gitCmd = Get-Command git -ErrorAction SilentlyContinue
if (-not $gitCmd) {
    foreach ($cand in @("D:\Git\cmd\git.exe", "C:\Program Files\Git\cmd\git.exe", "C:\Program Files (x86)\Git\cmd\git.exe")) {
        if (Test-Path $cand) {
            $env:PATH = "$(Split-Path $cand);$env:PATH"
            $gitCmd = Get-Command git -ErrorAction SilentlyContinue
            break
        }
    }
}
if (-not $gitCmd) {
    Write-Host "[错误] 未检测到 Git，请先安装 Git for Windows。" -ForegroundColor Red
    Read-Host "按回车键退出"
    exit 1
}

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

if (-not (Test-Path ".git")) {
    git init
    git branch -M main
}

$defaultRepo = "https://github.com/wuyou1212/linse-music.git"
$existingOrigin = (git remote get-url origin 2>$null)
if ([string]::IsNullOrWhiteSpace($existingOrigin)) {
    $existingOrigin = $defaultRepo
}

Write-Host "默认绑定云发布仓库: $existingOrigin" -ForegroundColor Green
Write-Host "提示：如果是第一次发版且还没建仓库，请先在 GitHub 建一个 Public 空仓库 linse-music（输入 new 可直接打开创建页）" -ForegroundColor Yellow
$override = Read-Host "直接按回车使用该仓库 / 输入 new 打开新建仓库页 / 或粘贴其他仓库链接"
if ($override.Trim().ToLower() -eq "new") {
    Start-Process "https://github.com/new?name=linse-music&visibility=public"
    Read-Host "在浏览器点击 Create repository 建好仓库后，回到这里按回车继续推送"
    $repoUrl = $existingOrigin.Trim()
} elseif ([string]::IsNullOrWhiteSpace($override)) {
    $repoUrl = $existingOrigin.Trim()
} else {
    $repoUrl = $override.Trim().TrimEnd("/")
}

if ($repoUrl -notmatch "\.git$" -and $repoUrl -match "^https?://") {
    $repoUrl = "$repoUrl.git"
}

$releaseNotes = Read-Host "请输入本次更新说明（直接回车则自动使用默认更新日志）"
if ([string]::IsNullOrWhiteSpace($releaseNotes)) {
    $releaseNotes = "Linse v2.5.0: 极简首页、乐土双指缩放、外语双语中译歌词与 GitHub 国内加速自动更新"
}

# 自动检测 Windows 系统代理并临时注入 Git
$gitProxyArgs = @()
try {
    $inet = Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings" -ErrorAction SilentlyContinue
    if ($inet.ProxyEnable -eq 1 -and -not [string]::IsNullOrWhiteSpace($inet.ProxyServer)) {
        $psrv = $inet.ProxyServer.Trim()
        if ($psrv -notmatch "^https?://|^socks") { $psrv = "http://$psrv" }
        $gitProxyArgs = @("-c", "http.proxy=$psrv", "-c", "https.proxy=$psrv")
        Write-Host "已自动同步系统代理给 Git: $psrv" -ForegroundColor Green
    }
} catch {}

$uName = (git config user.name 2>$null)
$uEmail = (git config user.email 2>$null)
if ([string]::IsNullOrWhiteSpace($uName)) { git config user.name "Aliangmu" }
if ([string]::IsNullOrWhiteSpace($uEmail)) { git config user.email "aliangmu@local.dev" }

Write-Host ""
Write-Host "正在暂存全部源码、统一签名证书与 GitHub Actions 自动发版工作流..." -ForegroundColor Green
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
    git commit -m "$releaseNotes"
} else {
    Write-Host "源码无新变动，直接推送触发云端打包..." -ForegroundColor DarkGray
}

git remote remove origin 2>$null
git remote add origin $repoUrl

Write-Host ""
Write-Host "正在推送到 $repoUrl ..." -ForegroundColor Green
$allArgs = $gitProxyArgs + @("push", "-u", "origin", "main", "--force")
& git @allArgs

if ($LASTEXITCODE -ne 0) {
    Write-Host "[推送失败] 请确认已在 GitHub 创建仓库 $repoUrl 且已完成 GitHub 登录授权。" -ForegroundColor Red
    Read-Host "按回车键退出"
    exit 1
}

$baseWeb = $repoUrl -replace "\.git$", ""
$actionsUrl = "$baseWeb/actions"
$releaseUrl = "$baseWeb/releases/latest"
Write-Host ""
Write-Host "================================================================" -ForegroundColor Green
Write-Host "  推送成功！GitHub Actions 正在云端自动编译 Linse Android APK！" -ForegroundColor Green
Write-Host "  构建进度页: $actionsUrl" -ForegroundColor Cyan
Write-Host "  免登录直链发版页(约2~3分钟后刷新): $releaseUrl" -ForegroundColor Yellow
Write-Host "  发版完成后，手机在「设置 -> 检查软件更新」即可国内加速一键覆盖更新！" -ForegroundColor Green
Write-Host "================================================================" -ForegroundColor Green
Start-Process $actionsUrl
Read-Host "按回车键关闭窗口"
