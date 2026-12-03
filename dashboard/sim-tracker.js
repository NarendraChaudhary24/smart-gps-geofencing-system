(function () {
    const VADODARA_CENTER = { lat: 22.307159, lng: 73.181219 };

    const els = {
        form: document.getElementById("simTrackForm"),
        phoneInput: document.getElementById("simPhoneInput"),
        btnThisPhoneGps: document.getElementById("btnSimThisPhoneGps"),
        btnSendBeaconToPhone: document.getElementById("btnSendBeaconToPhone"),
        statusNotice: document.getElementById("simStatusNotice"),
        phonePill: document.getElementById("simActivePhonePill"),
        coordsVal: document.getElementById("simCoordsVal"),
        accVal: document.getElementById("simAccVal"),
        leafletHost: document.getElementById("simLeafletMap"),
        fallbackCanvas: document.getElementById("simFallbackCanvas")
    };

    let map = null;
    let marker = null;
    let accuracyCircle = null;
    let unsubscribeRelay = null;
    let gpsWatchId = null;
    let activePhone = "+919825011223";
    let hasLiveFix = false;
    let currentPos = null;

    function buildBeaconUrl(phone) {
        const base = window.location.href.split("?")[0].replace(/sim-tracker\.html$/i, "");
        const prefix = base.endsWith("/") ? base : base.replace(/[^/]+$/, "");
        return `${prefix}beacon.html?phone=${encodeURIComponent(phone)}`;
    }

    function setNotice(html, isError = false) {
        els.statusNotice.innerHTML = html;
        els.statusNotice.classList.toggle("error", isError);
    }

    function initMap() {
        if (typeof window.L !== "undefined") {
            try {
                map = window.L.map("simLeafletMap", { zoomControl: true }).setView(
                    [VADODARA_CENTER.lat, VADODARA_CENTER.lng],
                    13
                );
                window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
                    maxZoom: 19,
                    attribution: "&copy; OpenStreetMap | Vadodara"
                }).addTo(map);
                return;
            } catch (_) {
                map = null;
            }
        }
        els.leafletHost.classList.add("hidden");
        els.fallbackCanvas.classList.remove("hidden");
    }

    function clearMapPin() {
        hasLiveFix = false;
        currentPos = null;
        els.coordsVal.textContent = "Waiting for GPS...";
        els.accVal.textContent = "—";
        els.phonePill.textContent = `${activePhone} · WAITING`;
        if (marker && map) {
            map.removeLayer(marker);
            marker = null;
        }
        if (accuracyCircle && map) {
            map.removeLayer(accuracyCircle);
            accuracyCircle = null;
        }
    }

    function updateMapPosition(phone, lat, lng, accuracyMeters = 10, sourceLabel = "LIVE GPS", recenter = true) {
        activePhone = phone;
        hasLiveFix = true;
        currentPos = { lat, lng };

        const accRound = Math.round(accuracyMeters || 10);
        els.phonePill.textContent = `${phone} · LIVE`;
        els.coordsVal.textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
        els.accVal.textContent = `±${accRound} m`;

        if (accRound > 250) {
            setNotice(
                `Showing approximate Wi-Fi/IP location (±${accRound} m) from <strong>${sourceLabel}</strong>. For exact street accuracy (±10 m), open <a href="${buildBeaconUrl(phone)}" target="_blank" rel="noopener">Phone Beacon</a> on your smartphone with GPS ON.`,
                true
            );
        } else {
            setNotice(
                `Live location locked for <strong>${phone}</strong> via <strong>${sourceLabel}</strong> (±${accRound} m accuracy).`
            );
        }

        if (!map) {
            const c = els.fallbackCanvas;
            const ctx = c.getContext("2d");
            c.width = c.clientWidth || 360;
            c.height = c.clientHeight || 360;
            ctx.fillStyle = "#faf5eb";
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.beginPath();
            ctx.arc(c.width / 2, c.height / 2, 8, 0, Math.PI * 2);
            ctx.fillStyle = "#9a5b13";
            ctx.fill();
            ctx.fillStyle = "#2a2118";
            ctx.font = "13px monospace";
            ctx.fillText(`${phone}: ${lat.toFixed(6)}, ${lng.toFixed(6)}`, 16, 28);
            return;
        }

        const pos = [lat, lng];
        if (!marker) {
            marker = window.L.marker(pos).addTo(map);
        } else {
            marker.setLatLng(pos);
        }
        marker.bindTooltip(`${phone} (±${accRound}m)`, { permanent: true, direction: "top" });

        if (!accuracyCircle) {
            accuracyCircle = window.L.circle(pos, {
                radius: Math.min(2000, Math.max(10, accRound)),
                color: accRound > 250 ? "#b91c1c" : "#2f6f4e",
                weight: 1.5,
                fillOpacity: 0.1
            }).addTo(map);
        } else {
            accuracyCircle.setLatLng(pos).setRadius(Math.min(2000, Math.max(10, accRound)));
        }

        if (recenter) {
            map.setView(pos, accRound > 500 ? 13 : 16);
        }
    }

    async function trackPhoneNumber(rawPhone) {
        const phone = window.PhoneRelay.normalizePhone(rawPhone);
        if (!phone || phone.length < 10) {
            setNotice("Please enter a valid 10-digit phone number (e.g. +919825011223).", true);
            return;
        }

        activePhone = phone;
        els.phoneInput.value = phone;
        clearMapPin();

        const beaconUrl = buildBeaconUrl(phone);
        const digits = phone.replace(/[^\d]/g, "");
        els.btnSendBeaconToPhone.href = `https://wa.me/${digits}?text=${encodeURIComponent("Open this link on your phone and tap Start Live Phone GPS:\n" + beaconUrl)}`;

        setNotice(
            `Listening for real GPS from <strong>${phone}</strong>… Open <a href="${beaconUrl}" target="_blank" rel="noopener">this Beacon link</a> on that phone (or click <strong>Send Link to Phone</strong>).`
        );

        // 1. Subscribe to live PhoneRelay cloud stream (immediate poll + SSE)
        if (unsubscribeRelay) unsubscribeRelay();
        unsubscribeRelay = window.PhoneRelay.subscribePhoneLocation(phone, (payload) => {
            updateMapPosition(
                phone,
                payload.lat,
                payload.lng,
                payload.accuracyMeters || 10,
                payload.trackingSource || "PHONE_GPS_LIVE",
                true
            );
        });

        // 2. Also check local simulator server ONLY if it has a real non-simulated fix for this phone
        if (window.location.protocol.startsWith("http")) {
            try {
                const res = await fetch("/api/track-phone", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ phoneNumber: phone })
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data.trackingSource && data.trackingSource !== "SIMULATED") {
                        updateMapPosition(data.activePhone, data.lat, data.lng, data.accuracyMeters || 10, data.trackingSource, true);
                    }
                }
            } catch (_) {}
        }
    }

    els.form.addEventListener("submit", (e) => {
        e.preventDefault();
        trackPhoneNumber(els.phoneInput.value);
    });

    els.btnThisPhoneGps.addEventListener("click", () => {
        if (gpsWatchId !== null && navigator.geolocation) {
            navigator.geolocation.clearWatch(gpsWatchId);
            gpsWatchId = null;
            els.btnThisPhoneGps.textContent = "Share This Phone's GPS";
            return;
        }
        if (!navigator.geolocation) {
            setNotice("Geolocation is not supported by this browser.", true);
            return;
        }
        if (!window.isSecureContext) {
            setNotice("GPS requires HTTPS (Vercel) or http://localhost:8080.", true);
            return;
        }

        const phone = window.PhoneRelay.normalizePhone(els.phoneInput.value) || activePhone;
        els.btnThisPhoneGps.textContent = "Stop Sharing GPS";
        setNotice(`Acquiring fresh GPS fix for <strong>${phone}</strong>…`);

        gpsWatchId = navigator.geolocation.watchPosition(
            async (pos) => {
                const lat = pos.coords.latitude;
                const lng = pos.coords.longitude;
                const acc = pos.coords.accuracy || 10;
                updateMapPosition(phone, lat, lng, acc, "THIS_DEVICE_GPS", true);
                window.PhoneRelay.publishPhoneLocation(phone, {
                    lat,
                    lng,
                    accuracyMeters: acc,
                    speedKmh: pos.coords.speed ? pos.coords.speed * 3.6 : 0,
                    trackingSource: "PHONE_GPS_LIVE"
                }).catch(() => {});
            },
            (err) => {
                setNotice(`GPS Error (${err.code}): ${err.message}`, true);
                els.btnThisPhoneGps.textContent = "Share This Phone's GPS";
                gpsWatchId = null;
            },
            { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
        );
    });

    // Poll local server if running so hardware /api/beacon updates reflect automatically
    setInterval(async () => {
        if (!window.location.protocol.startsWith("http") || gpsWatchId !== null) return;
        try {
            const res = await fetch("/api/telemetry");
            if (res.ok) {
                const data = await res.json();
                if (data.activePhone === activePhone &&
                    data.trackingSource &&
                    data.trackingSource !== "SIMULATED" &&
                    (!currentPos || Math.abs(data.lat - currentPos.lat) > 1e-6 || Math.abs(data.lng - currentPos.lng) > 1e-6)) {
                    updateMapPosition(data.activePhone, data.lat, data.lng, data.accuracyMeters || 10, data.trackingSource, true);
                }
            }
        } catch (_) {}
    }, 2500);

    initMap();
    const params = new URLSearchParams(window.location.search);
    trackPhoneNumber(params.get("phone") || els.phoneInput.value);
})();
