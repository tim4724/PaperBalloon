<?php
// What the endpoints here share: the error log, the rate limits' window and
// who they count as one sender, and how long feedback is kept. Only included,
// never asked for: on its own it answers nothing.

const WINDOW = 3600;     // seconds a rate limit looks back
const KEEP_MONTHS = 24;  // monthly feedback files kept, this month included: the privacy policy's promise
const KEEP_LOG_DAYS = 7; // daily error logs kept, today included: within the privacy policy's 10 days

// PHP's errors and the endpoints' error_log() lines go to php_logs/YYYY-MM-DD.log
// in the PHP user's home (the SFTP login folder), where we, not Hetzner, decide
// what is deleted. Set here because .htaccess would need the login name in
// this public repo. PHP adds no IP address to a line, and stack traces leave
// out arguments, so a visitor's message or the desk password can't end up in
// a log. Cron and the endpoints both remove old days.
function start_error_log(): void
{
    $dir = posix_getpwuid(posix_geteuid())['dir'] . '/php_logs';
    @mkdir($dir, 0700);
    drop_old_logs($dir);
    ini_set('log_errors', '1');
    ini_set('error_log', $dir . '/' . gmdate('Y-m-d') . '.log');
    ini_set('zend.exception_ignore_args', '1');
}
// Leave command-line errors visible to the cron job.
if (PHP_SAPI !== 'cli') {
    start_error_log();
}

// Who a rate limit counts as one sender: the hash of the IP address, or of an
// IPv6 address's first 56 bits, since one home connection often holds that
// whole block and could otherwise send from a new address every time.
function sender(): string
{
    $ip = $_SERVER['REMOTE_ADDR'] ?? '';
    $bytes = @inet_pton($ip);
    if ($bytes !== false && strlen($bytes) === 16) {
        $ip = bin2hex(substr($bytes, 0, 7));
    }
    return hash('sha256', $ip);
}

// The timestamps still inside the window.
function recent($times, int $now): array
{
    return is_array($times) ? array_values(array_filter($times, fn($t) => is_int($t) && $t > $now - WINDOW)) : [];
}

function drop_old_logs(string $dir): bool
{
    $oldest = gmdate('Y-m-d', time() - (KEEP_LOG_DAYS - 1) * 86400);
    return drop_before($dir, '/^(\d{4}-\d{2}-\d{2})\.log$/D', $oldest);
}

function drop_old_feedback(string $dir): bool
{
    $oldest = (new DateTimeImmutable('first day of this month', new DateTimeZone('UTC')))
        ->modify('-' . (KEEP_MONTHS - 1) . ' month')->format('Y-m');
    return drop_before($dir, '/^[a-z0-9_-]+-(\d{4}-\d{2})\.jsonl$/D', $oldest);
}

// Only our dated files. A directory may not exist yet, and a concurrent
// request may already have removed a file. Report other failures to cron.
function drop_before(string $dir, string $pattern, string $oldest): bool
{
    if (!file_exists($dir)) {
        return true;
    }
    $names = @scandir($dir);
    if ($names === false) {
        return false;
    }
    $ok = true;
    foreach ($names as $name) {
        if (preg_match($pattern, $name, $date) && strcmp($date[1], $oldest) < 0) {
            $path = $dir . '/' . $name;
            if (!@unlink($path) && file_exists($path)) {
                $ok = false;
            }
        }
    }
    return $ok;
}
