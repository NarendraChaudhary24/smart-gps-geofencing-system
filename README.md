# Vadodara Smart GPS Geofencing & Accident Fall-SOS System

An end-to-end **IoT & Embedded Systems** project combining **real-time GPS geofencing on a Vadodara map**, **authorized phone-number-linked location tracking**, and **automatic fall/accident detection** that broadcasts the device's **last known GPS location** to an **Emergency Contact Number List** via GSM SMS.

## Key Features

- **Interactive Vadodara Live Map** ([`dashboard/index.html`](dashboard/index.html), [`dashboard/app.js`](dashboard/app.js))
  - OpenStreetMap (Leaflet) map centered on **Vadodara, Gujarat** (`22.307159, 73.181219`) with quick locality jumps (**Sayajigunj**, **Alkapuri**, **Fatehgunj**, **Karelibaug**, **Gotri**, **Manjalpur**) and an automatic offline canvas fallback.
- **Phone-Number-Linked Device Tracking**
  - Search, select, or register authorized tracker phones by phone number (e.g., `+919825011223`, `+919879144556`, `+919909977889`), or stream your own phone's browser GPS (`Use My Device GPS`).
- **Two-Stage Phone Fall & Accident SOS Detection** ([`firmware/src/accident_detector.cpp`](firmware/src/accident_detector.cpp))
  - Computes free-fall duration and drop height ($h = \frac{1}{2} g t^2$) followed by impact G-force spike (`>= 2.8 g`), plus supports live smartphone `DeviceMotionEvent` accelerometer readings.
  - When a fall/accident exceeds the configured height and G-force thresholds, the SIM800L GSM gateway automatically dispatches an `[SOS ACCIDENT ALERT]` SMS with the **last Vadodara GPS coordinates and Google Maps link** to **every number in the Emergency Contact List**.
- **Embedded C/C++ Geofencing Engine** ([`firmware/src/geofence_math.cpp`](firmware/src/geofence_math.cpp))
  - Zero-allocation NMEA 0183 `$GPRMC` / `$GNRMC` parser, Haversine distance + hysteresis buffer, and Ray-casting Point-in-Polygon zones.

---

## Quick Start (No Hardware Needed)

1. Double-click [`start-simulator.bat`](start-simulator.bat) — or run in PowerShell:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\simulator\server.ps1 -Port 8080
   ```
2. Open **http://localhost:8080** in your browser.
3. Track a phone number at the top bar, drag the marker across Vadodara (or click **Test Breach**), and click **Simulate Phone Fall / Accident & Broadcast Last Location** to see instant multi-contact SOS SMS alerts in the inbox and SIM800L AT-command log.

## Automated Verification

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\test_simulator.ps1
```

## Hardware Wiring

See [`docs/WIRING_AND_HARDWARE.md`](docs/WIRING_AND_HARDWARE.md) for the ESP32 + NEO-6M GPS + SIM800L GSM + MPU6050 Accelerometer wiring guide.
