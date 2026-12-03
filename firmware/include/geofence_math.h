#ifndef GEOFENCE_MATH_H
#define GEOFENCE_MATH_H

#include <stddef.h>
#include <stdint.h>

namespace geofence {

static constexpr double EARTH_RADIUS_M = 6371000.0;
static constexpr size_t MAX_POLYGON_VERTICES = 16;

struct GeoPoint {
    double lat;
    double lng;
};

struct CircleFence {
    GeoPoint center;
    double radiusMeters;
    double hysteresisMeters; // Buffer zone to prevent GPS jitter false alerts
};

struct PolygonFence {
    GeoPoint vertices[MAX_POLYGON_VERTICES];
    size_t vertexCount;
};

enum class FenceState : uint8_t {
    UNKNOWN = 0,
    INSIDE = 1,
    BUFFER_ZONE = 2,
    OUTSIDE = 3
};

struct GpsFix {
    bool valid;
    double lat;
    double lng;
    double speedKmh;
    double courseDeg;
    uint8_t satellites;
    char utcTime[12]; // HHMMSS.ss
};

/**
 * Computes great-circle distance in meters using the Haversine formula.
 */
double haversineDistanceMeters(const GeoPoint& a, const GeoPoint& b);

/**
 * Evaluates a circular geofence with hysteresis around the perimeter threshold.
 * - distance <= (radius - hysteresis) -> INSIDE
 * - distance >  (radius + hysteresis) -> OUTSIDE
 * - in between -> preserves previous inside/outside side or reports BUFFER_ZONE
 */
FenceState evaluateCircleFence(
    const GeoPoint& position,
    const CircleFence& fence,
    FenceState previousState,
    double* outDistanceMeters = nullptr
);

/**
 * Ray-casting Point-in-Polygon test for arbitrary polygonal perimeters.
 */
bool isPointInPolygon(const GeoPoint& position, const PolygonFence& polygon);

/**
 * Validates NMEA 0183 XOR checksum (*XX) and parses a $GPRMC or $GNRMC sentence.
 */
bool verifyNmeaChecksum(const char* sentence);
bool parseRmcSentence(const char* sentence, GpsFix& outFix);

} // namespace geofence

#endif // GEOFENCE_MATH_H
