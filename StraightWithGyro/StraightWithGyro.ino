#include <Servo.h>
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BNO055.h>

// =====================
// Motors
// =====================
Servo leftMotor;
Servo rightMotor;

const int LEFT_MOTOR_PIN = 0;
const int RIGHT_MOTOR_PIN = 1;

const int STOP_US = 1500;
const int MIN_US = 1000;
const int MAX_US = 1993;

// Both motors forward above 1500
const int LEFT_MOTOR_SIGN = 1;
const int RIGHT_MOTOR_SIGN = 1;

// Tuned fast baseline
const int LEFT_BASE_US = 1870;
const int RIGHT_BASE_US = 1810;

// =====================
// Encoders
// =====================
const int LEFT_ENC_A = 2;
const int LEFT_ENC_B = 3;
const int RIGHT_ENC_A = 4;
const int RIGHT_ENC_B = 5;

const int LEFT_ENCODER_SIGN = -1;
const int RIGHT_ENCODER_SIGN = 1;

volatile long leftRawCount = 0;
volatile long rightRawCount = 0;

long lastLeftCount = 0;
long lastRightCount = 0;

// =====================
// Distance
// =====================
const float TICKS_PER_METRE = 6667.0;
const float TARGET_DISTANCE_M = 1.00;
const long TARGET_TICKS = TARGET_DISTANCE_M * TICKS_PER_METRE;

// =====================
// Wheel speed PID
// =====================
float baseTargetSpeed = 1800.0; // ticks/s

float Kp = 0.025;
float Ki = 0.004;
float Kd = 0.000;

float leftIntegral = 0;
float rightIntegral = 0;

float lastLeftError = 0;
float lastRightError = 0;

// =====================
// Heading hold
// =====================
Adafruit_BNO055 bno = Adafruit_BNO055(55, 0x28);

float yawOffset = 0.0;
float targetYaw = 0.0;

// Start gentle. Increase if it drifts.
float K_heading = 10.0; // ticks/s per degree

// =====================
// Timing
// =====================
unsigned long lastTime = 0;

// =====================
// Encoder ISRs
// =====================
void leftISR() {
  if (digitalRead(LEFT_ENC_A) == digitalRead(LEFT_ENC_B)) {
    leftRawCount++;
  } else {
    leftRawCount--;
  }
}

void rightISR() {
  if (digitalRead(RIGHT_ENC_A) == digitalRead(RIGHT_ENC_B)) {
    rightRawCount++;
  } else {
    rightRawCount--;
  }
}

// =====================
// Angle helpers
// =====================
float wrapAngle(float angle) {
  while (angle > 180.0) angle -= 360.0;
  while (angle < -180.0) angle += 360.0;
  return angle;
}

float readYawDeg() {
  sensors_event_t event;
  bno.getEvent(&event);

  float rawYaw = event.orientation.x;
  return wrapAngle(rawYaw - yawOffset);
}

// =====================
// IMU setup
// =====================
void connectIMU() {
  while (true) {
    Serial.println("Trying to find BNO055 IMU...");

    if (bno.begin()) {
      Serial.println("BNO055 connected.");
      break;
    }

    Serial.println("BNO055 not detected. Retrying...");
    delay(1000);
  }

  delay(1000);
  bno.setExtCrystalUse(true);
  delay(500);
}

void zeroYaw() {
  sensors_event_t event;
  bno.getEvent(&event);
  yawOffset = event.orientation.x;

  Serial.print("Yaw zeroed at raw heading: ");
  Serial.println(yawOffset);
}

// =====================
// Setup
// =====================
void setup() {
  Serial.begin(115200);
  delay(2000);

  leftMotor.attach(LEFT_MOTOR_PIN);
  rightMotor.attach(RIGHT_MOTOR_PIN);

  pinMode(LEFT_ENC_A, INPUT_PULLUP);
  pinMode(LEFT_ENC_B, INPUT_PULLUP);
  pinMode(RIGHT_ENC_A, INPUT_PULLUP);
  pinMode(RIGHT_ENC_B, INPUT_PULLUP);

  attachInterrupt(digitalPinToInterrupt(LEFT_ENC_A), leftISR, CHANGE);
  attachInterrupt(digitalPinToInterrupt(RIGHT_ENC_A), rightISR, CHANGE);

  stopMotors();

  connectIMU();

  Serial.println("Keep robot still. Zeroing yaw...");
  delay(2000);
  zeroYaw();

  resetEncodersAndPID();

  Serial.println("Test 13: drive distance with IMU heading hold");
  Serial.print("Target distance: ");
  Serial.print(TARGET_DISTANCE_M);
  Serial.println(" m");

  Serial.print("Target ticks: ");
  Serial.println(TARGET_TICKS);

  Serial.print("Heading gain: ");
  Serial.println(K_heading);

  delay(1000);

  lastTime = millis();
}

