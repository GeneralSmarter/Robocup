#include <Servo.h>
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BNO055.h>

// =====================
// Motors
// =====================
Servo leftMotor;
Servo rightMotor;

float path[][2] = {
  {1.00, 0.00},
  {2.00, 1.00},
  {3.00, 1.00},
  {0.00, 0.00}
};

const int NUM_POINTS = sizeof(path) / sizeof(path[0]);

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

long lastOdomLeftCount = 0;
long lastOdomRightCount = 0;

// =====================
// Distance calibration
// =====================
const float TICKS_PER_METRE = 7018;

// =====================
// Robot pose
// =====================
float robotX = 0.0;
float robotY = 0.0;
float robotTheta = 0.0;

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
float K_heading = 10.0; // ticks/s per degree

// =====================
// Turn settings
// =====================
const float TURN_TOLERANCE_DEG = 3.0;
const float SLOW_ZONE_DEG = 30.0;

// Fast turn commands
const int TURN_RIGHT_LEFT_FAST_US = 1850;
const int TURN_RIGHT_RIGHT_FAST_US = 1150;

const int TURN_LEFT_LEFT_FAST_US = 1150;
const int TURN_LEFT_RIGHT_FAST_US = 1850;

// Slow turn commands
const int TURN_RIGHT_LEFT_SLOW_US = 1760;
const int TURN_RIGHT_RIGHT_SLOW_US = 1240;

const int TURN_LEFT_LEFT_SLOW_US = 1240;
const int TURN_LEFT_RIGHT_SLOW_US = 1760;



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

  robotX = 0.0;
  robotY = 0.0;
  robotTheta = 0.0;

  Serial.println("Coordinate path test starting in 2 seconds");
  printPose();

  delay(2000);
}

// =====================
// Main path
// =====================
void loop() {
  Serial.println();
  Serial.println("Starting coordinate path...");

  for (int i = 0; i < NUM_POINTS; i++) {
    Serial.println();
    Serial.print("Path point ");
    Serial.print(i + 1);
    Serial.print(" of ");
    Serial.println(NUM_POINTS);

    goToPoint(path[i][0], path[i][1]);
    delay(500);
  }

  // Face original starting direction again
  float finalTurn = wrapAngle(0.0 - readYawDeg());

  Serial.println();
  Serial.print("Returning to original heading. Turn needed: ");
  Serial.println(finalTurn);

  if (abs(finalTurn) > 3.0) {
    turnAngle(finalTurn);
    delay(500);
  }

  stopMotors();

  Serial.println();
  Serial.println("Coordinate path complete.");
  printPose();

  while (true) {
    delay(1000);
  }
}

// =====================
// Coordinate navigation
// =====================
void goToPoint(float targetX, float targetY) {
  float dx = targetX - robotX;
  float dy = targetY - robotY;

  float distance = sqrt(dx * dx + dy * dy);
  float targetHeading = atan2(dy, dx) * 180.0 / PI;

  float currentYaw = readYawDeg();
  float turnNeeded = wrapAngle(targetHeading - currentYaw);

  Serial.println();
  Serial.print("Going to point x=");
  Serial.print(targetX, 3);
  Serial.print(" y=");
  Serial.println(targetY, 3);

  Serial.print("Current pose before move: ");
  printPose();

  Serial.print("dx: ");
  Serial.print(dx, 3);
  Serial.print("  dy: ");
  Serial.print(dy, 3);

  Serial.print("  target heading: ");
  Serial.print(targetHeading, 2);

  Serial.print("  turn needed: ");
  Serial.print(turnNeeded, 2);

  Serial.print("  distance: ");
  Serial.println(distance, 3);

  if (abs(turnNeeded) > 3.0) {
    turnAngle(turnNeeded);
    delay(300);
  }

  if (distance > 0.03) {
    driveDistanceWithHeading(distance, targetHeading);
    delay(300);
  }

  Serial.print("Pose after goToPoint: ");
  printPose();
}

