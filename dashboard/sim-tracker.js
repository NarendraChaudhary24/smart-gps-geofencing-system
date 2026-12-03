(function () {
    const VADODARA_CENTER = { lat: 22.307159, lng: 73.181219 };

    const els = {
        form: document.getElementById("simTrackForm"),
        phoneInput: document.getElementById("simPhoneInput"),
        phonePill: document.getElementById("simActivePhonePill"),
        coordsVal: document.getElementById("simCoordsVal"),
        leafletHost: document.getElementById("simLeafletMap"),
        fallbackCanvas: document.getElementById("simFallbackCanvas")
    };

    const knownLocations = {
        "+919825011223": { lat: 22.307159, lng: 73.181219 },
        "+919879144556": { lat: 22.309900, lng: 73.168800 },
        "+919909977889": { lat: 22.318500, lng: 73.189200 }
    };

    let map = null;
    let marker = null;
    let unsubscribeRelay = null;
    let activePhone = "+919825011223";
    let currentPos = { ...VADODARA_CENTER };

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
                return;
            } catch (_) {
                map = null;
            }
        }
        els.leafletHost.classList.add("hidden");
        els.fallbackCanvas.classList.remove("hidden");
    }

    function updateMapPosition(phone, lat, lng, recenter = true) {
        activePhone = phone;
        currentPos = { lat, lng };
        knownLocations[phone] = { lat, lng };

        els.phonePill.textContent = phone;
        els.coordsVal.textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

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
        marker.bindTooltip(`${phone}`, { permanent: true, direction: "top" });
        if (recenter) {
            map.setView(pos, 15);
        }
    }

    async function trackPhoneNumber(rawPhone) {
        const phone = window.PhoneRelay.normalizePhone(rawPhone);
        if (!phone || phone.length < 10) return;

        els.phoneInput.value = phone;

        // Subscribe to real-time PhoneRelay stream (ntfy.sh SSE) for live phone updates
        if (unsubscribeRelay) unsubscribeRelay();
        unsubscribeRelay = window.PhoneRelay.subscribePhoneLocation(phone, (payload) => {
            updateMapPosition(phone, payload.lat, payload.lng, true);
        });

        // Query local simulator API if running
        if (window.location.protocol.startsWith("http")) {
            try {
                const res = await fetch("/api/track-phone", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ phoneNumber: phone })
                });
                if (res.ok) {
                    const data = await res.json();
                    updateMapPosition(data.activePhone, data.lat, data.lng, true);
                    return;
                }
            } catch (_) {}
        }

        const pos = knownLocations[phone] || VADODARA_CENTER;
        updateMapPosition(phone, pos.lat, pos.lng, true);
    }

    els.form.addEventListener("submit", (e) => {
        e.preventDefault();
        trackPhoneNumber(els.phoneInput.value);
    });

    // Poll backend when running with local simulator so hardware/beacon updates show live
    setInterval(async () => {
        if (!window.location.protocol.startsWith("http")) return;
        try {
            const res = await fetch("/api/telemetry");
            if (res.ok) {
                const data = await res.json();
                if (data.activePhone === activePhone &&
                    (Math.abs(data.lat - currentPos.lat) > 1e-6 || Math.abs(data.lng - currentPos.lng) > 1e-6)) {
                    updateMapPosition(data.activePhone, data.lat, data.lng, true);
                }
            }
        } catch (_) {}
    }, 2500);

    initMap();
    const params = new URLSearchParams(window.location.search);
    trackPhoneNumber(params.get("phone") || els.phoneInput.value);
})();
