/**
 * Shared Phone-to-Laptop Live GPS Relay (ntfy.sh SSE/HTTPS) & Google Maps Link Parser.
 * Enables real cross-device Phone GPS -> Laptop Vadodara Map tracking on HTTPS (Vercel)
 * without requiring user accounts or database keys.
 */
(function (global) {
    const NTFY_BASE = "https://ntfy.sh";
    const TOPIC_SALT = "vadodara-gps-sos-v1:";

    function normalizePhone(phone) {
        const clean = String(phone || "").replace(/[\s\-\(\)]/g, "");
        if (/^0([6-9]\d{9})$/.test(clean)) return "+91" + clean.slice(1);
        if (/^91([6-9]\d{9})$/.test(clean)) return "+" + clean;
        if (/^([6-9]\d{9})$/.test(clean)) return "+91" + clean;
        if (/^\d{10,15}$/.test(clean)) return "+" + clean;
        return clean;
    }

    function fnv1aHex(str) {
        let h1 = 0x811c9dc5;
        let h2 = 0x01000193;
        for (let i = 0; i < str.length; i++) {
            const c = str.charCodeAt(i);
            h1 ^= c;
            h1 = Math.imul(h1, 0x01000193);
            h2 ^= (c + i);
            h2 = Math.imul(h2, 0x85ebca6b);
        }
        return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
    }

    async function computePhoneTopic(phoneRaw) {
        const norm = normalizePhone(phoneRaw);
        const input = TOPIC_SALT + norm;
        if (global.crypto && global.crypto.subtle && global.TextEncoder) {
            try {
                const buf = await global.crypto.subtle.digest("SHA-256", new global.TextEncoder().encode(input));
                const hex = Array.from(new Uint8Array(buf))
                    .map((b) => b.toString(16).padStart(2, "0"))
                    .join("");
                return "vdr-gps-" + hex.slice(0, 20);
            } catch (_) {}
        }
        return "vdr-gps-" + fnv1aHex(input);
    }

    async function publishPhoneLocation(phoneRaw, payload) {
        const topic = await computePhoneTopic(phoneRaw);
        const body = JSON.stringify({
            phoneNumber: normalizePhone(phoneRaw),
            lat: Number(payload.lat),
            lng: Number(payload.lng),
            accuracyMeters: Number(payload.accuracyMeters || 10),
            speedKmh: Number(payload.speedKmh || 0),
            trackingSource: payload.trackingSource || "PHONE_GPS_CLOUD",
            fallDetected: Boolean(payload.fallDetected),
            dropHeightMeters: Number(payload.dropHeightMeters || 0),
            impactG: Number(payload.impactG || 1.0),
            ts: Date.now()
        });

        const res = await fetch(`${NTFY_BASE}/${topic}`, {
            method: "POST",
            body
        });
        if (!res.ok) {
            throw new Error(`Relay HTTP ${res.status}`);
        }
        return topic;
    }

    function subscribePhoneLocation(phoneRaw, onUpdate, onStatus) {
        let es = null;
        let closed = false;

        computePhoneTopic(phoneRaw).then(async (topic) => {
            if (closed) return;
            if (onStatus) onStatus("connecting", topic);

            let lastTs = 0;
            const handleEnvelope = (envelope) => {
                if (envelope.event !== "message" || !envelope.message) return;
                try {
                    const payload = JSON.parse(envelope.message);
                    if (typeof payload.lat === "number" && typeof payload.lng === "number") {
                        if (!payload.ts || payload.ts >= lastTs) {
                            lastTs = payload.ts || Date.now();
                            onUpdate(payload, topic);
                        }
                    }
                } catch (_) {}
            };

            // Immediate poll of recent history so latest phone coordinate loads instantly
            try {
                const pollRes = await fetch(`${NTFY_BASE}/${topic}/json?poll=1&since=12h`);
                if (pollRes.ok && !closed) {
                    const text = await pollRes.text();
                    text.split("\n").filter(Boolean).forEach((line) => {
                        try { handleEnvelope(JSON.parse(line)); } catch (_) {}
                    });
                }
            } catch (_) {}

            if (closed) return;
            es = new global.EventSource(`${NTFY_BASE}/${topic}/sse?since=10m`);
            es.onopen = () => {
                if (onStatus) onStatus("connected", topic);
            };
            es.onmessage = (evt) => {
                try {
                    handleEnvelope(JSON.parse(evt.data));
                } catch (_) {}
            };
            es.onerror = () => {
                if (onStatus) onStatus("reconnecting", topic);
            };
        });

        return function unsubscribe() {
            closed = true;
            if (es) {
                es.close();
                es = null;
            }
        };
    }

    function extractCoordsFromText(text) {
        const raw = String(text || "").trim();
        if (!raw) return null;

        // 1. Google Maps place pin syntax: !3dLAT!4dLNG
        const placeMatch = raw.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
        if (placeMatch) {
            return { lat: parseFloat(placeMatch[1]), lng: parseFloat(placeMatch[2]) };
        }

        // 2. Query parameter: ?q=lat,lng or &query=lat,lng or ll=lat,lng
        const queryMatch = raw.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)/i);
        if (queryMatch) {
            return { lat: parseFloat(queryMatch[1]), lng: parseFloat(queryMatch[2]) };
        }

        // 3. Path @lat,lng,zoom
        const atMatch = raw.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
        if (atMatch) {
            return { lat: parseFloat(atMatch[1]), lng: parseFloat(atMatch[2]) };
        }

        // 4. Plain "lat, lng"
        const plainMatch = raw.match(/^\s*(-?\d{1,2}\.\d+)\s*[,\s]\s*(-?\d{1,3}\.\d+)\s*$/);
        if (plainMatch) {
            return { lat: parseFloat(plainMatch[1]), lng: parseFloat(plainMatch[2]) };
        }

        return null;
    }

    async function parseGoogleMapsLocation(input) {
        const direct = extractCoordsFromText(input);
        if (direct && Math.abs(direct.lat) <= 90 && Math.abs(direct.lng) <= 180) {
            return { ...direct, resolvedUrl: input.trim() };
        }

        const trimmed = String(input || "").trim();
        if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl)\//i.test(trimmed)) {
            const res = await fetch(`/api/resolve-maps?url=${encodeURIComponent(trimmed)}`);
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.error || `Could not resolve short Maps link (HTTP ${res.status})`);
            }
            const data = await res.json();
            if (typeof data.lat === "number" && typeof data.lng === "number") {
                return data;
            }
        }

        throw new Error("Could not find coordinates. Paste a Google Maps link (e.g. https://maps.google.com/?q=22.307,73.181 or maps.app.goo.gl/...) or 'lat, lng'.");
    }

    global.PhoneRelay = {
        normalizePhone,
        computePhoneTopic,
        publishPhoneLocation,
        subscribePhoneLocation,
        extractCoordsFromText,
        parseGoogleMapsLocation
    };
})(window);