// =====================
// Drive distance with heading hold
// =====================
void driveDistanceWithHeading(float distanceMetres, float targetHeadingDeg) {
  resetEncodersAndPID();

  long targetTicks = distanceMetres * TICKS_PER_METRE;

  Serial.println();
  Serial.print("Driving ");
  Serial.print(distanceMetres, 3);
  Serial.print(" m at heading ");
  Serial.println(targetHeadingDeg, 2);

  lastTime = millis();

  while (true) {
    long leftCount;
    long rightCount;
    readEncoderCounts(leftCount, rightCount);
    long avgTicks = (leftCount + rightCount) / 2;

    if (avgTicks >= targetTicks) {
      stopMotors();

      updateOdometry();

      Serial.println("Drive segment complete.");
      Serial.print("Final avg ticks: ");
      Serial.println(avgTicks);
      Serial.print("Final yaw: ");
      Serial.println(readYawDeg());
      printPose();

      delay(200);
      return;
    }

    unsigned long now = millis();

    if (now - lastTime >= 100) {
      float dt = (now - lastTime) / 1000.0;

      readEncoderCounts(leftCount, rightCount);
      avgTicks = (leftCount + rightCount) / 2;

      long dLeft = leftCount - lastLeftCount;
      long dRight = rightCount - lastRightCount;

      float leftSpeed = dLeft / dt;
      float rightSpeed = dRight / dt;

      updateOdometry();

      float yaw = readYawDeg();
      float headingError = wrapAngle(targetHeadingDeg - yaw);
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

      Serial.print("  X: ");
      Serial.print(robotX, 3);

      Serial.print("  Y: ");
      Serial.print(robotY, 3);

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
}

// =====================
// Turn by relative angle
// Positive = right turn
// Negative = left turn
// =====================
void turnAngle(float relativeTurnDeg) {
  float startYaw = readYawDeg();
  float targetYaw = wrapAngle(startYaw + relativeTurnDeg);

  Serial.println();
  Serial.print("Turning ");
  Serial.print(relativeTurnDeg, 2);
  Serial.print(" deg. Target yaw: ");
  Serial.println(targetYaw, 2);

  while (true) {
    float yaw = readYawDeg();
    float error = wrapAngle(targetYaw - yaw);
    float absError = abs(error);

    Serial.print("Yaw: ");
    Serial.print(yaw);
    Serial.print("  Turn error: ");
    Serial.println(error);

    if (absError <= TURN_TOLERANCE_DEG) {
      stopMotors();

      robotTheta = readYawDeg();

      Serial.println("Turn complete.");
      Serial.print("Final yaw: ");
      Serial.println(robotTheta);
      printPose();

      delay(200);
      return;
    }

    if (error > 0) {
      if (absError < SLOW_ZONE_DEG) {
        turnRightSlow();
      } else {
        turnRightFast();
      }
    } else {
      if (absError < SLOW_ZONE_DEG) {
        turnLeftSlow();
      } else {
        turnLeftFast();
      }
    }

    delay(50);
  }
}

// =====================
// Odometry
// =====================
void updateOdometry() {
  long leftCount;
  long rightCount;
  readEncoderCounts(leftCount, rightCount);

  long dLeftTicks = leftCount - lastOdomLeftCount;
  long dRightTicks = rightCount - lastOdomRightCount;

  float dLeftMetres = dLeftTicks / TICKS_PER_METRE;
  float dRightMetres = dRightTicks / TICKS_PER_METRE;

  float dCentre = (dLeftMetres + dRightMetres) / 2.0;

  robotTheta = readYawDeg();
  float thetaRad = robotTheta * PI / 180.0;

  robotX += dCentre * cos(thetaRad);
  robotY += dCentre * sin(thetaRad);

  lastOdomLeftCount = leftCount;
  lastOdomRightCount = rightCount;
}

// =====================
// IMU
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

float readYawDeg() {
  sensors_event_t event;
  bno.getEvent(&event);

  float rawYaw = event.orientation.x;
  return wrapAngle(rawYaw - yawOffset);
}

// =====================
// Motor commands
// =====================
void turnRightFast() {
  leftMotor.writeMicroseconds(TURN_RIGHT_LEFT_FAST_US);
  rightMotor.writeMicroseconds(TURN_RIGHT_RIGHT_FAST_US);
}

void turnLeftFast() {
  leftMotor.writeMicroseconds(TURN_LEFT_LEFT_FAST_US);
  rightMotor.writeMicroseconds(TURN_LEFT_RIGHT_FAST_US);
}

void turnRightSlow() {
  leftMotor.writeMicroseconds(TURN_RIGHT_LEFT_SLOW_US);
  rightMotor.writeMicroseconds(TURN_RIGHT_RIGHT_SLOW_US);
}

void turnLeftSlow() {
  leftMotor.writeMicroseconds(TURN_LEFT_LEFT_SLOW_US);
  rightMotor.writeMicroseconds(TURN_LEFT_RIGHT_SLOW_US);
}

void stopMotors() {
  leftMotor.writeMicroseconds(STOP_US);
  rightMotor.writeMicroseconds(STOP_US);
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
float wrapAngle(float angle) {
  while (angle > 180.0) angle -= 360.0;
  while (angle < -180.0) angle += 360.0;
  return angle;
}

void resetEncodersAndPID() {
  noInterrupts();
  leftRawCount = 0;
  rightRawCount = 0;
  interrupts();

  lastLeftCount = 0;
  lastRightCount = 0;

  lastOdomLeftCount = 0;
  lastOdomRightCount = 0;

  leftIntegral = 0;
  rightIntegral = 0;

  lastLeftError = 0;
  lastRightError = 0;
}

void readEncoderCounts(long &leftCount, long &rightCount) {
  long leftRaw;
  long rightRaw;

  noInterrupts();
  leftRaw = leftRawCount;
  rightRaw = rightRawCount;
  interrupts();

  leftCount = LEFT_ENCODER_SIGN * leftRaw;
  rightCount = RIGHT_ENCODER_SIGN * rightRaw;
}

void printPose() {
  Serial.print("POSE  x: ");
  Serial.print(robotX, 3);
  Serial.print(" m   y: ");
  Serial.print(robotY, 3);
  Serial.print(" m   theta: ");
  Serial.print(robotTheta, 2);
  Serial.println(" deg");
}
