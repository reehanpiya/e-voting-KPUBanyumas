<?php

declare(strict_types=1);

namespace Tests\Database;

use App\Database\Seeds\SuperAdminSeeder;
use App\Models\BallotModel;
use App\Models\CandidateModel;
use App\Models\ElectionModel;
use App\Models\PersonalAccessTokenModel;
use App\Models\UserModel;
use App\Models\VoterModel;
use App\Models\VotingTokenModel;
use App\Services\AuthService;
use App\Services\ElectionStateService;
use App\Services\SuperAdminService;
use App\Services\VoterVerificationService;
use CodeIgniter\Test\CIUnitTestCase;
use CodeIgniter\Test\DatabaseTestTrait;
use RuntimeException;

/**
 * @internal
 */
final class Track1IntegrationTest extends CIUnitTestCase
{
    use DatabaseTestTrait;

    protected $migrate     = true;
    protected $migrateOnce = false;
    protected $refresh     = true;
    protected $namespace   = 'App';
    protected $seed        = SuperAdminSeeder::class;

    public function testSuperAdminSeederAndInitialElection(): void
    {
        $userModel     = new UserModel();
        $electionModel = new ElectionModel();

        // 1. Verify Super Admin account exists
        $admin = $userModel->where('role', UserModel::ROLE_SUPER_ADMIN)->first();
        $this->assertNotNull($admin);
        $this->assertSame('superadmin', $admin['username']);
        $this->assertTrue((bool) $admin['is_primary']);
        $this->assertTrue(password_verify('KpuBanyumas2026!', $admin['password_hash']));

        // 2. Verify Election initial state is READY
        $election = $electionModel->getActiveSession();
        $this->assertNotNull($election);
        $this->assertSame(ElectionStateService::STATUS_READY, $election['status']);
        $this->assertFalse((bool) $election['is_registration_open']);
    }

    public function testAuthServiceLoginAndLogout(): void
    {
        $authService = new AuthService();
        $tokenModel  = new PersonalAccessTokenModel();

        // Test valid login
        $loginResult = $authService->login('superadmin', 'KpuBanyumas2026!', '127.0.0.1');
        $this->assertArrayHasKey('token', $loginResult);
        $this->assertArrayHasKey('user', $loginResult);
        $this->assertArrayNotHasKey('password_hash', $loginResult['user']);

        $plainToken = $loginResult['token'];
        $tokenHash  = hash('sha256', $plainToken);

        // Verify token is stored as SHA-256 hash in database
        $tokenRow = $tokenModel->where('token_hash', $tokenHash)->first();
        $this->assertNotNull($tokenRow);
        $this->assertSame($loginResult['user']['id'], $tokenRow['user_id']);

        // Verify authenticating with token
        $authUser = $authService->getAuthenticatedUser($plainToken);
        $this->assertNotNull($authUser);
        $this->assertSame('superadmin', $authUser['username']);

        // Test invalid password
        $this->expectException(RuntimeException::class);
        $authService->login('superadmin', 'wrong_password', '127.0.0.1');
    }

    public function testSuperAdminToggleRegistration(): void
    {
        $superAdminService = new SuperAdminService();
        $electionModel     = new ElectionModel();

        // Open registration
        $updated = $superAdminService->toggleRegistration(true, 1, '127.0.0.1');
        $this->assertTrue((bool) $updated['is_registration_open']);

        // Close registration
        $updated = $superAdminService->toggleRegistration(false, 1, '127.0.0.1');
        $this->assertFalse((bool) $updated['is_registration_open']);
    }

