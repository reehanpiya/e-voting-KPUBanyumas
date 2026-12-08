<?php

declare(strict_types=1);

namespace App\Controllers\Api\Public;

use App\Controllers\BaseController;
use App\Services\ApiResponse;
use App\Services\VoterVerificationService;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

class DptController extends BaseController
{
    protected VoterVerificationService $verificationService;

    public function __construct()
    {
        $this->verificationService = new VoterVerificationService();
    }

    /**
     * POST /api/public/check-dpt
     * Cek status terdaftar DPT publik berdasarkan nama
     */
    public function check(): ResponseInterface
    {
        try {
            $rules = [
                'name' => 'required|min_length[3]|max_length[100]',
            ];

            if (! $this->validate($rules)) {
                return ApiResponse::fail('Masukkan minimal 3 huruf nama pemilih.', $this->validator->getErrors());
            }

            $name   = (string) $this->request->getVar('name');
            $result = $this->verificationService->checkDpt($name);

            return ApiResponse::success(
                $result['total'] > 0 ? 'Data DPT ditemukan.' : 'Nama tidak ditemukan dalam DPT.',
                $result
            );
        } catch (Throwable $e) {
            return ApiResponse::error($e->getMessage(), 400);
        }
    }
}
