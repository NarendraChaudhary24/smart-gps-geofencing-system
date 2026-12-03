#include "accident_detector.h"

#include <math.h>

namespace safety {

namespace {
constexpr double GRAVITY_MS2 = 9.80665;
} // namespace

AccidentDetector::AccidentDetector(const AccelThresholds& thresholds)
    : cfg_(thresholds),
      phase_(ImpactPhase::NORMAL),
      freeFallStartMs_(0),
      freeFallEndMs_(0),
      freeFallDurationMs_(0),
      peakImpactG_(0.0),
      lastMagG_(1.0) {}

void AccidentDetector::reset() {
    phase_ = ImpactPhase::NORMAL;
    freeFallStartMs_ = 0;
    freeFallEndMs_ = 0;
    freeFallDurationMs_ = 0;
    peakImpactG_ = 0.0;
}

AccidentEvent AccidentDetector::update(double axG, double ayG, double azG, uint32_t nowMs) {
    AccidentEvent evt{false, 0.0, 0.0, 0};
    lastMagG_ = sqrt(axG * axG + ayG * ayG + azG * azG);

    switch (phase_) {
        case ImpactPhase::NORMAL: {
            if (lastMagG_ <= cfg_.freeFallMaxG) {
                phase_ = ImpactPhase::FREE_FALL;
                freeFallStartMs_ = nowMs;
                freeFallDurationMs_ = 0;
                peakImpactG_ = lastMagG_;
            } else if (lastMagG_ >= cfg_.impactMinG * 1.4) {
                // High-G direct crash (e.g., sudden road collision without long free-fall)
                phase_ = ImpactPhase::ACCIDENT_TRIGGERED;
                evt.triggered = true;
                evt.peakImpactG = lastMagG_;
                evt.estimatedDropMeters = 0.0;
                evt.freeFallDurationMs = 0;
            }
            break;
        }

        case ImpactPhase::FREE_FALL: {
            if (lastMagG_ <= cfg_.freeFallMaxG) {
                freeFallDurationMs_ = nowMs - freeFallStartMs_;
            } else {
                freeFallDurationMs_ = nowMs - freeFallStartMs_;
                if (freeFallDurationMs_ >= cfg_.minFreeFallMs) {
                    freeFallEndMs_ = nowMs;
                    phase_ = ImpactPhase::IMPACT_WINDOW;
                    peakImpactG_ = lastMagG_;
                } else {
                    reset();
                }
            }
            break;
        }

        case ImpactPhase::IMPACT_WINDOW: {
            if (lastMagG_ > peakImpactG_) {
                peakImpactG_ = lastMagG_;
            }
            const double tSec = static_cast<double>(freeFallDurationMs_) / 1000.0;
            const double dropMeters = 0.5 * GRAVITY_MS2 * tSec * tSec;

            if (peakImpactG_ >= cfg_.impactMinG && dropMeters >= cfg_.minDropHeightMeters) {
                phase_ = ImpactPhase::ACCIDENT_TRIGGERED;
                evt.triggered = true;
                evt.estimatedDropMeters = dropMeters;
                evt.peakImpactG = peakImpactG_;
                evt.freeFallDurationMs = freeFallDurationMs_;
            } else if (nowMs - freeFallEndMs_ > cfg_.impactWindowMs) {
                reset();
            }
            break;
        }

        case ImpactPhase::ACCIDENT_TRIGGERED:
            break;
    }

    return evt;
}

} // namespace safety