    public function testSuperAdminApproveCreatesFiveAccountsAndTransitionsToSetup(): void
    {
        $superAdminService = new SuperAdminService();
        $electionModel     = new ElectionModel();
        $userModel         = new UserModel();

        // 1. Simulate a school registered with status PENDING
        $election = $electionModel->getActiveSession();
        $electionModel->update($election['id'], [
            'status'        => ElectionStateService::STATUS_PENDING,
            'school_name'   => 'SMA Negeri 1 Banyumas',
            'npsn'          => '20301122',
            'contact_email' => 'sman1banyumas@sch.id',
        ]);

        // 2. Super Admin approves
        $result = $superAdminService->approveRegistration((int) $election['id'], 1, '127.0.0.1');

        // Check election status transitioned to SETUP
        $this->assertSame(ElectionStateService::STATUS_SETUP, $result['election']['status']);

        // Check that exactly 13 accounts were generated (1 Primary + 2 Support + 10 Booth)
        $accounts = $result['accounts'];
        $this->assertCount(13, $accounts);

        $primaryCount = 0;
        $supportCount = 0;
        $boothCount   = 0;

        foreach ($accounts as $acc) {
            $this->assertNotEmpty($acc['username']);
            $this->assertNotEmpty($acc['plain_password']);

            if ($acc['role'] === UserModel::ROLE_ADMIN_SEKOLAH) {
                if ($acc['is_primary']) {
                    $primaryCount++;
                    $this->assertStringContainsString('admin_', $acc['username']);
                } else {
                    $supportCount++;
                    $this->assertStringContainsString('support', $acc['username']);
                }
            } elseif ($acc['role'] === UserModel::ROLE_BOOTH) {
                $boothCount++;
                $this->assertFalse($acc['is_primary']);
                $this->assertStringStartsWith('booth', $acc['username']);
            } else {
                $this->fail('Unexpected generated role: ' . $acc['role']);
            }
        }

        $this->assertSame(1, $primaryCount, 'Must have exactly 1 Primary Admin account');
        $this->assertSame(2, $supportCount, 'Must have exactly 2 Support Admin accounts');
        $this->assertSame(10, $boothCount, 'Must have exactly 10 KIOSK Booth accounts');

        // Verify stored in database
        $schoolUsers = $userModel->where('role', UserModel::ROLE_ADMIN_SEKOLAH)->findAll();
        $boothUsers  = $userModel->where('role', UserModel::ROLE_BOOTH)->findAll();
        $this->assertCount(3, $schoolUsers);
        $this->assertCount(10, $boothUsers);
    }

    public function testSuperAdminCleanupResetsOperationalData(): void
    {
        $superAdminService = new SuperAdminService();
        $electionModel     = new ElectionModel();
        $voterModel        = new VoterModel();
        $candidateModel    = new CandidateModel();
        $ballotModel       = new BallotModel();
        $tokenModel        = new VotingTokenModel();

        $election = $electionModel->getActiveSession();

        // Populate sample operational data
        $candId = $candidateModel->insert([
            'number' => 1,
            'name'   => 'Calon Ketua 1',
        ]);

        $voterId = $voterModel->insert([
            'nisn'       => '1234567890',
            'name'       => 'Siswa A',
            'class'      => 'XII IPA 1',
            'birth_date' => '2006-05-10',
            'has_voted'  => true,
        ]);

        $tokenModel->insert([
            'token'    => 'TKN-ABC123',
            'voter_id' => $voterId,
            'status'   => 'used',
        ]);

        $ballotModel->insert([
            'id'           => 'uuid-ballot-sample-1234',
            'candidate_id' => $candId,
        ]);

        // Mark election as PUBLISHED and downloaded
        $electionModel->update($election['id'], [
            'status'               => ElectionStateService::STATUS_PUBLISHED,
            'report_downloaded_at' => date('Y-m-d H:i:s'),
        ]);

        // Execute cleanup
        $resetElection = $superAdminService->cleanup('HAPUS DATA', 1, '127.0.0.1');

        // Verify status is reset to READY
        $this->assertSame(ElectionStateService::STATUS_READY, $resetElection['status']);
        $this->assertNull($resetElection['school_name']);

        // Verify operational tables are wiped clean
        $this->assertSame(0, $candidateModel->countAllResults());
        $this->assertSame(0, $voterModel->countAllResults());
        $this->assertSame(0, $ballotModel->countAllResults());
        $this->assertSame(0, $tokenModel->countAllResults());
    }

