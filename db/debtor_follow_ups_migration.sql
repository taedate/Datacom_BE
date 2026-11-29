CREATE TABLE IF NOT EXISTS debtor_follow_ups (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    document_id VARCHAR(50) NOT NULL,
    recorded_at DATETIME(3) NOT NULL,
    recorded_by INT NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
    UNIQUE KEY uq_debtor_follow_up_request (document_id, request_id),
    KEY idx_debtor_follow_up_time (document_id, recorded_at, id),
    CONSTRAINT fk_debtor_follow_ups_document FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
) ENGINE=InnoDB;
