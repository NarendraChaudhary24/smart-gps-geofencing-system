#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <ArduinoJson.h>

#include "geofence_math.h"
#include "gsm_sms.h"
#include "accident_detector.h"

// Hardware pin assignments (ESP32 DevKit v1)
constexpr int GPS_RX_PIN = 16;   // Connect to NEO-6M TX
constexpr int GPS_TX_PIN = 17;   // Connect to NEO-6M RX
constexpr int GSM_RX_PIN = 26;   // Connect to SIM800L TX
constexpr int GSM_TX_PIN = 27;   // Connect to SIM800L RX
constexpr int ALERT_LED_PIN = 2; // Onboard status / SOS LED

// Device & Vadodara Tracking Configuration
constexpr char DEVICE_ID[] = "VDR-TRACKER-01";
constexpr char DEVICE_PHONE[] = "+919825011223";
constexpr char PRIMARY_ALERT_PHONE[] = "+919876543210";
constexpr unsigned long ALERT_COOLDOWN_MS = 15000;

// Emergency Contact Number List for Accident / Fall SOS Broadcast
constexpr const char* EMERGENCY_CONTACTS[] = {
    "+919876543210",
    "+919825099887",
    "+919909911223"
};
constexpr size_t EMERGENCY_CONTACT_COUNT =
    sizeof(EMERGENCY_CONTACTS) / sizeof(EMERGENCY_CONTACTS[0]);

constexpr char WIFI_SSID[] = "Vadodara-Geofence-AP";
constexpr char WIFI_PASS[] = "geofence123";

HardwareSerial gpsSerial(2);
HardwareSerial gsmSerial(1);
gsm::GsmSmsGateway smsGateway(gsmSerial, PRIMARY_ALERT_PHONE);
WebServer httpServer(80);

// Default circular geofence centered in Vadodara, Gujarat (Sayajigunj / Alkapuri)
geofence::CircleFence activeFence = {
    {22.307159, 73.181219},
    1200.0, // 1.2 km perimeter threshold
    25.0    // 25m hysteresis buffer
};

// Free-fall & Accident Detector (triggers if fall >= 1.2m followed by >= 2.8G impact)
safety::AccidentDetector accidentDetector({
    0.35, // freeFallMaxG
    2.80, // impactMinG
    1.20, // minDropHeightMeters
    200,  // minFreeFallMs
    1000  // impactWindowMs
});

geofence::GpsFix latestFix = {true, 22.307159, 73.181219, 0.0, 0.0, 9, ""};
geofence::FenceState currentFenceState = geofence::FenceState::INSIDE;
double currentDistanceM = 0.0;
unsigned long lastAlertSentMs = 0;

// Emergency SOS sequential broadcast state
bool sosBroadcastActive = false;
size_t sosNextContactIdx = 0;
safety::AccidentEvent lastAccidentEvt{false, 0.0, 0.0, 0};

char nmeaLine[128];
size_t nmeaIdx = 0;

const char* fenceStateLabel(geofence::FenceState state) {
    switch (state) {
        case geofence::FenceState::INSIDE: return "INSIDE";
        case geofence::FenceState::BUFFER_ZONE: return "BUFFER_ZONE";
        case geofence::FenceState::OUTSIDE: return "OUTSIDE";
        default: return "UNKNOWN";
    }
}

void triggerSosBroadcast(const safety::AccidentEvent& evt) {
    lastAccidentEvt = evt;
    sosBroadcastActive = true;
    sosNextContactIdx = 0;
    digitalWrite(ALERT_LED_PIN, HIGH);
    Serial.printf("[SOS] Accident/Fall detected! Drop=%.2fm Peak=%.2fG\n",
                  evt.estimatedDropMeters, evt.peakImpactG);
}

void processSosBroadcastQueue() {
    if (!sosBroadcastActive || smsGateway.isBusy()) {
        return;
    }
    if (sosNextContactIdx >= EMERGENCY_CONTACT_COUNT) {
        sosBroadcastActive = false;
        accidentDetector.reset();
        return;
    }

    const char* contact = EMERGENCY_CONTACTS[sosNextContactIdx];
    char smsText[220];
    snprintf(
        smsText,
        sizeof(smsText),
        "[SOS ACCIDENT ALERT]\n"
        "Phone: %s (%s)\n"
        "Drop: %.2fm | Impact: %.1fG\n"
        "Last Pos: %.6f, %.6f\n"
        "Map: https://maps.google.com/?q=%.6f,%.6f",
        DEVICE_PHONE,
        DEVICE_ID,
        lastAccidentEvt.estimatedDropMeters,
        lastAccidentEvt.peakImpactG,
        latestFix.lat,
        latestFix.lng,
        latestFix.lat,
        latestFix.lng
    );

    gsmSerial.println("AT+CMGF=1");
    delay(60);
    gsmSerial.print("AT+CMGS=\"");
    gsmSerial.print(contact);
    gsmSerial.println("\"");
    delay(100);
    gsmSerial.print(smsText);
    gsmSerial.write(0x1A);

    Serial.printf("[SOS] Dispatched last-location SMS to %s\n", contact);
    sosNextContactIdx++;
}

