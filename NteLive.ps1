<#
.SYNOPSIS
  NTE Live Dashboard — scraper news + redeem code Neverness to Everness (NTE) real-time.
.DESCRIPTION
  Men-scrape 7 sumber (situs resmi Perfect World, Steam News, GachaFans, Gematsu,
  Prydwen, GachaPocket, GachaFans Codes) tiap N detik, merge datanya, lalu
  menyajikan dashboard web lokal di http://localhost:PORT
.PARAMETER Port
  Port server dashboard (default 8777).
.PARAMETER IntervalSec
  Interval scrape otomatis dalam detik (default 60).
.PARAMETER Once
  Hanya scrape sekali lalu tampilkan ringkasan di terminal (tanpa server).
.PARAMETER NoBrowser
  Jangan membuka browser otomatis.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\NteLive.ps1
#>
[CmdletBinding()]
param(
    [int]$Port = 8777,
    [int]$IntervalSec = 60,
    [switch]$Once,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$Dir = $PSScriptRoot
if (-not $Dir) { $Dir = (Get-Location).Path }
$StateFile = Join-Path $Dir 'state.json'
$HtmlFile  = Join-Path $Dir 'index.html'

# TLS 1.2 untuk situs lama di PS 5.1
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

Add-Type -AssemblyName System.Net.Http
$script:Http = New-Object System.Net.Http.HttpClient
$script:Http.Timeout = [TimeSpan]::FromSeconds(25)
$script:Http.DefaultRequestHeaders.UserAgent.ParseAdd(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')
$script:Http.DefaultRequestHeaders.Accept.ParseAdd('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')
$script:Http.DefaultRequestHeaders.AcceptLanguage.ParseAdd('en-US,en;q=0.9')

$script:UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
$script:Curl = Join-Path $env:SystemRoot 'System32\curl.exe'

function Get-Page([string]$Url) {
    # 1) coba HttpClient dulu
    try {
        $resp = $script:Http.GetAsync($Url).GetAwaiter().GetResult()
        if ($resp.IsSuccessStatusCode) {
            return $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        }
        $status = [int]$resp.StatusCode
    } catch {
        $status = 0
        $err = $_.Exception.Message
    }

    # 2) fallback curl.exe dengan config file (header browser; melewati proteksi 403 seperti Prydwen)
    if (Test-Path $script:Curl) {
        $tmp = ([IO.Path]::GetTempFileName()).Replace('\','/')
        $cfg = [IO.Path]::GetTempFileName()
        try {
            # ditulis sebagai config file agar aman dari arg-mangling PS 5.1
            $lines = @(
                'silent'
                'location'
                'compressed'
                'max-time = 25'
                ('user-agent = "' + $script:UA + '"')
                'header = "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"'
                'header = "Accept-Language: en-US,en;q=0.9"'
                'header = "sec-ch-ua: Chromium;v=131, Not_A Brand;v=24"'
                'header = "sec-ch-ua-mobile: ?0"'
                'header = "sec-ch-ua-platform: Windows"'
                'header = "Sec-Fetch-Dest: document"'
                'header = "Sec-Fetch-Mode: navigate"'
                'header = "Sec-Fetch-Site: none"'
                'header = "Sec-Fetch-User: ?1"'
                'header = "Upgrade-Insecure-Requests: 1"'
                ('url = "' + $Url + '"')
                ('output = "' + $tmp + '"')
            )
            Set-Content -Path $cfg -Value $lines -Encoding ASCII
            & $script:Curl -K $cfg 2>$null | Out-Null
            if ($LASTEXITCODE -eq 0 -and (Get-Item $tmp).Length -gt 0) {
                return [IO.File]::ReadAllText($tmp, [Text.Encoding]::UTF8)
            }
        } finally {
            Remove-Item $tmp, $cfg -Force -ErrorAction SilentlyContinue
        }
    }

    if ($status -and $status -ne 200) { throw "HTTP $status" }
    throw $(if ($err) { $err } else { 'fetch gagal' })
}

# Ambil teks child XML dengan aman (cast [string] langsung ke XmlElement bisa salah di PS 5.1)
function XmlText($node, [string]$child) {
    if ($null -eq $node) { return '' }
    $el = $node.SelectSingleNode($child)
    if ($el) { return $el.InnerText }
    return ''
}

function Convert-HtmlToText([string]$Html) {
    if ([string]::IsNullOrWhiteSpace($Html)) { return '' }
    $t = [regex]::Replace($Html, '(?is)<(script|style)[^>]*>.*?</\1>', ' ')
    $t = [regex]::Replace($t, '<[^>]+>', ' ')
    $t = [System.Net.WebUtility]::HtmlDecode($t)
    $t = [regex]::Replace($t, '\s+', ' ').Trim()
    return $t
}

function Truncate([string]$s, [int]$Max = 240) {
    if ([string]::IsNullOrWhiteSpace($s)) { return '' }
    if ($s.Length -le $Max) { return $s }
    return $s.Substring(0, $Max).TrimEnd() + '…'
}

# Parse tanggal format RSS/RFC822 -> ISO UTC
function Convert-RssDate([string]$s) {
    if ([string]::IsNullOrWhiteSpace($s)) { return $null }
    $m = [regex]::Match($s, '(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s*([+-]\d{4})?')
    if (-not $m.Success) { return $null }
    $months = @{ Jan=1;Feb=2;Mar=3;Apr=4;May=5;Jun=6;Jul=7;Aug=8;Sep=9;Oct=10;Nov=11;Dec=12 }
    $mo = $months[$m.Groups[2].Value]
    if (-not $mo) { return $null }
    $dt = New-Object DateTime([int]$m.Groups[3].Value, [int]$mo, [int]$m.Groups[1].Value,
                              [int]$m.Groups[4].Value, [int]$m.Groups[5].Value, [int]$m.Groups[6].Value)
    if ($m.Groups[7].Success -and $m.Groups[7].Value -ne '+0000') {
        $g = $m.Groups[7].Value
        $sign = if ($g[0] -eq '-') { -1 } else { 1 }
        $mins = ([int]$g.Substring(1,2)) * 60 + ([int]$g.Substring(3,2))
        $dt = $dt.Subtract([TimeSpan]::FromMinutes($sign * $mins))
    }
    return $dt.ToString('yyyy-MM-ddTHH:mm:ssZ')
}

# ==========================================================================
# SUMBER NEWS
# ==========================================================================

function Get-OfficialNews {
    $out = @()
    $base = 'https://nte.perfectworld.com/en/article/news/'
    foreach ($page in @('index.html', 'index1.html', 'index2.html')) {
        $html = Get-Page ($base + $page)
        $rx = [regex]'<a[^>]*href="(?<u>/en/article/news/[^"]+\.html)"[^>]*>(?<b><div class="listItem">[\s\S]*?)</a>'
        foreach ($m in $rx.Matches($html)) {
            $body = $m.Groups['b'].Value
            $title = [regex]::Match($body, '<h2 class="title">(?<t>[\s\S]*?)</h2>').Groups['t'].Value
            $date  = [regex]::Match($body, '<p class="date">(?<d>[\d-]+)</p>').Groups['d'].Value
            $cat   = [regex]::Match($body, '<p class="type">(?<c>[^<]*)</p>').Groups['c'].Value
            if ([string]::IsNullOrWhiteSpace($title)) { continue }
            $url = 'https://nte.perfectworld.com' + $m.Groups['u'].Value
            $out += [pscustomobject]@{
                id         = 'pw:' + $m.Groups['u'].Value
                title      = (Convert-HtmlToText $title)
                url        = $url
                date       = if ($date) { $date + 'T00:00:00Z' } else { $null }
                category   = (Convert-HtmlToText $cat)
                summary    = ''
                image      = ''
                source     = 'official'
                sourceName = 'Situs Resmi NTE'
                official   = $true
            }
        }
    }
    return $out
}

function Get-SteamNews([string]$AppId) {
    $xml = Get-Page "https://store.steampowered.com/feeds/news/app/$AppId/?cc=us&l=english"
    $doc = [xml]$xml
    $out = @()
    foreach ($item in $doc.rss.channel.item) {
        # gambar dari <enclosure url="...">
        $img = ''
        $enc = $item.SelectSingleNode('enclosure')
        if ($enc -and $enc.HasAttribute('url')) { $img = $enc.GetAttribute('url') }
        $out += [pscustomobject]@{
            id         = 'steam:' + (XmlText $item 'guid')
            title      = (XmlText $item 'title')
            url        = (XmlText $item 'link')
            date       = (Convert-RssDate (XmlText $item 'pubDate'))
            category   = 'Steam News'
            summary    = (Truncate (Convert-HtmlToText (XmlText $item 'description')))
            image      = $img
            source     = 'steam'
            sourceName = 'Steam News'
            official   = $true
        }
    }
    return $out
}

function Get-GachaFansNews([string]$Section) {
    $xml = Get-Page "https://gachafans.com/$Section/news/feed.xml"
    $doc = [xml]$xml
    $out = @()
    foreach ($item in $doc.rss.channel.item) {
        # gambar: og:image Next.js -> https://gachafans.com/en/<path>/opengraph-image
        $img = ''
        $lnk = (XmlText $item 'link')
        if ($lnk -match '^https://gachafans\.com/(?<rest>.+)$') {
            $img = 'https://gachafans.com/en/' + $Matches['rest'] + '/opengraph-image'
        }
        $out += [pscustomobject]@{
            id         = 'gcf:' + (XmlText $item 'guid')
            title      = (XmlText $item 'title')
            url        = $lnk
            date       = (Convert-RssDate (XmlText $item 'pubDate'))
            category   = (XmlText $item 'category')
            summary    = (Truncate (Convert-HtmlToText (XmlText $item 'description')))
            image      = $img
            source     = 'gachafans'
            sourceName = 'GachaFans'
            official   = $false
        }
    }
    return $out
}

# Feed Gematsu diambil sekali per siklus (dipakai 4 game dengan filter kata kunci berbeda)
$script:GematsuFeed = @{ at = 0; doc = $null }
function Get-GematsuFeed {
    if ($script:GematsuFeed.doc -and ((Get-Date) - $script:GematsuFeed.at).TotalSeconds -lt 300) {
        return $script:GematsuFeed.doc
    }
    $xml = Get-Page 'https://www.gematsu.com/feed'
    $script:GematsuFeed = @{ at = Get-Date; doc = ([xml]$xml) }
    return $script:GematsuFeed.doc
}

function Get-GematsuNews([string]$Pattern) {
    $doc = Get-GematsuFeed
    $out = @()
    foreach ($item in $doc.rss.channel.item) {
        $title = (XmlText $item 'title')
        $desc  = (XmlText $item 'description')
        if (($title + ' ' + $desc) -notmatch $Pattern) { continue }
        # gambar: <img src="..."> pertama di description
        $img = ''
        $im = [regex]::Match($desc, '<img[^>]+src="(?<u>[^"]+)"')
        if ($im.Success) { $img = $im.Groups['u'].Value }
        $out += [pscustomobject]@{
            id         = 'gmt:' + (XmlText $item 'guid')
            title      = $title
            url        = (XmlText $item 'link')
            date       = (Convert-RssDate (XmlText $item 'pubDate'))
            category   = 'Gematsu'
            summary    = (Truncate (Convert-HtmlToText $desc))
            image      = $img
            source     = 'gematsu'
            sourceName = 'Gematsu'
            official   = $false
        }
    }
    return $out
}

# HoYoLAB resmi (Genshin gids=2, ZZZ gids=8) — JSON API publik
function Get-HoYoLabNews([string]$Gids) {
    $json = Get-Page "https://bbs-api-os.hoyolab.com/community/post/wapi/getNewsList?gids=$Gids&page_size=20&page_num=1&type=1"
    $data = $json | ConvertFrom-Json
    if ($data.retcode -ne 0) { throw "HoYoLAB retcode=$($data.retcode)" }
    $out = @()
    foreach ($it in @($data.data.list)) {
        $p = $it.post
        if ($null -eq $p -or -not $p.post_id) { continue }
        $dt = $null
        $ts = 0L
        if ([long]::TryParse([string]$p.created_at, [ref]$ts) -and $ts -gt 0) {
            $dt = [DateTimeOffset]::FromUnixTimeSeconds($ts).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
        }
        $out += [pscustomobject]@{
            id         = 'holo:' + $p.post_id
            title      = [string]$p.subject
            url        = 'https://www.hoyolab.com/post/' + $p.post_id
            date       = $dt
            category   = 'Pengumuman Resmi'
            summary    = (Truncate (Convert-HtmlToText ([string]$p.content)))
            image      = ''   # API news HoYoLAB tidak menyertakan gambar
            source     = 'hoyolab'
            sourceName = 'HoYoLAB (resmi)'
            official   = $true
        }
    }
    return $out
}

# Situs resmi WuWa (Kuro CDN) — daftar artikel JSON statis
function Get-WuWaNews {
    $json = Get-Page 'https://hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/en/ArticleMenu.json'
    # PS 5.1: ConvertFrom-Json via pipeline mengemas array jadi 1 objek -> enumerasi manual
    $raw = ConvertFrom-Json -InputObject $json
    $arr = @()
    if ($raw -is [array]) { foreach ($x in $raw) { $arr += $x } } else { $arr = @($raw) }
    $items = @($arr |
        Where-Object { $_.articleId -and $_.articleTitle } |
        Sort-Object { try { [datetime]$_.createTime } catch { [datetime]::MinValue } } -Descending |
        Select-Object -First 30)
    $out = @()
    foreach ($a in $items) {
        $dt = $null
        try { $dt = ([datetime]$a.createTime).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') } catch {}
        # gambar: <img src="..."> pertama di articleContent (bila ada)
        $img = ''
        $im = [regex]::Match([string]$a.articleContent, '<img[^>]+src="(?<u>[^"]+)"')
        if ($im.Success) { $img = $im.Groups['u'].Value }
        $out += [pscustomobject]@{
            id         = 'kuro:' + $a.articleId
            title      = [string]$a.articleTitle
            url        = 'https://wutheringwaves.kurogames.com/en/main/news/detail/' + $a.articleId
            date       = $dt
            category   = 'Situs Resmi'
            summary    = (Truncate (Convert-HtmlToText ([string]$a.articleDesc)))
            image      = $img
            source     = 'kuro'
            sourceName = 'Situs Resmi WuWa'
            official   = $true
        }
    }
    return $out
}

# ==========================================================================
# SUMBER REDEEM CODE
# ==========================================================================

function Get-PrydwenCodes([string]$Slug) {
    $html = Get-Page "https://www.prydwen.gg/$Slug/codes"
    $out = @()

    # Kartu aktif / livestream
    $rx = [regex]'<article class="code-card" data-code="(?<c>[^"]*)"(?<attrs>[^>]*)>(?<b>[\s\S]*?)</article>'
    foreach ($m in $rx.Matches($html)) {
        $attrs = $m.Groups['attrs'].Value
        $body  = $m.Groups['b'].Value
        $state = [regex]::Match($attrs, 'data-state="(?<s>[^"]*)"').Groups['s'].Value
        $exp   = [regex]::Match($attrs, 'data-expires-at="(?<e>[^"]*)"').Groups['e'].Value
        $rew   = [regex]::Match($body, '<p class="code-rewards">(?<r>[\s\S]*?)</p>').Groups['r'].Value
        $st = switch -Regex ($state) {
            'active'   { 'active' }
            'expired'  { 'expired' }
            default    { 'unknown' }
        }
        $out += [pscustomobject]@{
            code    = $m.Groups['c'].Value
            status  = $st
            rewards = (Truncate (Convert-HtmlToText $rew) 300)
            expires = if ($exp) { $exp } else { $null }
        }
    }

    # Arsip kode kedaluwarsa
    $rx2 = [regex]'<tr data-archive-code="(?<c>[^"]+)">(?<b>[\s\S]*?)</tr>'
    foreach ($m in $rx2.Matches($html)) {
        $td = [regex]::Match($m.Groups['b'].Value, '<td>(?<r>[\s\S]*?)</td>').Groups['r'].Value
        $out += [pscustomobject]@{
            code    = $m.Groups['c'].Value
            status  = 'expired'
            rewards = (Truncate (Convert-HtmlToText $td) 300)
            expires = $null
        }
    }
    return $out
}

function Get-GachaPocketCodes([string]$Slug) {
    $html = Get-Page "https://gachapocket.com/$Slug"
    $out = @()
    $tables = [regex]::Matches($html, '(?is)<table[\s\S]*?</table>')
    $tblIndex = 0
    foreach ($tbl in $tables) {
        $t = $tbl.Value
        if ($t -notmatch 'gp-code-text') { continue }
        $status = if ($tblIndex -eq 0) { 'active' } else { 'expired' }
        $rows = [regex]::Matches($t, '(?is)<tr>(?<r>[\s\S]*?)</tr>')
        foreach ($row in $rows) {
            $body = $row.Groups['r'].Value
            $cm = [regex]::Match($body, '<code class="gp-code-text">(?<c>[^<]+)</code>')
            if (-not $cm.Success) { continue }
            $cells = [regex]::Matches($body, '(?is)<td[^>]*>(?<c>[\s\S]*?)</td>')
            $added = ''
            $rew = ''
            if ($cells.Count -ge 2) { $added = (Convert-HtmlToText $cells[1].Groups['c'].Value) }
            if ($cells.Count -ge 3) { $rew   = (Truncate (Convert-HtmlToText $cells[2].Groups['c'].Value) 300) }
            # baris legenda (mis. "Mora — See game") bukan kode
            if ($rew -match '^\s*see\s+game\s*$') { continue }
            $out += [pscustomobject]@{
                code    = $cm.Groups['c'].Value.Trim()
                status  = $status
                rewards = $rew
                expires = $null
                added   = $added
            }
        }
        $tblIndex++
    }
    return $out
}

function Get-GachaFansCodes([string]$Section) {
    $html = Get-Page "https://gachafans.com/$Section/codes"
    $out = @()
    $rx = [regex]'<article class="_2tSomG_card" data-status="(?<s>[^"]*)"[\s\S]*?id="code-(?<c>[^"]+)">(?<b>[\s\S]*?)</article>'
    foreach ($m in $rx.Matches($html)) {
        $st = switch -Regex ($m.Groups['s'].Value) {
            '^active'  { 'active' }
            'expired'  { 'expired' }
            default    { 'unknown' }
        }
        $exp = [regex]::Match($m.Groups['b'].Value, '<time[^>]*dateTime="(?<d>[^"]+)"').Groups['d'].Value
        $out += [pscustomobject]@{
            code    = $m.Groups['c'].Value
            status  = $st
            rewards = ''
            expires = if ($exp) { $exp } else { $null }
        }
    }
    return $out
}

# ==========================================================================
# STATE (persist + merge)
# ==========================================================================

function Load-State {
    if (Test-Path $StateFile) {
        try {
            $raw = Get-Content -Raw -Encoding UTF8 $StateFile
            $obj = $raw | ConvertFrom-Json
            return @{
                news   = @{}
                codes  = @{}
                loaded = $obj
            }
        } catch {
            Write-Warning "state.json rusak, memulai dari kosong: $_"
        }
    }
    return @{ news = @{}; codes = @{}; loaded = $null }
}

# Konversi objek JSON -> struktur merge (PSCustomObject -> hashtable)
function Convert-ToLookup($obj, [string]$keyField) {
    $h = @{}
    if ($null -eq $obj) { return $h }
    foreach ($it in @($obj)) {
        if ($null -eq $it) { continue }
        $k = $it.$keyField
        if ($k) { $h[[string]$k] = $it }
    }
    return $h
}

$script:FirstRun = $true

function Invoke-Refresh {
    param($Store)

    $now = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $srcStatus = @()
    $newItems  = @()

    # ---------- NEWS ----------
    # tiap job: game + id sumber + nama + fn (fn menerima arg bila ada)
    $newsJobs = @(
        @{ game='nte'; id='official'; name='Situs Resmi NTE'; arg=''; fn={ param($a) Get-OfficialNews } },
        @{ game='nte'; id='steam';    name='Steam News';      arg='4508340'; fn={ param($a) Get-SteamNews $a } },
        @{ game='nte'; id='gachafans';name='GachaFans';       arg='nte'; fn={ param($a) Get-GachaFansNews $a } },
        @{ game='gi';  id='gachafans';name='GachaFans';       arg='genshin'; fn={ param($a) Get-GachaFansNews $a } },
        @{ game='gi';  id='hoyolab';  name='HoYoLAB';         arg='2'; fn={ param($a) Get-HoYoLabNews $a } },
        @{ game='zzz'; id='steam';    name='Steam News';      arg='4162040'; fn={ param($a) Get-SteamNews $a } },
        @{ game='zzz'; id='gachafans';name='GachaFans';       arg='zzz'; fn={ param($a) Get-GachaFansNews $a } },
        @{ game='zzz'; id='hoyolab';  name='HoYoLAB';         arg='8'; fn={ param($a) Get-HoYoLabNews $a } },
        @{ game='wwa'; id='steam';    name='Steam News';      arg='3513350'; fn={ param($a) Get-SteamNews $a } },
        @{ game='wwa'; id='gachafans';name='GachaFans';       arg='wuwa'; fn={ param($a) Get-GachaFansNews $a } },
        @{ game='wwa'; id='kuro';     name='Situs Resmi WuWa'; arg=''; fn={ param($a) Get-WuWaNews } }
    )
    $gemGames = @(
        @{ game='nte'; pattern='Neverness|\bNTE\b' },
        @{ game='gi';  pattern='Genshin Impact' },
        @{ game='zzz'; pattern='Zenless Zone Zero|\bZZZ\b' },
        @{ game='wwa'; pattern='Wuthering Waves' }
    )
    foreach ($g in $gemGames) {
        $newsJobs += @{ game=$g.game; id='gematsu'; name='Gematsu'; arg=$g.pattern; fn={ param($a) Get-GematsuNews $a } }
    }
    foreach ($job in $newsJobs) {
        try {
            $items = & $job.fn $job.arg
            $ok = $true; $err = ''
        } catch {
            $items = @(); $ok = $false; $err = $_.Exception.Message
        }
        $cnt = 0; if ($items) { $cnt = @($items).Count }
        $srcStatus += [pscustomobject]@{ game=$job.game; id=$job.id; name=$job.name; ok=$ok; error=$err; count=$cnt }
        foreach ($it in $items) {
            if ($it.PSObject.Properties['game']) { $it.game = $job.game }
            else { $it | Add-Member -NotePropertyName game -NotePropertyValue $job.game }
            $key = "$($job.game)/$([string]$it.id)"
            if ($Store.news.ContainsKey($key)) {
                $old = $Store.news[$key]
                $Store.news[$key] = [pscustomobject]@{
                    id=$key; game=$job.game; title=$it.title; url=$it.url; date=$it.date
                    category=$it.category; summary=$it.summary; source=$it.source
                    sourceName=$it.sourceName; official=$it.official; image=$it.image
                    firstSeen=$old.firstSeen
                }
            } else {
                $Store.news[$key] = [pscustomobject]@{
                    id=$key; game=$job.game; title=$it.title; url=$it.url; date=$it.date
                    category=$it.category; summary=$it.summary; source=$it.source
                    sourceName=$it.sourceName; official=$it.official; image=$it.image
                    firstSeen=$now
                }
                if (-not $script:FirstRun) {
                    $newItems += "[NEWS baru] [$($it.sourceName)] $($it.title)"
                }
            }
        }
    }

    # ---------- CODES ----------
    $prydwenSlug = @{ nte='neverness-to-everness'; gi='genshin-impact'; zzz='zenless'; wwa='wuthering-waves' }
    $gpSlug      = @{ nte='neverness-to-everness-codes'; gi='genshin-impact-codes'; zzz='zenless-zone-zero-codes'; wwa='wuthering-waves-codes' }
    $codeJobs = @()
    foreach ($g in @('nte','gi','zzz','wwa')) {
        $codeJobs += @{ game=$g; id='prydwen';     name='Prydwen';     arg=$prydwenSlug[$g]; fn={ param($a) Get-PrydwenCodes $a } }
        $codeJobs += @{ game=$g; id='gachapocket'; name='GachaPocket'; arg=$gpSlug[$g];      fn={ param($a) Get-GachaPocketCodes $a } }
    }
    $gfSlug = @{ nte='nte'; gi='genshin'; zzz='zzz'; wwa='wuwa' }
    foreach ($g in @('nte','gi','zzz','wwa')) {
        $codeJobs += @{ game=$g; id='gachafans'; name='GachaFans'; arg=$gfSlug[$g]; fn={ param($a) Get-GachaFansCodes $a } }
    }
    foreach ($job in $codeJobs) {
        try {
            $items = & $job.fn $job.arg
            $ok = $true; $err = ''
        } catch {
            $items = @(); $ok = $false; $err = $_.Exception.Message
        }
        $cnt = 0; if ($items) { $cnt = @($items).Count }
        $srcStatus += [pscustomobject]@{ game=$job.game; id=$job.id; name=$job.name; ok=$ok; error=$err; count=$cnt }
        foreach ($it in $items) {
            if ($it.PSObject.Properties['game']) { $it.game = $job.game }
            else { $it | Add-Member -NotePropertyName game -NotePropertyValue $job.game }
            $key = "$($job.game)/" + ([string]$it.code).ToUpperInvariant()
            if ([string]::IsNullOrWhiteSpace([string]$it.code)) { continue }

            if ($Store.codes.ContainsKey($key)) {
                $old = $Store.codes[$key]
                $sources = @($old.sources)
                if ($sources -notcontains $job.id) { $sources += $job.id }

                # laporan per sumber: "prydwen:active" -> supaya terdeteksi sumber yang berselisih
                $reports = @()
                if ($old.PSObject.Properties['reports'] -and $old.reports) {
                    $reports = @($old.reports | Where-Object { $_ -notlike "${job.id}:*" })
                }
                $reports += "${job.id}:$($it.status)"

                # status: active menang atas yang lain, lalu unknown, lalu expired
                $rank = @{ active=0; unknown=1; expired=2 }
                $stOld = [string]$old.status; if (-not $rank.ContainsKey($stOld)) { $stOld='unknown' }
                $stNew = [string]$it.status;  if (-not $rank.ContainsKey($stNew)) { $stNew='unknown' }
                $st = if ($rank[$stNew] -lt $rank[$stOld]) { $stNew } else { $stOld }

                $rew = [string]$old.rewards
                if (-not [string]::IsNullOrWhiteSpace([string]$it.rewards) -and
                    ([string]$it.rewards).Length -gt $rew.Length) { $rew = [string]$it.rewards }

                # kedaluwarsa: ambil yang PALING AWAL (paling konservatif -> user klaim lebih dulu)
                $exp = [string]$old.expires
                if ($it.expires) {
                    $eNew = [string]$it.expires
                    if (-not $exp) { $exp = $eNew }
                    else {
                        try {
                            $dOld = [datetime]::Parse($exp, $null, [Globalization.DateTimeStyles]::RoundtripKind)
                            $dNew = [datetime]::Parse($eNew, $null, [Globalization.DateTimeStyles]::RoundtripKind)
                            if ($dNew -lt $dOld) { $exp = $eNew }
                        } catch {}
                    }
                }

                $Store.codes[$key] = [pscustomobject]@{
                    code=$old.code; game=$job.game; status=$st; rewards=$rew; expires=$exp
                    sources=$sources; reports=$reports
                    primary=$old.primary; primaryName=$old.primaryName
                    firstSeen=$old.firstSeen; lastSeen=$now
                }
            } else {
                $Store.codes[$key] = [pscustomobject]@{
                    code=[string]$it.code; game=$job.game; status=[string]$it.status
                    rewards=[string]$it.rewards; expires=$(if ($it.expires) { [string]$it.expires } else { '' })
                    sources=@($job.id); reports=@("${job.id}:$($it.status)")
                    primary=$job.id; primaryName=$job.name
                    firstSeen=$now; lastSeen=$now
                }
                if (-not $script:FirstRun) {
                    $newItems += "[CODE baru] $($it.code)  ($($job.name))"
                }
            }
        }
    }

    # ---------- pruning: kode yang tak dilaporkan sumber mana pun > 2 jam ----------
    try {
        $cutoff = (Get-Date).ToUniversalTime().AddHours(-2).ToString('yyyy-MM-ddTHH:mm:ssZ')
        $stale = @($Store.codes.Keys | Where-Object {
            $ls = [string]$Store.codes[$_].lastSeen
            $ls -and $ls -lt $cutoff
        })
        foreach ($k in $stale) { $Store.codes.Remove($k) }
        if ($stale.Count -gt 0) { Write-Host "  (memangkas $($stale.Count) kode yang sudah tak dilaporkan sumber)" -ForegroundColor DarkGray }
    } catch {}

    # ---------- susun output ----------
    $newsList = @($Store.news.Values | Sort-Object @{e={ if ($_.date) { $_.date } else { $_.firstSeen } }; Descending=$true} | Select-Object -First 300)

    # Validasi kode: auto-expired jika lewat waktu kedaluwarsa + skor keyakinan lintas sumber
    $nowDt = [datetime]::UtcNow
    $validated = foreach ($c in $Store.codes.Values) {
        $st = [string]$c.status
        $exp = [string]$c.expires

        # 1) kedaluwarsa berdasarkan waktu -> selalu menang
        if ($exp) {
            try {
                $d = [datetime]::Parse($exp, $null, [Globalization.DateTimeStyles]::RoundtripKind)
                if ($d.ToUniversalTime() -lt $nowDt) { $st = 'expired' }
            } catch {}
        }

        # 2) keyakinan dari jumlah sumber yang setuju
        $reports = @()
        if ($c.PSObject.Properties['reports'] -and $c.reports) { $reports = @($c.reports) }
        $nActive  = @($reports | Where-Object { $_ -like '*:active' }).Count
        $nExpired = @($reports | Where-Object { $_ -like '*:expired' }).Count

        $conf = if ($st -eq 'expired') { 'expired' }
                elseif ($nActive -ge 2) { 'verified' }        # disetujui >=2 sumber independen
                elseif ($nActive -eq 1 -and $nExpired -eq 0) { 'active' }
                elseif ($nActive -ge 1 -and $nExpired -ge 1) { 'conflict' }  # sumber berselisih
                elseif ($nActive -eq 1) { 'active' }
                elseif ($nExpired -ge 1) { 'expired' }
                else { 'unknown' }

        [pscustomobject]@{
            code=$c.code; game=$c.game; status=$st; confidence=$conf; rewards=[string]$c.rewards
            expires=$exp; sources=@($c.sources); reports=$reports
            primary=$c.primary; primaryName=$c.primaryName
            firstSeen=$c.firstSeen
        }
    }

    # urutkan: tervalidasi dulu, lalu aktif, lalu konflik, terakhir expired
    $order = @{ verified=0; active=1; conflict=2; unknown=3; expired=4 }
    $codeList = @($validated | Sort-Object @{e={ $order[[string]$_.confidence] }}, code)

    $stateObj = [pscustomobject]@{
        ver            = 2
        updatedAt      = $now
        nextRefreshAt  = (Get-Date).ToUniversalTime().AddSeconds($IntervalSec).ToString('yyyy-MM-ddTHH:mm:ssZ')
        sources        = @($srcStatus)
        news           = @($newsList)
        codes          = @($codeList)
    }

    $json = $stateObj | ConvertTo-Json -Depth 8 -Compress
    try { Set-Content -Path $StateFile -Value $json -Encoding UTF8 } catch { Write-Warning "Gagal menyimpan state: $_" }

    return @{ json = $json; newItems = $newItems; state = $stateObj }
}

# ==========================================================================
# SERVER HTTP (runspace terpisah supaya scraping tidak menghentikan request)
# ==========================================================================

$ServerScript = {
    param($sync)

    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $ascii = [System.Text.Encoding]::ASCII

    function Send-Response($stream, [int]$code, [string]$status, [string]$ctype, [byte[]]$body) {
        $head = "HTTP/1.1 $code $status`r`n" +
                "Content-Type: $ctype`r`n" +
                "Content-Length: $($body.Length)`r`n" +
                "Connection: close`r`n" +
                "Cache-Control: no-store`r`n`r`n"
        $hb = $ascii.GetBytes($head)
        $stream.Write($hb, 0, $hb.Length)
        if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
        $stream.Flush()
    }

    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $sync.Port)
    $listener.Start()
    $sync.ServerStarted = $true

    try {
        while ($sync.Running) {
            while ($listener.Pending()) {
                $client = $null
                try {
                    $client = $listener.AcceptTcpClient()
                    $client.ReceiveTimeout = 5000
                    $client.SendTimeout = 5000
                    $stream = $client.GetStream()

                    $buf = New-Object byte[] 16384
                    $len = $stream.Read($buf, 0, $buf.Length)
                    if ($len -le 0) { continue }
                    $req = $ascii.GetString($buf, 0, $len)
                    $requestLine = ($req -split "`r?`n")[0]
                    $parts = $requestLine -split '\s+'
                    $path = '/'
                    if ($parts.Length -ge 2) { $path = $parts[1] }
                    $path = ($path -split '\?')[0]

                    if ($path -eq '/api/state') {
                        $body = $utf8.GetBytes([string]$sync.StateJson)
                        Send-Response $stream 200 'OK' 'application/json; charset=utf-8' $body
                    }
                    elseif ($path -eq '/api/refresh') {
                        $sync.RefreshRequested = $true
                        $body = $utf8.GetBytes('{"ok":true}')
                        Send-Response $stream 200 'OK' 'application/json; charset=utf-8' $body
                    }
                    elseif ($path -eq '/favicon.ico') {
                        Send-Response $stream 404 'Not Found' 'text/plain' ([byte[]]@())
                    }
                    else {
                        try {
                            $html = [System.IO.File]::ReadAllText($sync.HtmlPath, [System.Text.Encoding]::UTF8)
                        } catch { $html = '<h1>index.html tidak ditemukan</h1>' }
                        $body = $utf8.GetBytes($html)
                        Send-Response $stream 200 'OK' 'text/html; charset=utf-8' $body
                    }
                } catch {
                    # abaikan error per-koneksi
                } finally {
                    if ($client) { try { $client.Close() } catch {} }
                }
            }
            Start-Sleep -Milliseconds 40
        }
    } finally {
        try { $listener.Stop() } catch {}
    }
}

# ==========================================================================
# MAIN
# ==========================================================================

function Write-Banner {
    Write-Host ''
    Write-Host '  ==============================================' -ForegroundColor DarkCyan
    Write-Host '   NTE LIVE DASHBOARD — Neverness to Everness' -ForegroundColor Cyan
    Write-Host '   News real-time + Redeem code tracker' -ForegroundColor Gray
    Write-Host '  ==============================================' -ForegroundColor DarkCyan
    Write-Host ''
}

Write-Banner

# muat state lama (hanya jika versi skema cocok — key lama tidak berprefix game)
$store = @{ news = @{}; codes = @{} }
if (Test-Path $StateFile) {
    try {
        $prev = (Get-Content -Raw -Encoding UTF8 $StateFile) | ConvertFrom-Json
        if ($prev.ver -eq 2) {
            foreach ($n in @($prev.news))   { if ($n.id)   { $store.news[[string]$n.id]   = $n } }
            foreach ($c in @($prev.codes))  { if ($c.code) { $store.codes["$($c.game)/$(([string]$c.code).ToUpperInvariant())"] = $c } }
            if (@($prev.news).Count -gt 0 -or @($prev.codes).Count -gt 0) {
                Write-Host "  Memuat cache lama: $(@($prev.news).Count) news, $(@($prev.codes).Count) code" -ForegroundColor DarkGray
            }
        } else {
            Write-Host '  Versi cache lama tidak cocok — memulai scrape segar' -ForegroundColor DarkGray
        }
    } catch { Write-Host '  (cache lama tidak bisa dibaca, mulai dari kosong)' -ForegroundColor DarkGray }
}

if ($Once) {
    $res = Invoke-Refresh $store
    $st = $res.state
    Write-Host "  News total : $($st.news.Count)" -ForegroundColor White
    Write-Host "  Code total : $($st.codes.Count)" -ForegroundColor White
    Write-Host ''
    Write-Host '  --- CODE AKTIF ---' -ForegroundColor Green
    foreach ($c in @($st.codes | Where-Object { $_.status -eq 'active' })) {
        Write-Host ("   [{0}] {1,-22} {2}" -f $c.game.ToUpper(), $c.code, $c.rewards) -ForegroundColor Yellow
    }
    Write-Host ''
    Write-Host '  --- NEWS TERBARU (15) ---' -ForegroundColor Green
    foreach ($n in @($st.news | Select-Object -First 15)) {
        Write-Host ("   [{0}] [{1}] {2}" -f $n.game.ToUpper(), $n.sourceName, $n.title) -ForegroundColor White
    }
    Write-Host ''
    Write-Host '  --- STATUS SUMBER ---' -ForegroundColor Green
    foreach ($s in $st.sources) {
        $mark = if ($s.ok) { 'OK ' } else { 'ERR' }
        $col = if ($s.ok) { 'Green' } else { 'Red' }
        Write-Host ("   [{0}] {1,-7} {2,-14} n={3,-4} {4}" -f $mark, $s.game, $s.name, $s.count, $s.error) -ForegroundColor $col
    }
    Write-Host ''
    exit 0
}

# pilih port yang bebas
$chosen = $null
for ($p = $Port; $p -lt $Port + 10; $p++) {
    $t = $null
    try {
        $t = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $t.Start(); $t.Stop()
        $chosen = $p; break
    } catch { }
}
if (-not $chosen) { throw "Tidak ada port bebas di rentang $Port-$($Port+9)" }
$Port = $chosen

$sync = [hashtable]::Synchronized(@{
    Port             = $Port
    Running          = $true
    ServerStarted    = $false
    StateJson        = '{}'
    RefreshRequested = $false
    HtmlPath         = $HtmlFile
})

$rs = [runspacefactory]::CreateRunspace()
$rs.Open()
$ps = [powershell]::Create()
$ps.Runspace = $rs
[void]$ps.AddScript($ServerScript).AddArgument($sync)
$handle = $ps.BeginInvoke()

# tunggu server siap
$sw = [Diagnostics.Stopwatch]::StartNew()
while (-not $sync.ServerStarted -and $sw.ElapsedMilliseconds -lt 5000) { Start-Sleep -Milliseconds 50 }

$url = "http://localhost:$Port/"
Write-Host "  Dashboard : $url" -ForegroundColor Cyan
Write-Host "  Interval  : setiap $IntervalSec detik (tekan Ctrl+C untuk berhenti)" -ForegroundColor DarkGray
Write-Host ''

if (-not $NoBrowser) {
    try { Start-Process $url } catch {}
}

try {
    $first = $true
    while ($true) {
        $t0 = Get-Date
        try {
            $res = Invoke-Refresh $store
            $sync.StateJson = $res.json
            $script:FirstRun = $false

            $st = $res.state
            $okCount = @($st.sources | Where-Object ok).Count
            Write-Host ("  [{0}] scrape selesai: {1} news, {2} code, sumber OK {3}/{4}" -f `
                (Get-Date -Format 'HH:mm:ss'), $st.news.Count, $st.codes.Count, $okCount, @($st.sources).Count) -ForegroundColor DarkGray

            foreach ($line in $res.newItems) {
                Write-Host ("  >>> " + $line) -ForegroundColor Yellow
            }

            # tampilkan sumber yang gagal
            foreach ($s in $st.sources) {
                if (-not $s.ok) {
                    Write-Host ("  !!! $($s.name) gagal: $($s.error)") -ForegroundColor Red
                }
            }
        } catch {
            Write-Host "  !!! refresh gagal: $($_.Exception.Message)" -ForegroundColor Red
        }

        if ($first) {
            $first = $false
            $active = @($store.codes.Values | Where-Object { $_.status -eq 'active' })
            Write-Host ''
            Write-Host "  Kode aktif saat ini ($($active.Count)):" -ForegroundColor Green
            foreach ($c in $active) {
                $exp = if ($c.expires) { "  (s/d $($c.expires))" } else { '' }
                Write-Host ("    - {0,-22} {1}{2}" -f $c.code, $c.rewards, $exp) -ForegroundColor Yellow
            }
            Write-Host ''
        }

        # tunggu interval / permintaan refresh manual
        $deadline = $t0.AddSeconds($IntervalSec)
        while ((Get-Date) -lt $deadline) {
            if ($sync.RefreshRequested) {
                $sync.RefreshRequested = $false
                break
            }
            Start-Sleep -Milliseconds 400
        }
    }
} finally {
    $sync.Running = $false
    try { $ps.Stop() } catch {}
    try { $ps.Dispose() } catch {}
    try { $rs.Close() } catch {}
}
