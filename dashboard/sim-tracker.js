(function () {
    const VADODARA_CENTER = { lat: 22.307159, lng: 73.181219 };
    const METERS_PER_DEG_LAT = 111320.0;

    const els = {
        fencePill: document.getElementById("simFencePill"),
        phoneVal: document.getElementById("simPhoneVal"),
        signalVal: document.getElementById("simSignalVal"),
        distVal: document.getElementById("simDistVal"),
        coordsVal: document.getElementById("simCoordsVal"),
        fixVal: document.getElementById("simFixVal"),
        nmeaRmc: document.getElementById("simNmeaRmc"),
        nmeaGga: document.getElementById("simNmeaGga"),
        btnPatrol: document.getElementById("btnSimPatrol"),
        btnBreach: document.getElementById("btnSimBreach"),
        btnReset: document.getElementById("btnSimReset"),
        smsCommandForm: document.getElementById("smsCommandForm"),
        smsSenderInput: document.getElementById("smsSenderInput"),
        smsCommandInput: document.getElementById("smsCommandInput"),
        smsCmdStatus: document.getElementById("smsCmdStatus"),
        radiusRange: document.getElementById("simRadiusRange"),
        radiusLbl: document.getElementById("simRadiusLbl"),
        btnApplyRadius: document.getElementById("btnApplySimRadius"),
        atConsole: document.getElementById("simAtConsole"),
        alertCount: document.getElementById("simAlertCount"),
        smsFeed: document.getElementById("simSmsFeed"),
        leafletHost: document.getElementById("simLeafletMap"),
        fallbackCanvas: document.getElementById("simFallbackCanvas")
    };

    let useBackendApi = false;
    let patrolTimer = null;
    let patrolAngle = 0;
    let currentData = null;

    let map = null;
    let marker = null;
    let circle = null;
    let trailLine = null;

    // Browser-mode SIM fallback state when opened statically (e.g. Vercel without server.ps1)
    const localSim = {
        activePhone: "+919825011223",
        deviceId: "VDR-TRACKER-01",
        lat: VADODARA_CENTER.lat,
        lng: VADODARA_CENTER.lng,
        speedKmh: 22.0,
        courseDeg: 45.0,
        satellites: 10,
        csq: 25,
        rssiDbm: -63,
        fenceState: "INSIDE",
        distanceMeters: 0,
        circleFence: { lat: VADODARA_CENTER.lat, lng: VADODARA_CENTER.lng, radiusMeters: 1200, hysteresisMeters: 25 },
        emergencyContacts: [
            { name: "Mom (Primary)", phone: "+919876543210" },
            { name: "Dad", phone: "+919825099887" },
            { name: "Vadodara Emergency 108", phone: "+919909911223" }
        ],
        smsCounter: 40,
        alerts: [],
        atLogs: [
            { ts: "00:00:01", direction: "TX", line: "AT+CMGF=1" },
            { ts: "00:00:01", direction: "RX", line: "OK" },
            { ts: "00:00:02", direction: "TX", line: "AT+CNMI=2,2,0,0,0" },
            { ts: "00:00:02", direction: "RX", line: "OK" }
        ],
        trail: [{ lat: VADODARA_CENTER.lat, lng: VADODARA_CENTER.lng }]
    };

    function addLocalAt(dir, line) {
        localSim.atLogs.unshift({ ts: new Date().toTimeString().slice(0, 8), direction: dir, line });
        if (localSim.atLogs.length > 50) localSim.atLogs.pop();
    }

    function evalLocalSim(prevLat, prevLng) {
        const res = window.GeofenceCore.evaluateCircleFence(
            { lat: localSim.lat, lng: localSim.lng },
            localSim.circleFence,
            localSim.fenceState
        );
        localSim.distanceMeters = Number(res.distanceMeters.toFixed(2));
        const prev = localSim.fenceState;
        localSim.fenceState = res.state;
        const dLat = localSim.lat - prevLat;
        const dLng = localSim.lng - prevLng;
        if (Math.abs(dLat) > 1e-8 || Math.abs(dLng) > 1e-8) {
            localSim.courseDeg = Number((((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360).toFixed(1));
        }

        if ((prev === "INSIDE" && res.state === "OUTSIDE") || (prev === "OUTSIDE" && res.state === "INSIDE")) {
            const eventType = res.state === "OUTSIDE" ? "PERIMETER_EXIT" : "PERIMETER_ENTER";
            localSim.smsCounter += 1;
            const body = `[GEOFENCE ${eventType}]\nSIM: ${localSim.activePhone}\nPos: ${localSim.lat.toFixed(6)}, ${localSim.lng.toFixed(6)}\nDist: ${localSim.distanceMeters}m / ${localSim.circleFence.radiusMeters}m\nMap: https://maps.google.com/?q=${localSim.lat.toFixed(6)},${localSim.lng.toFixed(6)}`;
            addLocalAt("TX", `AT+CMGS="${localSim.emergencyContacts[0].phone}"`);
            addLocalAt("RX", `+CMGS: ${localSim.smsCounter} OK`);
            localSim.alerts.unshift({
                id: localSim.smsCounter,
                timestamp: new Date().toTimeString().slice(0, 8),
                eventType,
                recipient: localSim.emergencyContacts[0].phone,
                recipientName: localSim.emergencyContacts[0].name,
                lat: Number(localSim.lat.toFixed(6)),
                lng: Number(localSim.lng.toFixed(6)),
                body
            });
        }
    }

    function buildLocalSimData() {
        return {
            ...localSim,
            nmeaRmc: window.GeofenceCore.buildRmcSentence(localSim.lat, localSim.lng, localSim.speedKmh, localSim.courseDeg),
            nmeaGga: window.GeofenceCore.buildGgaSentence(localSim.lat, localSim.lng, localSim.satellites),
            smsSentCount: localSim.alerts.length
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
                const json = await res.json().catch(() => null);
                if (!res.ok) return { __error: (json && json.error) || `HTTP ${res.status}` };
                return json;
            } catch (_) {
                useBackendApi = false;
            }
        }
        return null;
    }

    async function moveSim(lat, lng, speedKmh = 24.0) {
        const remote = await apiCall("/api/simulate/move", "POST", { lat, lng, speedKmh, trackingSource: "HARDWARE_SIM" });
        if (remote && !remote.__error) {
            render(remote);
            return;
        }
        const pLat = localSim.lat;
        const pLng = localSim.lng;
        localSim.lat = lat;
        localSim.lng = lng;
        localSim.speedKmh = speedKmh;
        localSim.trail.push({ lat, lng });
        if (localSim.trail.length > 100) localSim.trail.shift();
        evalLocalSim(pLat, pLng);
        render(buildLocalSimData());
    }

    async function sendSmsQuery(fromNumber, text) {
        const norm = window.PhoneRelay.normalizePhone(fromNumber);
        const remote = await apiCall("/api/sms-command", "POST", { fromNumber: norm, text });
        if (remote) {
            if (remote.__error) {
                els.smsCmdStatus.textContent = remote.__error;
                els.smsCmdStatus.classList.add("error");
                return;
            }
            els.smsCmdStatus.classList.remove("error");
            els.smsCmdStatus.innerHTML = `SIM replied to <strong>${norm}</strong> with live Google Maps coordinates!`;
            render(remote);
            return;
        }

        // Static browser fallback
        const match = localSim.emergencyContacts.find((c) => c.phone === norm);
        addLocalAt("RX", `+CMT: "${norm}" | ${text}`);
        if (!match) {
            addLocalAt("SYS", `Ignored unauthorized SMS query from ${norm}`);
            els.smsCmdStatus.textContent = `Sender ${norm} is not in authorized Emergency Contacts`;
            els.smsCmdStatus.classList.add("error");
            render(buildLocalSimData());
            return;
        }
        els.smsCmdStatus.classList.remove("error");
        if (/\b(LOC|TRACK|WHERE)\b/i.test(text)) {
            localSim.smsCounter += 1;
            const body = `[LIVE TRACKER REPLY]\nDevice: ${localSim.deviceId} (${localSim.activePhone})\nPos: ${localSim.lat.toFixed(6)}, ${localSim.lng.toFixed(6)}\nSpeed: ${localSim.speedKmh.toFixed(1)} km/h\nMap: https://maps.google.com/?q=${localSim.lat.toFixed(6)},${localSim.lng.toFixed(6)}`;
            addLocalAt("TX", `AT+CMGS="${norm}"`);
            addLocalAt("RX", `+CMGS: ${localSim.smsCounter} OK`);
            localSim.alerts.unshift({
                id: localSim.smsCounter,
                timestamp: new Date().toTimeString().slice(0, 8),
                eventType: "LOC_REPLY",
                recipient: norm,
                recipientName: match.name,
                lat: Number(localSim.lat.toFixed(6)),
                lng: Number(localSim.lng.toFixed(6)),
                body
            });
            els.smsCmdStatus.innerHTML = `SIM replied to <strong>${norm}</strong> with live Google Maps coordinates!`;
        }
        render(buildLocalSimData());
    }

    function initMap() {
        if (typeof window.L !== "undefined") {
            try {
                map = window.L.map("simLeafletMap", { zoomControl: true }).setView(
                    [VADODARA_CENTER.lat, VADODARA_CENTER.lng],
                    14
                );
                window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
                    maxZoom: 19,
                    attribution: "&copy; OpenStreetMap | Vadodara"
                }).addTo(map);
                map.on("click", (e) => {
                    stopPatrol();
                    moveSim(e.latlng.lat, e.latlng.lng, 28.0);
                });
                return;
            } catch (_) {
                map = null;
            }
        }
        els.leafletHost.classList.add("hidden");
        els.fallbackCanvas.classList.remove("hidden");
    }

    function updateMap(data) {
        if (!map) {
            const c = els.fallbackCanvas;
            const ctx = c.getContext("2d");
            c.width = c.clientWidth || 360;
            c.height = c.clientHeight || 360;
            ctx.fillStyle = "#faf5eb";
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.fillStyle = "#2a2118";
            ctx.font = "12px monospace";
            ctx.fillText(`SIM ${data.activePhone}: ${data.lat.toFixed(5)}, ${data.lng.toFixed(5)}`, 14, 24);
            return;
        }
        const pos = [data.lat, data.lng];
        const color = data.fenceState === "OUTSIDE" ? "#b91c1c" : "#9a5b13";
        if (!marker) {
            marker = window.L.marker(pos, { draggable: true }).addTo(map);
            marker.on("dragend", () => {
                stopPatrol();
                const ll = marker.getLatLng();
                moveSim(ll.lat, ll.lng, 26.0);
            });
        } else {
            marker.setLatLng(pos);
        }
        marker.bindTooltip(`SIM: ${data.activePhone}`, { direction: "top" });

        const center = [data.circleFence.lat, data.circleFence.lng];
        if (!circle) {
            circle = window.L.circle(center, {
                radius: data.circleFence.radiusMeters,
                color,
                weight: 2.5,
                fillOpacity: 0.1
            }).addTo(map);
        } else {
            circle.setLatLng(center).setRadius(data.circleFence.radiusMeters).setStyle({ color });
        }

        const pts = (data.trail || []).map((p) => [p.lat, p.lng]);
        if (!trailLine) {
            trailLine = window.L.polyline(pts, { color: "#9a5b13", weight: 2.5, opacity: 0.7 }).addTo(map);
        } else {
            trailLine.setLatLngs(pts);
        }
    }

    function render(data) {
        currentData = data;
        els.phoneVal.textContent = data.activePhone;
        els.signalVal.textContent = `CSQ ${data.csq} (${data.rssiDbm} dBm)`;
        els.distVal.textContent = `${data.distanceMeters.toFixed(1)} m / ${data.circleFence.radiusMeters} m`;
        els.coordsVal.textContent = `${data.lat.toFixed(6)}, ${data.lng.toFixed(6)}`;
        els.fixVal.textContent = `${data.satellites} SATS · ${data.speedKmh.toFixed(1)} km/h`;
        els.nmeaRmc.textContent = data.nmeaRmc;
        els.nmeaGga.textContent = data.nmeaGga;
        els.radiusRange.value = data.circleFence.radiusMeters;
        els.radiusLbl.textContent = data.circleFence.radiusMeters;
        els.alertCount.textContent = String((data.alerts || []).length);

        if (data.fenceState === "OUTSIDE") {
            els.fencePill.textContent = "PERIMETER BREACHED";
            els.fencePill.style.background = "#fef2f2";
            els.fencePill.style.color = "#b91c1c";
            els.fencePill.style.borderColor = "#fca5a5";
        } else {
            els.fencePill.textContent = "INSIDE SAFE ZONE";
            els.fencePill.style.background = "#edf7f0";
            els.fencePill.style.color = "#245c3f";
            els.fencePill.style.borderColor = "#b7dec6";
        }

        els.atConsole.innerHTML = (data.atLogs || [])
            .map((l) => `<div class="at-${l.direction}">[${l.ts}] ${l.direction}: ${l.line}</div>`)
            .join("");

        if (!data.alerts || data.alerts.length === 0) {
            els.smsFeed.innerHTML = `<div class="empty-state">No SMS replies yet. Click <strong>Send SMS Query</strong> or trigger a perimeter breach.</div>`;
        } else {
            els.smsFeed.innerHTML = data.alerts
                .map((a) => `
                    <div class="sms-card">
                        <div class="sms-meta">
                            <span>#${a.id} · ${a.eventType} → ${a.recipient}</span>
                            <span>${a.timestamp}</span>
                        </div>
                        <pre>${a.body.replace(/</g, "&lt;")}</pre>
                        <a href="https://maps.google.com/?q=${a.lat},${a.lng}" target="_blank" rel="noopener">Open Location in Google Maps ↗</a>
                    </div>
                `)
                .join("");
        }

        updateMap(data);
    }

    function stopPatrol() {
        if (patrolTimer) {
            clearInterval(patrolTimer);
            patrolTimer = null;
            els.btnPatrol.textContent = "Patrol Demo";
        }
    }

    els.btnPatrol.addEventListener("click", () => {
        if (patrolTimer) { stopPatrol(); return; }
        els.btnPatrol.textContent = "Stop Patrol";
        patrolTimer = setInterval(() => {
            if (!currentData) return;
            patrolAngle += 0.25;
            const f = currentData.circleFence;
            const d = f.radiusMeters * (0.7 + 0.55 * Math.sin(patrolAngle * 0.6));
            const lat = f.lat + (Math.sin(patrolAngle) * d) / METERS_PER_DEG_LAT;
            const lng = f.lng + (Math.cos(patrolAngle) * d) / (METERS_PER_DEG_LAT * Math.cos((f.lat * Math.PI) / 180));
            moveSim(lat, lng, 32.0);
        }, 550);
    });

    els.btnBreach.addEventListener("click", () => {
        stopPatrol();
        if (!currentData) return;
        const f = currentData.circleFence;
        const lat = f.lat + (f.radiusMeters + 350) / METERS_PER_DEG_LAT;
        const lng = f.lng + 180 / (METERS_PER_DEG_LAT * Math.cos((f.lat * Math.PI) / 180));
        moveSim(lat, lng, 42.0);
        if (map) map.panTo([lat, lng]);
    });

    els.btnReset.addEventListener("click", async () => {
        stopPatrol();
        const remote = await apiCall("/api/reset", "POST");
        if (remote && !remote.__error) {
            render(remote);
        } else {
            localSim.lat = localSim.circleFence.lat;
            localSim.lng = localSim.circleFence.lng;
            localSim.fenceState = "INSIDE";
            localSim.alerts = [];
            localSim.trail = [{ lat: localSim.lat, lng: localSim.lng }];
            render(buildLocalSimData());
        }
        if (map) map.setView([VADODARA_CENTER.lat, VADODARA_CENTER.lng], 14);
    });

    els.smsCommandForm.addEventListener("submit", (e) => {
        e.preventDefault();
        sendSmsQuery(els.smsSenderInput.value, els.smsCommandInput.value);
    });

    els.radiusRange.addEventListener("input", () => {
        els.radiusLbl.textContent = els.radiusRange.value;
    });

    els.btnApplyRadius.addEventListener("click", async () => {
        const radiusMeters = Number(els.radiusRange.value);
        const remote = await apiCall("/api/fence", "POST", { circleFence: { radiusMeters } });
        if (remote && !remote.__error) {
            render(remote);
        } else {
            localSim.circleFence.radiusMeters = radiusMeters;
            evalLocalSim(localSim.lat, localSim.lng);
            render(buildLocalSimData());
        }
    });

    document.querySelectorAll(".mobile-tab").forEach((tab) => {
        tab.addEventListener("click", () => {
            const target = tab.dataset.target;
            document.querySelectorAll(".mobile-tab").forEach((t) => t.classList.remove("active"));
            tab.classList.add("active");
            document.querySelectorAll("[data-tab]").forEach((panel) => {
                panel.classList.toggle("active-mobile-tab", panel.dataset.tab === target);
            });
            if (target === "sim-map" && map) setTimeout(() => map.invalidateSize(), 60);
        });
    });

    async function init() {
        initMap();
        if (window.location.protocol.startsWith("http")) {
            try {
                const res = await fetch("/api/telemetry");
                if (res.ok) {
                    useBackendApi = true;
                    render(await res.json());
                    return;
                }
            } catch (_) {
                useBackendApi = false;
            }
        }
        render(buildLocalSimData());
    }

    init();
})();
