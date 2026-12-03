param(
    [int]$Port = 8080
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$DashboardDir = Join-Path $RootDir "dashboard"

# ---------------- Geofencing Math & NMEA Helpers ----------------
function Get-HaversineMeters {
    param([double]$Lat1, [double]$Lng1, [double]$Lat2, [double]$Lng2)
    $R = 6371000.0
    $toRad = [Math]::PI / 180.0
    $dLat = ($Lat2 - $Lat1) * $toRad
    $dLng = ($Lng2 - $Lng1) * $toRad
    $a = [Math]::Pow([Math]::Sin($dLat / 2.0), 2) +
         [Math]::Cos($Lat1 * $toRad) * [Math]::Cos($Lat2 * $toRad) *
         [Math]::Pow([Math]::Sin($dLng / 2.0), 2)
    $clamped = [Math]::Min(1.0, [Math]::Max(0.0, $a))
    return 2.0 * $R * [Math]::Atan2([Math]::Sqrt($clamped), [Math]::Sqrt(1.0 - $clamped))
}

function Test-PointInPolygon {
    param([double]$Lat, [double]$Lng, [array]$Vertices)
    if (-not $Vertices -or $Vertices.Count -lt 3) { return $false }
    $inside = $false
    $j = $Vertices.Count - 1
    for ($i = 0; $i -lt $Vertices.Count; $i++) {
        $yi = [double]$Vertices[$i].lat
        $xi = [double]$Vertices[$i].lng
        $yj = [double]$Vertices[$j].lat
        $xj = [double]$Vertices[$j].lng
        $crosses = (($yi -gt $Lat) -ne ($yj -gt $Lat))
        if ($crosses) {
            $intersectX = ($xj - $xi) * ($Lat - $yi) / (($yj - $yi) + 1e-15) + $xi
            if ($Lng -lt $intersectX) {
                $inside = -not $inside
            }
        }
        $j = $i
    }
    return $inside
}

function ConvertTo-NmeaCoord {
    param([double]$DecimalDeg, [bool]$IsLat)
    $absVal = [Math]::Abs($DecimalDeg)
    $deg = [Math]::Floor($absVal)
    $min = ($absVal - $deg) * 60.0
    if ($IsLat) {
        return ("{0:00}{1:00.0000}" -f [int]$deg, $min)
    } else {
        return ("{0:000}{1:00.0000}" -f [int]$deg, $min)
    }
}

function New-NmeaRmcSentence {
    param([double]$Lat, [double]$Lng, [double]$SpeedKmh, [double]$CourseDeg)
    $utc = (Get-Date).ToUniversalTime()
    $timeStr = $utc.ToString("HHmmss.00")
    $dateStr = $utc.ToString("ddMMyy")
    $latField = ConvertTo-NmeaCoord -DecimalDeg $Lat -IsLat $true
    $ns = if ($Lat -ge 0) { "N" } else { "S" }
    $lngField = ConvertTo-NmeaCoord -DecimalDeg $Lng -IsLat $false
    $ew = if ($Lng -ge 0) { "E" } else { "W" }
    $knots = [Math]::Round($SpeedKmh / 1.852, 2)
    $body = "GPRMC,$timeStr,A,$latField,$ns,$lngField,$ew,$knots,$([Math]::Round($CourseDeg,1)),$dateStr,,,A"
    [byte]$xorSum = 0
    foreach ($ch in $body.ToCharArray()) {
        $xorSum = $xorSum -bxor ([byte][char]$ch)
    }
    return ("`${0}*{1:X2}" -f $body, $xorSum)
}

function New-NmeaGgaSentence {
    param([double]$Lat, [double]$Lng, [int]$Satellites)
    $utc = (Get-Date).ToUniversalTime().ToString("HHmmss.00")
    $latField = ConvertTo-NmeaCoord -DecimalDeg $Lat -IsLat $true
    $ns = if ($Lat -ge 0) { "N" } else { "S" }
    $lngField = ConvertTo-NmeaCoord -DecimalDeg $Lng -IsLat $false
    $ew = if ($Lng -ge 0) { "E" } else { "W" }
    $satStr = "{0:00}" -f $Satellites
    $body = "GPGGA,$utc,$latField,$ns,$lngField,$ew,1,$satStr,0.9,39.0,M,-56.1,M,,"
    [byte]$xorSum = 0
    foreach ($ch in $body.ToCharArray()) {
        $xorSum = $xorSum -bxor ([byte][char]$ch)
    }
    return ("`${0}*{1:X2}" -f $body, $xorSum)
}

function Normalize-PhoneNumber {
    param([string]$Phone)
    if (-not $Phone) { return "" }
    $clean = ($Phone -replace '[\s\-\(\)]', '')
    if ($clean -match '^0([6-9]\d{9})$') {
        return "+91$($Matches[1])"
    }
    if ($clean -match '^91([6-9]\d{9})$') {
        return "+91$($Matches[1])"
    }
    if ($clean -match '^([6-9]\d{9})$') {
        return "+91$($Matches[1])"
    }
    if ($clean -match '^\d{10,15}$') {
        return "+$clean"
    }
    return $clean
}

function Get-LanIpAddress {
    try {
        $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.InterfaceAlias -notmatch "Loopback|vEthernet" } |
            Select-Object -First 1 -ExpandProperty IPAddress
        if ($ip) { return $ip }
    } catch {}
    return "localhost"
}

