/*
  Rumah Pintar - ESP32 Relay (saklar lampu/stop kontak)
  -----------------------------------------------------
  Mengendalikan 1-4 relay lewat MQTT, plus tombol fisik opsional untuk tiap relay.

  Topic (cocok dengan preset "ESP32/ESP8266 custom (MQTT)" di dashboard):
    <prefix>/set     <- perintah dari dashboard, payload "1" (nyala) atau "0" (mati)
    <prefix>/state   -> status relay, payload "1" atau "0" (retained)
    rumah/<DEVICE_NAME>/status -> "online" / "offline"

  Library (Arduino IDE > Library Manager):
    - PubSubClient (Nick O'Leary)
  Board: "ESP32 Dev Module" (paket esp32 by Espressif)
*/
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoOTA.h>

// ====== UBAH SESUAI RUMAH ANDA ======
const char* WIFI_SSID     = "NAMA_WIFI";
const char* WIFI_PASSWORD = "PASSWORD_WIFI";
const char* MQTT_HOST     = "192.168.1.10";   // IP PC yang menjalankan docker compose
const uint16_t MQTT_PORT  = 1883;
const char* MQTT_USER     = "";               // kosongkan jika broker tanpa login
const char* MQTT_PASS     = "";
const char* DEVICE_NAME   = "esp32-relay-1";  // nama unik per ESP32

// Relay: pin, prefix topic, pin tombol (-1 jika tidak ada), relay aktif LOW?
struct Relay { uint8_t pin; const char* prefix; int8_t buttonPin; bool activeLow; bool on; bool lastBtn; unsigned long lastChange; };
Relay relays[] = {
  { 26, "rumah/ruang_tamu/lampu", 32, true, false, true, 0 },
  { 27, "rumah/teras/lampu",      33, true, false, true, 0 },
  // { 25, "rumah/kamar/kipas",   -1, true, false, true, 0 },
};
const size_t RELAY_COUNT = sizeof(relays) / sizeof(relays[0]);
// ====================================

WiFiClient net;
PubSubClient mqtt(net);
char statusTopic[64];

void writeRelay(Relay& r, bool on, bool publish = true) {
  r.on = on;
  digitalWrite(r.pin, (on ^ r.activeLow) ? HIGH : LOW);
  if (publish && mqtt.connected()) {
    char t[96];
    snprintf(t, sizeof(t), "%s/state", r.prefix);
    mqtt.publish(t, on ? "1" : "0", true);
  }
  Serial.printf("[relay] %s -> %s\n", r.prefix, on ? "ON" : "OFF");
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  String msg;
  for (unsigned int i = 0; i < len; i++) msg += (char)payload[i];
  msg.trim();
  for (size_t i = 0; i < RELAY_COUNT; i++) {
    char t[96];
    snprintf(t, sizeof(t), "%s/set", relays[i].prefix);
    if (strcmp(topic, t) == 0) {
      bool on = (msg == "1" || msg.equalsIgnoreCase("ON") || msg.equalsIgnoreCase("true"));
      if (msg.equalsIgnoreCase("TOGGLE")) on = !relays[i].on;
      writeRelay(relays[i], on);
    }
  }
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("[wifi] menghubungkan ke %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(DEVICE_NAME);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) { delay(500); Serial.print("."); }
  Serial.println(WiFi.status() == WL_CONNECTED ? " OK " + WiFi.localIP().toString() : " gagal, coba lagi nanti");
}

void connectMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  Serial.print("[mqtt] menghubungkan... ");
  bool ok = strlen(MQTT_USER)
    ? mqtt.connect(DEVICE_NAME, MQTT_USER, MQTT_PASS, statusTopic, 1, true, "offline")
    : mqtt.connect(DEVICE_NAME, statusTopic, 1, true, "offline");
  if (!ok) { Serial.printf("gagal (rc=%d)\n", mqtt.state()); return; }
  Serial.println("OK");
  mqtt.publish(statusTopic, "online", true);
  for (size_t i = 0; i < RELAY_COUNT; i++) {
    char t[96];
    snprintf(t, sizeof(t), "%s/set", relays[i].prefix);
    mqtt.subscribe(t);
    writeRelay(relays[i], relays[i].on);  // kirim status terkini
  }
}

void setup() {
  Serial.begin(115200);
  for (size_t i = 0; i < RELAY_COUNT; i++) {
    pinMode(relays[i].pin, OUTPUT);
    if (relays[i].buttonPin >= 0) pinMode(relays[i].buttonPin, INPUT_PULLUP);
    writeRelay(relays[i], false, false);
  }
  snprintf(statusTopic, sizeof(statusTopic), "rumah/%s/status", DEVICE_NAME);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMessage);
  connectWifi();
  ArduinoOTA.setHostname(DEVICE_NAME);
  ArduinoOTA.begin();  // update firmware lewat WiFi dari Arduino IDE
}

unsigned long lastTry = 0;
void loop() {
  if (millis() - lastTry > 5000 && (WiFi.status() != WL_CONNECTED || !mqtt.connected())) {
    lastTry = millis();
    connectWifi();
    connectMqtt();
  }
  mqtt.loop();
  ArduinoOTA.handle();

  // Tombol fisik: tekan untuk ganti nyala/mati (dengan debounce).
  for (size_t i = 0; i < RELAY_COUNT; i++) {
    Relay& r = relays[i];
    if (r.buttonPin < 0) continue;
    bool level = digitalRead(r.buttonPin);
    if (level != r.lastBtn && millis() - r.lastChange > 50) {
      r.lastChange = millis();
      r.lastBtn = level;
      if (level == LOW) writeRelay(r, !r.on);
    }
  }
}
