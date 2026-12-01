#Requires -Version 5.1
<#
.SYNOPSIS
  oshisuke-bookmarklet.src.js から秘密トークンを注入し、1行のブックマークレットを生成してクリップボードへコピーします。
#>

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SrcPath = Join-Path $ScriptDir 'oshisuke-bookmarklet.src.js'
$SecretPath = Join-Path $ScriptDir 'secret.json'

if (-not (Test-Path $SrcPath)) {
    Write-Error "開発用ソースが見つかりません: $SrcPath"
    exit 1
}

# 1. secret.json の読み込み（未作成時はテンプレートを生成して終了）
if (-not (Test-Path $SecretPath)) {
    $template = @{
        TOKEN = "ここにGASのsetupAdminTokenで発行したトークンを貼り付け"
    } | ConvertTo-Json
    [System.IO.File]::WriteAllText($SecretPath, $template, [System.Text.UTF8Encoding]::new($false))
    Write-Host "初回セットアップ: $SecretPath を作成しました。" -ForegroundColor Yellow
    Write-Host "ファイル内の TOKEN を実際のトークンに書き換えてから、再度 build.ps1 を実行してください。" -ForegroundColor Yellow
    exit 0
}

$secretObj = Get-Content -Path $SecretPath -Raw -Encoding UTF8 | ConvertFrom-Json
$token = [string]$secretObj.TOKEN

if ([string]::IsNullOrWhiteSpace($token) -or $token -like "*ここにGAS*" -or $token -eq "__SECRET_TOKEN__") {
    Write-Error "$SecretPath の TOKEN が未設定です。実際のトークンを設定してから再実行してください。"
    exit 1
}

# 2. ソース読み込み＆トークン置換
$rawJs = [System.IO.File]::ReadAllText($SrcPath, [System.Text.UTF8Encoding]::new($false))
if (-not $rawJs.Contains('__SECRET_TOKEN__')) {
    Write-Error "ソース内にプレースホルダー '__SECRET_TOKEN__' が見つかりません。"
    exit 1
}
$injectedJs = $rawJs.Replace('__SECRET_TOKEN__', $token)

# 3. 文字列リテラル・正規表現リテラルを保護しながら安全にコメント・改行・余分な空白を除去
function ConvertTo-BookmarkletOneLiner {
    param([string]$Code)

    $sb = [System.Text.StringBuilder]::new()
    $len = $Code.Length
    $i = 0
    $inSingle = $false
    $inDouble = $false
    $inTemplate = $false
    $inRegex = $false
    $inRegexClass = $false
    $lastNonSpace = ''

    while ($i -lt $len) {
        $c = $Code[$i]
        $next = if ($i + 1 -lt $len) { $Code[$i + 1] } else { [char]0 }

        # シングルクォート文字列内
        if ($inSingle) {
            [void]$sb.Append($c)
            if ($c -eq '\' -and $next -ne [char]0) {
                $i++
                [void]$sb.Append($Code[$i])
            } elseif ($c -eq "'") {
                $inSingle = $false
                $lastNonSpace = "'"
            }
            $i++
            continue
        }

        # ダブルクォート文字列内
        if ($inDouble) {
            [void]$sb.Append($c)
            if ($c -eq '\' -and $next -ne [char]0) {
                $i++
                [void]$sb.Append($Code[$i])
            } elseif ($c -eq '"') {
                $inDouble = $false
                $lastNonSpace = '"'
            }
            $i++
            continue
        }

        # テンプレートリテラル内
        if ($inTemplate) {
            [void]$sb.Append($c)
            if ($c -eq '\' -and $next -ne [char]0) {
                $i++
                [void]$sb.Append($Code[$i])
            } elseif ($c -eq '`') {
                $inTemplate = $false
                $lastNonSpace = '`'
            }
            $i++
            continue
        }

        # 正規表現リテラル内
        if ($inRegex) {
            [void]$sb.Append($c)
            if ($c -eq '\' -and $next -ne [char]0) {
                $i++
                [void]$sb.Append($Code[$i])
            } elseif ($c -eq '[') {
                $inRegexClass = $true
            } elseif ($c -eq ']') {
                $inRegexClass = $false
            } elseif ($c -eq '/' -and -not $inRegexClass) {
                $inRegex = $false
                $lastNonSpace = '/'
            }
            $i++
            continue
        }

        # 単一行コメント (// ...)
        if ($c -eq '/' -and $next -eq '/') {
            $i += 2
            while ($i -lt $len -and $Code[$i] -ne "`n" -and $Code[$i] -ne "`r") {
                $i++
            }
            continue
        }

        # 複数行コメント (/* ... */)
        if ($c -eq '/' -and $next -eq '*') {
            $i += 2
            while ($i + 1 -lt $len -and -not ($Code[$i] -eq '*' -and $Code[$i + 1] -eq '/')) {
                $i++
            }
            $i += 2
            continue
        }

        # クォート開始判定
        if ($c -eq "'") {
            $inSingle = $true
            [void]$sb.Append($c)
            $i++
            continue
        }
        if ($c -eq '"') {
            $inDouble = $true
            [void]$sb.Append($c)
            $i++
            continue
        }
        if ($c -eq '`') {
            $inTemplate = $true
            [void]$sb.Append($c)
            $i++
            continue
        }

        # 正規表現リテラル開始判定（直前のトークンが演算子・括弧・区切り記号の場合）
        if ($c -eq '/') {
            if ($lastNonSpace -in @('', '(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '*', '%', '~', '^', '<', '>', "`n")) {
                $inRegex = $true
                $inRegexClass = $false
                [void]$sb.Append($c)
                $i++
                continue
            }
        }

        # 空白・改行の圧縮
        if ([char]::IsWhiteSpace($c)) {
            while ($i + 1 -lt $len -and [char]::IsWhiteSpace($Code[$i + 1])) {
                $i++
            }
            $after = if ($i + 1 -lt $len) { $Code[$i + 1] } else { [char]0 }
            $prevIsWord = $lastNonSpace -match '[a-zA-Z0-9_$]'
            $nextIsWord = $after -match '[a-zA-Z0-9_$]'
            if ($prevIsWord -and $nextIsWord) {
                [void]$sb.Append(' ')
            }
            $i++
            continue
        }

        [void]$sb.Append($c)
        $lastNonSpace = [string]$c
        $i++
    }

    return 'javascript:' + $sb.ToString()
}

$oneLiner = ConvertTo-BookmarkletOneLiner -Code $injectedJs

# 4. クリップボードへコピー
Set-Clipboard -Value $oneLiner

Write-Host "ビルド完了！トークン埋め込み済みの1行ブックマークレットをクリップボードにコピーしました。" -ForegroundColor Green
Write-Host ("文字数: {0} 文字" -f $oneLiner.Length) -ForegroundColor Cyan
Write-Host "ブラウザのブックマーク編集画面を開き、URL欄にそのまま貼り付けて保存してください。" -ForegroundColor Gray
