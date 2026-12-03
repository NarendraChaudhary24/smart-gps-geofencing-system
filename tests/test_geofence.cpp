#include <cassert>
#include <cmath>
#include <cstdio>

#include "../firmware/include/geofence_math.h"

using namespace geofence;

namespace {

void testHaversineDistance() {
    GeoPoint center{28.613939, 77.209021};
    // ~111.19 meters north per 0.001 deg latitude
    GeoPoint north111m{28.614939, 77.209021};
    double d = haversineDistanceMeters(center, north111m);
    assert(std::fabs(d - 111.19) < 1.5);
    std::printf("[PASS] testHaversineDistance (%.2fm)\n", d);
}

void testCircleFenceHysteresis() {
    CircleFence fence{{28.613939, 77.209021}, 200.0, 15.0};
    GeoPoint insidePt{28.614500, 77.209021};   // ~62m
    GeoPoint bufferPt{28.615740, 77.209021};   // ~200.3m (within 185m..215m)
    GeoPoint outsidePt{28.616100, 77.209021};  // ~240m

    FenceState s1 = evaluateCircleFence(insidePt, fence, FenceState::UNKNOWN);
    assert(s1 == FenceState::INSIDE);

    // Moving into buffer while previously INSIDE stays INSIDE (prevents jitter alerts)
    FenceState s2 = evaluateCircleFence(bufferPt, fence, s1);
    assert(s2 == FenceState::INSIDE);

    // Crossing beyond radius + hysteresis flips to OUTSIDE
    FenceState s3 = evaluateCircleFence(outsidePt, fence, s2);
    assert(s3 == FenceState::OUTSIDE);

    // Moving back into buffer while previously OUTSIDE stays OUTSIDE
    FenceState s4 = evaluateCircleFence(bufferPt, fence, s3);
    assert(s4 == FenceState::OUTSIDE);

    std::printf("[PASS] testCircleFenceHysteresis\n");
}

void testPolygonFence() {
    PolygonFence poly{};
    poly.vertexCount = 4;
    poly.vertices[0] = {28.610, 77.205};
    poly.vertices[1] = {28.610, 77.215};
    poly.vertices[2] = {28.620, 77.215};
    poly.vertices[3] = {28.620, 77.205};

    assert(isPointInPolygon({28.615, 77.210}, poly) == true);
    assert(isPointInPolygon({28.625, 77.210}, poly) == false);
    std::printf("[PASS] testPolygonFence\n");
}

void testNmeaParsing() {
    // Valid GPRMC sentence with valid XOR checksum (*04)
    const char* validRmc =
        "$GPRMC,161530.00,A,2836.8363,N,07712.5413,E,14.5,090.0,021226,,,A*0E";
    GpsFix fix{};
    // Compute expected checksum dynamically for the test fixture check
    uint8_t xorSum = 0;
    for (const char* p = validRmc + 1; *p && *p != '*'; ++p) {
        xorSum ^= static_cast<uint8_t>(*p);
    }
    char dynamicSentence[128];
    std::snprintf(dynamicSentence, sizeof(dynamicSentence),
                  "$GPRMC,161530.00,A,2836.8363,N,07712.5413,E,14.5,090.0,021226,,,A*%02X",
                  xorSum);

    assert(verifyNmeaChecksum(dynamicSentence) == true);
    assert(parseRmcSentence(dynamicSentence, fix) == true);
    assert(fix.valid == true);
    assert(std::fabs(fix.lat - 28.613938) < 0.0001);
    assert(std::fabs(fix.lng - 77.209022) < 0.0001);
    assert(std::fabs(fix.speedKmh - (14.5 * 1.852)) < 0.01);

    // Tampered checksum must fail
    char badSentence[128];
    std::snprintf(badSentence, sizeof(badSentence),
                  "$GPRMC,161530.00,A,2836.8363,N,07712.5413,E,14.5,090.0,021226,,,A*FF");
    assert(verifyNmeaChecksum(badSentence) == false);

    std::printf("[PASS] testNmeaParsing\n");
}

} // namespace

int main() {
    testHaversineDistance();
    testCircleFenceHysteresis();
    testPolygonFence();
    testNmeaParsing();
    std::printf("All C++ geofence engine tests passed!\n");
    return 0;
}
