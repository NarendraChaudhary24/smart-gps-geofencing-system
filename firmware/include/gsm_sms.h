#ifndef GSM_SMS_H
#define GSM_SMS_H

#include <Arduino.h>
#include "geofence_math.h"

namespace gsm {

enum class SmsState : uint8_t {
    IDLE = 0,
    WAIT_AT_OK,
    WAIT_CMGF_OK,
    WAIT_CMGS_PROMPT,
    WAIT_SEND_ACK
};

struct AlertPayload {
    const char* deviceId;
    const char* eventType; // "PERIMETER_EXIT" or "PERIMETER_ENTER"
    geofence::GeoPoint position;
    double distanceFromCenterM;
    double radiusM;
    double speedKmh;
    int rssiDbm;
};

using SmsCommandCallback = void (*)(const char* senderNumber, const char* body);

class GsmSmsGateway {
public:
    GsmSmsGateway(HardwareSerial& serial, const char* recipientNumber);

    void begin(uint32_t baud = 9600, int8_t rxPin = 26, int8_t txPin = 27);
    void onIncomingSms(SmsCommandCallback callback);

    bool queueBoundaryAlert(const AlertPayload& payload);
    bool queueCustomSms(const char* recipient, const char* message);
    void poll();

    /** Pushes JSON telemetry over cellular GPRS/LTE HTTP (SIM800L / SIM7600). */
    bool pushCellularHttpJson(const char* apn, const char* url, const char* jsonBody);

    bool isBusy() const { return state_ != SmsState::IDLE; }
    int lastSignalRssi() const { return rssi_; }
    uint32_t sentCount() const { return sentCount_; }

    /** Formats human-readable SMS body with Google Maps deep link. */
    static size_t formatAlertMessage(const AlertPayload& payload, char* outBuf, size_t bufLen);

private:
    void handleIdleLine(const char* line);
    bool readLine(char* outBuf, size_t maxLen);

    HardwareSerial& serial_;
    char defaultRecipient_[24];
    char activeRecipient_[24];
    char pendingMessage_[220];
    char incomingSender_[24];
    bool awaitingSmsBody_;
    SmsCommandCallback smsCallback_;
    SmsState state_;
    unsigned long stateEnteredMs_;
    int rssi_;
    uint32_t sentCount_;
};

} // namespace gsm

#endif // GSM_SMS_H
