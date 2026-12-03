#include "gsm_sms.h"

#include <stdio.h>
#include <string.h>

namespace gsm {

namespace {
constexpr unsigned long AT_TIMEOUT_MS = 5000;
constexpr unsigned long SEND_TIMEOUT_MS = 15000;
} // namespace

GsmSmsGateway::GsmSmsGateway(HardwareSerial& serial, const char* recipientNumber)
    : serial_(serial),
      state_(SmsState::IDLE),
      stateEnteredMs_(0),
      rssi_(0),
      sentCount_(0) {
    strncpy(recipient_, recipientNumber ? recipientNumber : "", sizeof(recipient_) - 1);
    recipient_[sizeof(recipient_) - 1] = '\0';
    pendingMessage_[0] = '\0';
}

void GsmSmsGateway::begin(uint32_t baud, int8_t rxPin, int8_t txPin) {
    serial_.begin(baud, SERIAL_8N1, rxPin, txPin);
    delay(200);
    serial_.println("AT");
    delay(100);
    serial_.println("ATE0"); // Disable echo for deterministic AT parsing
    delay(100);
    serial_.println("AT+CMGF=1"); // Text SMS mode
}

size_t GsmSmsGateway::formatAlertMessage(const AlertPayload& payload, char* outBuf, size_t bufLen) {
    return static_cast<size_t>(snprintf(
        outBuf,
        bufLen,
        "[GEOFENCE %s]\n"
        "Device: %s\n"
        "Pos: %.6f, %.6f\n"
        "Dist: %.1fm / %.1fm\n"
        "Speed: %.1f km/h\n"
        "Map: https://maps.google.com/?q=%.6f,%.6f",
        payload.eventType,
        payload.deviceId,
        payload.position.lat,
        payload.position.lng,
        payload.distanceFromCenterM,
        payload.radiusM,
        payload.speedKmh,
        payload.position.lat,
        payload.position.lng
    ));
}

bool GsmSmsGateway::queueBoundaryAlert(const AlertPayload& payload) {
    if (state_ != SmsState::IDLE || recipient_[0] == '\0') {
        return false;
    }
    formatAlertMessage(payload, pendingMessage_, sizeof(pendingMessage_));
    serial_.println("AT");
    state_ = SmsState::WAIT_AT_OK;
    stateEnteredMs_ = millis();
    return true;
}

bool GsmSmsGateway::readLine(char* outBuf, size_t maxLen) {
    if (!serial_.available() || maxLen < 2) {
        return false;
    }
    size_t idx = 0;
    while (serial_.available() && idx < maxLen - 1) {
        char c = static_cast<char>(serial_.read());
        if (c == '\r') continue;
        if (c == '\n') {
            if (idx == 0) continue;
            break;
        }
        outBuf[idx++] = c;
        if (c == '>' && idx == 1) {
            break;
        }
    }
    outBuf[idx] = '\0';
    return idx > 0;
}

void GsmSmsGateway::drainResponses() {
    char line[96];
    while (readLine(line, sizeof(line))) {
        if (strncmp(line, "+CSQ:", 5) == 0) {
            int csq = atoi(line + 5);
            if (csq >= 0 && csq <= 31) {
                rssi_ = -113 + (csq * 2);
            }
        }
    }
}

void GsmSmsGateway::poll() {
    const unsigned long now = millis();

    if (state_ == SmsState::IDLE) {
        drainResponses();
        return;
    }

    const unsigned long timeout = (state_ == SmsState::WAIT_SEND_ACK) ? SEND_TIMEOUT_MS : AT_TIMEOUT_MS;
    if (now - stateEnteredMs_ > timeout) {
        state_ = SmsState::IDLE;
        return;
    }

    char line[96];
    while (readLine(line, sizeof(line))) {
        if (state_ == SmsState::WAIT_AT_OK && strstr(line, "OK") != nullptr) {
            serial_.println("AT+CMGF=1");
            state_ = SmsState::WAIT_CMGF_OK;
            stateEnteredMs_ = now;
        } else if (state_ == SmsState::WAIT_CMGF_OK && strstr(line, "OK") != nullptr) {
            serial_.print("AT+CMGS=\"");
            serial_.print(recipient_);
            serial_.println("\"");
            state_ = SmsState::WAIT_CMGS_PROMPT;
            stateEnteredMs_ = now;
        } else if (state_ == SmsState::WAIT_CMGS_PROMPT && strchr(line, '>') != nullptr) {
            serial_.print(pendingMessage_);
            serial_.write(0x1A); // Ctrl+Z terminates SMS body
            state_ = SmsState::WAIT_SEND_ACK;
            stateEnteredMs_ = now;
        } else if (state_ == SmsState::WAIT_SEND_ACK &&
                   (strstr(line, "+CMGS:") != nullptr || strstr(line, "OK") != nullptr)) {
            sentCount_++;
            state_ = SmsState::IDLE;
        } else if (strstr(line, "ERROR") != nullptr) {
            state_ = SmsState::IDLE;
        }
    }
}

} // namespace gsm
