/*
  Rumah Pintar - ESP32 Sensor Suhu & Kelembapan (DHT22 / AM2302)
  --------------------------------------------------------------
  Mengirim JSON ke MQTT setiap INTERVAL_MS:
    <PREFIX>/state  ->  {"temperature":28.4,"humidity":65.2,"heat_index":31.0}

  Di dashboard, tambahkan DUA perangkat jenis "sensor", driver mqtt:
    - Suhu      : state_topic = <PREFIX>/state, value_path = temperature, satuan °C
    - Kelembapan: state_topic = <PREFIX>/state, value_path = humidity,    satuan %

  Library: PubSubClient (Nick O'Leary), DHT sensor library (Adafruit), Adafruit Unified Sensor
  Rangkaian: DHT22 VCC -> 3V3, GND -> GND, DATA -> GPIO 4 (+ resistor 10k ke 3V3 jika modul tanpa resistor)
*/
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoOTA.h>
#include <DHT.h>

// ====== UBAH SESUAI RUMAH ANDA ======
const char* WIFI_SSID     = "NAMA_WIFI";
const char* WIFI_PASSWORD = "PASSWORD_WIFI";
const char* MQTT_HOST     = "192.168.1.10";
const uint16_t MQTT_PORT  = 1883;
const char* MQTT_USER     = "";
const char* MQTT_PASS     = "";
const char* DEVICE_NAME   = "esp32-dht-kamar";
const char* PREFIX        = "rumah/kamar/sensor";
const uint8_t DHT_PIN     = 4;
const unsigned long INTERVAL_MS = 30000;
// ====================================

DHT dht(DHT_PIN, DHT22);
WiFiClient net;
PubSubClient mqtt(net);
char statusTopic[64], stateTopic[96];

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(DEVICE_NAME);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) delay(500);
  Serial.println(WiFi.status() == WL_CONNECTED ? "[wifi] OK " + WiFi.localIP().toString() : "[wifi] gagal");
}

void connectMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  bool ok = strlen(MQTT_USER)
    ? mqtt.connect(DEVICE_NAME, MQTT_USER, MQTT_PASS, statusTopic, 1, true, "offline")
    : mqtt.connect(DEVICE_NAME, statusTopic, 1, true, "offline");
  Serial.printf("[mqtt] %s\n", ok ? "OK" : "gagal");
  if (ok) mqtt.publish(statusTopic, "online", true);
}

void sendReading() {
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  if (isnan(h) || isnan(t)) { Serial.println("[dht] gagal membaca sensor"); return; }
  float hi = dht.computeHeatIndex(t, h, false);
  char json[96];
  snprintf(json, sizeof(json), "{\"temperature\":%.1f,\"humidity\":%.1f,\"heat_index\":%.1f}", t, h, hi);
  Serial.printf("[dht] %s\n", json);
  if (mqtt.connected()) mqtt.publish(stateTopic, json, true);
}

void setup() {
  Serial.begin(115200);
  dht.begin();
  snprintf(statusTopic, sizeof(statusTopic), "rumah/%s/status", DEVICE_NAME);
  snprintf(stateTopic, sizeof(stateTopic), "%s/state", PREFIX);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  connectWifi();
  connectMqtt();
  ArduinoOTA.setHostname(DEVICE_NAME);
  ArduinoOTA.begin();
}

unsigned long lastTry = 0, lastSend = 0;
void loop() {
  if (millis() - lastTry > 5000 && (WiFi.status() != WL_CONNECTED || !mqtt.connected())) {
    lastTry = millis();
    connectWifi();
    connectMqtt();
  }
  mqtt.loop();
  ArduinoOTA.handle();
  if (lastSend == 0 || millis() - lastSend > INTERVAL_MS) {
    lastSend = millis();
    sendReading();
  }
}
