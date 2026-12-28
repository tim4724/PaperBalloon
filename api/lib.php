<?php
// What the endpoints here share: the error log, the rate limits' window and
// who they count as one sender, and how long feedback is kept. Only included,
// never asked for: on its own it answers nothing.

const WINDOW = 3600;     // seconds a rate limit looks back
const KEEP_MONTHS = 24;  // monthly feedback files kept, this month included: the privacy policy's promise
const KEEP_LOG_DAYS = 7; // daily error logs kept, today included: within the privacy policy's 10 days
const FEEDBACK_FILE = '/^[a-z0-9_-]+-(\d{4}-\d{2})\.jsonl$/D';

// Private files live in the PHP user's home, outside the document root on
// Hetzner (/usr/home/<user>) and in the local preview (/var/www).
function home_dir(): string
{
    return posix_getpwuid(posix_geteuid())['dir'];
}

// PHP's errors and the endpoints' error_log() lines go to php_logs/YYYY-MM-DD.log
// in the PHP user's home (the SFTP login folder), where we, not Hetzner, decide
// what is deleted. Set here because .htaccess would need the login name in
// this public repo. PHP adds no IP address to a line, and stack traces leave
// out arguments, so a visitor's message or the desk password can't end up in
// a log. Cron and the endpoints both remove old days.
function start_error_log(): void
{
    $dir = home_dir() . '/php_logs';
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

function recent_senders($by, int $now): array
{
    $active = [];
    foreach (is_array($by) ? $by : [] as $hash => $times) {
        if ($times = recent($times, $now)) {
            $active[$hash] = $times;
        }
    }
    return $active;
}

// Write before trimming the old tail so a failed first write doesn't erase
// the previous counts. The caller still holds the exclusive lock.
function save_limits($file, array $state): bool
{
    $json = json_encode($state);
    return $json !== false && rewind($file) && @fwrite($file, $json) === strlen($json)
        && @ftruncate($file, strlen($json)) && @fflush($file);
}

// Contact and feedback share the same file format. Hold the lock from the
// quota check through delivery and the update of both counts. Each endpoint
// decides which attempts count, including when a delivery fails.
function with_submission_limits(string $name, callable $submit): int
{
    $file = @fopen(home_dir() . '/' . $name . '-ratelimit.json', 'c+');
    if (!$file || !flock($file, LOCK_EX)) {
        error_log($name . ': rate-limit file unusable');
        return 500;
    }
    try {
        $now = time();
        $state = json_decode(stream_get_contents($file), true);
        $all = recent($state['all'] ?? [], $now);
        $bySender = recent_senders($state['by'] ?? [], $now);
        $status = $submit($all, $bySender, $now);
        if (!save_limits($file, ['all' => $all, 'by' => $bySender])) {
            // A successful delivery must not prompt the visitor to resend.
            error_log($name . ': could not save rate limits');
        }
        return $status;
    } finally {
        fclose($file);
    }
}

function drop_old_logs(string $dir): bool
{
    $oldest = gmdate('Y-m-d', time() - (KEEP_LOG_DAYS - 1) * 86400);
    return drop_before($dir, '/^(\d{4}-\d{2}-\d{2})\.log$/D', $oldest);
}

function oldest_feedback_month(): string
{
    return (new DateTimeImmutable('first day of this month', new DateTimeZone('UTC')))
        ->modify('-' . (KEEP_MONTHS - 1) . ' month')->format('Y-m');
}

function drop_old_feedback(string $dir): bool
{
    return drop_before($dir, FEEDBACK_FILE, oldest_feedback_month());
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