    public function testCheckDptByNameAndVerifyWithVoterId(): void
    {
        $electionModel       = new ElectionModel();
        $voterModel          = new VoterModel();
        $verificationService = new VoterVerificationService();

        $election = $electionModel->getActiveSession();
        $electionModel->update($election['id'], [
            'status' => ElectionStateService::STATUS_ACTIVE,
        ]);

        $voterAId = (int) $voterModel->insert([
            'nisn'       => '0091234501',
            'name'       => 'Ahmad Fauzi',
            'class'      => 'XI IPA 2',
            'birth_date' => '2009-03-14',
            'has_voted'  => false,
        ]);

        $voterBId = (int) $voterModel->insert([
            'nisn'       => '0091234502',
            'name'       => 'Ahmad Hidayat',
            'class'      => 'X IPS 1',
            'birth_date' => '2009-07-22',
            'has_voted'  => false,
        ]);

        // 1. Search by partial name (case-insensitive) without exposing sensitive fields
        $search = $verificationService->checkDpt('ahmad');
        $this->assertSame('ACTIVE', $search['election']['status']);
        $this->assertSame(2, $search['total']);
        $this->assertArrayNotHasKey('nisn', $search['voters'][0]);
        $this->assertArrayNotHasKey('birth_date', $search['voters'][0]);

        // 2. Verify with matching voter_id, NISN, and DD/MM/YYYY
        $verified = $verificationService->verifyAndGenerateToken('0091234501', '14/03/2009', $voterAId);
        $this->assertStringStartsWith('TKN-', $verified['token']);
        $this->assertSame('Ahmad Fauzi', $verified['voter']['name']);

        // 3. Mismatch between selected voter_id and NISN/DOB must be rejected
        $this->expectException(RuntimeException::class);
        $verificationService->verifyAndGenerateToken('0091234501', '14/03/2009', $voterBId);
    }

    public function testVoterVerificationAllowedInSetupBeforeActiveAndRejectedWhenClosed(): void
    {
        $electionModel       = new ElectionModel();
        $voterModel          = new VoterModel();
        $verificationService = new VoterVerificationService();

        $election = $electionModel->getActiveSession();
        $electionModel->update($election['id'], [
            'status' => ElectionStateService::STATUS_SETUP,
        ]);

        $voterId = (int) $voterModel->insert([
            'nisn'       => '0091234599',
            'name'       => 'Siti Aminah',
            'class'      => 'XII IPA 1',
            'birth_date' => '2008-05-20',
            'has_voted'  => false,
        ]);

        // 1. Verification during SETUP must succeed and issue an unused token
        $verified = $verificationService->verifyAndGenerateToken('0091234599', '20/05/2008', $voterId);
        $this->assertStringStartsWith('TKN-', $verified['token']);
        $this->assertSame('unused', $verified['status']);

        // 2. Verification after voting ended (CLOSED) must be rejected
        $electionModel->update($election['id'], [
            'status' => ElectionStateService::STATUS_CLOSED,
        ]);
        $this->expectException(RuntimeException::class);
        $verificationService->verifyAndGenerateToken('0091234599', '20/05/2008', $voterId);
    }

    public function testSuperAdminRejectRegistrationAndExtendedProgress(): void
    {
        $electionModel     = new ElectionModel();
        $superAdminService = new SuperAdminService();

        $election = $electionModel->getActiveSession();
        $electionModel->update($election['id'], [
            'status'        => ElectionStateService::STATUS_PENDING,
            'school_name'   => 'SMA Uji Tolak',
            'npsn'          => '20309999',
            'contact_name'  => 'Budi',
            'contact_phone' => '08123456789',
            'contact_email' => 'budi@example.com',
        ]);

        $rejected = $superAdminService->rejectRegistration((int) $election['id'], 'Data NPSN tidak sesuai', null, '127.0.0.1');
        $this->assertSame(ElectionStateService::STATUS_READY, $rejected['status']);
        $this->assertNull($rejected['school_name']);
        $this->assertNull($rejected['npsn']);

        $progress = $superAdminService->getProgress();
        $this->assertArrayHasKey('total_voters', $progress);
        $this->assertArrayHasKey('total_candidates', $progress);
        $this->assertArrayHasKey('total_votes_cast', $progress);
        $this->assertArrayHasKey('turnout_percentage', $progress);
        $this->assertArrayHasKey('recent_logs', $progress);
        $this->assertNotEmpty($progress['recent_logs']);
    }
}
