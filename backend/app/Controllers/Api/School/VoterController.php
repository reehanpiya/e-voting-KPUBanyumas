<?php

declare(strict_types=1);

namespace App\Controllers\Api\School;

use App\Controllers\BaseController;
use App\Services\ApiResponse;
use App\Services\AuditLogService;
use App\Services\AuthContext;
use App\Services\VoterService;
use App\Services\VoterVerificationService;
use CodeIgniter\HTTP\ResponseInterface;
use Throwable;

class VoterController extends BaseController
{
    protected VoterService $voterService;

    public function __construct()
    {
        $this->voterService = new VoterService();
    }

    /**
     * GET /api/school/voters
     * Menampilkan daftar DPT dengan pagination
     */
    public function index(): ResponseInterface
    {
        try {
            $page     = (int) ($this->request->getGet('page') ?? 1);
            $perPage  = (int) ($this->request->getGet('per_page') ?? 50);
            $search   = $this->request->getGet('search');
            $searchBy = (string) ($this->request->getGet('search_by') ?? 'all');

            $result = $this->voterService->getVoters($page, $perPage, $search ? (string) $search : null, $searchBy);

            return ApiResponse::success('Daftar DPT berhasil dimuat.', $result);
        } catch (Throwable $e) {
            return ApiResponse::error($e->getMessage(), 400);
        }
    }

    /**
     * POST /api/school/voters/import
     * Mengunggah dan memproses file CSV DPT
     */
    public function import(): ResponseInterface
    {
        try {
            $csvFile = $this->request->getFile('csv_file') ?? $this->request->getFile('file');

            if (! $csvFile || ! $csvFile->isValid()) {
                return ApiResponse::fail('File CSV wajib diunggah.', [
                    'csv_file' => 'File CSV tidak ditemukan atau rusak.',
                ]);
            }

            $mimeType  = $csvFile->getMimeType();
            $extension = strtolower($csvFile->getClientExtension());

            if (! in_array($extension, ['csv', 'txt'], true)) {
                return ApiResponse::fail('Format file tidak didukung.', [
                    'csv_file' => 'Hanya file format .csv yang diizinkan.',
                ]);
            }

            $tempPath = $csvFile->getTempName();
            $result   = $this->voterService->importFromCsv($tempPath);

            if (! $result['success']) {
                return ApiResponse::fail('Terdapat baris data CSV yang tidak valid.', [
                    'summary' => "Ditemukan {$result['failed_count']} baris bermasalah.",
                    'details' => $result['errors'],
                ]);
            }

            return ApiResponse::success(
                "Berhasil mengimpor {$result['imported']} data pemilih ke DPT.",
                $result,
                201
            );
        } catch (Throwable $e) {
            return ApiResponse::error($e->getMessage(), 400);
        }
    }

    /**
     * POST /api/school/voters/lock
     * Mengunci DPT agar tidak dapat diubah lagi
     */
    public function lock(): ResponseInterface
    {
        try {
            $result = $this->voterService->lockVoters();

            return ApiResponse::success('DPT pemilu berhasil dikunci (read-only).', $result);
        } catch (Throwable $e) {
            return ApiResponse::error($e->getMessage(), 400);
        }
    }

    /**
     * POST /api/school/voters/(:num)/token
     * Menerbitkan atau menampilkan ulang token aktif untuk pemilih oleh panitia sekolah
     */
    public function issueToken(int|string $id): ResponseInterface
    {
        try {
            $verificationService = new VoterVerificationService();
            $result = $verificationService->issueTokenByCommittee((int) $id);

            (new AuditLogService())->log(
                AuthContext::getUserId(),
                "Panitia melihat/menerbitkan token pemilih: {$result['voter']['name']} ({$result['voter']['class']}).",
                $this->request->getIPAddress()
            );

            return ApiResponse::success('Token pemilih berhasil dimuat.', $result);
        } catch (Throwable $e) {
            return ApiResponse::error($e->getMessage(), 400);
        }
    }
}
