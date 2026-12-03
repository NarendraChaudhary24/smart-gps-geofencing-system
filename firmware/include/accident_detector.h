#ifndef ACCIDENT_DETECTOR_H
#define ACCIDENT_DETECTOR_H

#include <stdint.h>

namespace safety {

enum class ImpactPhase : uint8_t {
    NORMAL = 0,
    FREE_FALL = 1,
    IMPACT_WINDOW = 2,
    ACCIDENT_TRIGGERED = 3
};

struct AccelThresholds {
    double freeFallMaxG;        // e.g., 0.35 g
    double impactMinG;          // e.g., 2.80 g
    double minDropHeightMeters; // e.g., 1.20 m
    uint32_t minFreeFallMs;     // e.g., 200 ms
    uint32_t impactWindowMs;    // e.g., 1000 ms after free-fall ends
};

struct AccidentEvent {
    bool triggered;
    double estimatedDropMeters;
    double peakImpactG;
    uint32_t freeFallDurationMs;
};

/**
 * Two-stage physics-based free-fall + impact detector (MPU6050 / ADXL345).
 * Estimates drop height via h = 0.5 * g * t_fall^2 and confirms impact spike.
 */
class AccidentDetector {
public:
    explicit AccidentDetector(const AccelThresholds& thresholds);

    AccidentEvent update(double axG, double ayG, double azG, uint32_t nowMs);
    void reset();

    ImpactPhase phase() const { return phase_; }
    double lastMagnitudeG() const { return lastMagG_; }

private:
    AccelThresholds cfg_;
    ImpactPhase phase_;
    uint32_t freeFallStartMs_;
    uint32_t freeFallEndMs_;
    uint32_t freeFallDurationMs_;
    double peakImpactG_;
    double lastMagG_;
};

} // namespace safety

#endif // ACCIDENT_DETECTOR_H