void handleTelemetryGet() {
    JsonDocument doc;
    doc["deviceId"] = DEVICE_ID;
    doc["phoneNumber"] = DEVICE_PHONE;
    doc["city"] = "Vadodara, GJ";
    doc["fixValid"] = latestFix.valid;
    doc["lat"] = latestFix.lat;
    doc["lng"] = latestFix.lng;
    doc["speedKmh"] = latestFix.speedKmh;
    doc["courseDeg"] = latestFix.courseDeg;
    doc["fenceState"] = fenceStateLabel(currentFenceState);
    doc["distanceMeters"] = currentDistanceM;
    doc["radiusMeters"] = activeFence.radiusMeters;
    doc["accidentTriggered"] = lastAccidentEvt.triggered;
    doc["smsSentCount"] = smsGateway.sentCount();

    String json;
    serializeJson(doc, json);
    httpServer.sendHeader("Access-Control-Allow-Origin", "*");
    httpServer.send(200, "application/json", json);
}

void handleFencePost() {
    if (!httpServer.hasArg("plain")) {
        httpServer.send(400, "application/json", "{\"error\":\"Missing JSON body\"}");
        return;
    }
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, httpServer.arg("plain"));
    if (err) {
        httpServer.send(400, "application/json", "{\"error\":\"Invalid JSON\"}");
        return;
    }

    if (doc["lat"].is<double>() && doc["lng"].is<double>()) {
        activeFence.center.lat = doc["lat"].as<double>();
        activeFence.center.lng = doc["lng"].as<double>();
    }
    if (doc["radiusMeters"].is<double>()) {
        activeFence.radiusMeters = max(25.0, doc["radiusMeters"].as<double>());
    }
    if (doc["hysteresisMeters"].is<double>()) {
        activeFence.hysteresisMeters = max(0.0, doc["hysteresisMeters"].as<double>());
    }

    httpServer.sendHeader("Access-Control-Allow-Origin", "*");
    httpServer.send(200, "application/json", "{\"status\":\"updated\"}");
}

void processNmeaByte(char c) {
    if (c == '\r') return;
    if (c == '\n') {
        nmeaLine[nmeaIdx] = '\0';
        if (nmeaIdx > 6) {
            geofence::GpsFix parsed{};
            if (geofence::parseRmcSentence(nmeaLine, parsed) && parsed.valid) {
                latestFix = parsed;

                const geofence::GeoPoint pos{latestFix.lat, latestFix.lng};
                const geofence::FenceState nextState = geofence::evaluateCircleFence(
                    pos, activeFence, currentFenceState, &currentDistanceM
                );

                const bool crossedBoundary =
                    (currentFenceState == geofence::FenceState::INSIDE &&
                     nextState == geofence::FenceState::OUTSIDE) ||
                    (currentFenceState == geofence::FenceState::OUTSIDE &&
                     nextState == geofence::FenceState::INSIDE);

                const unsigned long now = millis();
                if (crossedBoundary && (now - lastAlertSentMs >= ALERT_COOLDOWN_MS)) {
                    const char* eventLabel = (nextState == geofence::FenceState::OUTSIDE)
                                                 ? "PERIMETER_EXIT"
                                                 : "PERIMETER_ENTER";
                    gsm::AlertPayload payload{
                        DEVICE_ID,
                        eventLabel,
                        pos,
                        currentDistanceM,
                        activeFence.radiusMeters,
                        latestFix.speedKmh,
                        smsGateway.lastSignalRssi()
                    };
                    if (smsGateway.queueBoundaryAlert(payload)) {
                        lastAlertSentMs = now;
                    }
                }

                currentFenceState = nextState;
                digitalWrite(ALERT_LED_PIN,
                             currentFenceState == geofence::FenceState::OUTSIDE ? HIGH : LOW);
            }
        }
        nmeaIdx = 0;
        return;
    }

    if (nmeaIdx < sizeof(nmeaLine) - 1) {
        nmeaLine[nmeaIdx++] = c;
    } else {
        nmeaIdx = 0;
    }
}

void setup() {
    Serial.begin(115200);
    pinMode(ALERT_LED_PIN, OUTPUT);
    digitalWrite(ALERT_LED_PIN, LOW);

    gpsSerial.begin(9600, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
    smsGateway.begin(9600, GSM_RX_PIN, GSM_TX_PIN);

    WiFi.softAP(WIFI_SSID, WIFI_PASS);
    Serial.print("Vadodara Mobile Dashboard AP IP: ");
    Serial.println(WiFi.softAPIP());

    httpServer.on("/api/telemetry", HTTP_GET, handleTelemetryGet);
    httpServer.on("/api/fence", HTTP_POST, handleFencePost);
    httpServer.begin();
}

void loop() {
    while (gpsSerial.available()) {
        processNmeaByte(static_cast<char>(gpsSerial.read()));
    }
    smsGateway.poll();
    processSosBroadcastQueue();
    httpServer.handleClient();
}
