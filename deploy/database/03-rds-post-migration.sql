-- Run ONCE on Amazon RDS after importing data.sql (connect as the RDS master user):
--   mysql -h <RDS-endpoint> -u admin -p < 03-rds-post-migration.sql
--
-- 1) LEAST PRIVILEGE: the web application gets its own database user that can
--    only read and change rows in STUDENTS. It cannot drop tables, create
--    users or touch other schemas. Its credentials are stored in AWS Secrets
--    Manager (Mydbsecret) - never in the code. The '10.0.%' host pattern
--    only allows logins from inside the VPC (adjust if your VPC CIDR differs).
--
-- !!! Replace CHANGE_ME_Str0ng_Passw0rd! with your own strong password and use
--     the SAME value in Script-1 when you create the secret.

CREATE USER IF NOT EXISTS 'webapp'@'10.0.%' IDENTIFIED BY 'CHANGE_ME_Str0ng_Passw0rd!';
GRANT SELECT, INSERT, UPDATE, DELETE ON STUDENTS.* TO 'webapp'@'10.0.%';
FLUSH PRIVILEGES;

-- 2) PERFORMANCE: indexes for the State filter / dashboard GROUP BY and the
--    duplicate-email check. (Text search uses LIKE '%term%', which cannot
--    use a B-tree index; acceptable for thousands of rows.)
ALTER TABLE STUDENTS.students
  ADD INDEX idx_students_state (state),
  ADD INDEX idx_students_email (email);

-- 3) Verify
SHOW GRANTS FOR 'webapp'@'10.0.%';
SELECT COUNT(*) AS migrated_rows FROM STUDENTS.students;
