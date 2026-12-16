/*
  Rumah Pintar - ESP32 Sensor Listrik (PZEM-004T v3.0)
  ----------------------------------------------------
  Mengukur tegangan, arus, daya, dan energi kumulatif lalu mengirim JSON ke MQTT:
    <PREFIX>/state -> {"voltage":220.1,"current":1.23,"power":250.4,"energy":12.345,"frequency":50.0,"pf":0.93}

  Di dashboard (driver mqtt, jenis sensor, state_topic = <PREFIX>/state):
    - Daya listrik  : value_path = power,   satuan W    -> dipakai halaman Energi (integrasi daya)
    - Meter kWh     : value_path = energy,  satuan kWh  -> dipakai halaman Energi (selisih harian, paling akurat)
    - Tegangan      : value_path = voltage, satuan V
    - Arus          : value_path = current, satuan A

  Library: PubSubClient (Nick O'Leary), PZEM-004T-v30 (Jakub Mandula)
  Rangkaian (PZEM-004T v3, UART 5V; pakai modul yang sudah TTL):
    PZEM 5V -> VIN/5V, GND -> GND, PZEM TX -> GPIO 16 (RX2), PZEM RX -> GPIO 17 (TX2)
  PERINGATAN: sisi PZEM terhubung ke listrik 220V. Pasang CT (trafo arus) di kabel fase,
  matikan MCB saat merakit, dan minta bantuan teknisi listrik bila ragu.
*/
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoOTA.h>
#include <PZEM004Tv30.h>

// ====== UBAH SESUAI RUMAH ANDA ======
const char* WIFI_SSID     = "NAMA_WIFI";
const char* WIFI_PASSWORD = "PASSWORD_WIFI";
const char* MQTT_HOST     = "192.168.1.10";
const uint16_t MQTT_PORT  = 1883;
const char* MQTT_USER     = "";
const char* MQTT_PASS     = "";
const char* DEVICE_NAME   = "esp32-pzem";
const char* PREFIX        = "rumah/listrik";
const unsigned long INTERVAL_MS = 10000;
// ====================================

PZEM004Tv30 pzem(Serial2, 16, 17);
WiFiClient net;
PubSubClient mqtt(net);
char statusTopic[64], stateTopic[96], resetTopic[96];

void onMessage(char* topic, byte* payload, unsigned int len) {
  // Kirim "RESET" ke <PREFIX>/reset_energy untuk mengenolkan meter kWh di PZEM.
  if (strcmp(topic, resetTopic) == 0 && len >= 5 && strncmp((char*)payload, "RESET", 5) == 0) {
    pzem.resetEnergy();
    Serial.println("[pzem] energi direset");
  }
}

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
  if (ok) {
    mqtt.publish(statusTopic, "online", true);
    mqtt.subscribe(resetTopic);
  }
}

void sendReading() {
  float v = pzem.voltage(), i = pzem.current(), p = pzem.power(), e = pzem.energy(), f = pzem.frequency(), pf = pzem.pf();
  if (isnan(v)) { Serial.println("[pzem] tidak ada data (cek kabel TX/RX dan listrik 220V)"); return; }
  char json[160];
  snprintf(json, sizeof(json), "{\"voltage\":%.1f,\"current\":%.3f,\"power\":%.1f,\"energy\":%.3f,\"frequency\":%.1f,\"pf\":%.2f}", v, i, p, e, f, pf);
  Serial.printf("[pzem] %s\n", json);
  if (mqtt.connected()) mqtt.publish(stateTopic, json, true);
}

void setup() {
  Serial.begin(115200);
  snprintf(statusTopic, sizeof(statusTopic), "rumah/%s/status", DEVICE_NAME);
  snprintf(stateTopic, sizeof(stateTopic), "%s/state", PREFIX);
  snprintf(resetTopic, sizeof(resetTopic), "%s/reset_energy", PREFIX);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMessage);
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