# ---------------- Vadodara Simulator State ----------------
$script:Devices = [System.Collections.ArrayList]@(
    [ordered]@{
        phoneNumber    = "+919825011223"
        deviceId       = "VDR-PHONE-01"
        ownerLabel     = "Primary Phone (Sayajigunj)"
        trackingSource = "SIMULATED"
        accuracyMeters = 5.0
        lastUpdated    = (Get-Date).ToString("HH:mm:ss")
        lat            = 22.307159
        lng            = 73.181219
        speedKmh       = 22.0
        courseDeg      = 45.0
        satellites     = 10
    },
    [ordered]@{
        phoneNumber    = "+919879144556"
        deviceId       = "VDR-BIKE-02"
        ownerLabel     = "Rider Tracker (Alkapuri)"
        trackingSource = "SIMULATED"
        accuracyMeters = 5.0
        lastUpdated    = (Get-Date).ToString("HH:mm:ss")
        lat            = 22.309900
        lng            = 73.168800
        speedKmh       = 34.5
        courseDeg      = 110.0
        satellites     = 9
    },
    [ordered]@{
        phoneNumber    = "+919909977889"
        deviceId       = "VDR-CAR-03"
        ownerLabel     = "Family Car (Fatehgunj)"
        trackingSource = "SIMULATED"
        accuracyMeters = 5.0
        lastUpdated    = (Get-Date).ToString("HH:mm:ss")
        lat            = 22.318500
        lng            = 73.189200
        speedKmh       = 28.0
        courseDeg      = 215.0
        satellites     = 11
    }
)

$script:EmergencyContacts = [System.Collections.ArrayList]@(
    [ordered]@{ name = "Mom (Primary)"; phone = "+919876543210" },
    [ordered]@{ name = "Dad"; phone = "+919825099887" },
    [ordered]@{ name = "Vadodara Emergency 108"; phone = "+919909911223" }
)

$script:State = [ordered]@{
    city             = "Vadodara, Gujarat"
    lanHost          = (Get-LanIpAddress)
    port             = $Port
    activePhone      = "+919825011223"
    deviceId         = "VDR-PHONE-01"
    trackingSource   = "SIMULATED"
    accuracyMeters   = 5.0
    alertPhone       = "+919876543210"
    lat              = 22.307159
    lng              = 73.181219
    speedKmh         = 22.0
    courseDeg        = 45.0
    satellites       = 10
    csq              = 25
    rssiDbm          = -63
    fenceMode        = "circle"
    circleFence      = [ordered]@{
        lat              = 22.307159
        lng              = 73.181219
        radiusMeters     = 1200.0
        hysteresisMeters = 25.0
    }
    polygonFence     = @(
        @{ lat = 22.3165; lng = 73.1710 },
        @{ lat = 22.3165; lng = 73.1920 },
        @{ lat = 22.2980; lng = 73.1920 },
        @{ lat = 22.2980; lng = 73.1710 }
    )
    fenceState       = "INSIDE"
    distanceMeters   = 0.0
    cooldownSeconds  = 4
    lastAlertUtc     = [DateTime]::MinValue
    smsMsgCounter    = 40
    accidentConfig   = [ordered]@{
        minDropHeightMeters = 1.2
        minImpactG          = 2.8
    }
    lastAccident     = $null
    alerts           = [System.Collections.ArrayList]::new()
    atLogs           = [System.Collections.ArrayList]::new()
    trail            = [System.Collections.ArrayList]::new()
}

