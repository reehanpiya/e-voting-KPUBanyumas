<?php

declare(strict_types=1);

namespace App\Models;

use CodeIgniter\Model;

final class ElectionModel extends Model
{
    protected $table            = 'elections';
    protected $primaryKey       = 'id';
    protected $useAutoIncrement = true;
    protected $returnType       = 'array';
    protected $useSoftDeletes   = false;
    protected $protectFields    = true;
    protected $allowedFields    = [
        'status',
        'is_registration_open',
        'school_name',
        'npsn',
        'contact_name',
        'contact_phone',
        'contact_email',
        'start_time',
        'end_time',
        'dpt_locked_at',
        'candidates_locked_at',
        'report_downloaded_at',
    ];

    protected bool $allowEmptyInserts = false;
    protected bool $updateOnlyChanged = true;

    // Dates
    protected $useTimestamps = true;
    protected $dateFormat    = 'datetime';
    protected $createdField  = 'created_at';
    protected $updatedField  = 'updated_at';

    /**
     * Get the active single-tenant election session.
     *
     * @return array<string, mixed>|null
     */
    public function getActiveSession(): ?array
    {
        return $this->orderBy('id', 'ASC')->first();
    }

    /**
     * Normalize database boolean values across PostgreSQL ('t'/'f'), SQLite (1/0), and PHP bool.
     */
    public static function isTruthy(mixed $value): bool
    {
        if (is_bool($value)) {
            return $value;
        }
        if (is_int($value)) {
            return $value === 1;
        }
        if (is_string($value)) {
            return in_array(strtolower(trim($value)), ['1', 't', 'true'], true);
        }

        return false;
    }

    /**
     * Registration is open only when election is READY and is_registration_open is truthy.
     *
     * @param array<string, mixed>|null $election
     */
    public static function isRegistrationOpen(?array $election): bool
    {
        if ($election === null) {
            return false;
        }

        return ($election['status'] ?? null) === 'READY'
            && self::isTruthy($election['is_registration_open'] ?? false);
    }
}
