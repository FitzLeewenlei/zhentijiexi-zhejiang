CREATE TABLE IF NOT EXISTS quiz_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id {{USER_ID_TYPE}} NOT NULL,
  lesson VARCHAR(100) CHARACTER SET ascii NOT NULL,
  edition INT UNSIGNED NOT NULL,
  assignment_id BIGINT UNSIGNED NULL,
  request_id CHAR(36) CHARACTER SET ascii NOT NULL,
  answers JSON NOT NULL,
  answered INT UNSIGNED NOT NULL,
  correct INT UNSIGNED NOT NULL,
  graded INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY dedupe (user_id,request_id),
  UNIQUE KEY submission (assignment_id,user_id),
  KEY history (user_id,created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (assignment_id) REFERENCES assignments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
