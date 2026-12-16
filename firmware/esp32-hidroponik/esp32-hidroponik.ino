/*
  Rumah Pintar - ESP32 Kebun Hidroponik NFT
  -----------------------------------------
  Sensor : pH (PH-4502C), TDS (modul TDS analog / DFRobot Gravity), suhu air (DS18B20),
           ketinggian air tandon (JSN-SR04T tahan air), aliran pompa (YF-S201).
  Relay  : pompa NFT dan pompa/solenoid isi ulang tandon.

  MQTT (cocok dengan tombol "Buat perangkat dari ESP32 kebun" di halaman Hidroponik):
    <PREFIX>/state        -> {"ph":6.1,"tds":720,"water_temp":26.5,"level":80,"flow":3.1,"pump":1,"refill":0}
    <PREFIX>/pompa/set    <- "1"/"0"     <PREFIX>/pompa/state -> "1"/"0"
    <PREFIX>/isi/set      <- "1"/"0"     <PREFIX>/isi/state   -> "1"/"0"
    rumah/esp32-kebun/status -> "online"/"offline" (Last Will)

  Pengaman untuk NFT (tetap jalan walau WiFi atau server mati):
    - Pompa langsung MENYALA saat ESP32 hidup.
    - Jika pompa dimatikan dari aplikasi, pompa menyala lagi otomatis setelah PUMP_MAX_OFF_MIN menit.
    - Isi ulang tandon otomatis saat level di bawah REFILL_START, berhenti di REFILL_STOP
      atau setelah REFILL_MAX_SEC detik (mencegah banjir jika sensor level rusak).

  Library: PubSubClient (Nick O'Leary), OneWire, DallasTemperature (Miles Burton)
*/
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoOTA.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ====== UBAH SESUAI KEBUN ANDA ======
const char* WIFI_SSID     = "NAMA_WIFI";
const char* WIFI_PASSWORD = "PASSWORD_WIFI";
const char* MQTT_HOST     = "192.168.1.10";
const uint16_t MQTT_PORT  = 1883;
const char* MQTT_USER     = "";
const char* MQTT_PASS     = "";
const char* DEVICE_NAME   = "esp32-kebun";
const char* PREFIX        = "rumah/kebun";
const unsigned long INTERVAL_MS = 10000;

// Pin
const int PIN_PH       = 35;   // ADC1, keluaran Po modul pH (lewat pembagi tegangan, lihat README)
const int PIN_TDS      = 34;   // ADC1, keluaran A modul TDS
const int PIN_DS18B20  = 4;    // data DS18B20 (+ resistor 4,7k ke 3V3)
const int PIN_TRIG     = 5;    // JSN-SR04T TRIG
const int PIN_ECHO     = 18;   // JSN-SR04T ECHO (lewat pembagi tegangan jika modul 5V)
const int PIN_FLOW     = 27;   // YF-S201 sinyal (kuning)
const int PIN_PUMP     = 26;   // relay pompa NFT
const int PIN_REFILL   = 25;   // relay isi ulang tandon
const bool RELAY_ACTIVE_LOW = true;

// Kalibrasi pH: celupkan probe ke larutan buffer, catat "ph_mv" di Serial Monitor, isi di sini.
const float PH_BUF_HIGH = 6.86, PH_MV_HIGH = 2500.0;  // mV saat di buffer 6.86
const float PH_BUF_LOW  = 4.01, PH_MV_LOW  = 3050.0;  // mV saat di buffer 4.01
const float PH_DIVIDER  = 1.5;   // pembagi 10k/20k = 1.5. Isi 1.0 jika tanpa pembagi.
// Kalibrasi TDS: bandingkan dengan TDS meter pena, lalu atur faktor ini.
const float TDS_FACTOR  = 1.0;

// Tandon: jarak sensor ke permukaan air saat KOSONG dan saat PENUH (cm).
const float TANK_EMPTY_CM = 60.0;
const float TANK_FULL_CM  = 25.0;   // JSN-SR04T tidak bisa membaca < ~20 cm

// Aliran: YF-S201 = 7.5 pulsa per detik untuk 1 L/min.
const float FLOW_PULSE_PER_LMIN = 7.5;

// Pengaman
const unsigned long PUMP_MAX_OFF_MIN = 30;  // 0 = pompa boleh mati selamanya
const bool  AUTO_REFILL   = true;
const float REFILL_START  = 35.0;   // %
const float REFILL_STOP   = 90.0;   // %
const unsigned long REFILL_MAX_SEC = 600;
// ====================================

