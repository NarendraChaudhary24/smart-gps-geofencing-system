/**
 * Pure client-side geofence math & NMEA 0183 generator.
 * Mirrors firmware/src/geofence_math.cpp for 1:1 hardware/simulator parity.
 */
(function (global) {
    const EARTH_RADIUS_M = 6371000.0;
    const DEG_TO_RAD = Math.PI / 180.0;

    function haversineDistanceMeters(a, b) {
        const dLat = (b.lat - a.lat) * DEG_TO_RAD;
        const dLng = (b.lng - a.lng) * DEG_TO_RAD;
        const lat1 = a.lat * DEG_TO_RAD;
        const lat2 = b.lat * DEG_TO_RAD;

        const sinLat = Math.sin(dLat * 0.5);
        const sinLng = Math.sin(dLng * 0.5);
        const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
        const clamped = Math.min(1.0, Math.max(0.0, h));
        return 2.0 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(clamped), Math.sqrt(1.0 - clamped));
    }

    function evaluateCircleFence(pos, fence, previousState) {
        const dist = haversineDistanceMeters(pos, { lat: fence.lat, lng: fence.lng });
        const hyst = Math.max(0, fence.hysteresisMeters || 0);
        if (dist <= fence.radiusMeters - hyst) {
            return { state: "INSIDE", distanceMeters: dist };
        }
        if (dist > fence.radiusMeters + hyst) {
            return { state: "OUTSIDE", distanceMeters: dist };
        }
        if (previousState === "INSIDE" || previousState === "OUTSIDE") {
            return { state: previousState, distanceMeters: dist };
        }
        return {
            state: dist <= fence.radiusMeters ? "INSIDE" : "BUFFER_ZONE",
            distanceMeters: dist
        };
    }

    function isPointInPolygon(pos, vertices) {
        if (!Array.isArray(vertices) || vertices.length < 3) return false;
        let inside = false;
        for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
            const yi = vertices[i].lat;
            const xi = vertices[i].lng;
            const yj = vertices[j].lat;
            const xj = vertices[j].lng;
            const crosses = (yi > pos.lat) !== (yj > pos.lat);
            if (crosses) {
                const intersectX = ((xj - xi) * (pos.lat - yi)) / (yj - yi + 1e-15) + xi;
                if (pos.lng < intersectX) {
                    inside = !inside;
                }
            }
        }
        return inside;
    }

    function toNmeaCoord(decimalDeg, isLat) {
        const abs = Math.abs(decimalDeg);
        const deg = Math.floor(abs);
        const min = (abs - deg) * 60.0;
        const degStr = String(deg).padStart(isLat ? 2 : 3, "0");
        const minWhole = String(Math.floor(min)).padStart(2, "0");
        const minFrac = (min - Math.floor(min)).toFixed(4).slice(2);
        return `${degStr}${minWhole}.${minFrac}`;
    }

    function computeXorChecksum(body) {
        let sum = 0;
        for (let i = 0; i < body.length; i++) {
            sum ^= body.charCodeAt(i);
        }
        return sum.toString(16).toUpperCase().padStart(2, "0");
    }

    function buildRmcSentence(lat, lng, speedKmh, courseDeg) {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const time = `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}.00`;
        const date = `${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}${String(d.getUTCFullYear()).slice(-2)}`;
        const latField = toNmeaCoord(lat, true);
        const ns = lat >= 0 ? "N" : "S";
        const lngField = toNmeaCoord(lng, false);
        const ew = lng >= 0 ? "E" : "W";
        const knots = (speedKmh / 1.852).toFixed(2);
        const body = `GPRMC,${time},A,${latField},${ns},${lngField},${ew},${knots},${courseDeg.toFixed(1)},${date},,,A`;
        return `$${body}*${computeXorChecksum(body)}`;
    }

    function buildGgaSentence(lat, lng, satellites) {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const time = `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}.00`;
        const latField = toNmeaCoord(lat, true);
        const ns = lat >= 0 ? "N" : "S";
        const lngField = toNmeaCoord(lng, false);
        const ew = lng >= 0 ? "E" : "W";
        const body = `GPGGA,${time},${latField},${ns},${lngField},${ew},1,${String(satellites).padStart(2, "0")},0.9,215.4,M,-34.2,M,,`;
        return `$${body}*${computeXorChecksum(body)}`;
    }

    global.GeofenceCore = {
        haversineDistanceMeters,
        evaluateCircleFence,
        isPointInPolygon,
        buildRmcSentence,
        buildGgaSentence
    };
})(window);
