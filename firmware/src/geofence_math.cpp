#include "geofence_math.h"

#include <ctype.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

namespace geofence {

namespace {

constexpr double DEG_TO_RAD_FACTOR = 0.01745329251994329577;

double toRadians(double deg) {
    return deg * DEG_TO_RAD_FACTOR;
}

double parseNmeaCoord(const char* field, const char hemi) {
    if (!field || field[0] == '\0') {
        return 0.0;
    }
    double raw = strtod(field, nullptr);
    int degrees = static_cast<int>(raw / 100.0);
    double minutes = raw - (degrees * 100.0);
    double decimal = static_cast<double>(degrees) + (minutes / 60.0);
    if (hemi == 'S' || hemi == 'W') {
        decimal = -decimal;
    }
    return decimal;
}

int hexCharToInt(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    char u = static_cast<char>(toupper(static_cast<unsigned char>(c)));
    if (u >= 'A' && u <= 'F') return 10 + (u - 'A');
    return -1;
}

} // namespace

double haversineDistanceMeters(const GeoPoint& a, const GeoPoint& b) {
    const double dLat = toRadians(b.lat - a.lat);
    const double dLng = toRadians(b.lng - a.lng);
    const double lat1 = toRadians(a.lat);
    const double lat2 = toRadians(b.lat);

    const double sinHalfLat = sin(dLat * 0.5);
    const double sinHalfLng = sin(dLng * 0.5);

    const double h = (sinHalfLat * sinHalfLat) +
                     cos(lat1) * cos(lat2) * (sinHalfLng * sinHalfLng);
    const double clampedH = h > 1.0 ? 1.0 : (h < 0.0 ? 0.0 : h);
    return 2.0 * EARTH_RADIUS_M * atan2(sqrt(clampedH), sqrt(1.0 - clampedH));
}

FenceState evaluateCircleFence(
    const GeoPoint& position,
    const CircleFence& fence,
    FenceState previousState,
    double* outDistanceMeters
) {
    const double dist = haversineDistanceMeters(position, fence.center);
    if (outDistanceMeters) {
        *outDistanceMeters = dist;
    }

    const double hyst = fence.hysteresisMeters >= 0.0 ? fence.hysteresisMeters : 0.0;
    const double innerThreshold = fence.radiusMeters - hyst;
    const double outerThreshold = fence.radiusMeters + hyst;

    if (dist <= innerThreshold) {
        return FenceState::INSIDE;
    }
    if (dist > outerThreshold) {
        return FenceState::OUTSIDE;
    }
    if (previousState == FenceState::INSIDE || previousState == FenceState::OUTSIDE) {
        return previousState;
    }
    return dist <= fence.radiusMeters ? FenceState::INSIDE : FenceState::BUFFER_ZONE;
}

bool isPointInPolygon(const GeoPoint& position, const PolygonFence& polygon) {
    if (polygon.vertexCount < 3 || polygon.vertexCount > MAX_POLYGON_VERTICES) {
        return false;
    }

    bool inside = false;
    for (size_t i = 0, j = polygon.vertexCount - 1; i < polygon.vertexCount; j = i++) {
        const double yi = polygon.vertices[i].lat;
        const double xi = polygon.vertices[i].lng;
        const double yj = polygon.vertices[j].lat;
        const double xj = polygon.vertices[j].lng;

        const bool crossesY = ((yi > position.lat) != (yj > position.lat));
        if (crossesY) {
            const double intersectX =
                (xj - xi) * (position.lat - yi) / ((yj - yi) + 1e-15) + xi;
            if (position.lng < intersectX) {
                inside = !inside;
            }
        }
    }
    return inside;
}

bool verifyNmeaChecksum(const char* sentence) {
    if (!sentence || sentence[0] != '$') {
        return false;
    }
    uint8_t checksum = 0;
    size_t i = 1;
    while (sentence[i] != '\0' && sentence[i] != '*') {
        checksum ^= static_cast<uint8_t>(sentence[i]);
        ++i;
    }
    if (sentence[i] != '*' || sentence[i + 1] == '\0' || sentence[i + 2] == '\0') {
        return false;
    }
    const int hi = hexCharToInt(sentence[i + 1]);
    const int lo = hexCharToInt(sentence[i + 2]);
    if (hi < 0 || lo < 0) {
        return false;
    }
    const uint8_t expected = static_cast<uint8_t>((hi << 4) | lo);
    return checksum == expected;
}

bool parseRmcSentence(const char* sentence, GpsFix& outFix) {
    if (!verifyNmeaChecksum(sentence)) {
        return false;
    }
    if (strncmp(sentence, "$GPRMC", 6) != 0 && strncmp(sentence, "$GNRMC", 6) != 0) {
        return false;
    }

    char buf[128];
    strncpy(buf, sentence, sizeof(buf) - 1);
    buf[sizeof(buf) - 1] = '\0';

    // Strip checksum suffix
    char* star = strchr(buf, '*');
    if (star) {
        *star = '\0';
    }

    const char* fields[13] = {nullptr};
    size_t fieldIdx = 0;
    char* cursor = buf;
    fields[fieldIdx++] = cursor;
    while (*cursor != '\0' && fieldIdx < 13) {
        if (*cursor == ',') {
            *cursor = '\0';
            fields[fieldIdx++] = cursor + 1;
        }
        ++cursor;
    }

    if (fieldIdx < 9) {
        return false;
    }

    // Field 2: Status ('A' = active/valid, 'V' = void)
    const bool active = (fields[2] && fields[2][0] == 'A');
    outFix.valid = active;

    if (fields[1] && fields[1][0] != '\0') {
        strncpy(outFix.utcTime, fields[1], sizeof(outFix.utcTime) - 1);
        outFix.utcTime[sizeof(outFix.utcTime) - 1] = '\0';
    } else {
        outFix.utcTime[0] = '\0';
    }

    if (!active) {
        return true;
    }

    const char ns = (fields[4] && fields[4][0] != '\0') ? fields[4][0] : 'N';
    const char ew = (fields[6] && fields[6][0] != '\0') ? fields[6][0] : 'E';
    outFix.lat = parseNmeaCoord(fields[3], ns);
    outFix.lng = parseNmeaCoord(fields[5], ew);

    // Field 7: Speed over ground in knots -> convert to km/h
    const double knots = (fields[7] && fields[7][0] != '\0') ? strtod(fields[7], nullptr) : 0.0;
    outFix.speedKmh = knots * 1.852;

    // Field 8: Course over ground in degrees
    outFix.courseDeg = (fields[8] && fields[8][0] != '\0') ? strtod(fields[8], nullptr) : 0.0;
    return true;
}

} // namespace geofence
