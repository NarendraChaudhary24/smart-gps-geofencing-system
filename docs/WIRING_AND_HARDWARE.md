# Hardware Wiring Guide & Bill of Materials (BOM)

This guide explains how to assemble the physical hardware counterpart for the Embedded C/C++ firmware in [`firmware/`](../firmware/src/main.cpp).

## 1. Bill of Materials

| Component | Recommended Part | Purpose | Approx. Cost |
| :--- | :--- | :--- | :--- |
| Microcontroller | **ESP32 DevKit v1 (38-pin / 30-pin)** | Runs Vadodara geofencing math, NMEA parser, fall detector, GSM state machine, and Wi-Fi UI API | \$5–\$8 |
| GPS Module | **u-blox NEO-6M** (with ceramic antenna) | Outputs NMEA 0183 (`$GPRMC`, `$GPGGA`) at 9600 baud UART | \$4–\$7 |
| GSM Module | **SIM800L** (2G) or **SIM7600** (4G LTE) | Sends instant AT-command SMS alerts (`AT+CMGS`) to emergency contact list | \$5–\$18 |
| Accelerometer / IMU | **MPU6050 (GY-521)** or **ADXL345** | Detects free-fall duration (drop height) + high-G impact spike for accident SOS | \$2–\$3 |
| Power Buck | **LM2596 DC-DC Buck Converter** | Steps 5V–12V down to **4.0V @ 2A+** for SIM800L TX bursts | \$2 |
| Capacitor | **1000 µF – 2200 µF electrolytic** | Stabilizes SIM800L rail during 2A cellular transmission spikes | \$0.50 |
| SIM Card | Standard Micro-SIM with SMS plan | Cellular network registration & SMS dispatch | — |

---

## 2. System Architecture

```mermaid
flowchart LR
    GPS["NEO-6M GPS (UART2 9600)"] -->|"NMEA $GPRMC"| ESP["ESP32 Firmware (C/C++)"]
    IMU["MPU6050 Accelerometer (I2C)"] -->|"ax, ay, az (G)"| ESP
    ESP -->|"Geofence Breach OR Fall >= 1.2m + Impact"| GSM["SIM800L GSM (UART1 9600)"]
    GSM -->|"AT+CMGS Last Vadodara Location"| SOS["Emergency Contact Number List"]
    ESP -->|"HTTP /api/telemetry"| UI["Vadodara Mobile Web Dashboard"]
```

---

## 3. Pin-to-Pin Wiring Table (ESP32 DevKit v1)

### NEO-6M GPS → ESP32 (UART2)

| NEO-6M Pin | ESP32 Pin | Notes |
| :--- | :--- | :--- |
| `VCC` | `3V3` (or `5V` if board has onboard regulator) | Most GY-NEO6MV2 boards accept 3.3V–5V |
| `GND` | `GND` | Common ground required |
| `TX` | `GPIO 16` (`GPS_RX_PIN`) | GPS transmits NMEA to ESP32 RX2 |
| `RX` | `GPIO 17` (`GPS_TX_PIN`) | ESP32 TX2 to GPS RX |

### MPU6050 Accelerometer → ESP32 (I2C)

| MPU6050 Pin | ESP32 Pin | Notes |
| :--- | :--- | :--- |
| `VCC` | `3V3` | GY-521 has 3.3V-compatible logic |
| `GND` | `GND` | Common ground |
| `SDA` | `GPIO 21` | Default ESP32 I2C SDA |
| `SCL` | `GPIO 22` | Default ESP32 I2C SCL |

### SIM800L GSM → ESP32 (UART1)

> **Important Power Warning:** Never power the SIM800L from the ESP32's `3V3` pin. The SIM800L draws up to **2A** peak current during GSM registration and SMS transmission. Use an external **LM2596** buck converter tuned to **4.0V–4.2V** with a **1000 µF capacitor** across `VCC` and `GND`.

| SIM800L Pin | Connection | Notes |
| :--- | :--- | :--- |
| `VCC` | **LM2596 Output (4.0V)** | Dedicated 2A supply + 1000 µF bulk cap |
| `GND` | **Common GND** | Tie ESP32 GND, LM2596 GND, and SIM800L GND together |
| `TXD` | `GPIO 26` (`GSM_RX_PIN`) | SIM800L TX → ESP32 RX1 |
| `RXD` | `GPIO 27` (`GSM_TX_PIN`) | ESP32 TX1 → SIM800L RX (use 1kΩ series resistor if needed) |