function Add-AtLog {
    param([string]$Direction, [string]$Text)
    $entry = [ordered]@{
        ts        = (Get-Date).ToString("HH:mm:ss.fff")
        direction = $Direction
        line      = $Text
    }
    [void]$script:State.atLogs.Insert(0, $entry)
    while ($script:State.atLogs.Count -gt 80) {
        $script:State.atLogs.RemoveAt($script:State.atLogs.Count - 1)
    }
}

Add-AtLog "SYS" "Vadodara Geofence & Fall-SOS Engine initialized (22.307159, 73.181219)"
Add-AtLog "TX" "AT+CMGF=1"
Add-AtLog "RX" "OK"
Add-AtLog "TX" "AT+CSQ"
Add-AtLog "RX" "+CSQ: 25,0 (RSSI -63 dBm)"

function Find-DeviceByPhone {
    param([string]$NormalizedPhone)
    foreach ($d in $script:Devices) {
        if ($d.phoneNumber -eq $NormalizedPhone) {
            return $d
        }
    }
    return $null
}

function Sync-ActiveDeviceRecord {
    $d = Find-DeviceByPhone -NormalizedPhone $script:State.activePhone
    if ($null -ne $d) {
        $d.lat = $script:State.lat
        $d.lng = $script:State.lng
        $d.speedKmh = $script:State.speedKmh
        $d.courseDeg = $script:State.courseDeg
        $d.trackingSource = $script:State.trackingSource
        $d.accuracyMeters = $script:State.accuracyMeters
        $d.lastUpdated = (Get-Date).ToString("HH:mm:ss")
    }
}

function Dispatch-SmsAlert {
    param(
        [string]$EventType,
        [string]$Recipient,
        [string]$RecipientName,
        [string]$Body
    )
    $script:State.smsMsgCounter++
    $msgId = $script:State.smsMsgCounter

    Add-AtLog "TX" "AT+CMGS=`"$Recipient`""
    Add-AtLog "RX" ">"
    Add-AtLog "TX" ($Body -replace "`n", " | ")
    Add-AtLog "RX" "+CMGS: $msgId OK"

    $alertRecord = [ordered]@{
        id             = $msgId
        timestamp      = (Get-Date).ToString("HH:mm:ss")
        eventType      = $EventType
        recipient      = $Recipient
        recipientName  = $RecipientName
        phoneTracked   = $script:State.activePhone
        lat            = [Math]::Round($script:State.lat, 6)
        lng            = [Math]::Round($script:State.lng, 6)
        distanceMeters = $script:State.distanceMeters
        radiusMeters   = $script:State.circleFence.radiusMeters
        body           = $Body
        latencyMs      = 320
    }
    [void]$script:State.alerts.Insert(0, $alertRecord)
    while ($script:State.alerts.Count -gt 40) {
        $script:State.alerts.RemoveAt($script:State.alerts.Count - 1)
    }
}

