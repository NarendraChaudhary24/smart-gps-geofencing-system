#include "gsm_sms.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace gsm {

namespace {
constexpr unsigned long AT_TIMEOUT_MS = 5000;
constexpr unsigned long SEND_TIMEOUT_MS = 15000;

void extractQuotedPhone(const char* line, char* outBuf, size_t maxLen) {
    const char* firstQuote = strchr(line, '"');
    if (!firstQuote) {
        outBuf[0] = '\0';
        return;
    }
    const char* secondQuote = strchr(firstQuote + 1, '"');
    if (!secondQuote || secondQuote <= firstQuote + 1) {
        outBuf[0] = '\0';
        return;
    }
    size_t len = static_cast<size_t>(secondQuote - (firstQuote + 1));
    if (len >= maxLen) len = maxLen - 1;
    memcpy(outBuf, firstQuote + 1, len);
    outBuf[len] = '\0';
}
} // namespace

GsmSmsGateway::GsmSmsGateway(HardwareSerial& serial, const char* recipientNumber)
    : serial_(serial),
      awaitingSmsBody_(false),
      smsCallback_(nullptr),
      state_(SmsState::IDLE),
      stateEnteredMs_(0),
      rssi_(0),
      sentCount_(0) {
    strncpy(defaultRecipient_, recipientNumber ? recipientNumber : "", sizeof(defaultRecipient_) - 1);
    defaultRecipient_[sizeof(defaultRecipient_) - 1] = '\0';
    strncpy(activeRecipient_, defaultRecipient_, sizeof(activeRecipient_) - 1);
    activeRecipient_[sizeof(activeRecipient_) - 1] = '\0';
    pendingMessage_[0] = '\0';
    incomingSender_[0] = '\0';
}

void GsmSmsGateway::begin(uint32_t baud, int8_t rxPin, int8_t txPin) {
    serial_.begin(baud, SERIAL_8N1, rxPin, txPin);
    delay(200);
    serial_.println("AT");
    delay(100);
    serial_.println("ATE0"); // Disable echo for deterministic AT parsing
    delay(100);
    serial_.println("AT+CMGF=1"); // Text SMS mode
    delay(100);
    serial_.println("AT+CNMI=2,2,0,0,0"); // Stream incoming SMS directly as +CMT
}

void GsmSmsGateway::onIncomingSms(SmsCommandCallback callback) {
    smsCallback_ = callback;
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

bool GsmSmsGateway::queueCustomSms(const char* recipient, const char* message) {
    if (state_ != SmsState::IDLE || !recipient || recipient[0] == '\0' || !message) {
        return false;
    }
    strncpy(activeRecipient_, recipient, sizeof(activeRecipient_) - 1);
    activeRecipient_[sizeof(activeRecipient_) - 1] = '\0';
    strncpy(pendingMessage_, message, sizeof(pendingMessage_) - 1);
    pendingMessage_[sizeof(pendingMessage_) - 1] = '\0';

    serial_.println("AT");
    state_ = SmsState::WAIT_AT_OK;
    stateEnteredMs_ = millis();
    return true;
}

bool GsmSmsGateway::queueBoundaryAlert(const AlertPayload& payload) {
    char msg[220];
    formatAlertMessage(payload, msg, sizeof(msg));
    return queueCustomSms(defaultRecipient_, msg);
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

void GsmSmsGateway::handleIdleLine(const char* line) {
    if (awaitingSmsBody_) {
        awaitingSmsBody_ = false;
        if (smsCallback_ && incomingSender_[0] != '\0') {
            smsCallback_(incomingSender_, line);
        }
        incomingSender_[0] = '\0';
        return;
    }

    if (strncmp(line, "+CMT:", 5) == 0) {
        extractQuotedPhone(line, incomingSender_, sizeof(incomingSender_));
        awaitingSmsBody_ = (incomingSender_[0] != '\0');
        return;
    }

    if (strncmp(line, "+CSQ:", 5) == 0) {
        int csq = atoi(line + 5);
        if (csq >= 0 && csq <= 31) {
            rssi_ = -113 + (csq * 2);
        }
    }
}

void GsmSmsGateway::poll() {
    const unsigned long now = millis();

    if (state_ == SmsState::IDLE) {
        char line[160];
        while (readLine(line, sizeof(line))) {
            handleIdleLine(line);
        }
        return;
    }

    const unsigned long timeout = (state_ == SmsState::WAIT_SEND_ACK) ? SEND_TIMEOUT_MS : AT_TIMEOUT_MS;
    if (now - stateEnteredMs_ > timeout) {
        state_ = SmsState::IDLE;
        return;
    }

    char line[160];
    while (readLine(line, sizeof(line))) {
        if (strncmp(line, "+CMT:", 5) == 0 || awaitingSmsBody_) {
            handleIdleLine(line);
            continue;
        }
        if (state_ == SmsState::WAIT_AT_OK && strstr(line, "OK") != nullptr) {
            serial_.println("AT+CMGF=1");
            state_ = SmsState::WAIT_CMGF_OK;
            stateEnteredMs_ = now;
        } else if (state_ == SmsState::WAIT_CMGF_OK && strstr(line, "OK") != nullptr) {
            serial_.print("AT+CMGS=\"");
            serial_.print(activeRecipient_);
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

bool GsmSmsGateway::pushCellularHttpJson(const char* apn, const char* url, const char* jsonBody) {
    if (state_ != SmsState::IDLE || !apn || !url || !jsonBody) {
        return false;
    }
    const size_t bodyLen = strlen(jsonBody);
    serial_.println("AT+SAPBR=3,1,\"Contype\",\"GPRS\"");
    delay(100);
    serial_.print("AT+SAPBR=3,1,\"APN\",\"");
    serial_.print(apn);
    serial_.println("\"");
    delay(100);
    serial_.println("AT+SAPBR=1,1");
    delay(400);
    serial_.println("AT+HTTPINIT");
    delay(150);
    serial_.println("AT+HTTPPARA=\"CID\",1");
    delay(100);
    serial_.print("AT+HTTPPARA=\"URL\",\"");
    serial_.print(url);
    serial_.println("\"");
    delay(100);
    serial_.println("AT+HTTPPARA=\"CONTENT\",\"application/json\"");
    delay(100);
    serial_.printf("AT+HTTPDATA=%u,3000\r\n", static_cast<unsigned int>(bodyLen));
    delay(150);
    serial_.print(jsonBody);
    delay(200);
    serial_.println("AT+HTTPACTION=1");
    delay(800);
    serial_.println("AT+HTTPTERM");
    delay(100);
    return true;
}

} // namespace gsm
