(function () {
    const VADODARA_CENTER = { lat: 22.307159, lng: 73.181219 };

    const els = {
        modeBadge: document.getElementById("connectionModeBadge"),
        lblActivePhone: document.getElementById("lblActivePhone"),
        phoneTrackForm: document.getElementById("phoneTrackForm"),
        phoneLookupInput: document.getElementById("phoneLookupInput"),
        phoneTrackNotice: document.getElementById("phoneTrackNotice"),
        registeredDevicesChips: document.getElementById("registeredDevicesChips"),
        btnUseMyGps: document.getElementById("btnUseMyGps"),
        phoneQrImg: document.getElementById("phoneQrImg"),
        relayStatusLabel: document.getElementById("relayStatusLabel"),
        phoneBeaconUrlInput: document.getElementById("phoneBeaconUrlInput"),
        btnCopyBeaconUrl: document.getElementById("btnCopyBeaconUrl"),
        btnWhatsappPhoneLink: document.getElementById("btnWhatsappPhoneLink"),
        gmapsLinkForm: document.getElementById("gmapsLinkForm"),
        gmapsLinkInput: document.getElementById("gmapsLinkInput"),
        coords: document.getElementById("valCoords"),
        source: document.getElementById("valSource"),
        leafletHost: document.getElementById("leafletMap"),
        fallbackCanvas: document.getElementById("geofenceMap"),
        emergencyContactsList: document.getElementById("emergencyContactsList"),
        addContactForm: document.getElementById("addContactForm"),
        newContactName: document.getElementById("newContactName"),
        newContactPhone: document.getElementById("newContactPhone"),
        liveMapShareInput: document.getElementById("liveMapShareInput"),
        btnCopyMapLink: document.getElementById("btnCopyMapLink"),
        emergencyNoteInput: document.getElementById("emergencyNoteInput"),
        btnSendEmergencyMsg: document.getElementById("btnSendEmergencyMsg"),
        btnSimulateFall: document.getElementById("btnSimulateFall"),
        btnSimulateLocSms: document.getElementById("btnSimulateLocSms"),
        mobileSmsFallback: document.getElementById("mobileSmsFallback"),
        valAlertCount: document.getElementById("valAlertCount"),
        smsFeed: document.getElementById("smsFeed")
    };

    let useBackendApi = false;
    let gpsWatchId = null;
    let unsubscribeRelay = null;
    let subscribedPhone = null;
    let currentTelemetry = null;
    let leafletMap = null;
    let leafletMarker = null;

    const localState = {
        activePhone: "+919825011223",
        deviceId: "VDR-PHONE-01",
        trackingSource: "SIMULATED",
        accuracyMeters: 5.0,
        lat: VADODARA_CENTER.lat,
        lng: VADODARA_CENTER.lng,
        devices: [
            { phoneNumber: "+919825011223", deviceId: "VDR-PHONE-01", trackingSource: "SIMULATED", accuracyMeters: 5, lat: 22.307159, lng: 73.181219 },
            { phoneNumber: "+919879144556", deviceId: "VDR-BIKE-02", trackingSource: "SIMULATED", accuracyMeters: 5, lat: 22.309900, lng: 73.168800 },
            { phoneNumber: "+919909977889", deviceId: "VDR-CAR-03", trackingSource: "SIMULATED", accuracyMeters: 5, lat: 22.318500, lng: 73.189200 }
        ],
        emergencyContacts: [
            { name: "Mom (Primary)", phone: "+919876543210" },
            { name: "Dad", phone: "+919825099887" },
            { name: "Vadodara Emergency 108", phone: "+919909911223" }
        ],
        smsCounter: 40,
        alerts: []
    };

    function normalizePhone(phone) {
        return window.PhoneRelay.normalizePhone(phone);
    }

    function buildGoogleMapsUrl(lat, lng) {
        return `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
    }

    function buildBeaconFullUrl(phone) {
        const base = window.location.href.split("?")[0].replace(/index\.html$/i, "");
        const prefix = base.endsWith("/") ? base : base.replace(/[^/]+$/, "");
        return `${prefix}beacon.html?phone=${encodeURIComponent(phone)}`;
    }

    function buildLiveMapShareUrl(data) {
        if (window.location.protocol.startsWith("http")) {
            const url = new URL(window.location.href.split("?")[0]);
            url.searchParams.set("phone", data.activePhone);
            url.searchParams.set("lat", data.lat.toFixed(6));
            url.searchParams.set("lng", data.lng.toFixed(6));
            return url.toString();
        }
        return buildGoogleMapsUrl(data.lat, data.lng);
    }

    function buildEmergencyShareText(data, noteText) {
        const gmap = buildGoogleMapsUrl(data.lat, data.lng);
        const liveMap = buildLiveMapShareUrl(data);
        return (
            `${noteText}\n` +
            `Phone: ${data.activePhone}\n` +
            `Google Maps: ${gmap}` +
            (liveMap !== gmap ? `\nLive Tracker Map: ${liveMap}` : "")
        );
    }

    function showNotice(htmlMsg, isError = false) {
        els.phoneTrackNotice.innerHTML = htmlMsg;
        els.phoneTrackNotice.classList.toggle("error", isError);
    }

    function ensureRelaySubscription(phone) {
        const norm = normalizePhone(phone);
        if (!norm || subscribedPhone === norm) return;
        subscribedPhone = norm;
        if (unsubscribeRelay) unsubscribeRelay();

        els.relayStatusLabel.textContent = `Listening for Phone GPS (${norm})...`;
        unsubscribeRelay = window.PhoneRelay.subscribePhoneLocation(
            norm,
            (payload) => {
                // Received real coordinates from the phone's Mobile Beacon or Google Maps update!
                els.relayStatusLabel.textContent = `LIVE PHONE SYNCED (${payload.trackingSource} · ±${Math.round(payload.accuracyMeters || 10)}m)`;
                apiTrackPhone(norm, payload.lat, payload.lng, {
                    trackingSource: payload.trackingSource || "PHONE_GPS_LIVE",
                    accuracyMeters: payload.accuracyMeters || 10,
                    skipRelayPublish: true
                });
                if (payload.fallDetected) {
                    apiSendEmergencyMsg(`Phone Fall/Accident detected (${(payload.dropHeightMeters || 2.0).toFixed(1)}m)`);
                }
            },
            (status) => {
                if (status === "connected" && currentTelemetry?.trackingSource === "SIMULATED") {
                    els.relayStatusLabel.textContent = `Cloud Relay Ready — open link on your PHONE (${norm})`;
                }
            }
        );
    }

    async function apiCall(path, method, payload) {
        if (useBackendApi) {
            try {
                const res = await fetch(path, {
                    method,
                    headers: payload ? { "Content-Type": "application/json" } : undefined,
                    body: payload ? JSON.stringify(payload) : undefined
                });
                if (res.ok) return await res.json();
            } catch (_) {
                useBackendApi = false;
            }
        }
        return null;
    }

    function buildLocalTelemetry() {
        return {
            ...localState,
            smsSentCount: localState.alerts.length
        };
    }

    async function apiTrackPhone(phoneRaw, customLat, customLng, opts = {}) {
        const phone = normalizePhone(phoneRaw);
        if (!phone || phone.length < 10) {
            showNotice("Please enter a valid 10-digit or E.164 phone number (e.g. <code>+919825011223</code>).", true);
            return;
        }

        ensureRelaySubscription(phone);

        const hasCoords = customLat !== undefined && customLng !== undefined;
        if (hasCoords && !opts.skipRelayPublish) {
            window.PhoneRelay.publishPhoneLocation(phone, {
                lat: customLat,
                lng: customLng,
                accuracyMeters: opts.accuracyMeters || 10,
                trackingSource: opts.trackingSource || "LIVE_DEVICE_GPS"
            }).catch(() => {});
        }

        const payload = { phoneNumber: phone };
        if (hasCoords) {
            payload.lat = customLat;
            payload.lng = customLng;
            payload.trackingSource = opts.trackingSource || "LIVE_DEVICE_GPS";
            payload.accuracyMeters = opts.accuracyMeters || 8;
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
                trackingSource: hasCoords ? (opts.trackingSource || "LIVE_DEVICE_GPS") : "SIMULATED",
                accuracyMeters: opts.accuracyMeters || 8,
                lat: hasCoords ? customLat : VADODARA_CENTER.lat,
                lng: hasCoords ? customLng : VADODARA_CENTER.lng
            };
            localState.devices.push(found);
        } else if (hasCoords) {
            found.lat = customLat;
            found.lng = customLng;
            found.trackingSource = opts.trackingSource || "LIVE_DEVICE_GPS";
            found.accuracyMeters = opts.accuracyMeters || 8;
        }

        localState.activePhone = found.phoneNumber;
        localState.deviceId = found.deviceId;
        localState.trackingSource = found.trackingSource;
        localState.accuracyMeters = found.accuracyMeters;
        localState.lat = found.lat;
        localState.lng = found.lng;
        const tele = buildLocalTelemetry();
        renderTelemetry(tele);
        if (leafletMap) leafletMap.setView([tele.lat, tele.lng], 15);
    }

    async function apiMove(lat, lng) {
        const remote = await apiCall("/api/simulate/move", "POST", { lat, lng, trackingSource: "SIMULATED" });
        if (remote) { renderTelemetry(remote); return; }

        localState.lat = lat;
        localState.lng = lng;
        localState.trackingSource = "SIMULATED";
        const dev = localState.devices.find((d) => d.phoneNumber === localState.activePhone);
        if (dev) { dev.lat = lat; dev.lng = lng; }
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

    function updateMobileSmsLink(data, noteText) {
        const phones = (data.emergencyContacts || []).map((c) => c.phone).filter(Boolean);
        if (phones.length === 0) return;
        const smsText = buildEmergencyShareText(data, noteText);
        els.mobileSmsFallback.href = `sms:${phones.join(",")}?body=${encodeURIComponent(smsText)}`;
        els.mobileSmsFallback.classList.remove("hidden");
    }

    async function apiSendEmergencyMsg(noteText) {
        const liveMapUrl = currentTelemetry ? buildLiveMapShareUrl(currentTelemetry) : "";
        const remote = await apiCall("/api/send-emergency-msg", "POST", { message: noteText, liveMapUrl });
        if (remote) {
            updateMobileSmsLink(remote, noteText);
            renderTelemetry(remote);
            return;
        }

        const gmapUrl = buildGoogleMapsUrl(localState.lat, localState.lng);
        const liveUrl = buildLiveMapShareUrl(localState);
        localState.emergencyContacts.forEach((c) => {
            localState.smsCounter += 1;
            const body =
                `[EMERGENCY LIVE LOCATION]\n` +
                `Phone: ${localState.activePhone}\n` +
                `Note: ${noteText}\n` +
                `Coords: ${localState.lat.toFixed(6)}, ${localState.lng.toFixed(6)}\n` +
                `Google Maps: ${gmapUrl}\n` +
                `Live Map: ${liveUrl}`;
            localState.alerts.unshift({
                id: localState.smsCounter,
                timestamp: new Date().toTimeString().slice(0, 8),
                eventType: "EMERGENCY_MSG",
                recipient: c.phone,
                recipientName: c.name,
                lat: Number(localState.lat.toFixed(6)),
                lng: Number(localState.lng.toFixed(6)),
                body
            });
        });
        const tele = buildLocalTelemetry();
        updateMobileSmsLink(tele, noteText);
        renderTelemetry(tele);
    }

    async function apiSimulateFall() {
        const remote = await apiCall("/api/simulate/accident", "POST", { dropHeightMeters: 2.4, impactG: 4.2 });
        if (remote) {
            updateMobileSmsLink(remote, "Phone fall detected (2.4m)");
            renderTelemetry(remote);
            return;
        }
        await apiSendEmergencyMsg("Phone fall/accident detected (2.4m drop)");
    }

    async function apiSimulateLocQuery() {
        const firstContact = currentTelemetry?.emergencyContacts?.[0]?.phone || "+919876543210";
        const remote = await apiCall("/api/sms-command", "POST", { fromNumber: firstContact, text: "LOC" });
        if (remote) {
            renderTelemetry(remote);
            return;
        }
        const gmapUrl = buildGoogleMapsUrl(localState.lat, localState.lng);
        localState.smsCounter += 1;
        localState.alerts.unshift({
            id: localState.smsCounter,
            timestamp: new Date().toTimeString().slice(0, 8),
            eventType: "LOC_REPLY",
            recipient: firstContact,
            recipientName: "Authorized Query",
            lat: Number(localState.lat.toFixed(6)),
            lng: Number(localState.lng.toFixed(6)),
            body: `[LIVE TRACKER REPLY]\nDevice: ${localState.deviceId} (${localState.activePhone})\nPos: ${localState.lat.toFixed(6)}, ${localState.lng.toFixed(6)}\nMap: ${gmapUrl}`
        });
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
                    attribution: "&copy; OpenStreetMap | Vadodara"
                }).addTo(leafletMap);

                leafletMap.on("click", (e) => {
                    stopLiveGps();
                    apiMove(e.latlng.lat, e.latlng.lng);
                });
                return;
            } catch (_) {
                leafletMap = null;
            }
        }
        els.leafletHost.classList.add("hidden");
        els.fallbackCanvas.classList.remove("hidden");
    }

    function updateMap(data) {
        if (!leafletMap) {
            const canvas = els.fallbackCanvas;
            const ctx = canvas.getContext("2d");
            const w = canvas.clientWidth || 360;
            const h = canvas.clientHeight || 360;
            canvas.width = w;
            canvas.height = h;
            ctx.fillStyle = "#faf5eb";
            ctx.fillRect(0, 0, w, h);
            ctx.beginPath();
            ctx.arc(w / 2, h / 2, 8, 0, Math.PI * 2);
            ctx.fillStyle = "#2f6f4e";
            ctx.fill();
            ctx.fillStyle = "#2a2118";
            ctx.font = "12px monospace";
            ctx.fillText(`${data.activePhone} (${data.lat.toFixed(5)}, ${data.lng.toFixed(5)})`, 14, 24);
            return;
        }
        const pos = [data.lat, data.lng];
        if (!leafletMarker) {
            leafletMarker = window.L.marker(pos, { draggable: true }).addTo(leafletMap);
            leafletMarker.on("dragend", () => {
                stopLiveGps();
                const ll = leafletMarker.getLatLng();
                apiMove(ll.lat, ll.lng);
            });
        } else {
            leafletMarker.setLatLng(pos);
        }
        leafletMarker.bindTooltip(`${data.activePhone} (${data.trackingSource || "SIM"})`, { direction: "top" });
    }

    function renderTelemetry(data) {
        currentTelemetry = data;
        els.modeBadge.textContent = useBackendApi ? "SIMULATOR + CLOUD" : "CLOUD RELAY READY";
        els.lblActivePhone.textContent = data.activePhone;
        if (document.activeElement !== els.phoneLookupInput) {
            els.phoneLookupInput.value = data.activePhone;
        }
        els.coords.textContent = `${data.lat.toFixed(6)}, ${data.lng.toFixed(6)}`;
        els.source.textContent = data.trackingSource || "SIMULATED";
        els.valAlertCount.textContent = String(data.smsSentCount || (data.alerts || []).length);

        const beaconFullUrl = buildBeaconFullUrl(data.activePhone);
        if (els.phoneBeaconUrlInput.value !== beaconFullUrl) {
            els.phoneBeaconUrlInput.value = beaconFullUrl;
            els.phoneQrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(beaconFullUrl)}`;
            const phoneDigits = data.activePhone.replace(/[^\d]/g, "");
            els.btnWhatsappPhoneLink.href = `https://wa.me/${phoneDigits}?text=${encodeURIComponent("Open this link on the phone to share live Phone GPS:\n" + beaconFullUrl)}`;
        }

        const shareUrl = buildLiveMapShareUrl(data);
        els.liveMapShareInput.value = shareUrl;
        const noteText = els.emergencyNoteInput.value.trim() || "Emergency live location";
        const shareBody = buildEmergencyShareText(data, noteText);

        if (data.trackingSource === "PHONE_GPS_LIVE") {
            const lowAcc = (data.accuracyMeters || 10) > 250;
            showNotice(
                `Receiving <strong>Phone GPS</strong> for <strong>${data.activePhone}</strong> (±${Math.round(data.accuracyMeters || 10)}m).` +
                (lowAcc ? " Low accuracy (Wi-Fi/IP estimate) — turn on Phone GPS outdoors or open Beacon on your smartphone." : ""),
                lowAcc
            );
        } else if (data.trackingSource === "GOOGLE_MAPS_LINK") {
            showNotice(`Tracking <strong>${data.activePhone}</strong> from pasted <strong>Google Maps location</strong>.`);
        } else if (data.trackingSource === "LIVE_DEVICE_GPS") {
            const lowAcc = (data.accuracyMeters || 10) > 250;
            showNotice(
                `Reading <strong>this device's browser GPS</strong> (±${Math.round(data.accuracyMeters || 10)}m) for <strong>${data.activePhone}</strong>.` +
                (lowAcc ? " Laptop Wi-Fi/IP location can be kilometers off — open the Mobile Beacon link on your PHONE for exact GPS!" : " To track a separate phone, open Mobile Beacon on that phone."),
                lowAcc
            );
        } else {
            showNotice(`<strong>${data.activePhone}</strong> is in simulated mode. To track your real phone, open the <strong>Mobile Beacon link</strong> above on your phone or paste a <strong>Google Maps link</strong>.`);
        }

        els.registeredDevicesChips.innerHTML = (data.devices || [])
            .map((d) => `<button class="chip-btn ${d.phoneNumber === data.activePhone ? "active" : ""}" data-phone="${d.phoneNumber}" type="button">${d.phoneNumber}</button>`)
            .join("");
        els.registeredDevicesChips.querySelectorAll(".chip-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                stopLiveGps();
                apiTrackPhone(btn.dataset.phone);
            });
        });

        els.emergencyContactsList.innerHTML = (data.emergencyContacts || [])
            .map((c) => {
                const digits = c.phone.replace(/[^\d]/g, "");
                const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(shareBody)}`;
                const smsUrl = `sms:${c.phone}?body=${encodeURIComponent(shareBody)}`;
                return `
                    <div class="contact-item">
                        <div><strong>${c.name}</strong><span>${c.phone}</span></div>
                        <div class="contact-actions">
                            <a class="mini-share-btn" href="${smsUrl}" title="Send SMS with live map link">SMS</a>
                            <a class="mini-share-btn wa" href="${waUrl}" target="_blank" rel="noopener" title="Share live map link on WhatsApp">WhatsApp</a>
                            <button class="remove-btn" data-remove-phone="${c.phone}" type="button" title="Remove">✕</button>
                        </div>
                    </div>
                `;
            })
            .join("");
        els.emergencyContactsList.querySelectorAll(".remove-btn").forEach((btn) => {
            btn.addEventListener("click", () => apiContactAction("remove", "", btn.dataset.removePhone));
        });

        if (!data.alerts || data.alerts.length === 0) {
            els.smsFeed.innerHTML = `<div class="empty-state">No messages sent yet. Click <strong>Send Live Map Link to All Emergency Contacts</strong> above or use SMS/WhatsApp next to any contact.</div>`;
        } else {
            els.smsFeed.innerHTML = data.alerts
                .map((a) => `
                    <div class="sms-card">
                        <div class="sms-meta">
                            <span>#${a.id} → ${a.recipientName || a.recipient} (${a.recipient})</span>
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

    function stopLiveGps() {
        if (gpsWatchId !== null && navigator.geolocation) {
            navigator.geolocation.clearWatch(gpsWatchId);
            gpsWatchId = null;
            els.btnUseMyGps.textContent = "Use This Device GPS";
        }
    }

    els.phoneTrackForm.addEventListener("submit", (e) => {
        e.preventDefault();
        stopLiveGps();
        apiTrackPhone(els.phoneLookupInput.value);
    });

    els.gmapsLinkForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        stopLiveGps();
        const raw = els.gmapsLinkInput.value.trim();
        if (!raw) return;
        try {
            showNotice("Reading Google Maps coordinates...");
            const parsed = await window.PhoneRelay.parseGoogleMapsLocation(raw);
            const phone = els.phoneLookupInput.value || currentTelemetry?.activePhone || "+919825011223";
            await apiTrackPhone(phone, parsed.lat, parsed.lng, {
                trackingSource: "GOOGLE_MAPS_LINK",
                accuracyMeters: 5
            });
            els.gmapsLinkInput.value = "";
        } catch (err) {
            showNotice(err.message, true);
        }
    });

    els.btnUseMyGps.addEventListener("click", () => {
        if (gpsWatchId !== null) {
            stopLiveGps();
            return;
        }
        if (!navigator.geolocation) {
            showNotice("Browser Geolocation is not supported on this device.", true);
            return;
        }
        if (!window.isSecureContext) {
            showNotice("GPS requires HTTPS (like Vercel) or <code>http://localhost:8080</code>.", true);
            return;
        }
        els.btnUseMyGps.textContent = "Stop Device GPS";
        gpsWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                const phone = els.phoneLookupInput.value || currentTelemetry?.activePhone || "+919825011223";
                apiTrackPhone(phone, pos.coords.latitude, pos.coords.longitude, {
                    trackingSource: "LIVE_DEVICE_GPS",
                    accuracyMeters: pos.coords.accuracy || 10
                });
            },
            (err) => {
                stopLiveGps();
                showNotice(`Could not read device GPS: ${err.message}`, true);
            },
            { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
        );
    });

    els.btnCopyBeaconUrl.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(els.phoneBeaconUrlInput.value);
            els.btnCopyBeaconUrl.textContent = "Copied!";
            setTimeout(() => { els.btnCopyBeaconUrl.textContent = "Copy"; }, 1500);
        } catch (_) {}
    });

    els.btnCopyMapLink.addEventListener("click", async () => {
        const val = els.liveMapShareInput.value;
        if (!val) return;
        try {
            await navigator.clipboard.writeText(val);
            els.btnCopyMapLink.textContent = "Copied!";
            setTimeout(() => { els.btnCopyMapLink.textContent = "Copy Link"; }, 1500);
        } catch (_) {
            els.liveMapShareInput.select();
            document.execCommand("copy");
        }
    });

    els.emergencyNoteInput.addEventListener("input", () => {
        if (currentTelemetry) renderTelemetry(currentTelemetry);
    });

    els.addContactForm.addEventListener("submit", (e) => {
        e.preventDefault();
        apiContactAction("add", els.newContactName.value.trim(), els.newContactPhone.value.trim());
        els.newContactName.value = "";
        els.newContactPhone.value = "";
    });

    els.btnSendEmergencyMsg.addEventListener("click", () => {
        apiSendEmergencyMsg(els.emergencyNoteInput.value.trim() || "Emergency live location");
    });

    els.btnSimulateFall.addEventListener("click", apiSimulateFall);
    els.btnSimulateLocSms.addEventListener("click", apiSimulateLocQuery);

    document.querySelectorAll(".mobile-tab").forEach((tab) => {
        tab.addEventListener("click", () => {
            const target = tab.dataset.target;
            document.querySelectorAll(".mobile-tab").forEach((t) => t.classList.remove("active"));
            tab.classList.add("active");
            document.querySelectorAll("[data-tab]").forEach((panel) => {
                panel.classList.toggle("active-mobile-tab", panel.dataset.tab === target);
            });
            if (target === "location" && leafletMap) {
                setTimeout(() => leafletMap.invalidateSize(), 60);
            }
        });
    });

    async function init() {
        initMap();
        const params = new URLSearchParams(window.location.search);
        const qPhone = params.get("phone");
        const qLat = parseFloat(params.get("lat"));
        const qLng = parseFloat(params.get("lng"));

        if (window.location.protocol.startsWith("http")) {
            try {
                const res = await fetch("/api/telemetry");
                if (res.ok) {
                    useBackendApi = true;
                    const data = await res.json();
                    renderTelemetry(data);
                    ensureRelaySubscription(qPhone || data.activePhone);
                    if (qPhone && !Number.isNaN(qLat) && !Number.isNaN(qLng)) {
                        await apiTrackPhone(qPhone, qLat, qLng, { trackingSource: "SHARED_MAP_LINK" });
                    }
                    setInterval(async () => {
                        if (gpsWatchId !== null) return;
                        try {
                            const r = await fetch("/api/telemetry");
                            if (r.ok) renderTelemetry(await r.json());
                        } catch (_) {}
                    }, 3000);
                    return;
                }
            } catch (_) {
                useBackendApi = false;
            }
        }

        if (qPhone && !Number.isNaN(qLat) && !Number.isNaN(qLng)) {
            await apiTrackPhone(qPhone, qLat, qLng, { trackingSource: "SHARED_MAP_LINK" });
        } else {
            renderTelemetry(buildLocalTelemetry());
            ensureRelaySubscription(localState.activePhone);
        }
    }

    init();
})();