function Update-GeofenceEvaluation {
    $dist = Get-HaversineMeters -Lat1 $script:State.lat -Lng1 $script:State.lng `
        -Lat2 $script:State.circleFence.lat -Lng2 $script:State.circleFence.lng
    $script:State.distanceMeters = [Math]::Round($dist, 2)

    $prev = $script:State.fenceState
    $next = $prev

    if ($script:State.fenceMode -eq "polygon") {
        $inside = Test-PointInPolygon -Lat $script:State.lat -Lng $script:State.lng -Vertices $script:State.polygonFence
        $next = if ($inside) { "INSIDE" } else { "OUTSIDE" }
    } else {
        $r = [double]$script:State.circleFence.radiusMeters
        $h = [double]$script:State.circleFence.hysteresisMeters
        if ($dist -le ($r - $h)) {
            $next = "INSIDE"
        } elseif ($dist -gt ($r + $h)) {
            $next = "OUTSIDE"
        } elseif ($prev -ne "INSIDE" -and $prev -ne "OUTSIDE") {
            $next = "BUFFER_ZONE"
        }
    }

    $crossed = (($prev -eq "INSIDE" -and $next -eq "OUTSIDE") -or ($prev -eq "OUTSIDE" -and $next -eq "INSIDE"))
    $nowUtc = (Get-Date).ToUniversalTime()
    $elapsed = ($nowUtc - $script:State.lastAlertUtc).TotalSeconds

    if ($crossed -and $elapsed -ge $script:State.cooldownSeconds) {
        $eventType = if ($next -eq "OUTSIDE") { "PERIMETER_EXIT" } else { "PERIMETER_ENTER" }
        $script:State.lastAlertUtc = $nowUtc

        $smsBody = "[GEOFENCE $eventType]`nPhone: $($script:State.activePhone) ($($script:State.deviceId))`nPos: $([Math]::Round($script:State.lat,6)), $([Math]::Round($script:State.lng,6))`nDist: $($script:State.distanceMeters)m / $($script:State.circleFence.radiusMeters)m`nMap: https://maps.google.com/?q=$([Math]::Round($script:State.lat,6)),$([Math]::Round($script:State.lng,6))"
        Dispatch-SmsAlert -EventType $eventType -Recipient $script:State.alertPhone -RecipientName "Primary Monitor" -Body $smsBody
    }

    $script:State.fenceState = $next
    Sync-ActiveDeviceRecord
}

function Invoke-AccidentSos {
    param([double]$DropHeightMeters, [double]$ImpactG)
    $fallMs = [Math]::Round([Math]::Sqrt((2.0 * [Math]::Max(0.1, $DropHeightMeters)) / 9.80665) * 1000.0)
    $triggered = ($DropHeightMeters -ge $script:State.accidentConfig.minDropHeightMeters) -and
                 ($ImpactG -ge $script:State.accidentConfig.minImpactG)

    $script:State.lastAccident = [ordered]@{
        triggered        = $triggered
        timestamp        = (Get-Date).ToString("HH:mm:ss")
        dropHeightMeters = [Math]::Round($DropHeightMeters, 2)
        freeFallMs       = $fallMs
        peakImpactG      = [Math]::Round($ImpactG, 2)
        lastLat          = [Math]::Round($script:State.lat, 6)
        lastLng          = [Math]::Round($script:State.lng, 6)
        contactsNotified = if ($triggered) { $script:EmergencyContacts.Count } else { 0 }
    }

    if ($triggered) {
        Add-AtLog "SYS" "ACCIDENT/FALL DETECTED! Drop=${DropHeightMeters}m (${fallMs}ms free-fall) Impact=${ImpactG}G"
        foreach ($c in $script:EmergencyContacts) {
            $sosBody = "[SOS ACCIDENT ALERT]`nPhone: $($script:State.activePhone) ($($script:State.deviceId))`nFall Height: $([Math]::Round($DropHeightMeters,2))m | Impact: $([Math]::Round($ImpactG,1))G`nLast Location: $([Math]::Round($script:State.lat,6)), $([Math]::Round($script:State.lng,6))`nMap: https://maps.google.com/?q=$([Math]::Round($script:State.lat,6)),$([Math]::Round($script:State.lng,6))"
            Dispatch-SmsAlert -EventType "ACCIDENT_SOS" -Recipient $c.phone -RecipientName $c.name -Body $sosBody
        }
    } else {
        Add-AtLog "SYS" "Minor bump ignored (${DropHeightMeters}m / ${ImpactG}G below SOS threshold)"
    }
}

function Get-TelemetryPayload {
    $rmc = New-NmeaRmcSentence -Lat $script:State.lat -Lng $script:State.lng -SpeedKmh $script:State.speedKmh -CourseDeg $script:State.courseDeg
    $gga = New-NmeaGgaSentence -Lat $script:State.lat -Lng $script:State.lng -Satellites $script:State.satellites
    return [ordered]@{
        city              = $script:State.city
        lanHost           = $script:State.lanHost
        port              = $script:State.port
        activePhone       = $script:State.activePhone
        deviceId          = $script:State.deviceId
        trackingSource    = $script:State.trackingSource
        accuracyMeters    = $script:State.accuracyMeters
        alertPhone        = $script:State.alertPhone
        fixValid          = $true
        lat               = [Math]::Round($script:State.lat, 6)
        lng               = [Math]::Round($script:State.lng, 6)
        speedKmh          = [Math]::Round($script:State.speedKmh, 1)
        courseDeg         = [Math]::Round($script:State.courseDeg, 1)
        satellites        = $script:State.satellites
        csq               = $script:State.csq
        rssiDbm           = $script:State.rssiDbm
        fenceMode         = $script:State.fenceMode
        fenceState        = $script:State.fenceState
        distanceMeters    = $script:State.distanceMeters
        circleFence       = $script:State.circleFence
        polygonFence      = $script:State.polygonFence
        accidentConfig    = $script:State.accidentConfig
        lastAccident      = $script:State.lastAccident
        devices           = $script:Devices
        emergencyContacts = $script:EmergencyContacts
        nmeaRmc           = $rmc
        nmeaGga           = $gga
        smsSentCount      = $script:State.alerts.Count
        alerts            = $script:State.alerts
        atLogs            = $script:State.atLogs
        trail             = $script:State.trail
    }
}

[void]$script:State.trail.Add(@{ lat = $script:State.lat; lng = $script:State.lng })
Update-GeofenceEvaluation

# ---------------- HTTP Server Loop ----------------
$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)
try {
    # Optional wildcard binding for LAN mobile phone testing if permitted
    $listener.Prefixes.Add("http://+:$Port/")
    $listener.Start()
} catch {
    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add($prefix)
    $listener.Start()
}

Write-Host "Vadodara Smart GPS Geofencing & Accident SOS Simulator listening at $prefix"

$mimeMap = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".svg"  = "image/svg+xml"
    ".png"  = "image/png"
}

function Send-JsonResponse {
    param($Response, [int]$StatusCode, $Obj)
    $json = $Obj | ConvertTo-Json -Depth 7
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.Headers.Add("Access-Control-Allow-Origin", "*")
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
}

function Read-JsonBody {
    param($Request)
    $reader = New-Object System.IO.StreamReader($Request.InputStream, $Request.ContentEncoding)
    return ($reader.ReadToEnd() | ConvertFrom-Json)
}

try {
    while ($listener.IsListening) {
        $ctx = $listener.GetContext()
        $req = $ctx.Request
        $res = $ctx.Response
        $path = $req.Url.AbsolutePath

        if ($req.HttpMethod -eq "OPTIONS") {
            $res.Headers.Add("Access-Control-Allow-Origin", "*")
            $res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            $res.Headers.Add("Access-Control-Allow-Headers", "Content-Type")
            $res.StatusCode = 204
            $res.Close()
            continue
        }

        if ($path -eq "/api/telemetry" -and $req.HttpMethod -eq "GET") {
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/resolve-maps" -and $req.HttpMethod -eq "GET") {
            $rawUrl = $req.QueryString["url"]
            if (-not $rawUrl) {
                Send-JsonResponse -Response $res -StatusCode 400 -Obj @{ error = "Missing url parameter" }
                continue
            }
            $uri = $null
            if (-not [Uri]::TryCreate($rawUrl, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne "https") {
                Send-JsonResponse -Response $res -StatusCode 400 -Obj @{ error = "Valid https Google Maps URL required" }
                continue
            }
            $allowed = @("maps.app.goo.gl", "goo.gl", "www.google.com", "google.com", "maps.google.com")
            if ($allowed -notcontains $uri.Host.ToLowerInvariant()) {
                Send-JsonResponse -Response $res -StatusCode 400 -Obj @{ error = "Only official Google Maps URLs are allowed" }
                continue
            }
            try {
                $cur = $uri.AbsoluteUri
                $foundLat = $null
                $foundLng = $null
                for ($hop = 0; $hop -lt 5; $hop++) {
                    if ($cur -match '!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)' -or
                        $cur -match '[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)' -or
                        $cur -match '@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)') {
                        $foundLat = [double]$Matches[1]
                        $foundLng = [double]$Matches[2]
                        break
                    }
                    $webReq = [System.Net.HttpWebRequest]::Create($cur)
                    $webReq.AllowAutoRedirect = $false
                    $webReq.Timeout = 6000
                    $webRes = $webReq.GetResponse()
                    $loc = $webRes.Headers["Location"]
                    $webRes.Close()
                    if ($loc) {
                        $nextUri = New-Object System.Uri($uri, $loc)
                        if ($allowed -notcontains $nextUri.Host.ToLowerInvariant()) { break }
                        $cur = $nextUri.AbsoluteUri
                        $uri = $nextUri
                    } else {
                        break
                    }
                }
                if ($null -ne $foundLat -and $null -ne $foundLng) {
                    Send-JsonResponse -Response $res -StatusCode 200 -Obj @{ lat = $foundLat; lng = $foundLng; resolvedUrl = $cur }
                } else {
                    Send-JsonResponse -Response $res -StatusCode 422 -Obj @{ error = "No coordinates found in Google Maps URL"; resolvedUrl = $cur }
                }
            } catch {
                Send-JsonResponse -Response $res -StatusCode 502 -Obj @{ error = "Failed to resolve short Maps URL" }
            }
            continue
        }

        if ($path -eq "/api/track-phone" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            $phone = Normalize-PhoneNumber -Phone ([string]$body.phoneNumber)
            if (-not $phone -or $phone.Length -lt 10) {
                Send-JsonResponse -Response $res -StatusCode 400 -Obj @{ error = "Valid phone number required (e.g. +919825011223)" }
                continue
            }

            $found = Find-DeviceByPhone -NormalizedPhone $phone
            $hasCoords = ($null -ne $body.lat -and $null -ne $body.lng)
            $src = if ($body.trackingSource) { [string]$body.trackingSource } elseif ($hasCoords) { "LIVE_DEVICE_GPS" } else { $null }

            if (-not $found) {
                $newLat = if ($hasCoords) { [double]$body.lat } else { $script:State.circleFence.lat }
                $newLng = if ($hasCoords) { [double]$body.lng } else { $script:State.circleFence.lng }
                $found = [ordered]@{
                    phoneNumber    = $phone
                    deviceId       = "VDR-PHONE-$(($script:Devices.Count + 1).ToString('00'))"
                    ownerLabel     = if ($body.ownerLabel) { [string]$body.ownerLabel } else { "Phone ($phone)" }
                    trackingSource = if ($src) { $src } else { "SIMULATED" }
                    accuracyMeters = if ($null -ne $body.accuracyMeters) { [double]$body.accuracyMeters } else { 8.0 }
                    lastUpdated    = (Get-Date).ToString("HH:mm:ss")
                    lat            = $newLat
                    lng            = $newLng
                    speedKmh       = if ($null -ne $body.speedKmh) { [double]$body.speedKmh } else { 15.0 }
                    courseDeg      = 0.0
                    satellites     = 10
                }
                [void]$script:Devices.Add($found)
                Add-AtLog "SYS" "Registered tracker phone $phone ($($found.trackingSource))"
            } elseif ($hasCoords) {
                # Fix: always update existing phone coordinates when live GPS coordinates arrive
                $found.lat = [double]$body.lat
                $found.lng = [double]$body.lng
                if ($src) { $found.trackingSource = $src }
                if ($null -ne $body.accuracyMeters) { $found.accuracyMeters = [double]$body.accuracyMeters }
                if ($null -ne $body.speedKmh) { $found.speedKmh = [double]$body.speedKmh }
                $found.lastUpdated = (Get-Date).ToString("HH:mm:ss")
            }

            $switchingPhone = ($script:State.activePhone -ne $found.phoneNumber)
            $script:State.activePhone = $found.phoneNumber
            $script:State.deviceId = $found.deviceId
            $script:State.trackingSource = $found.trackingSource
            $script:State.accuracyMeters = $found.accuracyMeters
            $script:State.lat = [double]$found.lat
            $script:State.lng = [double]$found.lng
            $script:State.speedKmh = [double]$found.speedKmh
            $script:State.courseDeg = [double]$found.courseDeg

            if ($switchingPhone -or -not $hasCoords) {
                $script:State.trail.Clear()
            }
            [void]$script:State.trail.Add(@{ lat = $script:State.lat; lng = $script:State.lng })
            while ($script:State.trail.Count -gt 120) { $script:State.trail.RemoveAt(0) }

            Add-AtLog "SYS" "Tracking $phone [$($found.trackingSource)] @ $([Math]::Round($found.lat,6)), $([Math]::Round($found.lng,6))"
            Update-GeofenceEvaluation
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/beacon" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            $phone = Normalize-PhoneNumber -Phone ([string]$body.phoneNumber)
            if (-not $phone) {
                Send-JsonResponse -Response $res -StatusCode 400 -Obj @{ error = "phoneNumber required" }
                continue
            }
            $found = Find-DeviceByPhone -NormalizedPhone $phone
            $lat = [double]$body.lat
            $lng = [double]$body.lng
            $speed = if ($null -ne $body.speedKmh) { [double]$body.speedKmh } else { 0.0 }
            $acc = if ($null -ne $body.accuracyMeters) { [double]$body.accuracyMeters } else { 10.0 }

            if (-not $found) {
                $found = [ordered]@{
                    phoneNumber    = $phone
                    deviceId       = "VDR-LIVE-$(($script:Devices.Count + 1).ToString('00'))"
                    ownerLabel     = "Live Mobile Beacon ($phone)"
                    trackingSource = "MOBILE_BEACON"
                    accuracyMeters = $acc
                    lastUpdated    = (Get-Date).ToString("HH:mm:ss")
                    lat            = $lat
                    lng            = $lng
                    speedKmh       = $speed
                    courseDeg      = 0.0
                    satellites     = 11
                }
                [void]$script:Devices.Add($found)
            } else {
                $found.lat = $lat
                $found.lng = $lng
                $found.speedKmh = $speed
                $found.trackingSource = "MOBILE_BEACON"
                $found.accuracyMeters = $acc
                $found.lastUpdated = (Get-Date).ToString("HH:mm:ss")
            }

            $script:State.activePhone = $found.phoneNumber
            $script:State.deviceId = $found.deviceId
            $script:State.trackingSource = "MOBILE_BEACON"
            $script:State.accuracyMeters = $acc
            $script:State.lat = $lat
            $script:State.lng = $lng
            $script:State.speedKmh = $speed
            [void]$script:State.trail.Add(@{ lat = $lat; lng = $lng })
            while ($script:State.trail.Count -gt 120) { $script:State.trail.RemoveAt(0) }
            Update-GeofenceEvaluation

            if ($body.fallDetected -eq $true) {
                $dh = if ($null -ne $body.dropHeightMeters) { [double]$body.dropHeightMeters } else { 2.0 }
                $ig = if ($null -ne $body.impactG) { [double]$body.impactG } else { 3.6 }
                Invoke-AccidentSos -DropHeightMeters $dh -ImpactG $ig
            }

            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/simulate/move" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            if ($null -ne $body.lat -and $null -ne $body.lng) {
                $script:State.lat = [double]$body.lat
                $script:State.lng = [double]$body.lng
                $script:State.trackingSource = if ($body.trackingSource) { [string]$body.trackingSource } else { "SIMULATED" }
                if ($null -ne $body.accuracyMeters) { $script:State.accuracyMeters = [double]$body.accuracyMeters }
                if ($null -ne $body.speedKmh) { $script:State.speedKmh = [double]$body.speedKmh }
                if ($null -ne $body.courseDeg) { $script:State.courseDeg = [double]$body.courseDeg }
                [void]$script:State.trail.Add(@{ lat = $script:State.lat; lng = $script:State.lng })
                while ($script:State.trail.Count -gt 120) { $script:State.trail.RemoveAt(0) }
                Update-GeofenceEvaluation
            }
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/simulate/accident" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            $dropH = if ($null -ne $body.dropHeightMeters) { [double]$body.dropHeightMeters } else { 2.4 }
            $impactG = if ($null -ne $body.impactG) { [double]$body.impactG } else { 4.2 }
            Invoke-AccidentSos -DropHeightMeters $dropH -ImpactG $impactG
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/send-emergency-msg" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            $customNote = if ($body.message) { [string]$body.message } else { "Emergency location share" }
            $latR = [Math]::Round($script:State.lat, 6)
            $lngR = [Math]::Round($script:State.lng, 6)
            $gmapUrl = "https://maps.google.com/?q=$latR,$lngR"
            $liveUrl = if ($body.liveMapUrl) { [string]$body.liveMapUrl } else { $gmapUrl }
            foreach ($c in $script:EmergencyContacts) {
                $msgBody = "[EMERGENCY LIVE LOCATION]`nPhone: $($script:State.activePhone)`nNote: $customNote`nCoords: $latR, $lngR`nGoogle Maps: $gmapUrl`nLive Map: $liveUrl"
                Dispatch-SmsAlert -EventType "EMERGENCY_MSG" -Recipient $c.phone -RecipientName $c.name -Body $msgBody
            }
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/sms-command" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            $fromNum = Normalize-PhoneNumber -Phone ([string]$body.fromNumber)
            $smsText = ([string]$body.text).Trim()
            if (-not $fromNum -or -not $smsText) {
                Send-JsonResponse -Response $res -StatusCode 400 -Obj @{ error = "fromNumber and text are required" }
                continue
            }

            Add-AtLog "RX" "+CMT: `"$fromNum`",`"`",`"$(Get-Date -Format 'yy/MM/dd,HH:mm:ss')`""
            Add-AtLog "RX" $smsText

            $authorized = $false
            $senderName = "Authorized Contact"
            foreach ($c in $script:EmergencyContacts) {
                if ($c.phone -eq $fromNum) {
                    $authorized = $true
                    $senderName = $c.name
                    break
                }
            }
            if (-not $authorized) {
                Add-AtLog "SYS" "Ignored unauthorized SMS query from $fromNum"
                Send-JsonResponse -Response $res -StatusCode 403 -Obj @{ error = "Sender $fromNum is not in authorized Emergency Contacts" }
                continue
            }

            if ($smsText -match '(?i)\b(LOC|TRACK|WHERE)\b') {
                $latR = [Math]::Round($script:State.lat, 6)
                $lngR = [Math]::Round($script:State.lng, 6)
                $replyBody = "[LIVE TRACKER REPLY]`nDevice: $($script:State.deviceId) ($($script:State.activePhone))`nPos: $latR, $lngR`nSpeed: $([Math]::Round($script:State.speedKmh,1)) km/h`nMap: https://maps.google.com/?q=$latR,$lngR"
                Dispatch-SmsAlert -EventType "LOC_REPLY" -Recipient $fromNum -RecipientName $senderName -Body $replyBody
            }

            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/emergency-contacts" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            if ($body.action -eq "add" -and $body.phone) {
                $normPhone = Normalize-PhoneNumber -Phone ([string]$body.phone)
                $cname = if ($body.name) { [string]$body.name } else { "Emergency Contact" }
                [void]$script:EmergencyContacts.Add([ordered]@{ name = $cname; phone = $normPhone })
                Add-AtLog "SYS" "Added emergency contact: $cname ($normPhone)"
            } elseif ($body.action -eq "remove" -and $body.phone) {
                $normPhone = Normalize-PhoneNumber -Phone ([string]$body.phone)
                for ($i = $script:EmergencyContacts.Count - 1; $i -ge 0; $i--) {
                    if ($script:EmergencyContacts[$i].phone -eq $normPhone) {
                        $script:EmergencyContacts.RemoveAt($i)
                    }
                }
            }
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/fence" -and $req.HttpMethod -eq "POST") {
            $body = Read-JsonBody -Request $req
            if ($null -ne $body.fenceMode) { $script:State.fenceMode = [string]$body.fenceMode }
            if ($null -ne $body.alertPhone) { $script:State.alertPhone = Normalize-PhoneNumber -Phone ([string]$body.alertPhone) }
            if ($null -ne $body.circleFence) {
                if ($null -ne $body.circleFence.lat) { $script:State.circleFence.lat = [double]$body.circleFence.lat }
                if ($null -ne $body.circleFence.lng) { $script:State.circleFence.lng = [double]$body.circleFence.lng }
                if ($null -ne $body.circleFence.radiusMeters) { $script:State.circleFence.radiusMeters = [Math]::Max(50.0, [double]$body.circleFence.radiusMeters) }
                if ($null -ne $body.circleFence.hysteresisMeters) { $script:State.circleFence.hysteresisMeters = [Math]::Max(0.0, [double]$body.circleFence.hysteresisMeters) }
            }
            if ($null -ne $body.accidentConfig) {
                if ($null -ne $body.accidentConfig.minDropHeightMeters) { $script:State.accidentConfig.minDropHeightMeters = [Math]::Max(0.3, [double]$body.accidentConfig.minDropHeightMeters) }
                if ($null -ne $body.accidentConfig.minImpactG) { $script:State.accidentConfig.minImpactG = [Math]::Max(1.5, [double]$body.accidentConfig.minImpactG) }
            }
            Update-GeofenceEvaluation
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        if ($path -eq "/api/reset" -and $req.HttpMethod -eq "POST") {
            $script:State.lat = $script:State.circleFence.lat
            $script:State.lng = $script:State.circleFence.lng
            $script:State.fenceState = "INSIDE"
            $script:State.trackingSource = "SIMULATED"
            $script:State.lastAccident = $null
            $script:State.trail.Clear()
            [void]$script:State.trail.Add(@{ lat = $script:State.lat; lng = $script:State.lng })
            $script:State.alerts.Clear()
            Add-AtLog "SYS" "Device reset to safe zone center"
            Update-GeofenceEvaluation
            Send-JsonResponse -Response $res -StatusCode 200 -Obj (Get-TelemetryPayload)
            continue
        }

        # Serve static dashboard files
        $relPath = if ($path -eq "/") { "index.html" } else { $path.TrimStart("/") }
        $safePath = Join-Path $DashboardDir ($relPath -replace "/", "\")
        if ((Test-Path $safePath) -and -not (Get-Item $safePath).PSIsContainer) {
            $ext = [System.IO.Path]::GetExtension($safePath).ToLowerInvariant()
            $contentType = if ($mimeMap.ContainsKey($ext)) { $mimeMap[$ext] } else { "application/octet-stream" }
            $fileBytes = [System.IO.File]::ReadAllBytes($safePath)
            $res.StatusCode = 200
            $res.ContentType = $contentType
            $res.ContentLength64 = $fileBytes.Length
            $res.OutputStream.Write($fileBytes, 0, $fileBytes.Length)
            $res.OutputStream.Close()
        } else {
            $res.StatusCode = 404
            $res.Close()
        }
    }
} finally {
    $listener.Stop()
    $listener.Close()
}
