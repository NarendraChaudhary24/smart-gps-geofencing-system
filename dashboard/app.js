(function () {
    const VADODARA_CENTER = { lat: 22.307159, lng: 73.181219 };
    const METERS_PER_DEG_LAT = 111320.0;

    const els = {
        modeBadge: document.getElementById("connectionModeBadge"),
        statusPill: document.getElementById("fenceStatusPill"),
        sosPill: document.getElementById("sosStatusPill"),
        phoneTrackForm: document.getElementById("phoneTrackForm"),
        phoneLookupInput: document.getElementById("phoneLookupInput"),
        phoneTrackNotice: document.getElementById("phoneTrackNotice"),
        registeredDevicesChips: document.getElementById("registeredDevicesChips"),
        btnUseMyGps: document.getElementById("btnUseMyGps"),
        btnCenterFenceHere: document.getElementById("btnCenterFenceHere"),
        btnEnableMotion: document.getElementById("btnEnableMotion"),
        lblActivePhone: document.getElementById("lblActivePhone"),
        coords: document.getElementById("valCoords"),
        distance: document.getElementById("valDistance"),
        speed: document.getElementById("valSpeed"),
        alertCount: document.getElementById("valAlertCount"),
        impactSummary: document.getElementById("impactSummary"),
        signalLabel: document.getElementById("lblSignal"),
        satsLabel: document.getElementById("lblSats"),
        nmeaRmc: document.getElementById("nmeaRmc"),
        nmeaGga: document.getElementById("nmeaGga"),
        smsFeed: document.getElementById("smsFeed"),
        atConsole: document.getElementById("atConsole"),
        btnAutoPatrol: document.getElementById("btnAutoPatrol"),
        btnTriggerBreach: document.getElementById("btnTriggerBreach"),
        btnReset: document.getElementById("btnReset"),
        leafletHost: document.getElementById("leafletMap"),
        fallbackCanvas: document.getElementById("geofenceMap"),
        accelSparkline: document.getElementById("accelSparkline"),
        lblAccelState: document.getElementById("lblAccelState"),
        simDropHeight: document.getElementById("simDropHeight"),
        lblDropHeight: document.getElementById("lblDropHeight"),
        simImpactG: document.getElementById("simImpactG"),
        lblImpactG: document.getElementById("lblImpactG"),
        btnSimulateAccident: document.getElementById("btnSimulateAccident"),
        emergencyContactsList: document.getElementById("emergencyContactsList"),
        addContactForm: document.getElementById("addContactForm"),
        newContactName: document.getElementById("newContactName"),
        newContactPhone: document.getElementById("newContactPhone"),
        fenceForm: document.getElementById("fenceForm"),
        fenceModeSelect: document.getElementById("fenceModeSelect"),
        radiusInput: document.getElementById("radiusInput"),
        radiusValue: document.getElementById("radiusValue"),
        minDropInput: document.getElementById("minDropInput"),
        minDropValue: document.getElementById("minDropValue"),
        minImpactInput: document.getElementById("minImpactInput"),
        minImpactValue: document.getElementById("minImpactValue")
    };

    let useBackendApi = false;
    let patrolTimer = null;
    let pollTimer = null;
    let gpsWatchId = null;
    let patrolAngle = 0;
    let currentTelemetry = null;
    let motionListening = false;
    let freeFallStartMs = null;

    // Leaflet state
    let leafletMap = null;
    let leafletMarker = null;
    let leafletCircle = null;
    let leafletPolygon = null;
    let leafletTrail = null;

    const gSamples = new Array(50).fill(1.0);

    const localState = {
        city: "Vadodara, Gujarat",
        lanHost: "localhost",
        port: 8080,
        activePhone: "+919825011223",
        deviceId: "VDR-PHONE-01",
        trackingSource: "SIMULATED",
        accuracyMeters: 5.0,
        alertPhone: "+919876543210",
        lat: VADODARA_CENTER.lat,
        lng: VADODARA_CENTER.lng,
        speedKmh: 22.0,
        courseDeg: 45.0,
        satellites: 10,
        csq: 25,
        rssiDbm: -63,
        fenceMode: "circle",
        circleFence: {
            lat: VADODARA_CENTER.lat,
            lng: VADODARA_CENTER.lng,
            radiusMeters: 1200,
            hysteresisMeters: 25
        },
        polygonFence: [
            { lat: 22.3165, lng: 73.1710 },
            { lat: 22.3165, lng: 73.1920 },
            { lat: 22.2980, lng: 73.1920 },
            { lat: 22.2980, lng: 73.1710 }
        ],
        devices: [
            { phoneNumber: "+919825011223", deviceId: "VDR-PHONE-01", ownerLabel: "Primary Phone (Sayajigunj)", trackingSource: "SIMULATED", accuracyMeters: 5, lat: 22.307159, lng: 73.181219, speedKmh: 22.0, courseDeg: 45.0 },
            { phoneNumber: "+919879144556", deviceId: "VDR-BIKE-02", ownerLabel: "Rider Tracker (Alkapuri)", trackingSource: "SIMULATED", accuracyMeters: 5, lat: 22.309900, lng: 73.168800, speedKmh: 34.5, courseDeg: 110.0 },
            { phoneNumber: "+919909977889", deviceId: "VDR-CAR-03", ownerLabel: "Family Car (Fatehgunj)", trackingSource: "SIMULATED", accuracyMeters: 5, lat: 22.318500, lng: 73.189200, speedKmh: 28.0, courseDeg: 215.0 }
        ],
        emergencyContacts: [
            { name: "Mom (Primary)", phone: "+919876543210" },
            { name: "Dad", phone: "+919825099887" },
            { name: "Vadodara Emergency 108", phone: "+919909911223" }
        ],
        accidentConfig: { minDropHeightMeters: 1.2, minImpactG: 2.8 },
        lastAccident: null,
        fenceState: "INSIDE",
        distanceMeters: 0,
        lastAlertMs: 0,
        smsCounter: 40,
        alerts: [],
        atLogs: [
            { ts: "00:00:01", direction: "SYS", line: "Vadodara Geofence & Fall-SOS Engine initialized" },
            { ts: "00:00:02", direction: "TX", line: "AT+CMGF=1" },
            { ts: "00:00:02", direction: "RX", line: "OK" }
        ],
        trail: [{ lat: VADODARA_CENTER.lat, lng: VADODARA_CENTER.lng }]
    };

    function metersPerDegLng(lat) {
        return METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180.0);
    }

    function normalizePhone(phone) {
        const clean = String(phone || "").replace(/[\s\-\(\)]/g, "");
        if (/^0([6-9]\d{9})$/.test(clean)) return "+91" + clean.slice(1);
        if (/^91([6-9]\d{9})$/.test(clean)) return "+" + clean;
        if (/^([6-9]\d{9})$/.test(clean)) return "+91" + clean;
        if (/^\d{10,15}$/.test(clean)) return "+" + clean;
        return clean;
    }

    function showNotice(htmlMsg, isError = false) {
        els.phoneTrackNotice.innerHTML = htmlMsg;
        els.phoneTrackNotice.classList.toggle("error", isError);
    }

    function pushAtLog(direction, line) {
        localState.atLogs.unshift({ ts: new Date().toTimeString().slice(0, 8), direction, line });
        if (localState.atLogs.length > 70) localState.atLogs.pop();
    }

    function dispatchLocalSms(eventType, recipient, recipientName, body) {
        localState.smsCounter += 1;
        pushAtLog("TX", `AT+CMGS="${recipient}"`);
        pushAtLog("RX", ">");
        pushAtLog("TX", body.replace(/\n/g, " | "));
        pushAtLog("RX", `+CMGS: ${localState.smsCounter} OK`);
        localState.alerts.unshift({
            id: localState.smsCounter,
            timestamp: new Date().toTimeString().slice(0, 8),
            eventType,
            recipient,
            recipientName,
            phoneTracked: localState.activePhone,
            lat: Number(localState.lat.toFixed(6)),
            lng: Number(localState.lng.toFixed(6)),
            distanceMeters: localState.distanceMeters,
            radiusMeters: localState.circleFence.radiusMeters,
            body,
            latencyMs: 315
        });
        if (localState.alerts.length > 40) localState.alerts.pop();
    }

    function updateLocalGeofence(prevLat, prevLng) {
        const prev = localState.fenceState;
        const pos = { lat: localState.lat, lng: localState.lng };
        const dist = window.GeofenceCore.haversineDistanceMeters(pos, localState.circleFence);
        localState.distanceMeters = Number(dist.toFixed(2));

        let next = prev;
        if (localState.fenceMode === "polygon") {
            next = window.GeofenceCore.isPointInPolygon(pos, localState.polygonFence) ? "INSIDE" : "OUTSIDE";
        } else {
            next = window.GeofenceCore.evaluateCircleFence(pos, localState.circleFence, prev).state;
        }

        const dLat = localState.lat - prevLat;
        const dLng = localState.lng - prevLng;
        if (Math.abs(dLat) > 1e-8 || Math.abs(dLng) > 1e-8) {
            localState.courseDeg = Number((((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360).toFixed(1));
        }

        const crossed = (prev === "INSIDE" && next === "OUTSIDE") || (prev === "OUTSIDE" && next === "INSIDE");
        if (crossed && Date.now() - localState.lastAlertMs >= 3000) {
            localState.lastAlertMs = Date.now();
            const eventType = next === "OUTSIDE" ? "PERIMETER_EXIT" : "PERIMETER_ENTER";
            const body =
                `[GEOFENCE ${eventType}]\n` +
                `Phone: ${localState.activePhone} (${localState.deviceId})\n` +
                `Pos: ${localState.lat.toFixed(6)}, ${localState.lng.toFixed(6)}\n` +
                `Dist: ${localState.distanceMeters}m / ${localState.circleFence.radiusMeters}m\n` +
                `Map: https://maps.google.com/?q=${localState.lat.toFixed(6)},${localState.lng.toFixed(6)}`;
            dispatchLocalSms(eventType, localState.alertPhone, "Primary Monitor", body);
        }

        localState.fenceState = next;
        const dev = localState.devices.find((d) => d.phoneNumber === localState.activePhone);
        if (dev) {
            dev.lat = localState.lat;
            dev.lng = localState.lng;
            dev.trackingSource = localState.trackingSource;
            dev.accuracyMeters = localState.accuracyMeters;
        }
    }

    function buildLocalTelemetry() {
        return {
            ...localState,
            nmeaRmc: window.GeofenceCore.buildRmcSentence(localState.lat, localState.lng, localState.speedKmh, localState.courseDeg),
            nmeaGga: window.GeofenceCore.buildGgaSentence(localState.lat, localState.lng, localState.satellites),
            smsSentCount: localState.alerts.length
        };
    }

    async function apiCall(path, method, payload) {
        if (useBackendApi) {
            try {
                const res = await fetch(path, {
                    method,
                    headers: payload ? { "Content-Type": "application/json" } : undefined,
                    body: payload ? JSON.stringify(payload) : undefined
                });
                if (res.ok) {
                    return await res.json();
                }
            } catch (_) {
                useBackendApi = false;
            }
        }
        return null;
    }

    async function apiMove(lat, lng, speedKmh = 24.0, trackingSource = "SIMULATED") {
        const remote = await apiCall("/api/simulate/move", "POST", { lat, lng, speedKmh, trackingSource });
        if (remote) { renderTelemetry(remote); return; }

        const prevLat = localState.lat;
        const prevLng = localState.lng;
        localState.lat = lat;
        localState.lng = lng;
        localState.speedKmh = speedKmh;
        localState.trackingSource = trackingSource;
        localState.trail.push({ lat, lng });
        if (localState.trail.length > 120) localState.trail.shift();
        updateLocalGeofence(prevLat, prevLng);
        renderTelemetry(buildLocalTelemetry());
    }

    async function apiTrackPhone(phoneRaw, customLat, customLng, opts = {}) {
        const phone = normalizePhone(phoneRaw);
        if (!phone || phone.length < 10) {
            showNotice("Please enter a valid 10-digit or E.164 phone number (e.g. <code>+919825011223</code>).", true);
            return;
        }

        const hasCoords = customLat !== undefined && customLng !== undefined;
        const payload = { phoneNumber: phone };
        if (hasCoords) {
            payload.lat = customLat;
            payload.lng = customLng;
            payload.trackingSource = opts.trackingSource || "LIVE_DEVICE_GPS";
            payload.accuracyMeters = opts.accuracyMeters || 8;
            payload.speedKmh = opts.speedKmh || 0;
        }

        const remote = await apiCall("/api/track-phone", "POST", payload);
        if (remote) {
            renderTelemetry(remote);
            if (leafletMap) leafletMap.setView([remote.lat, remote.lng], 15);
            return;
        }

        let found = localState.devices.find((d) => d.phoneNumber === phone);
        if (!found) {
            found = {
                phoneNumber: phone,
                deviceId: `VDR-PHONE-${String(localState.devices.length + 1).padStart(2, "0")}`,
                ownerLabel: `Phone (${phone})`,
                trackingSource: hasCoords ? (opts.trackingSource || "LIVE_DEVICE_GPS") : "SIMULATED",
                accuracyMeters: opts.accuracyMeters || 8,
                lat: hasCoords ? customLat : localState.circleFence.lat,
                lng: hasCoords ? customLng : localState.circleFence.lng,
                speedKmh: opts.speedKmh || 16.0,
                courseDeg: 0
            };
            localState.devices.push(found);
        } else if (hasCoords) {
            found.lat = customLat;
            found.lng = customLng;
            found.trackingSource = opts.trackingSource || "LIVE_DEVICE_GPS";
            found.accuracyMeters = opts.accuracyMeters || 8;
            found.speedKmh = opts.speedKmh || 0;
        }

        const switching = localState.activePhone !== found.phoneNumber;
        localState.activePhone = found.phoneNumber;
        localState.deviceId = found.deviceId;
        localState.trackingSource = found.trackingSource;
        localState.accuracyMeters = found.accuracyMeters;
        localState.lat = found.lat;
        localState.lng = found.lng;
        if (switching || !hasCoords) {
            localState.trail = [{ lat: found.lat, lng: found.lng }];
        } else {
            localState.trail.push({ lat: found.lat, lng: found.lng });
        }
        pushAtLog("SYS", `Tracking ${phone} [${found.trackingSource}]`);
        updateLocalGeofence(found.lat, found.lng);
        const tele = buildLocalTelemetry();
        renderTelemetry(tele);
        if (leafletMap) leafletMap.setView([tele.lat, tele.lng], 15);
    }

    async function apiSimulateAccident(dropHeightMeters, impactG) {
        animateFallWaveform(dropHeightMeters, impactG);
        const remote = await apiCall("/api/simulate/accident", "POST", { dropHeightMeters, impactG });
        if (remote) { renderTelemetry(remote); return; }

        const fallMs = Math.round(Math.sqrt((2.0 * Math.max(0.1, dropHeightMeters)) / 9.80665) * 1000);
        const triggered = dropHeightMeters >= localState.accidentConfig.minDropHeightMeters &&
                          impactG >= localState.accidentConfig.minImpactG;
        localState.lastAccident = {
            triggered,
            timestamp: new Date().toTimeString().slice(0, 8),
            dropHeightMeters,
            freeFallMs: fallMs,
            peakImpactG: impactG,
            lastLat: Number(localState.lat.toFixed(6)),
            lastLng: Number(localState.lng.toFixed(6)),
            contactsNotified: triggered ? localState.emergencyContacts.length : 0
        };
        if (triggered) {
            pushAtLog("SYS", `ACCIDENT/FALL DETECTED! Drop=${dropHeightMeters}m (${fallMs}ms) Impact=${impactG}G`);
            localState.emergencyContacts.forEach((c) => {
                const body =
                    `[SOS ACCIDENT ALERT]\n` +
                    `Phone: ${localState.activePhone} (${localState.deviceId})\n` +
                    `Fall Height: ${dropHeightMeters.toFixed(2)}m | Impact: ${impactG.toFixed(1)}G\n` +
                    `Last Location: ${localState.lat.toFixed(6)}, ${localState.lng.toFixed(6)}\n` +
                    `Map: https://maps.google.com/?q=${localState.lat.toFixed(6)},${localState.lng.toFixed(6)}`;
                dispatchLocalSms("ACCIDENT_SOS", c.phone, c.name, body);
            });
        }
        renderTelemetry(buildLocalTelemetry());
    }

    async function apiContactAction(action, name, phone) {
        const remote = await apiCall("/api/emergency-contacts", "POST", { action, name, phone });
        if (remote) { renderTelemetry(remote); return; }

        const norm = normalizePhone(phone);
        if (action === "add" && norm) {
            localState.emergencyContacts.push({ name: name || "Emergency Contact", phone: norm });
        } else if (action === "remove") {
            localState.emergencyContacts = localState.emergencyContacts.filter((c) => c.phone !== norm);
        }
        renderTelemetry(buildLocalTelemetry());
    }

    async function apiUpdateFence(payload) {
        const remote = await apiCall("/api/fence", "POST", payload);
        if (remote) { renderTelemetry(remote); return; }

        if (payload.fenceMode) localState.fenceMode = payload.fenceMode;
        if (payload.circleFence) Object.assign(localState.circleFence, payload.circleFence);
        if (payload.accidentConfig) Object.assign(localState.accidentConfig, payload.accidentConfig);
        updateLocalGeofence(localState.lat, localState.lng);
        renderTelemetry(buildLocalTelemetry());
    }

    async function apiReset() {
        stopPatrol();
        stopLiveGps();
        const remote = await apiCall("/api/reset", "POST");
        if (remote) { renderTelemetry(remote); return; }

        localState.lat = localState.circleFence.lat;
        localState.lng = localState.circleFence.lng;
        localState.fenceState = "INSIDE";
        localState.trackingSource = "SIMULATED";
        localState.lastAccident = null;
        localState.alerts = [];
        localState.trail = [{ lat: localState.lat, lng: localState.lng }];
        pushAtLog("SYS", "Reset to Vadodara center");
        updateLocalGeofence(localState.lat, localState.lng);
        renderTelemetry(buildLocalTelemetry());
    }

    function initMap() {
        if (typeof window.L !== "undefined") {
            try {
                leafletMap = window.L.map("leafletMap", { zoomControl: true }).setView(
                    [VADODARA_CENTER.lat, VADODARA_CENTER.lng],
                    14
                );
                window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
                    maxZoom: 19,
                    attribution: "&copy; OpenStreetMap | Vadodara, GJ"
                }).addTo(leafletMap);

                leafletMap.on("click", (e) => {
                    stopPatrol();
                    stopLiveGps();
                    apiMove(e.latlng.lat, e.latlng.lng, 26.0, "SIMULATED");
                });
                return;
            } catch (_) {
                leafletMap = null;
            }
        }
        els.leafletHost.classList.add("hidden");
        els.fallbackCanvas.classList.remove("hidden");
    }

    function updateLeaflet(data) {
        if (!leafletMap) {
            drawFallbackCanvas(data);
            return;
        }
        const L = window.L;
        const pos = [data.lat, data.lng];
        const isOutside = data.fenceState === "OUTSIDE";
        const fenceColor = isOutside ? "#ef4444" : "#38bdf8";

        if (!leafletMarker) {
            leafletMarker = L.marker(pos, { draggable: true }).addTo(leafletMap);
            leafletMarker.on("dragend", () => {
                stopPatrol();
                stopLiveGps();
                const ll = leafletMarker.getLatLng();
                apiMove(ll.lat, ll.lng, 24.5, "SIMULATED");
            });
        } else {
            leafletMarker.setLatLng(pos);
        }
        leafletMarker.bindTooltip(`${data.activePhone} (${data.trackingSource || "SIM"})`, { direction: "top" });

        if (data.fenceMode === "polygon") {
            if (leafletCircle) { leafletMap.removeLayer(leafletCircle); leafletCircle = null; }
            const latlngs = data.polygonFence.map((p) => [p.lat, p.lng]);
            if (!leafletPolygon) {
                leafletPolygon = L.polygon(latlngs, { color: fenceColor, weight: 2.5, fillOpacity: 0.12 }).addTo(leafletMap);
            } else {
                leafletPolygon.setLatLngs(latlngs).setStyle({ color: fenceColor });
            }
        } else {
            if (leafletPolygon) { leafletMap.removeLayer(leafletPolygon); leafletPolygon = null; }
            const center = [data.circleFence.lat, data.circleFence.lng];
            if (!leafletCircle) {
                leafletCircle = L.circle(center, {
                    radius: data.circleFence.radiusMeters,
                    color: fenceColor,
                    weight: 2.5,
                    fillOpacity: 0.1
                }).addTo(leafletMap);
            } else {
                leafletCircle.setLatLng(center).setRadius(data.circleFence.radiusMeters).setStyle({ color: fenceColor });
            }
        }

        const trailPts = (data.trail || []).map((p) => [p.lat, p.lng]);
        if (!leafletTrail) {
            leafletTrail = L.polyline(trailPts, { color: "#38bdf8", weight: 2.5, opacity: 0.7 }).addTo(leafletMap);
        } else {
            leafletTrail.setLatLngs(trailPts);
        }
    }

    function drawFallbackCanvas(data) {
        const canvas = els.fallbackCanvas;
        const ctx = canvas.getContext("2d");
        const rect = canvas.getBoundingClientRect();
        const width = Math.max(320, Math.floor(rect.width));
        const height = Math.max(260, Math.floor(rect.height));
        canvas.width = width;
        canvas.height = height;

        ctx.fillStyle = "#070b14";
        ctx.fillRect(0, 0, width, height);

        const fence = data.circleFence;
        const scale = (Math.min(width, height) * 0.34) / Math.max(400, fence.radiusMeters);
        const toPx = (lat, lng) => ({
            x: width * 0.5 + (lng - fence.lng) * metersPerDegLng(fence.lat) * scale,
            y: height * 0.5 - (lat - fence.lat) * METERS_PER_DEG_LAT * scale
        });

        const cPx = toPx(fence.lat, fence.lng);
        ctx.beginPath();
        ctx.arc(cPx.x, cPx.y, fence.radiusMeters * scale, 0, Math.PI * 2);
        ctx.strokeStyle = data.fenceState === "OUTSIDE" ? "#ef4444" : "#38bdf8";
        ctx.lineWidth = 2.5;
        ctx.stroke();

        const dPx = toPx(data.lat, data.lng);
        ctx.beginPath();
        ctx.arc(dPx.x, dPx.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = data.fenceState === "OUTSIDE" ? "#ef4444" : "#10b981";
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.font = "11px monospace";
        ctx.fillText(`${data.activePhone}`, dPx.x + 10, dPx.y + 4);
    }

    function drawSparkline() {
        const canvas = els.accelSparkline;
        const ctx = canvas.getContext("2d");
        const w = canvas.clientWidth || 340;
        const h = canvas.height;
        canvas.width = w;

        ctx.fillStyle = "#070b14";
        ctx.fillRect(0, 0, w, h);

        const y1g = h - (1.0 / 7.0) * (h - 8) - 4;
        ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
        ctx.beginPath();
        ctx.moveTo(0, y1g);
        ctx.lineTo(w, y1g);
        ctx.stroke();

        ctx.beginPath();
        gSamples.forEach((g, idx) => {
            const x = (idx / (gSamples.length - 1)) * w;
            const y = h - (Math.min(7.0, Math.max(0, g)) / 7.0) * (h - 8) - 4;
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = gSamples[gSamples.length - 1] > 2.5 ? "#ef4444" : "#38bdf8";
        ctx.lineWidth = 2;
        ctx.stroke();
    }

    function animateFallWaveform(dropH, impactG) {
        const seq = [0.95, 0.25, 0.12, 0.1, 0.14, impactG, impactG * 0.6, 1.3, 1.0];
        seq.forEach((val, idx) => {
            setTimeout(() => {
                gSamples.shift();
                gSamples.push(val);
                els.lblAccelState.textContent = `${val.toFixed(2)} g · ${val < 0.35 ? "FREE-FALL" : val > 2.5 ? "IMPACT!" : "NORMAL"}`;
                drawSparkline();
            }, idx * 75);
        });
    }

    function renderTelemetry(data) {
        currentTelemetry = data;
        els.modeBadge.textContent = useBackendApi ? "POWERSHELL SIM API" : "BROWSER VIRTUAL SIM";
        els.lblActivePhone.textContent = data.activePhone;
        if (document.activeElement !== els.phoneLookupInput) {
            els.phoneLookupInput.value = data.activePhone;
        }
        els.coords.textContent = `${data.lat.toFixed(6)}, ${data.lng.toFixed(6)}`;
        els.distance.textContent = `${data.distanceMeters.toFixed(1)} m`;
        els.speed.textContent = `${data.speedKmh.toFixed(1)} km/h · ${data.courseDeg.toFixed(0)}°`;
        els.alertCount.textContent = String(data.smsSentCount);
        els.impactSummary.innerHTML = `Tracking <strong>${data.activePhone}</strong> (${data.deviceId} · ${data.trackingSource || "SIMULATED"}) · <strong>${data.smsSentCount}</strong> SMS alerts dispatched`;
        els.signalLabel.textContent = `CSQ ${data.csq} (${data.rssiDbm} dBm)`;
        els.satsLabel.textContent = `${data.satellites} SATS · 3D FIX`;
        els.nmeaRmc.textContent = data.nmeaRmc;
        els.nmeaGga.textContent = data.nmeaGga;

        const beaconUrl = `/beacon.html?phone=${encodeURIComponent(data.activePhone)}`;
        if (data.trackingSource === "LIVE_DEVICE_GPS" || data.trackingSource === "MOBILE_BEACON") {
            showNotice(`Tracking <strong>${data.activePhone}</strong> via <strong>${data.trackingSource}</strong> (±${Math.round(data.accuracyMeters || 10)}m accuracy). <a href="${beaconUrl}" target="_blank" rel="noopener">Open Mobile Beacon</a>`);
        } else {
            showNotice(`Tracking <strong>${data.activePhone}</strong> in <strong>SIMULATED</strong> mode. To stream real GPS from a phone, click <strong>Live GPS (This Device)</strong> or open <a href="${beaconUrl}" target="_blank" rel="noopener">Mobile Beacon Page</a> on your phone.`);
        }

        if (data.fenceState === "OUTSIDE") {
            els.statusPill.textContent = "PERIMETER BREACHED";
            els.statusPill.className = "pill pill-breach";
        } else {
            els.statusPill.textContent = "INSIDE SAFE ZONE";
            els.statusPill.className = "pill pill-safe";
        }

        if (data.lastAccident && data.lastAccident.triggered) {
            els.sosPill.classList.remove("hidden");
            els.sosPill.textContent = `SOS SENT (${data.lastAccident.contactsNotified} CONTACTS)`;
        } else {
            els.sosPill.classList.add("hidden");
        }

        els.registeredDevicesChips.innerHTML = (data.devices || [])
            .map((d) => `<button class="chip-btn ${d.phoneNumber === data.activePhone ? "active" : ""}" data-phone="${d.phoneNumber}" type="button">${d.phoneNumber} · ${d.deviceId}</button>`)
            .join("");
        els.registeredDevicesChips.querySelectorAll(".chip-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                stopPatrol();
                stopLiveGps();
                apiTrackPhone(btn.dataset.phone);
            });
        });

        els.emergencyContactsList.innerHTML = (data.emergencyContacts || [])
            .map((c) => `
                <div class="contact-item">
                    <div><strong>${c.name}</strong><span>${c.phone}</span></div>
                    <button class="remove-btn" data-remove-phone="${c.phone}" type="button" title="Remove">✕</button>
                </div>
            `)
            .join("");
        els.emergencyContactsList.querySelectorAll(".remove-btn").forEach((btn) => {
            btn.addEventListener("click", () => apiContactAction("remove", "", btn.dataset.removePhone));
        });

        if (!data.alerts || data.alerts.length === 0) {
            els.smsFeed.innerHTML = `<div class="empty-state">No alerts yet. Move outside the Vadodara geofence or click <strong>Simulate Phone Fall / Accident</strong> to broadcast last location to all emergency contacts.</div>`;
        } else {
            els.smsFeed.innerHTML = data.alerts
                .map((a) => {
                    const cls = a.eventType === "ACCIDENT_SOS" ? "sos" : a.eventType === "PERIMETER_ENTER" ? "enter" : "";
                    return `
                        <div class="sms-card ${cls}">
                            <div class="sms-meta">
                                <span>#${a.id} · ${a.eventType} → ${a.recipientName || a.recipient}</span>
                                <span>${a.timestamp}</span>
                            </div>
                            <pre>${a.body.replace(/</g, "&lt;")}</pre>
                            <a href="https://maps.google.com/?q=${a.lat},${a.lng}" target="_blank" rel="noopener">Open Last Location in Maps ↗</a>
                        </div>
                    `;
                })
                .join("");
        }

        els.atConsole.innerHTML = (data.atLogs || [])
            .map((l) => `<div class="at-line ${l.direction}">[${l.ts}] ${l.direction}: ${l.line}</div>`)
            .join("");

        updateLeaflet(data);
        drawSparkline();
    }

    function stopLiveGps() {
        if (gpsWatchId !== null && navigator.geolocation) {
            navigator.geolocation.clearWatch(gpsWatchId);
            gpsWatchId = null;
            els.btnUseMyGps.textContent = "Live GPS (This Device)";
        }
    }

    els.phoneTrackForm.addEventListener("submit", (e) => {
        e.preventDefault();
        stopPatrol();
        stopLiveGps();
        apiTrackPhone(els.phoneLookupInput.value);
    });

    els.btnUseMyGps.addEventListener("click", () => {
        if (gpsWatchId !== null) {
            stopLiveGps();
            return;
        }
        if (!navigator.geolocation) {
            showNotice("Browser Geolocation API is unavailable in this browser.", true);
            return;
        }
        if (!window.isSecureContext) {
            showNotice("Browser blocked GPS because this page is not HTTPS/localhost. Use <code>http://localhost:8080</code> or an HTTPS tunnel.", true);
            return;
        }
        stopPatrol();
        els.btnUseMyGps.textContent = "Stop Live GPS";
        showNotice("Requesting live GPS permission for <strong>" + normalizePhone(els.phoneLookupInput.value || "+919825011223") + "</strong>...");

        gpsWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                const phone = els.phoneLookupInput.value || currentTelemetry?.activePhone || "+919825011223";
                const speedKmh = pos.coords.speed ? pos.coords.speed * 3.6 : 0;
                apiTrackPhone(phone, pos.coords.latitude, pos.coords.longitude, {
                    trackingSource: "LIVE_DEVICE_GPS",
                    accuracyMeters: pos.coords.accuracy || 10,
                    speedKmh
                });
            },
            (err) => {
                stopLiveGps();
                showNotice(`Could not read device GPS (${err.message}). On a desktop PC without GPS hardware, location permission or Wi-Fi positioning may be blocked.`, true);
            },
            { enableHighAccuracy: true, maximumAge: 2000, timeout: 12000 }
        );
    });

    els.btnCenterFenceHere.addEventListener("click", () => {
        if (!currentTelemetry) return;
        apiUpdateFence({
            circleFence: {
                lat: currentTelemetry.lat,
                lng: currentTelemetry.lng,
                radiusMeters: Number(els.radiusInput.value)
            }
        });
    });

    els.btnEnableMotion.addEventListener("click", async () => {
        if (motionListening) return;
        if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
            const perm = await DeviceMotionEvent.requestPermission();
            if (perm !== "granted") return;
        }
        motionListening = true;
        els.btnEnableMotion.textContent = "Fall Sensor Active";
        window.addEventListener("devicemotion", (e) => {
            const acc = e.accelerationIncludingGravity;
            if (!acc || acc.x === null) return;
            const g = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z) / 9.80665;
            gSamples.shift();
            gSamples.push(g);
            els.lblAccelState.textContent = `${g.toFixed(2)} g · LIVE SENSOR`;
            drawSparkline();

            const now = Date.now();
            if (g < 0.35 && !freeFallStartMs) {
                freeFallStartMs = now;
            } else if (freeFallStartMs && g >= (currentTelemetry?.accidentConfig?.minImpactG || 2.8)) {
                const fallSec = (now - freeFallStartMs) / 1000.0;
                freeFallStartMs = null;
                const estHeight = 0.5 * 9.80665 * fallSec * fallSec;
                if (estHeight >= (currentTelemetry?.accidentConfig?.minDropHeightMeters || 1.2)) {
                    apiSimulateAccident(Number(estHeight.toFixed(2)), Number(g.toFixed(2)));
                }
            } else if (freeFallStartMs && now - freeFallStartMs > 2500) {
                freeFallStartMs = null;
            }
        });
    });

    document.querySelectorAll(".vadodara-presets .chip-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            stopPatrol();
            stopLiveGps();
            const lat = Number(btn.dataset.lat);
            const lng = Number(btn.dataset.lng);
            apiMove(lat, lng, 28.0, "SIMULATED");
            if (leafletMap) leafletMap.panTo([lat, lng]);
        });
    });

    function stepDirection(dir) {
        if (!currentTelemetry) return;
        const stepLat = 120 / METERS_PER_DEG_LAT;
        const stepLng = 120 / metersPerDegLng(currentTelemetry.lat);
        let { lat, lng } = currentTelemetry;
        if (dir === "N") lat += stepLat;
        if (dir === "S") lat -= stepLat;
        if (dir === "E") lng += stepLng;
        if (dir === "W") lng -= stepLng;
        if (dir === "CENTER") {
            lat = VADODARA_CENTER.lat;
            lng = VADODARA_CENTER.lng;
        }
        apiMove(lat, lng, 24.0, "SIMULATED");
        if (leafletMap) leafletMap.panTo([lat, lng]);
    }

    document.querySelectorAll(".dpad-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            stopPatrol();
            stopLiveGps();
            stepDirection(btn.dataset.dir);
        });
    });

    function stopPatrol() {
        if (patrolTimer) {
            clearInterval(patrolTimer);
            patrolTimer = null;
            els.btnAutoPatrol.textContent = "Patrol Demo";
        }
    }

    els.btnAutoPatrol.addEventListener("click", () => {
        if (patrolTimer) { stopPatrol(); return; }
        stopLiveGps();
        els.btnAutoPatrol.textContent = "Stop Patrol";
        patrolTimer = setInterval(() => {
            if (!currentTelemetry) return;
            patrolAngle += 0.24;
            const fence = currentTelemetry.circleFence;
            const distM = fence.radiusMeters * (0.7 + 0.55 * Math.sin(patrolAngle * 0.6));
            const lat = fence.lat + (Math.sin(patrolAngle) * distM) / METERS_PER_DEG_LAT;
            const lng = fence.lng + (Math.cos(patrolAngle) * distM) / metersPerDegLng(fence.lat);
            apiMove(lat, lng, 31.0, "SIMULATED");
        }, 550);
    });

    els.btnTriggerBreach.addEventListener("click", () => {
        stopPatrol();
        stopLiveGps();
        if (!currentTelemetry) return;
        const fence = currentTelemetry.circleFence;
        const breachDistM = fence.radiusMeters + 350;
        const lat = fence.lat + breachDistM / METERS_PER_DEG_LAT;
        const lng = fence.lng + 200 / metersPerDegLng(fence.lat);
        apiMove(lat, lng, 42.0, "SIMULATED");
        if (leafletMap) leafletMap.panTo([lat, lng]);
    });

    els.btnReset.addEventListener("click", () => {
        apiReset();
        if (leafletMap) leafletMap.setView([VADODARA_CENTER.lat, VADODARA_CENTER.lng], 14);
    });

    els.simDropHeight.addEventListener("input", () => { els.lblDropHeight.textContent = els.simDropHeight.value; });
    els.simImpactG.addEventListener("input", () => { els.lblImpactG.textContent = els.simImpactG.value; });

    els.btnSimulateAccident.addEventListener("click", () => {
        apiSimulateAccident(Number(els.simDropHeight.value), Number(els.simImpactG.value));
    });

    els.addContactForm.addEventListener("submit", (e) => {
        e.preventDefault();
        apiContactAction("add", els.newContactName.value.trim(), els.newContactPhone.value.trim());
        els.newContactName.value = "";
        els.newContactPhone.value = "";
    });

    els.radiusInput.addEventListener("input", () => { els.radiusValue.textContent = els.radiusInput.value; });
    els.minDropInput.addEventListener("input", () => { els.minDropValue.textContent = els.minDropInput.value; });
    els.minImpactInput.addEventListener("input", () => { els.minImpactValue.textContent = els.minImpactInput.value; });

    els.fenceForm.addEventListener("submit", (e) => {
        e.preventDefault();
        apiUpdateFence({
            fenceMode: els.fenceModeSelect.value,
            circleFence: { radiusMeters: Number(els.radiusInput.value) },
            accidentConfig: {
                minDropHeightMeters: Number(els.minDropInput.value),
                minImpactG: Number(els.minImpactInput.value)
            }
        });
    });

    document.querySelectorAll(".mobile-tab").forEach((tab) => {
        tab.addEventListener("click", () => {
            const target = tab.dataset.target;
            document.querySelectorAll(".mobile-tab").forEach((t) => t.classList.remove("active"));
            tab.classList.add("active");
            document.querySelectorAll("[data-tab]").forEach((panel) => {
                panel.classList.toggle("active-mobile-tab", panel.dataset.tab === target);
            });
            if (target === "map" && leafletMap) {
                setTimeout(() => leafletMap.invalidateSize(), 60);
            }
        });
    });

    async function init() {
        initMap();
        if (window.location.protocol.startsWith("http")) {
            try {
                const res = await fetch("/api/telemetry");
                if (res.ok) {
                    useBackendApi = true;
                    renderTelemetry(await res.json());
                    // Poll every 2.5s so live mobile beacon updates show automatically on PC map
                    pollTimer = setInterval(async () => {
                        if (patrolTimer || gpsWatchId !== null) return;
                        try {
                            const r = await fetch("/api/telemetry");
                            if (r.ok) renderTelemetry(await r.json());
                        } catch (_) {}
                    }, 2500);
                    return;
                }
            } catch (_) {
                useBackendApi = false;
            }
        }
        renderTelemetry(buildLocalTelemetry());
    }

    init();
})();