// =====================
// Main loop
// =====================
void loop() {
  long leftCount = LEFT_ENCODER_SIGN * leftRawCount;
  long rightCount = RIGHT_ENCODER_SIGN * rightRawCount;
  long avgTicks = (leftCount + rightCount) / 2;

  if (avgTicks >= TARGET_TICKS) {
    stopMotors();

    float finalYaw = readYawDeg();

    Serial.println();
    Serial.println("Target distance reached. Motors stopped.");
    Serial.print("Final left ticks: ");
    Serial.println(leftCount);
    Serial.print("Final right ticks: ");
    Serial.println(rightCount);
    Serial.print("Final average ticks: ");
    Serial.println(avgTicks);
    Serial.print("Final tick diff L-R: ");
    Serial.println(leftCount - rightCount);
    Serial.print("Final yaw: ");
    Serial.println(finalYaw);

    while (true) {
      delay(1000);
    }
  }

  unsigned long now = millis();

  if (now - lastTime >= 100) {
    float dt = (now - lastTime) / 1000.0;

    leftCount = LEFT_ENCODER_SIGN * leftRawCount;
    rightCount = RIGHT_ENCODER_SIGN * rightRawCount;
    avgTicks = (leftCount + rightCount) / 2;

    long dLeft = leftCount - lastLeftCount;
    long dRight = rightCount - lastRightCount;

    float leftSpeed = dLeft / dt;
    float rightSpeed = dRight / dt;

    // =====================
    // Heading correction
    // =====================
    float yaw = readYawDeg();

    // Left turn gives negative yaw on your robot
    float headingError = wrapAngle(targetYaw - yaw);
    float headingCorrection = K_heading * headingError;

    float leftTargetSpeed = baseTargetSpeed + headingCorrection;
    float rightTargetSpeed = baseTargetSpeed - headingCorrection;

    leftTargetSpeed = constrain(leftTargetSpeed, 1200.0, 2400.0);
    rightTargetSpeed = constrain(rightTargetSpeed, 1200.0, 2400.0);

    int leftCommand = updatePID(
      leftTargetSpeed,
      leftSpeed,
      leftIntegral,
      lastLeftError,
      dt,
      LEFT_BASE_US,
      LEFT_MOTOR_SIGN
    );

    int rightCommand = updatePID(
      rightTargetSpeed,
      rightSpeed,
      rightIntegral,
      lastRightError,
      dt,
      RIGHT_BASE_US,
      RIGHT_MOTOR_SIGN
    );

    leftMotor.writeMicroseconds(leftCommand);
    rightMotor.writeMicroseconds(rightCommand);

    Serial.print("Avg ticks: ");
    Serial.print(avgTicks);

    Serial.print("  Yaw: ");
    Serial.print(yaw);

    Serial.print("  H err: ");
    Serial.print(headingError);

    Serial.print("  L target: ");
    Serial.print(leftTargetSpeed);
    Serial.print("  R target: ");
    Serial.print(rightTargetSpeed);

    Serial.print("  L speed: ");
    Serial.print(leftSpeed);
    Serial.print("  R speed: ");
    Serial.print(rightSpeed);

    Serial.print("  L cmd: ");
    Serial.print(leftCommand);
    Serial.print("  R cmd: ");
    Serial.println(rightCommand);

    lastLeftCount = leftCount;
    lastRightCount = rightCount;
    lastTime = now;
  }
}

// =====================
// PID
// =====================
int updatePID(
  float target,
  float actual,
  float &integral,
  float &lastError,
  float dt,
  int baseCommand,
  int motorSign
) {
  float error = target - actual;

  integral += error * dt;
  integral = constrain(integral, -3000, 3000);

  float derivative = (error - lastError) / dt;
  float correction = Kp * error + Ki * integral + Kd * derivative;

  lastError = error;

  int command = baseCommand + motorSign * correction;

  command = constrain(command, baseCommand - 120, baseCommand + 120);
  command = constrain(command, MIN_US, MAX_US);

  return command;
}

// =====================
// Helpers
// =====================
void stopMotors() {
  leftMotor.writeMicroseconds(STOP_US);
  rightMotor.writeMicroseconds(STOP_US);
}

void resetEncodersAndPID() {
  noInterrupts();
  leftRawCount = 0;
  rightRawCount = 0;
  interrupts();

  lastLeftCount = 0;
  lastRightCount = 0;

  leftIntegral = 0;
  rightIntegral = 0;

  lastLeftError = 0;
  lastRightError = 0;
}