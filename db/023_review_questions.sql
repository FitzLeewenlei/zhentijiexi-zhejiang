CREATE TABLE IF NOT EXISTS review_questions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id {{USER_ID_TYPE}} NOT NULL,
  lesson VARCHAR(100) CHARACTER SET ascii NOT NULL,
  number VARCHAR(24) NOT NULL,
  wrong_count INT UNSIGNED NOT NULL,
  last_answer VARCHAR(24) NOT NULL,
  mastered BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY wrong_question (user_id,lesson,number),
  KEY review (user_id,mastered,updated_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