WiFiClient net;
PubSubClient mqtt(net);
OneWire oneWire(PIN_DS18B20);
DallasTemperature ds(&oneWire);

char statusTopic[64], stateTopic[96], pumpSet[96], pumpState[96], refillSet[96], refillState[96];
bool pumpOn = true, refillOn = false;
unsigned long pumpOffAt = 0, refillStartAt = 0;
volatile uint32_t flowPulses = 0;
portMUX_TYPE flowMux = portMUX_INITIALIZER_UNLOCKED;
float lastLevel = NAN;

void IRAM_ATTR onFlowPulse() {
  portENTER_CRITICAL_ISR(&flowMux);
  flowPulses++;
  portEXIT_CRITICAL_ISR(&flowMux);
}

void writeRelay(int pin, bool on) { digitalWrite(pin, (on ^ RELAY_ACTIVE_LOW) ? HIGH : LOW); }

void setPump(bool on) {
  pumpOn = on;
  writeRelay(PIN_PUMP, on);
  if (!on) pumpOffAt = millis();
  if (mqtt.connected()) mqtt.publish(pumpState, on ? "1" : "0", true);
  Serial.printf("[pompa] %s\n", on ? "NYALA" : "MATI");
}

void setRefill(bool on) {
  refillOn = on;
  writeRelay(PIN_REFILL, on);
  if (on) refillStartAt = millis();
  if (mqtt.connected()) mqtt.publish(refillState, on ? "1" : "0", true);
  Serial.printf("[isi ulang] %s\n", on ? "NYALA" : "MATI");
}

bool payloadOn(const String& m) { return m == "1" || m.equalsIgnoreCase("ON") || m.equalsIgnoreCase("true"); }

void onMessage(char* topic, byte* payload, unsigned int len) {
  String msg;
  for (unsigned int i = 0; i < len; i++) msg += (char)payload[i];
  msg.trim();
  if (strcmp(topic, pumpSet) == 0) setPump(payloadOn(msg));
  else if (strcmp(topic, refillSet) == 0) setRefill(payloadOn(msg));
}

// Rata-rata tegangan (mV) dari beberapa pembacaan, buang nilai ekstrem.
float readMilliVolts(int pin) {
  const int N = 21;
  uint32_t v[N];
  for (int i = 0; i < N; i++) { v[i] = analogReadMilliVolts(pin); delay(5); }
  for (int i = 0; i < N; i++) for (int j = i + 1; j < N; j++) if (v[j] < v[i]) { uint32_t t = v[i]; v[i] = v[j]; v[j] = t; }
  float sum = 0;
  for (int i = 5; i < N - 5; i++) sum += v[i];
  return sum / (N - 10);
}

float readPh(float* mvOut) {
  float mv = readMilliVolts(PIN_PH) * PH_DIVIDER;
  *mvOut = mv;
  float slope = (PH_BUF_HIGH - PH_BUF_LOW) / (PH_MV_HIGH - PH_MV_LOW);
  return PH_BUF_HIGH + (mv - PH_MV_HIGH) * slope;
}

float readTds(float tempC) {
  float v = readMilliVolts(PIN_TDS) / 1000.0;
  if (isnan(tempC)) tempC = 25.0;
  float cv = v / (1.0 + 0.02 * (tempC - 25.0));  // kompensasi suhu
  float tds = (133.42 * cv * cv * cv - 255.86 * cv * cv + 857.39 * cv) * 0.5 * TDS_FACTOR;
  return tds < 0 ? 0 : tds;
}

float readWaterTemp() {
  ds.requestTemperatures();
  float t = ds.getTempCByIndex(0);
  return (t == DEVICE_DISCONNECTED_C || t < -20) ? NAN : t;
}

float readLevelPercent() {
  float best = NAN;
  for (int i = 0; i < 3 && isnan(best); i++) {
    digitalWrite(PIN_TRIG, LOW); delayMicroseconds(4);
    digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(20);
    digitalWrite(PIN_TRIG, LOW);
    unsigned long dur = pulseIn(PIN_ECHO, HIGH, 30000);
    if (dur > 0) best = dur * 0.0343 / 2.0;
    delay(60);
  }
  if (isnan(best)) return NAN;
  float pct = (TANK_EMPTY_CM - best) / (TANK_EMPTY_CM - TANK_FULL_CM) * 100.0;
  return constrain(pct, 0, 100);
}

