<?php

declare(strict_types=1);

namespace App\Controllers\Api;

use App\Controllers\BaseController;
use App\Services\ApiResponse;
use CodeIgniter\HTTP\ResponseInterface;
use Config\Database;
use Throwable;

final class HealthController extends BaseController
{
    public function index(): ResponseInterface
    {
        try {
            $db = Database::connect();
            $db->query('SELECT 1');

            return ApiResponse::success('API is ready.', [
                'status'   => 'ok',
                'database' => 'connected',
            ]);
        } catch (Throwable $e) {
            return ApiResponse::error('Service unavailable: database unreachable.', 503);
        }
    }
}
