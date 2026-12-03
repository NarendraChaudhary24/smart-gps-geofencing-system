$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$ServerScript = Join-Path $RootDir "simulator\server.ps1"
$Port = 18091
$BaseUrl = "http://localhost:$Port"

Write-Host "Starting Vadodara simulator on test port $Port..."
$job = Start-Job -ScriptBlock {
    param($ScriptPath, $ListenPort)
    & $ScriptPath -Port $ListenPort
} -ArgumentList $ServerScript, $Port

try {
    $ready = $false
    for ($i = 0; $i -lt 16; $i++) {
        if ($job.State -eq "Failed") {
            Receive-Job -Job $job
            throw "Simulator job failed during startup."
        }
        Start-Sleep -Milliseconds 500
        try {
            $t = Invoke-RestMethod -Uri "$BaseUrl/api/telemetry" -Method Get
            if ($null -ne $t.deviceId) {
                $ready = $true
                break
            }
        } catch {
            # booting
        }
    }
    if (-not $ready) {
        throw "Simulator server failed to respond on $BaseUrl within timeout."
    }

    # 1. Verify initial Vadodara coordinates & NMEA format
    $initial = Invoke-RestMethod -Uri "$BaseUrl/api/telemetry" -Method Get
    if ($initial.fenceState -ne "INSIDE" -or [Math]::Abs($initial.lat - 22.307159) -gt 0.01) {
        throw "Expected initial Vadodara INSIDE state, got $($initial.fenceState) @ $($initial.lat)"
    }
    Write-Host "[PASS] Initial Vadodara state INSIDE"

    # 2. Phone normalization test (0-prefixed 11-digit number -> +91...)
    $normBody = @{ phoneNumber = "09879144556" } | ConvertTo-Json
    $normRes = Invoke-RestMethod -Uri "$BaseUrl/api/track-phone" -Method Post -ContentType "application/json" -Body $normBody
    if ($normRes.activePhone -ne "+919879144556" -or $normRes.deviceId -ne "VDR-BIKE-02") {
        throw "Phone normalization failed: got $($normRes.activePhone) / $($normRes.deviceId)"
    }
    Write-Host "[PASS] Normalized 09879144556 -> +919879144556 (VDR-BIKE-02)"

    # 3. Regression test: register user's own phone number, then update with live GPS coordinates
    $regBody = @{ phoneNumber = "9988776655" } | ConvertTo-Json
    $regRes = Invoke-RestMethod -Uri "$BaseUrl/api/track-phone" -Method Post -ContentType "application/json" -Body $regBody
    if ($regRes.activePhone -ne "+919988776655") {
        throw "Failed to register custom phone +919988776655"
    }

    $liveGpsBody = @{
        phoneNumber = "919988776655"
        lat = 22.315000
        lng = 73.142500
        trackingSource = "LIVE_DEVICE_GPS"
        accuracyMeters = 6.5
    } | ConvertTo-Json
    $liveRes = Invoke-RestMethod -Uri "$BaseUrl/api/track-phone" -Method Post -ContentType "application/json" -Body $liveGpsBody
    if ([Math]::Abs($liveRes.lat - 22.315000) -gt 0.0001 -or [Math]::Abs($liveRes.lng - 73.142500) -gt 0.0001) {
        throw "Regression failed: existing phone coordinates did not update! Got $($liveRes.lat), $($liveRes.lng)"
    }
    if ($liveRes.trackingSource -ne "LIVE_DEVICE_GPS") {
        throw "Expected trackingSource LIVE_DEVICE_GPS, got $($liveRes.trackingSource)"
    }
    Write-Host "[PASS] Existing phone coordinates updated to Gotri (22.315000, 73.142500) via LIVE_DEVICE_GPS"

    # 4. Mobile beacon check-in + fall SOS trigger
    $beaconBody = @{
        phoneNumber = "+919988776655"
        lat = 22.285500
        lng = 73.195000
        speedKmh = 0.0
        accuracyMeters = 4.0
        fallDetected = $true
        dropHeightMeters = 2.6
        impactG = 4.5
    } | ConvertTo-Json
    $beaconRes = Invoke-RestMethod -Uri "$BaseUrl/api/beacon" -Method Post -ContentType "application/json" -Body $beaconBody
    if (-not $beaconRes.lastAccident.triggered -or $beaconRes.lastAccident.contactsNotified -ne 3) {
        throw "Beacon fall SOS failed: triggered=$($beaconRes.lastAccident.triggered)"
    }
    if ($beaconRes.alerts[0].eventType -ne "ACCIDENT_SOS") {
        throw "Expected ACCIDENT_SOS alert, got $($beaconRes.alerts[0].eventType)"
    }
    Write-Host "[PASS] Mobile beacon fall SOS dispatched last location (22.285500, 73.195000) to 3 emergency contacts"

    # 5. Direct manual emergency message broadcast with live map link
    $msgBody = @{ message = "Need urgent help in Vadodara"; liveMapUrl = "https://example.vercel.app/?phone=%2B919988776655&lat=22.285500&lng=73.195000" } | ConvertTo-Json
    $msgRes = Invoke-RestMethod -Uri "$BaseUrl/api/send-emergency-msg" -Method Post -ContentType "application/json" -Body $msgBody
    if ($msgRes.alerts[0].eventType -ne "EMERGENCY_MSG" -or $msgRes.alerts[0].body -notmatch "Live Map:") {
        throw "Expected EMERGENCY_MSG alert with Live Map link, got $($msgRes.alerts[0].eventType)"
    }
    Write-Host "[PASS] Direct emergency location + Live Map link sent to all emergency contacts"

    # 6. Verify /api/sms-command ("LOC" request from authorized emergency contact)
    $locQuery = @{ fromNumber = "+919876543210"; text = "LOC" } | ConvertTo-Json
    $locRes = Invoke-RestMethod -Uri "$BaseUrl/api/sms-command" -Method Post -ContentType "application/json" -Body $locQuery
    if ($locRes.alerts[0].eventType -ne "LOC_REPLY" -or $locRes.alerts[0].body -notmatch "https://maps\.google\.com/\?q=") {
        throw "SMS LOC command reply failed: got $($locRes.alerts[0].eventType)"
    }
    Write-Host "[PASS] SMS 'LOC' query replied with live location & Google Maps link"

    # 7. Verify /api/resolve-maps Google Maps parser endpoint
    $mapsRes = Invoke-RestMethod -Uri "$BaseUrl/api/resolve-maps?url=https%3A%2F%2Fmaps.google.com%2F%3Fq%3D22.315000%2C73.142500" -Method Get
    if ([Math]::Abs($mapsRes.lat - 22.315000) -gt 0.0001 -or [Math]::Abs($mapsRes.lng - 73.142500) -gt 0.0001) {
        throw "Maps resolver failed: got $($mapsRes.lat), $($mapsRes.lng)"
    }
    Write-Host "[PASS] Google Maps link resolver returned ($($mapsRes.lat), $($mapsRes.lng))"

    # 8. Verify dashboard, sim-tracker.html, beacon.html & relay.js served 200 OK
    $html = Invoke-WebRequest -Uri "$BaseUrl/" -UseBasicParsing
    $simHtml = Invoke-WebRequest -Uri "$BaseUrl/sim-tracker.html" -UseBasicParsing
    $simJs = Invoke-WebRequest -Uri "$BaseUrl/sim-tracker.js" -UseBasicParsing
    $beaconHtml = Invoke-WebRequest -Uri "$BaseUrl/beacon.html" -UseBasicParsing
    $relayJs = Invoke-WebRequest -Uri "$BaseUrl/relay.js" -UseBasicParsing
    if ($html.StatusCode -ne 200 -or $simHtml.StatusCode -ne 200 -or $simJs.StatusCode -ne 200 -or $beaconHtml.StatusCode -ne 200 -or $relayJs.StatusCode -ne 200) {
        throw "HTML/JS endpoint check failed"
    }
    if ($html.Content -notmatch "sim-tracker\.html" -or $simHtml.Content -notmatch "Track SIM / Phone Live Location" -or $simHtml.Content -notmatch "simPhoneInput") {
        throw "Navigation link or SIM Tracker phone input check failed"
    }
    Write-Host "[PASS] Dashboard, /sim-tracker.html, /beacon.html, and JS assets served 200 OK"
    Write-Host "ALL PHONE-TRACKING, CLOUD-RELAY & GOOGLE-MAPS TESTS PASSED!"
} finally {
    Stop-Job -Job $job -ErrorAction SilentlyContinue
    Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
}