float readFlow(unsigned long elapsedMs) {
  portENTER_CRITICAL(&flowMux);
  uint32_t p = flowPulses;
  flowPulses = 0;
  portEXIT_CRITICAL(&flowMux);
  float hz = p / (elapsedMs / 1000.0);
  return hz / FLOW_PULSE_PER_LMIN;
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(DEVICE_NAME);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) delay(500);
  Serial.println(WiFi.status() == WL_CONNECTED ? "[wifi] OK " + WiFi.localIP().toString() : "[wifi] gagal, pompa tetap berjalan");
}

void connectMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  bool ok = strlen(MQTT_USER)
    ? mqtt.connect(DEVICE_NAME, MQTT_USER, MQTT_PASS, statusTopic, 1, true, "offline")
    : mqtt.connect(DEVICE_NAME, statusTopic, 1, true, "offline");
  Serial.printf("[mqtt] %s\n", ok ? "OK" : "gagal");
  if (!ok) return;
  mqtt.publish(statusTopic, "online", true);
  mqtt.subscribe(pumpSet);
  mqtt.subscribe(refillSet);
  mqtt.publish(pumpState, pumpOn ? "1" : "0", true);
  mqtt.publish(refillState, refillOn ? "1" : "0", true);
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_PUMP, OUTPUT);
  pinMode(PIN_REFILL, OUTPUT);
  setPump(true);       // NFT: pompa langsung menyala saat ESP32 hidup
  setRefill(false);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_FLOW, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onFlowPulse, FALLING);
  analogSetPinAttenuation(PIN_PH, ADC_11db);
  analogSetPinAttenuation(PIN_TDS, ADC_11db);
  ds.begin();

  snprintf(statusTopic, sizeof(statusTopic), "rumah/%s/status", DEVICE_NAME);
  snprintf(stateTopic, sizeof(stateTopic), "%s/state", PREFIX);
  snprintf(pumpSet, sizeof(pumpSet), "%s/pompa/set", PREFIX);
  snprintf(pumpState, sizeof(pumpState), "%s/pompa/state", PREFIX);
  snprintf(refillSet, sizeof(refillSet), "%s/isi/set", PREFIX);
  snprintf(refillState, sizeof(refillState), "%s/isi/state", PREFIX);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMessage);
  mqtt.setBufferSize(512);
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

  // Pengaman pompa: nyalakan lagi setelah terlalu lama mati.
  if (!pumpOn && PUMP_MAX_OFF_MIN > 0 && millis() - pumpOffAt > PUMP_MAX_OFF_MIN * 60000UL) {
    Serial.println("[pompa] terlalu lama mati, dinyalakan lagi otomatis");
    setPump(true);
  }
  // Pengaman isi ulang: batas waktu, dan berhenti saat penuh.
  if (refillOn && (millis() - refillStartAt > REFILL_MAX_SEC * 1000UL || (!isnan(lastLevel) && lastLevel >= REFILL_STOP))) {
    setRefill(false);
  }

  if (lastSend == 0 || millis() - lastSend > INTERVAL_MS) {
    unsigned long elapsed = lastSend == 0 ? INTERVAL_MS : millis() - lastSend;
    lastSend = millis();
    float temp = readWaterTemp();
    float phMv;
    float ph = readPh(&phMv);
    float tds = readTds(temp);
    float level = readLevelPercent();
    float flow = readFlow(elapsed);
    lastLevel = level;
    if (AUTO_REFILL && !refillOn && !isnan(level) && level < REFILL_START) {
      Serial.println("[isi ulang] level rendah, mulai mengisi");
      setRefill(true);
    }

    String json = "{";
    json += "\"ph\":" + (isnan(ph) ? String("null") : String(ph, 2));
    json += ",\"tds\":" + String(tds, 0);
    json += ",\"water_temp\":" + (isnan(temp) ? String("null") : String(temp, 1));
    json += ",\"level\":" + (isnan(level) ? String("null") : String(level, 0));
    json += ",\"flow\":" + String(flow, 2);
    json += ",\"pump\":" + String(pumpOn ? 1 : 0);
    json += ",\"refill\":" + String(refillOn ? 1 : 0);
    json += ",\"ph_mv\":" + String(phMv, 0);
    json += "}";
    Serial.printf("[kebun] %s\n", json.c_str());
    if (mqtt.connected()) mqtt.publish(stateTopic, json.c_str(), true);
  }
}
