<?php
// Deployed beside public_html in the hosting user's home. See README.md.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/public_html/paperballoon.games/api/lib.php';

$logs = drop_old_logs(__DIR__ . '/php_logs');
$feedback = drop_old_feedback(__DIR__ . '/feedback');
if (!$logs || !$feedback) {
    fwrite(STDERR, "Paper Balloon could not remove all expired files. Check php_logs and feedback permissions.\n");
    exit(1);
}
