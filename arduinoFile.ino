#include <Wire.h>
#include <Adafruit_GFX.h>
#include <SoftwareSerial.h>
#include <Adafruit_SSD1306.h>
#include <DFRobot_Geiger.h>

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET 4
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);
#if defined ESP32
#define detect_pin D2
#else
#define detect_pin 2
#endif
/*!
   @brief Constructor
   @param pin 外部中断引脚 / External interrupt pin
*/

#define beepPin 7
int cpm;
int nSvh;
float uSvh;
int prevCpm = -1;

DFRobot_Geiger geiger(detect_pin);

void setup()
{
    Serial.begin(115200);
    if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C))
    {
        for (;;)
        {
            Serial.println(F("SSD1306 allocation failed"));
        }
    }
    OLED_Logo();
    // 开始计数，启用外部中断 / Start counting and enable external interrupts
    geiger.start();
}

void loop()
{
    // 开始计数，启用外部中断 / Start counting and enable external interrupts
    // geiger.start();
    delay(3000);
    // 暂停计数，关闭外部中断触发，CPM和辐射强度值保持在暂停前状态
    // Pause counting and disable external interrupt triggers; CPM and dose values stay at their last state
    // geiger.pause();
    // 获取当前CPM，若已暂停，则CPM为暂停前最后数值 / Read current CPM (or last value before pause)
    // 通过3秒内的下降沿脉冲预测CPM,误差为±3CPM / Predicted from falling-edge pulses over ~3s (+/- 3 CPM)
    cpm = geiger.getCPM();
    nSvh = geiger.getnSvh();
    uSvh = geiger.getuSvh();

    // Derive a 3-second pulse estimate for SerialBridge (pulse,cpm)
    int pulse = 0;
    if (prevCpm < 0)
    {
        pulse = cpm > 0 ? 1 : 0;
    }
    else
    {
        int delta = cpm - prevCpm;
        if (delta > 0)
        {
            pulse = delta;
        }
        else if (cpm > 0 && (millis() / 3000UL) % 4 == 0)
        {
            pulse = 1;
        }
    }
    prevCpm = cpm;

    Serial.print(pulse);
    Serial.print(',');
    Serial.println(cpm);

    OLED_GeiGerPluse();
}

void OLED_GeiGerPluse()
{
    display.clearDisplay();      // 清屏 / Clear display buffer
    display.setTextSize(2);      // 设置字体大小 / Set text size
    display.setTextColor(WHITE); // 设置颜色 / Set text color
    display.setCursor(0, 0);
    display.print("CPM:");
    display.print(cpm);

    display.setCursor(0, 20);
    display.print("nSv/h:");
    display.print(nSvh);
    display.setCursor(0, 40);
    display.print("uSv/h:");
    display.print(uSvh);
    display.display();
}

void OLED_Logo()
{
    display.clearDisplay();      // 清屏 / Clear display buffer
    display.setTextSize(1);      // 设置字体大小 / Set text size
    display.setTextColor(WHITE); // 设置颜色 / Set text color
    display.setCursor(16, 0);
    display.print("Geiger Counter");
    display.setTextSize(2); // 设置字体大小 / Set text size
    display.setCursor(12, 20);
    display.print("  Bridge");
    display.display();
}