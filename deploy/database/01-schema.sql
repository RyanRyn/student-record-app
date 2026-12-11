-- Example University - Student Records
-- Database schema (identical columns to the original capstone application,
-- so data exported from the Phase 2 POC can be imported into Amazon RDS).
CREATE DATABASE IF NOT EXISTS STUDENTS
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

USE STUDENTS;

CREATE TABLE IF NOT EXISTS students (
  id      INT          NOT NULL AUTO_INCREMENT,
  name    VARCHAR(255) NOT NULL,
  address VARCHAR(255) NOT NULL,
  city    VARCHAR(255) NOT NULL,
  state   VARCHAR(255) NOT NULL,
  email   VARCHAR(255) NOT NULL,
  phone   VARCHAR(100) NOT NULL,
  PRIMARY KEY (id)
);
