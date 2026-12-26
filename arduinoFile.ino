#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET 4
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);

#if defined(ESP32)
#define DETECT_PIN D2
#else
#define DETECT_PIN 2
#endif

// @board: Arduino Uno R3
// @serial vars: pulse, cpm

const uint8_t BUCKETS = 60;
volatile uint16_t pulseBuckets[BUCKETS] = {0};
volatile uint8_t currentBucket = 0;
volatile unsigned long pendingTicks = 0;

unsigned long lastBucketMs = 0;
unsigned long lastSerialMs = 0;
unsigned long lastOledMs = 0;
unsigned long bootMs = 0;
uint8_t filledBuckets = 0;
unsigned int cpm = 0;

const float J305_CPM_PER_USVH = 153.8f;

void onGeigerPulse()
{
    pulseBuckets[currentBucket]++;
    pendingTicks++;
}

unsigned int computeCpm()
{
    noInterrupts();
    unsigned long total = 0;
    uint8_t count = filledBuckets < BUCKETS ? filledBuckets : BUCKETS;
    for (uint8_t i = 0; i < count; i++)
    {
        total += pulseBuckets[i];
    }
    interrupts();

    if (count == 0)
        return 0;
    if (count < BUCKETS)
    {
        return (unsigned int)((total * 60UL) / count);
    }
    return (unsigned int)total;
}

void setup()
{
    Serial.begin(115200);
    pinMode(DETECT_PIN, INPUT_PULLUP);

    if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C))
    {
        for (;;)
        {
            Serial.println(F("ERR:SSD1306"));
        }
    }

    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(10, 20);
    display.print(F("J305 + OLED Bridge"));
    display.setCursor(10, 36);
    display.print(F("115200 baud"));
    display.display();

    attachInterrupt(digitalPinToInterrupt(DETECT_PIN), onGeigerPulse, FALLING);
    bootMs = millis();
    lastBucketMs = bootMs;
}

void loop()
{
    unsigned long now = millis();

    if (now - lastBucketMs >= 1000)
    {
        lastBucketMs += 1000;
        if (filledBuckets < BUCKETS)
            filledBuckets++;
        uint8_t nextBucket = (currentBucket + 1) % BUCKETS;
        noInterrupts();
        pulseBuckets[nextBucket] = 0;
        currentBucket = nextBucket;
        interrupts();
        cpm = computeCpm();
    }

    if (now - lastSerialMs >= 50)
    {
        lastSerialMs = now;
        noInterrupts();
        unsigned long ticks = pendingTicks;
        pendingTicks = 0;
        interrupts();

        Serial.print(ticks);
        Serial.print(',');
        Serial.println(cpm);
    }

    if (now - lastOledMs >= 1000)
    {
        lastOledMs = now;
        float approxUsVh = cpm / J305_CPM_PER_USVH;

        display.clearDisplay();
        display.setTextSize(2);
        display.setTextColor(SSD1306_WHITE);
        display.setCursor(0, 0);
        display.print(F("CPM:"));
        display.print(cpm);

        display.setTextSize(1);
        display.setCursor(0, 26);
        display.print(F("J305 ~uSv/h: "));
        display.print(approxUsVh, 2);

        display.setCursor(0, 42);
        display.print(F("Win: "));
        display.print(filledBuckets < BUCKETS ? filledBuckets : BUCKETS);
        display.print(F("s  TX:OK"));

        display.setCursor(0, 54);
        display.print(F("Pin2 FALLING 115200"));
        display.display();
    }
}