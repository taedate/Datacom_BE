CREATE TABLE IF NOT EXISTS creditors (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    company_name VARCHAR(255) NOT NULL,
    tax_invoice_number VARCHAR(255) DEFAULT NULL,
    amount DECIMAL(12, 2) NOT NULL,
    due_date DATE NOT NULL,
    created_by INT NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
    paid_at DATETIME(3) DEFAULT NULL,
    paid_by INT DEFAULT NULL,
    UNIQUE KEY uq_creditor_create_request (created_by, request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
