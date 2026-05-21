#include <Servo.h>

Servo leftMotor;
Servo rightMotor;

// =====================
// Motor pins
// =====================
const int LEFT_MOTOR_PIN = 0;
const int RIGHT_MOTOR_PIN = 1;

// =====================
// Encoder pins
// =====================
const int LEFT_ENC_A = 2;
const int LEFT_ENC_B = 3;
const int RIGHT_ENC_A = 4;
const int RIGHT_ENC_B = 5;

// =====================
// Motor constants
// =====================
const int STOP_US = 1500;
const int MIN_US = 1000;
const int MAX_US = 1993;

// Both motors now drive forward above 1500
const int LEFT_MOTOR_SIGN = 1;
const int RIGHT_MOTOR_SIGN = 1;

// Encoder direction correction
const int LEFT_ENCODER_SIGN = -1;
const int RIGHT_ENCODER_SIGN = 1;

// =====================
// Tuned baseline values
// =====================
const int LEFT_BASE_US = 1870;
const int RIGHT_BASE_US = 1810;


float targetSpeed = 1800;

// Distance calibration
const float TICKS_PER_METRE = 6667.0;
const float TARGET_DISTANCE_M = 1;
const long TARGET_TICKS = TARGET_DISTANCE_M * TICKS_PER_METRE;

// =====================
// PID gains
// =====================
float Kp = 0.025;
float Ki = 0.004;
float Kd = 0.000;

// =====================
// Encoder variables
// =====================
volatile long leftRawCount = 0;
volatile long rightRawCount = 0;

long lastLeftCount = 0;
long lastRightCount = 0;
unsigned long lastTime = 0;

// =====================
// PID memory
// =====================
float leftIntegral = 0;
float rightIntegral = 0;

float lastLeftError = 0;
float lastRightError = 0;

// =====================
// Interrupts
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
// Setup
// =====================
void setup() {
  Serial.begin(115200);

  leftMotor.attach(LEFT_MOTOR_PIN);
  rightMotor.attach(RIGHT_MOTOR_PIN);

  pinMode(LEFT_ENC_A, INPUT_PULLUP);
  pinMode(LEFT_ENC_B, INPUT_PULLUP);
  pinMode(RIGHT_ENC_A, INPUT_PULLUP);
  pinMode(RIGHT_ENC_B, INPUT_PULLUP);

  attachInterrupt(digitalPinToInterrupt(LEFT_ENC_A), leftISR, CHANGE);
  attachInterrupt(digitalPinToInterrupt(RIGHT_ENC_A), rightISR, CHANGE);

  stopMotors();

  Serial.println("Drive distance test starting...");
  Serial.print("Target distance: ");
  Serial.print(TARGET_DISTANCE_M);
  Serial.println(" m");

  Serial.print("Target ticks: ");
  Serial.println(TARGET_TICKS);

  delay(2000);

  resetEncodersAndPID();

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

    int leftCommand = updatePID(
      targetSpeed,
      leftSpeed,
      leftIntegral,
      lastLeftError,
      dt,
      LEFT_BASE_US,
      LEFT_MOTOR_SIGN
    );

    int rightCommand = updatePID(
      targetSpeed,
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

    Serial.print("  L speed: ");
    Serial.print(leftSpeed);
    Serial.print("  R speed: ");
    Serial.print(rightSpeed);

    Serial.print("  L cmd: ");
    Serial.print(leftCommand);
    Serial.print("  R cmd: ");
    Serial.print(rightCommand);

    Serial.print("  L ticks: ");
    Serial.print(leftCount);
    Serial.print("  R ticks: ");
    Serial.print(rightCount);

    Serial.print("  Diff L-R: ");
    Serial.println(leftCount - rightCount);

    lastLeftCount = leftCount;
    lastRightCount = rightCount;
    lastTime = now;
  }
}

// =====================
// PID function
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

  // Keep correction small while testing
  command = constrain(command, baseCommand - 100, baseCommand + 100);
  command = constrain(command, MIN_US, MAX_US);

  return command;
}

// =====================
// Helper functions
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