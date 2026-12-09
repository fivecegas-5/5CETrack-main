<?php

namespace Tests\Feature;

use App\Enums\UserRole;
use App\Models\Branch;
use App\Models\FuelCreditAgreement;
use App\Models\FuelCreditCustomer;
use App\Models\FuelCreditInstallment;
use App\Models\FuelCreditPayment;
use App\Models\FuelCreditPaymentAllocation;
use App\Models\FuelDelivery;
use App\Models\FuelNozzle;
use App\Models\FuelPrice;
use App\Models\FuelProduct;
use App\Models\FuelPump;
use App\Models\FuelSale;
use App\Models\FuelTank;
use App\Models\InventoryMovement;
use App\Models\NozzleReading;
use App\Models\SalesImportBatch;
use App\Models\SalesImportRow;
use App\Models\Shift;
use App\Models\StockAdjustment;
use App\Models\TankCalibrationPoint;
use App\Models\TankReading;
use App\Models\User;
use App\Services\InventoryLedger;
use Database\Seeders\FuelProductSeeder;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Storage;
use Illuminate\Session\TokenMismatchException;
use Tests\TestCase;

class FuelOperationsTest extends TestCase
{
    use RefreshDatabase;

    public function test_guest_must_sign_in_before_opening_operations_and_can_log_out(): void
    {
        $this->get('/')->assertRedirect(route('login'));
        $this->get(route('login'))
            ->assertOk()
            ->assertSee('data-page="login"', false)
            ->assertSee('data-authenticated="false"', false);
        $this->assertFileExists(public_path('images/fiveCEgasStation.jpg'));

        [$branch] = $this->branches();
        $user = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => $branch->id,
            'password' => 'correct-password',
        ]);
        $this->post('/login', [
            'email' => $user->email,
            'password' => 'correct-password',
        ])->assertRedirect(route('dashboard'));

        $this->assertAuthenticatedAs($user);
        $this->post('/logout')->assertRedirect(route('login'));
        $this->assertGuest();
    }

    public function test_expired_logout_session_redirects_to_sign_in_without_changing_csrf_protection(): void
    {
        $response = app(ExceptionHandler::class)->render(
            Request::create('/logout', 'POST'),
            new TokenMismatchException(),
        );

        $this->assertSame(302, $response->getStatusCode());
        $this->assertSame(route('login'), $response->headers->get('Location'));

        $unrelatedResponse = app(ExceptionHandler::class)->render(
            Request::create('/users', 'POST'),
            new TokenMismatchException(),
        );
        $this->assertSame(419, $unrelatedResponse->getStatusCode());
    }

    public function test_owner_can_request_and_complete_a_password_reset(): void
    {
        Notification::fake();
        [$branch] = $this->branches();
        $owner = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => $branch->id,
            'password' => 'old-owner-password',
        ]);

        $this->post(route('password.email'), ['email' => $owner->email])
            ->assertRedirect()
            ->assertSessionHas('status');

        $token = null;
        Notification::assertSentTo($owner, ResetPassword::class, function (ResetPassword $notification) use (&$token): bool {
            $token = $notification->token;

            return true;
        });
        $this->assertNotNull($token);

        $this->get(route('password.reset', ['token' => $token, 'email' => $owner->email]))
            ->assertOk()
            ->assertSee('data-page="reset-password"', false)
            ->assertSee('data-reset-token="'.$token.'"', false);

        $this->post(route('password.update'), [
            'token' => $token,
            'email' => $owner->email,
            'password' => 'new-secure-password',
            'password_confirmation' => 'new-secure-password',
        ])->assertRedirect(route('login'))
            ->assertSessionHas('status');

        $this->assertTrue(Hash::check('new-secure-password', $owner->fresh()->password));
        $this->post('/login', [
            'email' => $owner->email,
            'password' => 'new-secure-password',
        ])->assertRedirect(route('dashboard'));
    }

    public function test_staff_can_request_a_password_reset_for_their_own_email_address(): void
    {
        Notification::fake();
        [$branch] = $this->branches();
        $staff = User::factory()->create([
            'role' => UserRole::Staff,
            'branch_id' => $branch->id,
            'email' => 'staff-reset@example.test',
        ]);

        $this->post(route('password.email'), ['email' => $staff->email])
            ->assertRedirect()
            ->assertSessionHas('status');

        $token = null;
        Notification::assertSentTo($staff, ResetPassword::class, function (ResetPassword $notification) use (&$token): bool {
            $token = $notification->token;

            return true;
        });
        $this->assertNotNull($token);

        $this->post(route('password.update'), [
            'token' => $token,
            'email' => $staff->email,
            'password' => 'new-staff-password',
            'password_confirmation' => 'new-staff-password',
        ])->assertRedirect(route('login'))
            ->assertSessionHas('status');

        $this->assertTrue(Hash::check('new-staff-password', $staff->fresh()->password));
    }

    public function test_owner_can_recover_a_forgotten_email_and_reset_password_from_the_local_console(): void
    {
        [$branch] = $this->branches();
        $owner = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => $branch->id,
            'password' => 'old-owner-password',
        ]);

        $this->artisan('app:recover-owner')
            ->expectsChoice('Select the owner account to recover', $owner->email, [$owner->email])
            ->expectsQuestion('New password (at least 10 characters)', 'new-console-password')
            ->expectsQuestion('Confirm new password', 'new-console-password')
            ->expectsOutputToContain("Owner password reset for {$owner->email}")
            ->assertExitCode(0);

        $this->assertTrue(Hash::check('new-console-password', $owner->fresh()->password));
    }

    public function test_branch_owner_can_create_staff_only_for_their_own_branch(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $manager = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => $manaoag->id,
        ]);

        $this->actingAs($manager)->post('/users', [
            'name' => 'Manaoag Attendant',
            'email' => 'attendant@example.test',
            'role' => 'staff',
            'branch_id' => $manaoag->id,
            'password' => 'strong-password',
        ])->assertRedirect(route('users.index'));

        $created = User::where('email', 'attendant@example.test')->firstOrFail();
        $this->assertSame($manaoag->id, $created->branch_id);
        $this->assertSame(UserRole::Staff, $created->role);
        $this->assertTrue(Hash::check('strong-password', $created->password));

        $this->actingAs($manager)->post('/users', [
            'name' => 'Extra Manager',
            'email' => 'manager@example.test',
            'role' => 'manager',
            'branch_id' => $manaoag->id,
            'password' => 'strong-password',
            'password_confirmation' => 'strong-password',
        ])->assertSessionHasErrors('role');

        $this->actingAs($manager)->post('/users', [
            'name' => 'Cross-branch Staff',
            'email' => 'cross-branch@example.test',
            'role' => 'staff',
            'branch_id' => $sanFabian->id,
            'password' => 'strong-password',
            'password_confirmation' => 'strong-password',
        ])->assertNotFound();
    }

    public function test_global_owner_can_create_staff_for_both_branches_and_select_the_active_branch(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => null]);

        foreach ([
            ['email' => 'manaoag-staff@example.test', 'branch' => $manaoag],
            ['email' => 'sanfabian-staff@example.test', 'branch' => $sanFabian],
        ] as $account) {
            $this->actingAs($owner)->post(route('users.store'), [
                'name' => 'Branch Attendant',
                'email' => $account['email'],
                'role' => UserRole::Staff->value,
                'branch_id' => $account['branch']->id,
                'password' => 'strong-password',
                'password_confirmation' => 'strong-password',
            ])->assertRedirect(route('users.index'));

            $this->assertSame($account['branch']->id, User::where('email', $account['email'])->value('branch_id'));
        }

        $this->actingAs($owner)->get(route('sales.index'))
            ->assertOk();
        $this->assertSame($manaoag->id, session('active_branch_id'));
        $this->actingAs($owner)->post(route('branch-context.update'), ['branch_id' => $sanFabian->id])
            ->assertRedirect();
        $this->assertSame($sanFabian->id, session('active_branch_id'));
        $this->actingAs($owner)->get(route('sales.index'))->assertOk();
    }

    public function test_legacy_manager_account_is_denied_access_after_role_retirement(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create([
            'role' => UserRole::Manager,
            'branch_id' => $branch->id,
            'is_active' => true,
        ]);

        $this->actingAs($manager)->get(route('dashboard'))
            ->assertRedirect(route('login'));
        $this->assertGuest();
    }

    public function test_staff_login_redirects_to_fuel_sale_entry(): void
    {
        [$branch] = $this->branches();
        $staff = User::factory()->create([
            'role' => UserRole::Staff,
            'branch_id' => $branch->id,
        ]);

        $this->post('/login', [
            'email' => $staff->email,
            'password' => 'password',
        ])->assertRedirect(route('sales.index'));

        $this->assertAuthenticatedAs($staff);
        $this->get(route('sales.index'))->assertOk()
            ->assertSee('data-page="sales"', false)
            ->assertSee('data-role="staff"', false);
        $this->get(route('dashboard'))->assertRedirect(route('sales.index'));
        $this->get(route('users.index'))->assertForbidden();
        $this->get('/sales/import')->assertMethodNotAllowed();
    }

    public function test_staff_records_liters_against_selected_fuel_and_stock_updates_for_owner(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        [$tank, $nozzle, $product] = $this->stationEquipment($manaoag);
        [, $otherBranchNozzle] = $this->stationEquipment($sanFabian);
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => null]);
        $staff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $manaoag->id]);
        $product = FuelProduct::create(['name' => 'Unleaded 91']);
        $tank->update(['fuel_product_id' => $product->id]);
        app(InventoryLedger::class)->record(
            $tank,
            'opening_balance',
            100,
            $owner,
            $tank,
            now()->subHour(),
        );
        FuelPrice::create([
            'branch_id' => $manaoag->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 61.25,
            'effective_from' => now()->subDay(),
            'set_by' => $owner->id,
        ]);

        $this->actingAs($staff)->get(route('sales.index'))->assertOk()
            ->assertSee('data-page="sales"', false);

        $this->actingAs($staff)->postJson(route('sales.store'), [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => 12,
            'receipt_number' => 'STAFF-001',
            'sold_at' => now()->toIso8601String(),
        ])->assertCreated()
            ->assertJsonPath('sale.liters', 12)
            ->assertJsonPath('sale.total_amount', 735)
            ->assertJsonPath('sale.receipt_number', 'STAFF-001');

        $this->actingAs($staff)->postJson(route('sales.store'), [
            'fuel_nozzle_id' => $otherBranchNozzle->id,
            'liters' => 1,
            'sold_at' => now()->toIso8601String(),
        ])->assertNotFound();

        $this->assertSame(88.0, (float) $tank->movements()->sum('signed_quantity_liters'));
        $this->assertDatabaseHas('fuel_sales', [
            'branch_id' => $manaoag->id,
            'fuel_nozzle_id' => $nozzle->id,
            'fuel_product_id' => $product->id,
            'recorded_by' => $staff->id,
            'total_amount' => 735,
        ]);

        $this->actingAs($owner)->getJson(route('api.dashboard'))->assertOk()
            ->assertJsonPath('recent_transactions.0.branch', 'Manaoag')
            ->assertJsonPath('recent_transactions.0.liters', 12);
    }

    public function test_sales_use_the_price_at_sale_time_and_reduce_only_their_branch_stock(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($manaoag);
        [, $remoteNozzle] = $this->stationEquipment($sanFabian);
        $tank->inventoryMovements()->create([
            'branch_id' => $manaoag->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);
        $price = FuelPrice::create([
            'branch_id' => $manaoag->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 59.75,
            'effective_from' => now()->subHour(),
            'set_by' => $manager->id,
        ]);

        $this->actingAs($manager)->post('/sales', [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => '12.5',
            'receipt_number' => 'MAN-0001',
            'payment_method' => 'cash',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect(route('sales.index'));

        $sale = FuelSale::where('receipt_number', 'MAN-0001')->firstOrFail();
        $this->assertSame('59.75', $sale->price_per_liter);
        $this->assertSame('746.88', $sale->total_amount);
        $this->assertSame($price->id, $sale->fuel_price_id);
        $this->assertDatabaseHas('inventory_movements', [
            'branch_id' => $manaoag->id,
            'fuel_tank_id' => $tank->id,
            'signed_quantity_liters' => '-12.500',
            'source_id' => $sale->id,
        ]);
        $this->actingAs($manager)->post('/sales', [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => '1',
            'receipt_number' => 'MAN-0001',
            'payment_method' => 'cash',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertSessionHasErrors('receipt_number');
        $this->assertSame(1, FuelSale::where('receipt_number', 'MAN-0001')->count());

        $this->actingAs($manager)->get(route('sales.index', ['branch_id' => $sanFabian->id]))
            ->assertNotFound();

        $this->actingAs($manager)->post('/sales', [
            'fuel_nozzle_id' => $remoteNozzle->id,
            'liters' => '1',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertNotFound();
    }

    public function test_managers_can_record_each_standard_fuel_type_only_in_their_branch(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $manaoagManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        $sanFabianManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $sanFabian->id]);
        $manaoagStaff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $manaoag->id]);
        $sanFabianStaff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $sanFabian->id]);
        app(FuelProductSeeder::class)->run();
        $products = FuelProduct::whereIn('name', ['Unleaded', 'Premium', 'Diesel'])->orderBy('name')->get();
        $nozzlesByBranch = [];

        foreach ([[$manaoag, $manaoagManager], [$sanFabian, $sanFabianManager]] as [$branch, $manager]) {
            foreach ($products as $index => $product) {
                $tank = FuelTank::create([
                    'branch_id' => $branch->id,
                    'fuel_product_id' => $product->id,
                    'code' => 'T-'.($index + 1),
                    'capacity_liters' => 10000,
                ]);
                $pump = FuelPump::create(['branch_id' => $branch->id, 'code' => 'P-'.($index + 1)]);
                $nozzle = FuelNozzle::create([
                    'branch_id' => $branch->id,
                    'fuel_pump_id' => $pump->id,
                    'fuel_tank_id' => $tank->id,
                    'code' => 'N-'.($index + 1),
                ]);
                $nozzlesByBranch[$branch->id][] = $nozzle;
                $tank->inventoryMovements()->create([
                    'branch_id' => $branch->id,
                    'fuel_tank_id' => $tank->id,
                    'movement_type' => 'opening_balance',
                    'signed_quantity_liters' => 5000,
                    'recorded_by' => $manager->id,
                    'occurred_at' => now()->subHour(),
                ]);
                FuelPrice::create([
                    'branch_id' => $branch->id,
                    'fuel_product_id' => $product->id,
                    'price_per_liter' => 60 + $index,
                    'effective_from' => now()->subHour(),
                    'set_by' => $manager->id,
                ]);
            }
        }

        foreach ([[$manaoag, $manaoagManager], [$sanFabian, $sanFabianManager]] as [$branch, $manager]) {
            foreach ($nozzlesByBranch[$branch->id] as $index => $nozzle) {
                $this->actingAs($manager)->post(route('sales.store', ['branch_id' => $branch->id]), [
                    'fuel_nozzle_id' => $nozzle->id,
                    'liters' => '10',
                    'receipt_number' => $branch->code.'-'.$index,
                    'payment_method' => 'cash',
                    'sold_at' => now()->format('Y-m-d H:i:s'),
                ])->assertRedirect(route('sales.index'));
            }

            $this->actingAs($manager)->get(route('sales.index', ['branch_id' => $branch->id]))
                ->assertOk()
                ->assertSee('data-page="sales"', false);
        }

        $this->assertSame(6, FuelSale::count());
        $this->assertSame(6, InventoryMovement::where('movement_type', 'sale')->count());
        $this->assertSame(3, FuelSale::visibleTo($manaoagStaff)->count());
        $this->assertSame(3, FuelSale::visibleTo($sanFabianStaff)->count());

        $this->actingAs($manaoagManager)->post(route('sales.store', ['branch_id' => $sanFabian->id]), [
            'fuel_nozzle_id' => $nozzlesByBranch[$sanFabian->id][0]->id,
            'liters' => '10',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertNotFound();

        $this->actingAs($manaoagManager)->get(route('sales.index', ['branch_id' => $sanFabian->id]))
            ->assertNotFound();
    }

    public function test_delivery_changes_stock_only_after_manager_approval(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $staff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $branch->id]);
        [$tank] = $this->stationEquipment($branch);

        $this->actingAs($manager)->from('/inventory')->post('/deliveries', [
            'fuel_tank_id' => $tank->id,
            'supplier_name' => 'Fuel Supplier',
            'delivery_reference' => 'DEL-004',
            'delivered_liters' => '800',
            'cost_per_liter' => '52.40',
            'received_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect('/inventory');

        $delivery = FuelDelivery::where('delivery_reference', 'DEL-004')->firstOrFail();
        $this->assertSame('pending', $delivery->status);
        $this->assertSame('0', (string) InventoryMovement::where('source_type', FuelDelivery::class)->sum('signed_quantity_liters'));

        $this->actingAs($staff)->post(route('deliveries.approve', $delivery))->assertForbidden();
        $this->actingAs($manager)->from('/inventory?inventory_dialog=deliveries')->post(route('deliveries.approve', $delivery))
            ->assertRedirect('/inventory?inventory_dialog=deliveries');

        $this->assertSame('approved', $delivery->fresh()->status);
        $this->assertDatabaseHas('inventory_movements', [
            'source_type' => FuelDelivery::class,
            'source_id' => $delivery->id,
            'signed_quantity_liters' => '800.000',
        ]);

        $this->actingAs($manager)->post(route('deliveries.approve', $delivery))->assertStatus(409);
        $this->assertSame(1, InventoryMovement::where('source_type', FuelDelivery::class)->where('source_id', $delivery->id)->count());
    }

    public function test_manager_can_reverse_an_approved_delivery_and_see_the_reason_in_records(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank] = $this->stationEquipment($branch);
        $tank->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);

        $this->actingAs($manager)->post(route('deliveries.store'), [
            'fuel_tank_id' => $tank->id,
            'delivered_liters' => 25,
            'cost_per_liter' => 50,
            'received_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect();
        $delivery = FuelDelivery::firstOrFail();

        $this->post(route('deliveries.void', $delivery), [
            'void_reason' => 'Cannot reverse before approval.',
        ])->assertSessionHasErrors('void_reason');
        $this->assertSame('pending', $delivery->fresh()->status);

        $this->post(route('deliveries.approve', $delivery))->assertRedirect();
        $reason = 'Duplicate delivery entry; checked against the supplier receipt.';
        $this->post(route('deliveries.void', $delivery), [
            'void_reason' => $reason,
        ])->assertRedirect();

        $this->assertSame('voided', $delivery->fresh()->status);
        $this->assertSame($reason, $delivery->fresh()->review_notes);
        $this->getJson(route('api.workspace', ['per_page' => 10]))
            ->assertOk()
            ->assertJsonPath('deliveries.0.status', 'voided')
            ->assertJsonPath('deliveries.0.review_notes', $reason);
    }

    public function test_stock_adjustment_is_branch_scoped_and_owner_approval_is_audited(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        $reviewer = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        $otherManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $sanFabian->id]);
        [$tank] = $this->stationEquipment($manaoag);
        $tank->inventoryMovements()->create([
            'branch_id' => $manaoag->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);
        $this->stationEquipment($sanFabian);

        $this->actingAs($manager)->from('/inventory')->post('/adjustments', [
            'fuel_tank_id' => $tank->id,
            'quantity_change_liters' => '-5.250',
            'reason' => 'Closing tank dip shows a five liter shortage.',
        ])->assertRedirect('/inventory');

        $adjustment = StockAdjustment::firstOrFail();
        $this->assertSame('pending', $adjustment->status);
        $this->actingAs($otherManager)->post(route('adjustments.approve', $adjustment))->assertNotFound();
        $this->actingAs($manager)->from('/inventory?inventory_dialog=adjustments')->post(route('adjustments.approve', $adjustment))
            ->assertRedirect('/inventory?inventory_dialog=adjustments');
        $this->assertSame('-5.250', $adjustment->fresh()->quantity_change_liters);
        $this->assertDatabaseHas('inventory_movements', [
            'source_type' => StockAdjustment::class,
            'source_id' => $adjustment->id,
            'signed_quantity_liters' => '-5.250',
        ]);
    }

    public function test_station_workflow_pages_render_for_branch_owner_and_manager_role_is_rejected(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);

        $this->actingAs($manager)->get('/setup')->assertOk()->assertSee('data-page="setup"', false);
        $this->actingAs($manager)->get('/setup/tanks')->assertOk()->assertSee('data-page="setup-tanks"', false);
        $this->actingAs($manager)->get('/setup/products')->assertOk()->assertSee('data-page="setup-products"', false);
        $this->actingAs($manager)->get('/users')->assertOk()->assertSee('data-page="users"', false);
        $this->actingAs($manager)->get('/sales')->assertOk()->assertSee('data-page="sales"', false);
        $this->actingAs($manager)->get('/deliveries')->assertOk()->assertSee('data-page="deliveries"', false);
        $this->actingAs($manager)->get('/adjustments')->assertOk()->assertSee('data-page="adjustments"', false);
        $this->actingAs($manager)->get('/inventory')->assertOk()->assertSee('data-page="inventory"', false);
        $this->actingAs($manager)->get('/transactions')->assertOk()->assertSee('data-page="transactions"', false);
        $this->actingAs($manager)->get('/reports')->assertOk()
            ->assertSee('data-page="reports"', false)
            ->assertSee('data-reports-months-url="'.route('api.reports.sales.months').'"', false)
            ->assertSee('data-reports-sales-csv-url="'.route('api.reports.sales.csv').'"', false)
            ->assertSee('data-reports-sales-xlsx-url="'.route('api.reports.sales.xlsx').'"', false);
        $this->actingAs($manager)->get('/')->assertOk()
            ->assertSee('data-page="dashboard"', false);
    }

    public function test_fuel_prices_navigation_is_read_only_and_branch_scoped(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $staff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $manaoag->id]);
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $sanFabian->id]);
        $product = FuelProduct::create(['name' => 'Regular']);

        foreach ([[$manaoag, 59.75], [$sanFabian, 61.25]] as [$branch, $price]) {
            FuelPrice::create([
                'branch_id' => $branch->id,
                'fuel_product_id' => $product->id,
                'price_per_liter' => $price,
                'effective_from' => now()->subHour(),
                'set_by' => $owner->id,
            ]);
        }

        $this->actingAs($manager)->get(route('prices.index'))
            ->assertOk()
            ->assertSee('data-page="prices"', false)
            ->assertSee('data-branch-name="Manaoag"', false)
            ->assertDontSee('data-branch-name="San Fabian"', false);

        $this->actingAs($owner)->get(route('prices.index'))
            ->assertOk()
            ->assertSee('data-page="prices"', false)
            ->assertSee('data-branch-name="San Fabian"', false);
        $this->actingAs($owner)->get(route('prices.index', ['branch_id' => $manaoag->id]))
            ->assertNotFound();

        $this->actingAs($staff)->get(route('dashboard'))
            ->assertRedirect(route('sales.index'));
        $this->actingAs($staff)->get(route('prices.index'))->assertForbidden();
        $this->actingAs($manager)->get(route('dashboard'))
            ->assertOk()
            ->assertSee('data-page="dashboard"', false);
    }

    public function test_workspace_lists_previous_and_scheduled_prices_for_the_active_branch(): void
    {
        [$branch, $otherBranch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $otherManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $otherBranch->id]);
        $pricesByFuel = [];
        $priceValues = [
            'Diesel' => ['previous' => 60, 'current' => 65, 'scheduled' => 70, 'previous_days_ago' => 3, 'current_created_hours_ago' => 3, 'scheduled_days_ahead' => 3, 'scheduled_created_hours_ago' => 4],
            'Premium' => ['previous' => 70, 'current' => 65, 'scheduled' => 60, 'previous_days_ago' => 4, 'current_created_hours_ago' => 1, 'scheduled_days_ahead' => 1, 'scheduled_created_hours_ago' => 5],
            'Unleaded' => ['previous' => 55, 'current' => 60, 'scheduled' => 57, 'previous_days_ago' => 5, 'current_created_hours_ago' => 2, 'scheduled_days_ahead' => 2, 'scheduled_created_hours_ago' => 6],
        ];
        foreach ($priceValues as $fuel => $values) {
            $product = FuelProduct::create(['name' => $fuel]);
            $pricesByFuel[$fuel] = [
                'previous' => FuelPrice::create([
                    'branch_id' => $branch->id,
                    'fuel_product_id' => $product->id,
                    'price_per_liter' => $values['previous'],
                    'effective_from' => now()->subDays($values['previous_days_ago']),
                    'set_by' => $manager->id,
                ]),
                'current' => FuelPrice::create([
                    'branch_id' => $branch->id,
                    'fuel_product_id' => $product->id,
                    'price_per_liter' => $values['current'],
                    'effective_from' => now()->subDay(),
                    'set_by' => $manager->id,
                ]),
                'scheduled' => FuelPrice::create([
                    'branch_id' => $branch->id,
                    'fuel_product_id' => $product->id,
                    'price_per_liter' => $values['scheduled'],
                    'effective_from' => now()->addDays($values['scheduled_days_ahead']),
                    'set_by' => $manager->id,
                ]),
            ];
            $currentCreatedAt = now()->subHours($values['current_created_hours_ago']);
            $pricesByFuel[$fuel]['current']
                ->forceFill(['created_at' => $currentCreatedAt, 'updated_at' => $currentCreatedAt])
                ->saveQuietly();
            $scheduledCreatedAt = now()->subHours($values['scheduled_created_hours_ago']);
            $pricesByFuel[$fuel]['scheduled']
                ->forceFill(['created_at' => $scheduledCreatedAt, 'updated_at' => $scheduledCreatedAt])
                ->saveQuietly();
        }

        $otherBranchPrice = FuelPrice::create([
            'branch_id' => $otherBranch->id,
            'fuel_product_id' => $pricesByFuel['Diesel']['current']->fuel_product_id,
            'price_per_liter' => 55,
            'effective_from' => now()->subDays(3),
            'set_by' => $otherManager->id,
        ]);

        $workspace = $this->actingAs($manager)->getJson(route('api.workspace'))
            ->assertOk()
            ->json();

        $this->assertCount(3, $workspace['prices']);
        $this->assertCount(6, $workspace['price_history']);
        $this->assertSame([
            $pricesByFuel['Premium']['previous']->id,
            $pricesByFuel['Unleaded']['previous']->id,
            $pricesByFuel['Diesel']['previous']->id,
            $pricesByFuel['Diesel']['scheduled']->id,
            $pricesByFuel['Premium']['scheduled']->id,
            $pricesByFuel['Unleaded']['scheduled']->id,
        ], collect($workspace['price_history'])->pluck('id')->all());
        foreach ($pricesByFuel as $fuel => $records) {
            $currentPrice = collect($workspace['prices'])->firstWhere('fuel', $fuel);
            $this->assertNotNull($currentPrice);
            $this->assertEquals($records['current']->price_per_liter, $currentPrice['price_per_liter']);
            $this->assertEquals(
                (float) $records['current']->price_per_liter - (float) $records['previous']->price_per_liter,
                $currentPrice['price_change'],
            );

            $history = collect($workspace['price_history'])->where('fuel', $fuel);
            $this->assertCount(2, $history);
            $scheduledPrice = $history->firstWhere('id', $records['scheduled']->id);
            $this->assertSame(
                $records['scheduled']->id,
                $scheduledPrice['id'],
            );
            $this->assertEquals(
                (float) $records['scheduled']->price_per_liter - (float) $records['current']->price_per_liter,
                $scheduledPrice['price_change'],
            );
            $this->assertNull($history->firstWhere('id', $records['previous']->id)['price_change']);
            $this->assertSame(
                $manager->name,
                $history->firstWhere('id', $records['previous']->id)['setter'],
            );
            $this->assertSame($branch->id, $history->first()['branch_id']);
        }
        $this->assertNotContains(
            $otherBranchPrice->id,
            collect($workspace['price_history'])->pluck('id')->all(),
        );
    }

    public function test_dashboard_shows_only_the_owner_assigned_branch(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $sanFabian->id]);
        [$manaoagTank, $manaoagNozzle, $product] = $this->stationEquipment($manaoag);
        [$sanFabianTank] = $this->stationEquipment($sanFabian);

        foreach ([[$manaoag, $manaoagTank, 10000], [$sanFabian, $sanFabianTank, 7000]] as [$branch, $tank, $liters]) {
            $tank->inventoryMovements()->create([
                'branch_id' => $branch->id,
                'fuel_tank_id' => $tank->id,
                'movement_type' => 'opening_balance',
                'signed_quantity_liters' => $liters,
                'recorded_by' => $manager->id,
                'occurred_at' => now()->subHour(),
            ]);
        }

        $sale = FuelSale::create([
            'branch_id' => $manaoag->id,
            'fuel_nozzle_id' => $manaoagNozzle->id,
            'fuel_product_id' => $product->id,
            'receipt_number' => 'DASH-001',
            'liters' => 1100,
            'price_per_liter' => 80,
            'total_amount' => 66000,
            'payment_method' => 'cash',
            'sold_at' => now(),
            'recorded_by' => $manager->id,
            'status' => 'completed',
        ]);
        $sale->inventoryMovements()->create([
            'branch_id' => $manaoag->id,
            'fuel_tank_id' => $manaoagTank->id,
            'movement_type' => 'sale',
            'signed_quantity_liters' => -1100,
            'recorded_by' => $manager->id,
            'occurred_at' => now(),
        ]);

        $this->actingAs($manager)->get(route('dashboard'))
            ->assertOk()
            ->assertSee('data-page="dashboard"', false)
            ->assertSee('data-branch-name="Manaoag"', false);

        $this->actingAs($manager)->getJson(route('api.dashboard'))
            ->assertOk()
            ->assertJsonPath('user.branch', 'Manaoag')
            ->assertJsonPath('inventory.0.stock_liters', 8900)
            ->assertJsonPath('recent_transactions.0.type', 'Stock-Out')
            ->assertJsonPath('recent_transactions.0.amount', 66000)
            ->assertDontSee('San Fabian');

        $this->actingAs($owner)->get(route('dashboard'))
            ->assertOk()
            ->assertSee('data-page="dashboard"', false)
            ->assertSee('data-branch-name="San Fabian"', false);

        $this->actingAs($owner)->getJson(route('api.dashboard'))
            ->assertOk()
            ->assertJsonPath('user.branch', 'San Fabian')
            ->assertDontSee('Manaoag');
    }

    public function test_dashboard_summary_reports_month_to_date_sales_and_pending_reviews(): void
    {
        $this->travelTo(now()->copy()->setDate(2026, 11, 18)->setTime(12, 0));
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);
        $monthStart = now()->startOfMonth();
        $previousMonth = $monthStart->copy()->subSecond();

        $createSale = function (string $receipt, int $liters, int $amount, $soldAt, string $status = 'completed') use ($branch, $manager, $nozzle, $product): void {
            FuelSale::create([
                'branch_id' => $branch->id,
                'fuel_nozzle_id' => $nozzle->id,
                'fuel_product_id' => $product->id,
                'receipt_number' => $receipt,
                'liters' => $liters,
                'price_per_liter' => 60,
                'total_amount' => $amount,
                'sold_at' => $soldAt,
                'recorded_by' => $manager->id,
                'status' => $status,
            ]);
        };
        $createSale('MONTH-001', 10, 600, $monthStart->copy()->addDay());
        $createSale('MONTH-002', 5, 300, now()->subDay());
        $createSale('PREVIOUS-001', 100, 6000, $previousMonth);
        $createSale('VOIDED-001', 20, 1200, now()->subDay(), 'voided');

        $createDelivery = function (string $reference, string $status) use ($branch, $manager, $tank): FuelDelivery {
            return FuelDelivery::create([
                'branch_id' => $branch->id,
                'fuel_tank_id' => $tank->id,
                'supplier_name' => 'Monthly supplier',
                'delivery_reference' => $reference,
                'delivered_liters' => 10,
                'cost_per_liter' => 50,
                'total_cost' => 500,
                'received_at' => now(),
                'recorded_by' => $manager->id,
                'status' => $status,
            ]);
        };
        $createDelivery('MONTH-PENDING', 'pending');
        $oldDelivery = $createDelivery('OLD-PENDING', 'pending');
        $oldDelivery->forceFill(['created_at' => $previousMonth, 'updated_at' => $previousMonth])->saveQuietly();

        $createAdjustment = function (string $reason, string $status) use ($branch, $manager, $tank): StockAdjustment {
            return StockAdjustment::create([
                'branch_id' => $branch->id,
                'fuel_tank_id' => $tank->id,
                'quantity_change_liters' => 1,
                'reason' => $reason,
                'status' => $status,
                'requested_by' => $manager->id,
            ]);
        };
        $createAdjustment('This month pending adjustment', 'pending');
        $oldAdjustment = $createAdjustment('Old pending adjustment', 'pending');
        $oldAdjustment->forceFill(['created_at' => $previousMonth, 'updated_at' => $previousMonth])->saveQuietly();

        $this->actingAs($manager)->getJson(route('api.workspace'))
            ->assertOk()
            ->assertJsonPath('summary.month_sales', 900)
            ->assertJsonPath('summary.month_liters', 15)
            ->assertJsonPath('summary.month_transaction_count', 2)
            ->assertJsonPath('summary.pending_deliveries', 1)
            ->assertJsonPath('summary.pending_adjustments', 1);
    }

    public function test_sales_are_newest_first_when_sale_timestamps_match(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [, $nozzle, $product] = $this->stationEquipment($branch);
        $soldAt = now()->startOfMinute();

        foreach (['SALE-001', 'SALE-002'] as $receipt) {
            FuelSale::create([
                'branch_id' => $branch->id,
                'fuel_nozzle_id' => $nozzle->id,
                'fuel_product_id' => $product->id,
                'receipt_number' => $receipt,
                'liters' => 1,
                'price_per_liter' => 60,
                'total_amount' => 60,
                'sold_at' => $soldAt,
                'recorded_by' => $manager->id,
            ]);
        }

        $this->actingAs($manager)->getJson(route('api.workspace'))
            ->assertOk()
            ->assertJsonPath('sales.0.receipt', 'SALE-002')
            ->assertJsonPath('sales.1.receipt', 'SALE-001');
    }

    public function test_workspace_paginates_sales_deliveries_and_adjustment_history_across_all_records(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);

        for ($index = 1; $index <= 3; $index++) {
            $date = now()->subDays($index);
            FuelSale::create([
                'branch_id' => $branch->id,
                'fuel_nozzle_id' => $nozzle->id,
                'fuel_product_id' => $product->id,
                'receipt_number' => "PAGE-SALE-{$index}",
                'liters' => 1,
                'price_per_liter' => 60,
                'total_amount' => 60,
                'sold_at' => $date,
                'recorded_by' => $manager->id,
            ]);
            FuelDelivery::create([
                'branch_id' => $branch->id,
                'fuel_tank_id' => $tank->id,
                'delivered_liters' => 10,
                'cost_per_liter' => 50,
                'total_cost' => 500,
                'received_at' => $date,
                'recorded_by' => $manager->id,
            ]);
            $adjustment = StockAdjustment::create([
                'branch_id' => $branch->id,
                'fuel_tank_id' => $tank->id,
                'quantity_change_liters' => 1,
                'reason' => "PAGE-ADJUSTMENT-{$index}",
                'requested_by' => $manager->id,
            ]);
            $adjustment->forceFill(['created_at' => $date, 'updated_at' => $date])->saveQuietly();
        }

        $this->actingAs($manager)->getJson(route('api.workspace', [
            'per_page' => 1,
            'sales_page' => 2,
            'deliveries_page' => 2,
            'adjustments_page' => 2,
        ]))->assertOk()
            ->assertJsonPath('sales.0.receipt', 'PAGE-SALE-2')
            ->assertJsonPath('deliveries.0.supplier', null)
            ->assertJsonPath('adjustments.0.reason', 'PAGE-ADJUSTMENT-2')
            ->assertJsonPath('pagination.sales.total', 3)
            ->assertJsonPath('pagination.sales.current_page', 2)
            ->assertJsonPath('pagination.deliveries.total', 3)
            ->assertJsonPath('pagination.deliveries.current_page', 2)
            ->assertJsonPath('pagination.adjustments.total', 3)
            ->assertJsonPath('pagination.adjustments.current_page', 2);
    }

    public function test_workspace_shows_pending_stock_reviews_before_completed_history(): void
    {
        [$branch] = $this->branches();
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank] = $this->stationEquipment($branch);
        $older = now()->subDays(10);
        $newer = now()->subDay();

        $pendingDelivery = FuelDelivery::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'delivered_liters' => 10,
            'cost_per_liter' => 50,
            'total_cost' => 500,
            'received_at' => $older,
            'recorded_by' => $owner->id,
        ]);
        FuelDelivery::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'delivered_liters' => 10,
            'cost_per_liter' => 50,
            'total_cost' => 500,
            'received_at' => $newer,
            'recorded_by' => $owner->id,
            'status' => 'approved',
        ]);
        $pendingAdjustment = StockAdjustment::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'quantity_change_liters' => 1,
            'reason' => 'Pending count review',
            'requested_by' => $owner->id,
        ]);
        $completedAdjustment = StockAdjustment::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'quantity_change_liters' => 1,
            'reason' => 'Completed count review',
            'requested_by' => $owner->id,
            'status' => 'approved',
        ]);
        $pendingAdjustment->forceFill(['created_at' => $older, 'updated_at' => $older])->saveQuietly();
        $completedAdjustment->forceFill(['created_at' => $newer, 'updated_at' => $newer])->saveQuietly();

        $this->actingAs($owner)->getJson(route('api.workspace', ['per_page' => 1]))
            ->assertOk()
            ->assertJsonPath('deliveries.0.id', $pendingDelivery->id)
            ->assertJsonPath('adjustments.0.id', $pendingAdjustment->id);
    }

    public function test_workspace_returns_pending_approvals_scoped_to_the_selected_tank(): void
    {
        [$branch] = $this->branches();
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank] = $this->stationEquipment($branch);
        $otherTank = FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $tank->fuel_product_id,
            'code' => 'T-OTHER',
            'capacity_liters' => 5000,
        ]);
        $pendingDelivery = FuelDelivery::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'delivered_liters' => 10,
            'cost_per_liter' => 50,
            'total_cost' => 500,
            'received_at' => now(),
            'recorded_by' => $owner->id,
        ]);
        FuelDelivery::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $otherTank->id,
            'delivered_liters' => 20,
            'cost_per_liter' => 50,
            'total_cost' => 1000,
            'received_at' => now(),
            'recorded_by' => $owner->id,
        ]);
        $pendingAdjustment = StockAdjustment::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'quantity_change_liters' => -2,
            'reason' => 'Tank count',
            'requested_by' => $owner->id,
        ]);
        StockAdjustment::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $otherTank->id,
            'quantity_change_liters' => 3,
            'reason' => 'Other tank count',
            'requested_by' => $owner->id,
        ]);

        $this->actingAs($owner)->getJson(route('api.workspace', [
            'per_page' => 10,
            'review_tank_id' => $tank->id,
        ]))->assertOk()
            ->assertJsonCount(1, 'deliveries')
            ->assertJsonCount(1, 'adjustments')
            ->assertJsonPath('deliveries.0.id', $pendingDelivery->id)
            ->assertJsonPath('adjustments.0.id', $pendingAdjustment->id)
            ->assertJsonPath('pagination.deliveries.total', 1)
            ->assertJsonPath('pagination.adjustments.total', 1)
            ->assertJsonPath('inventory.0.pending_delivery_count', 1)
            ->assertJsonPath('inventory.0.pending_adjustment_count', 1);
    }

    public function test_owner_can_open_read_only_inventory_history_screen(): void
    {
        [$branch] = $this->branches();
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $staff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $branch->id]);

        $this->actingAs($owner)->get(route('inventory.history.index'))
            ->assertOk()
            ->assertSee('data-page="inventory-history"', false);
        $this->actingAs($staff)->get(route('inventory.history.index'))->assertForbidden();
    }

    public function test_manager_can_register_a_tank_with_a_traceable_opening_balance(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $product = FuelProduct::create(['name' => 'Premium']);

        $this->actingAs($manager)->post('/setup/tanks', [
            'fuel_product_id' => $product->id,
            'code' => 'TANK-NEW',
            'capacity_liters' => '12000',
            'opening_stock_liters' => '4200.500',
        ])->assertRedirect();

        $tank = FuelTank::where('code', 'TANK-NEW')->firstOrFail();
        $this->assertDatabaseHas('inventory_movements', [
            'source_type' => FuelTank::class,
            'source_id' => $tank->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => '4200.500',
        ]);
    }

    public function test_owner_can_delete_unused_pumps_and_tanks_without_removing_audit_history(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => $branch->id,
            'password' => 'admin-password',
        ]);
        $product = FuelProduct::create(['name' => 'Regular']);
        $tank = FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'code' => 'UNUSED-TANK',
            'capacity_liters' => 10000,
        ]);
        $pump = FuelPump::create(['branch_id' => $branch->id, 'code' => 'UNUSED-PUMP']);
        $nozzle = FuelNozzle::create([
            'branch_id' => $branch->id,
            'fuel_pump_id' => $pump->id,
            'fuel_tank_id' => $tank->id,
            'code' => 'UNUSED-NOZZLE',
        ]);
        $tank->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 0,
            'recorded_by' => $manager->id,
            'occurred_at' => now(),
        ]);

        $this->actingAs($manager)->delete(route('setup.pumps.destroy', $pump))->assertRedirect();
        $this->assertDatabaseMissing('fuel_pumps', ['id' => $pump->id]);
        $this->assertDatabaseMissing('fuel_nozzles', ['id' => $nozzle->id]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'fuel-pump.deleted',
            'subject_id' => $pump->id,
        ]);

        $this->delete(route('setup.tanks.destroy', $tank), ['current_password' => 'admin-password'])->assertRedirect();
        $this->assertDatabaseMissing('fuel_tanks', ['id' => $tank->id]);
        $this->assertDatabaseMissing('inventory_movements', ['fuel_tank_id' => $tank->id]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'fuel-tank.deleted',
            'subject_id' => $tank->id,
        ]);

        $tankWithOpeningStock = FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'code' => 'OPENING-STOCK-TANK',
            'capacity_liters' => 10000,
        ]);
        $tankWithOpeningStock->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tankWithOpeningStock->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'recorded_by' => $manager->id,
            'occurred_at' => now(),
        ]);
        $this->delete(route('setup.tanks.destroy', $tankWithOpeningStock), ['current_password' => 'admin-password'])->assertRedirect();
        $this->assertDatabaseMissing('fuel_tanks', ['id' => $tankWithOpeningStock->id]);
        $this->assertDatabaseMissing('inventory_movements', ['fuel_tank_id' => $tankWithOpeningStock->id]);

        $tankWithHistory = FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'code' => 'HISTORICAL-TANK',
            'capacity_liters' => 10000,
        ]);
        $tankWithHistory->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tankWithHistory->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'recorded_by' => $manager->id,
            'occurred_at' => now(),
        ]);
        $tankWithHistory->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tankWithHistory->id,
            'movement_type' => 'sale',
            'signed_quantity_liters' => -100,
            'recorded_by' => $manager->id,
            'occurred_at' => now(),
        ]);
        $this->delete(route('setup.tanks.destroy', $tankWithHistory), ['current_password' => 'admin-password'])
            ->assertRedirect();
        $this->assertDatabaseMissing('fuel_tanks', ['id' => $tankWithHistory->id]);
        $this->assertDatabaseMissing('inventory_movements', ['fuel_tank_id' => $tankWithHistory->id]);
    }

    public function test_tank_deletion_cascades_through_operational_records_and_keeps_audits_and_open_shifts(): void
    {
        Storage::fake('local');
        [$branch, $otherBranch] = $this->branches();
        $owner = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => $branch->id,
            'password' => 'admin-password',
        ]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);
        [$otherTank] = $this->stationEquipment($otherBranch);
        $price = FuelPrice::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 60,
            'effective_from' => now()->subHour(),
            'set_by' => $owner->id,
        ]);
        $otherTank->inventoryMovements()->create([
            'branch_id' => $otherBranch->id,
            'fuel_tank_id' => $otherTank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 50,
            'recorded_by' => $owner->id,
            'occurred_at' => now(),
        ]);

        $shift = Shift::create([
            'branch_id' => $branch->id,
            'opened_by' => $owner->id,
            'opened_at' => now()->subHour(),
            'status' => 'open',
        ]);
        TankReading::create([
            'shift_id' => $shift->id,
            'fuel_tank_id' => $tank->id,
            'reading_type' => 'opening',
            'measured_liters' => 100,
            'recorded_by' => $owner->id,
            'recorded_at' => now()->subHour(),
        ]);
        NozzleReading::create([
            'shift_id' => $shift->id,
            'fuel_nozzle_id' => $nozzle->id,
            'reading_type' => 'opening',
            'meter_reading' => 500,
            'recorded_by' => $owner->id,
            'recorded_at' => now()->subHour(),
        ]);
        $closedShift = Shift::create([
            'branch_id' => $branch->id,
            'opened_by' => $owner->id,
            'closed_by' => $owner->id,
            'opened_at' => now()->subDays(2),
            'closed_at' => now()->subDay(),
            'status' => 'closed',
            'closing_summary' => [
                'nozzles' => [$nozzle->id => ['variance_liters' => 0]],
                'tanks' => [$tank->id => ['variance_liters' => 0]],
            ],
        ]);
        TankReading::create([
            'shift_id' => $closedShift->id,
            'fuel_tank_id' => $tank->id,
            'reading_type' => 'closing',
            'measured_liters' => 100,
            'recorded_by' => $owner->id,
            'recorded_at' => now()->subDay(),
        ]);
        NozzleReading::create([
            'shift_id' => $closedShift->id,
            'fuel_nozzle_id' => $nozzle->id,
            'reading_type' => 'closing',
            'meter_reading' => 510,
            'recorded_by' => $owner->id,
            'recorded_at' => now()->subDay(),
        ]);

        $batchPath = 'sales-imports/tank-delete.csv';
        Storage::disk('local')->put($batchPath, 'receipt,liters');
        $batch = SalesImportBatch::create([
            'branch_id' => $branch->id,
            'imported_by' => $owner->id,
            'original_filename' => 'tank-delete.csv',
            'file_path' => $batchPath,
            'content_sha256' => hash('sha256', 'tank-delete-batch'),
            'status' => 'imported',
            'row_count' => 1,
            'valid_row_count' => 1,
            'invalid_row_count' => 0,
            'imported_at' => now(),
        ]);
        $sale = FuelSale::create([
            'branch_id' => $branch->id,
            'fuel_nozzle_id' => $nozzle->id,
            'fuel_product_id' => $product->id,
            'shift_id' => $shift->id,
            'fuel_price_id' => $price->id,
            'sales_import_batch_id' => $batch->id,
            'receipt_number' => 'DELETE-TANK-SALE',
            'liters' => 10,
            'price_per_liter' => 60,
            'total_amount' => 600,
            'sold_at' => now(),
            'recorded_by' => $owner->id,
        ]);
        $sale->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'sale',
            'signed_quantity_liters' => -10,
            'recorded_by' => $owner->id,
            'occurred_at' => now(),
        ]);
        $importRow = SalesImportRow::create([
            'sales_import_batch_id' => $batch->id,
            'row_number' => 1,
            'source_transaction_id' => 'DELETE-TANK-SALE',
            'sold_at' => now(),
            'nozzle_code' => $nozzle->code,
            'liters' => 10,
            'fuel_sale_id' => $sale->id,
        ]);

        $deliveryPath = 'fuel-deliveries/tank-delete.pdf';
        Storage::disk('local')->put($deliveryPath, 'delivery');
        $delivery = FuelDelivery::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'delivered_liters' => 20,
            'cost_per_liter' => 50,
            'total_cost' => 1000,
            'received_at' => now(),
            'recorded_by' => $owner->id,
            'status' => 'approved',
            'invoice_path' => $deliveryPath,
        ]);
        $delivery->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'delivery',
            'signed_quantity_liters' => 20,
            'recorded_by' => $owner->id,
            'occurred_at' => now(),
        ]);
        $adjustment = StockAdjustment::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'quantity_change_liters' => -1,
            'reason' => 'test adjustment',
            'status' => 'approved',
            'requested_by' => $owner->id,
        ]);
        $adjustment->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'adjustment',
            'signed_quantity_liters' => -1,
            'recorded_by' => $owner->id,
            'occurred_at' => now(),
        ]);
        TankCalibrationPoint::create([
            'fuel_tank_id' => $tank->id,
            'dip_cm' => 1,
            'volume_liters' => 10,
        ]);

        $customer = FuelCreditCustomer::create([
            'branch_id' => $branch->id,
            'name' => 'Retained customer',
            'created_by' => $owner->id,
        ]);
        $agreementPath = 'fuel-credit-agreements/tank-delete.pdf';
        Storage::disk('local')->put($agreementPath, 'agreement');
        $agreement = FuelCreditAgreement::create([
            'branch_id' => $branch->id,
            'fuel_credit_customer_id' => $customer->id,
            'fuel_sale_id' => $sale->id,
            'fuel_nozzle_id' => $nozzle->id,
            'fuel_product_id' => $product->id,
            'liters' => 10,
            'price_per_liter' => 60,
            'principal_amount' => 600,
            'monthly_payment_amount' => 200,
            'first_due_date' => now()->toDateString(),
            'agreement_file_path' => $agreementPath,
            'recorded_by' => $owner->id,
        ]);
        $installment = FuelCreditInstallment::create([
            'fuel_credit_agreement_id' => $agreement->id,
            'installment_number' => 1,
            'due_date' => now()->toDateString(),
            'amount_due' => 200,
        ]);
        $payment = FuelCreditPayment::create([
            'fuel_credit_agreement_id' => $agreement->id,
            'recorded_by' => $owner->id,
            'amount' => 100,
            'paid_at' => now(),
        ]);
        $allocation = FuelCreditPaymentAllocation::create([
            'fuel_credit_payment_id' => $payment->id,
            'fuel_credit_installment_id' => $installment->id,
            'amount' => 100,
        ]);

        $this->actingAs($owner)->delete(route('setup.tanks.destroy', $tank), [
            'current_password' => 'incorrect-password',
        ])->assertSessionHasErrors('current_password');
        $this->assertDatabaseHas('fuel_tanks', ['id' => $tank->id]);
        $this->assertDatabaseHas('fuel_sales', ['id' => $sale->id]);
        $this->assertTrue(Storage::disk('local')->exists($deliveryPath));
        $this->assertTrue(Storage::disk('local')->exists($agreementPath));

        $this->delete(route('setup.tanks.destroy', $tank), [
            'current_password' => 'admin-password',
        ])->assertRedirect()->assertSessionHas('success');

        foreach ([
            ['fuel_tanks', ['id' => $tank->id]],
            ['fuel_nozzles', ['id' => $nozzle->id]],
            ['fuel_sales', ['id' => $sale->id]],
            ['fuel_deliveries', ['id' => $delivery->id]],
            ['stock_adjustments', ['id' => $adjustment->id]],
            ['tank_readings', ['shift_id' => $shift->id, 'fuel_tank_id' => $tank->id]],
            ['nozzle_readings', ['shift_id' => $shift->id, 'fuel_nozzle_id' => $nozzle->id]],
            ['tank_calibration_points', ['fuel_tank_id' => $tank->id]],
            ['inventory_movements', ['fuel_tank_id' => $tank->id]],
            ['fuel_credit_agreements', ['id' => $agreement->id]],
            ['fuel_credit_installments', ['id' => $installment->id]],
            ['fuel_credit_payments', ['id' => $payment->id]],
            ['fuel_credit_payment_allocations', ['id' => $allocation->id]],
            ['sales_import_rows', ['id' => $importRow->id]],
            ['sales_import_batches', ['id' => $batch->id]],
        ] as [$table, $criteria]) {
            $this->assertDatabaseMissing($table, $criteria);
        }

        $this->assertDatabaseHas('fuel_products', ['id' => $product->id]);
        $this->assertDatabaseHas('fuel_prices', ['id' => $price->id]);
        $this->assertDatabaseHas('fuel_credit_customers', ['id' => $customer->id]);
        $this->assertDatabaseHas('fuel_tanks', ['id' => $otherTank->id]);
        $this->assertDatabaseHas('inventory_movements', ['fuel_tank_id' => $otherTank->id]);
        $this->assertDatabaseHas('shifts', ['id' => $shift->id, 'status' => 'open']);
        $this->assertSame(
            ['nozzles' => [], 'tanks' => []],
            $closedShift->fresh()->closing_summary,
        );
        $this->assertFalse(Storage::disk('local')->exists($batchPath));
        $this->assertFalse(Storage::disk('local')->exists($deliveryPath));
        $this->assertFalse(Storage::disk('local')->exists($agreementPath));

        $audit = \App\Models\AuditLog::query()
            ->where('action', 'fuel-tank.deleted')
            ->where('subject_id', $tank->id)
            ->firstOrFail();
        $this->assertSame(1, $audit->after['deleted_related_records']['fuel_sales']);
        $this->assertSame(1, $audit->after['deleted_related_records']['fuel_credit_agreements']);

        $this->postJson(route('api.shifts.close', $shift), [
            'closing_tank_readings' => [],
            'closing_nozzle_readings' => [],
        ])->assertOk();
        $this->assertDatabaseHas('shifts', ['id' => $shift->id, 'status' => 'closed']);
    }

    public function test_manager_can_update_tank_capacity_and_reconcile_stock_without_rewriting_opening_balance(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        $otherManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $sanFabian->id]);
        $staff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $manaoag->id]);
        [$tank] = $this->stationEquipment($manaoag);
        $tank->update(['capacity_liters' => 12000]);
        $tank->inventoryMovements()->create([
            'branch_id' => $manaoag->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 4200.500,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subDay(),
        ]);

        $this->actingAs($manager)->put(route('setup.tanks.update', $tank), [
            'capacity_liters' => '13000',
            'current_stock_liters' => '4100.250',
            'reason' => 'Measured with the tank dip at shift close.',
        ])->assertRedirect();

        $this->assertSame('13000.000', $tank->fresh()->capacity_liters);
        $this->assertDatabaseHas('inventory_movements', [
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => '4200.500',
        ]);
        $this->assertDatabaseHas('inventory_movements', [
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'stock_reconciliation',
            'signed_quantity_liters' => '-100.250',
            'source_type' => FuelTank::class,
            'source_id' => $tank->id,
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'fuel-tank.updated',
            'subject_type' => FuelTank::class,
            'subject_id' => $tank->id,
        ]);
        $this->assertEquals(4100.25, (float) $tank->movements()->sum('signed_quantity_liters'));

        $this->actingAs($manager)->put(route('setup.tanks.update', $tank), [
            'capacity_liters' => '4000',
            'current_stock_liters' => '4100',
        ])->assertSessionHasErrors('current_stock_liters');

        $this->actingAs($otherManager)->put(route('setup.tanks.update', $tank), [
            'capacity_liters' => '14000',
            'current_stock_liters' => '4100',
        ])->assertNotFound();

        $this->actingAs($staff)->put(route('setup.tanks.update', $tank), [
            'capacity_liters' => '14000',
            'current_stock_liters' => '4100',
        ])->assertForbidden();
    }

    public function test_manager_price_edit_syncs_all_branches_and_preserves_history(): void
    {
        [$manaoag, $sanFabian] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $manaoag->id]);
        $otherManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $sanFabian->id]);
        $product = $this->stationEquipment($manaoag)[2];
        $this->stationEquipment($sanFabian);
        $price = FuelPrice::create([
            'branch_id' => $manaoag->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 89.74,
            'effective_from' => now()->subDay(),
            'set_by' => $manager->id,
        ]);

        $this->actingAs($manager)->put(route('setup.prices.update', $price), [
            'price_per_liter' => '90.25',
        ])->assertRedirect();

        $this->assertSame('89.74', $price->fresh()->price_per_liter);
        $this->assertDatabaseHas('fuel_prices', [
            'branch_id' => $manaoag->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => '90.25',
            'set_by' => $manager->id,
        ]);
        $this->assertDatabaseHas('fuel_prices', [
            'branch_id' => $sanFabian->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => '90.25',
            'set_by' => $manager->id,
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'fuel-price.updated',
            'subject_type' => FuelPrice::class,
        ]);
        $this->actingAs($otherManager)->get(route('setup.index'))
            ->assertOk()
            ->assertSee('pricePerLiter', false)
            ->assertSee('90.25', false);

        $this->actingAs($otherManager)->put(route('setup.prices.update', $price), [
            'price_per_liter' => '95.00',
        ])->assertNotFound();
    }

    public function test_adding_price_at_an_existing_effective_time_syncs_all_branches(): void
    {
        [$branch, $otherBranch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $otherManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $otherBranch->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);
        $effectiveFrom = now()->copy()->addMinute()->startOfSecond();

        FuelPrice::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => '60.00',
            'effective_from' => $effectiveFrom,
            'set_by' => $manager->id,
        ]);
        FuelPrice::create([
            'branch_id' => $otherBranch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => '80.00',
            'effective_from' => now()->subHour(),
            'set_by' => $otherManager->id,
        ]);

        $this->actingAs($manager)->post(route('setup.prices'), [
            'fuel_product_id' => $product->id,
            'price_per_liter' => '70.50',
            'effective_from' => $effectiveFrom->format('Y-m-d\TH:i:s'),
        ])->assertRedirect()
            ->assertSessionHas('success', 'Fuel price saved for all branches. The selected effective time was already in use, so this price starts at the next available second.');

        $newPrice = FuelPrice::query()
            ->where('branch_id', $branch->id)
            ->where('fuel_product_id', $product->id)
            ->where('price_per_liter', '70.50')
            ->firstOrFail();
        $this->assertTrue($newPrice->effective_from->equalTo($effectiveFrom->copy()->addSecond()));

        $this->travelTo($effectiveFrom->copy()->addSeconds(3));
        $this->actingAs($manager)->getJson(route('api.workspace'))->assertOk()
            ->assertJsonPath('prices.0.price_per_liter', 70.5);
        $this->actingAs($otherManager)->getJson(route('api.workspace'))->assertOk()
            ->assertJsonPath('prices.0.price_per_liter', 70.5);

        app(InventoryLedger::class)->record($tank, 'opening_balance', 100, $manager, $tank, now()->subMinute());
        $this->actingAs($manager)->post(route('sales.store'), [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => '10',
            'receipt_number' => 'PRICE-UPDATE-001',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect();

        $this->assertDatabaseHas('fuel_sales', [
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'fuel_price_id' => $newPrice->id,
            'price_per_liter' => '70.50',
            'total_amount' => '705.00',
        ]);
        $this->assertDatabaseHas('fuel_prices', [
            'branch_id' => $otherBranch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => '80.00',
        ]);
        $this->assertDatabaseHas('fuel_prices', [
            'branch_id' => $otherBranch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => '70.50',
            'effective_from' => $effectiveFrom->copy()->addSecond()->toDateTimeString(),
        ]);
    }

    public function test_current_minute_price_updates_take_effect_immediately_and_keep_fuel_order_stable(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        app(FuelProductSeeder::class)->run();
        $products = FuelProduct::query()->whereIn('name', ['Unleaded', 'Premium', 'Diesel'])->get()->keyBy('name');

        foreach (['Unleaded', 'Premium', 'Diesel'] as $name) {
            FuelPrice::create([
                'branch_id' => $branch->id,
                'fuel_product_id' => $products[$name]->id,
                'price_per_liter' => '60.00',
                'effective_from' => now()->subHour(),
                'set_by' => $manager->id,
            ]);
        }

        $this->travelTo(now()->startOfMinute()->addSeconds(30));
        $effectiveFrom = now()->format('Y-m-d\TH:i');
        $newPrices = [
            'Unleaded' => '84.57',
            'Premium' => '74.23',
            'Diesel' => '79.16',
        ];
        foreach ($newPrices as $name => $newPrice) {
            $this->actingAs($manager)->post(route('setup.prices'), [
                'fuel_product_id' => $products[$name]->id,
                'price_per_liter' => $newPrice,
                'effective_from' => $effectiveFrom,
            ])->assertRedirect();
        }

        $workspace = $this->actingAs($manager)->getJson(route('api.workspace'))
            ->assertOk()
            ->json();
        $this->assertCount(3, $workspace['prices']);
        $this->assertCount(3, $workspace['price_history']);
        foreach ($newPrices as $name => $newPrice) {
            $currentPrice = collect($workspace['prices'])->firstWhere('fuel', $name);
            $previousPrice = collect($workspace['price_history'])->firstWhere('fuel', $name);

            $this->assertNotNull($currentPrice);
            $this->assertNotNull($previousPrice);
            $this->assertEquals((float) $newPrice, $currentPrice['price_per_liter']);
            $this->assertEquals(60, $previousPrice['price_per_liter']);
        }
    }

    public function test_sale_cannot_exceed_available_stock(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);
        $tank->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 5,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);
        FuelPrice::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 60,
            'effective_from' => now()->subHour(),
            'set_by' => $manager->id,
        ]);

        $this->actingAs($manager)->post(route('sales.store'), [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => '6',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertSessionHasErrors('liters');

        $this->assertSame(0, FuelSale::count());
        $this->assertSame(5.0, (float) $tank->movements()->sum('signed_quantity_liters'));
    }

    public function test_shift_readings_capture_nozzle_and_tank_variances_and_weighted_average_profit(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);
        $tank->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'unit_cost_per_liter' => 50,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);
        $delivery = FuelDelivery::create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'supplier_name' => 'Verified supplier',
            'delivery_reference' => 'COST-001',
            'delivered_liters' => 100,
            'cost_per_liter' => 70,
            'total_cost' => 7000,
            'received_at' => now()->subMinutes(30),
            'recorded_by' => $manager->id,
            'status' => 'approved',
            'reviewed_by' => $manager->id,
            'reviewed_at' => now()->subMinutes(30),
        ]);
        app(InventoryLedger::class)->record(
            $tank,
            'delivery',
            100,
            $manager,
            $delivery,
            $delivery->received_at,
            70,
        );
        FuelPrice::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 80,
            'effective_from' => now()->subHour(),
            'set_by' => $manager->id,
        ]);

        $this->actingAs($manager)->postJson(route('api.shifts.open'), [
            'opening_tank_readings' => [[
                'fuel_tank_id' => $tank->id,
                'measured_liters' => 200,
                'dip_cm' => 10,
            ]],
            'opening_nozzle_readings' => [[
                'fuel_nozzle_id' => $nozzle->id,
                'meter_reading' => 500,
            ]],
        ])->assertCreated();

        $shift = Shift::firstOrFail();
        $sanFabian = Branch::where('code', 'san-fabian')->firstOrFail();
        $remoteManager = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => $sanFabian->id,
        ]);
        $this->actingAs($remoteManager)->postJson(route('api.shifts.close', $shift), [])
            ->assertNotFound();

        $this->actingAs($manager)->postJson(route('api.shifts.open'), [
            'opening_tank_readings' => [[
                'fuel_tank_id' => $tank->id,
                'measured_liters' => 200,
            ]],
            'opening_nozzle_readings' => [[
                'fuel_nozzle_id' => $nozzle->id,
                'meter_reading' => 500,
            ]],
        ])->assertStatus(409);

        $this->actingAs($manager)->post(route('sales.store'), [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => '10',
            'receipt_number' => 'SHIFT-001',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect();
        $this->assertSame($shift->id, FuelSale::where('receipt_number', 'SHIFT-001')->firstOrFail()->shift_id);

        $this->actingAs($manager)->postJson(route('api.shifts.close', $shift), [
            'closing_tank_readings' => [[
                'fuel_tank_id' => $tank->id,
                'measured_liters' => 189,
                'dip_cm' => 9,
            ]],
            'closing_nozzle_readings' => [[
                'fuel_nozzle_id' => $nozzle->id,
                'meter_reading' => 510.5,
            ]],
        ])->assertOk()
            ->assertJsonPath('data.closing_summary.tanks.'.$tank->id.'.variance_liters', -1)
            ->assertJsonPath('data.closing_summary.nozzles.'.$nozzle->id.'.variance_liters', 0.5);

        $this->actingAs($manager)->getJson(route('api.reports.summary', [
            'from' => now()->toDateString(),
            'to' => now()->toDateString(),
        ]))->assertOk()
            ->assertJsonPath('sales.cost_coverage_percent', 100)
            ->assertJsonPath('sales.cost_of_goods_sold', 600)
            ->assertJsonPath('sales.estimated_gross_profit', 200)
            ->assertJsonPath('sales.profit_is_partial', false)
            ->assertJsonPath('sales_by_day.0.branch_id', $branch->id)
            ->assertJsonPath('sales_by_day.0.date', now()->toDateString())
            ->assertJsonPath('sales_by_day.0.revenue', 800)
            ->assertJsonPath('sales_by_day.0.liters', 10)
            ->assertJsonPath('sales_by_fuel.0.fuel_product_id', $product->id)
            ->assertJsonPath('sales_by_fuel.0.transaction_count', 1)
            ->assertJsonPath('sales_by_day_and_fuel.0.fuel_product_id', $product->id)
            ->assertJsonPath('sales_by_day_and_fuel.0.date', now()->toDateString())
            ->assertJsonPath('sales_by_day_and_fuel.0.liters', 10)
            ->assertJsonPath('sales_by_day_and_fuel.0.revenue', 800)
            ->assertJsonPath('sales_by_day_and_fuel.0.transaction_count', 1)
            ->assertJsonPath('closed_shifts.0.closing_summary.nozzles.'.$nozzle->id.'.variance_liters', 0.5);
        $this->actingAs($manager)->getJson(route('api.reports.summary', [
            'branch_id' => $sanFabian->id,
        ]))->assertNotFound();

        $previousMonth = now()->subMonthNoOverflow();
        FuelSale::create([
            'branch_id' => $branch->id,
            'fuel_nozzle_id' => $nozzle->id,
            'fuel_product_id' => $product->id,
            'receipt_number' => 'PREVIOUS-MONTH-001',
            'liters' => 2,
            'price_per_liter' => 80,
            'total_amount' => 160,
            'sold_at' => $previousMonth,
            'recorded_by' => $manager->id,
        ]);
        $this->actingAs($manager)->getJson(route('api.reports.sales.months', ['branch_id' => $branch->id]))
            ->assertOk()
            ->assertJsonPath('data.0.value', now()->format('Y-m'))
            ->assertJsonPath('data.1.value', $previousMonth->format('Y-m'));

        $otherProduct = FuelProduct::create(['name' => 'Export-only fuel']);
        FuelSale::create([
            'branch_id' => $branch->id,
            'fuel_nozzle_id' => $nozzle->id,
            'fuel_product_id' => $otherProduct->id,
            'receipt_number' => 'EXPORT-OTHER-FUEL',
            'liters' => 5,
            'price_per_liter' => 80,
            'total_amount' => 400,
            'sold_at' => now(),
            'recorded_by' => $manager->id,
        ]);

        foreach ([
            ['MONTH-FIRST-001', now()->startOfMonth()],
            ['MONTH-LAST-001', now()->endOfMonth()],
        ] as [$receiptNumber, $soldAt]) {
            FuelSale::create([
                'branch_id' => $branch->id,
                'fuel_nozzle_id' => $nozzle->id,
                'fuel_product_id' => $product->id,
                'receipt_number' => $receiptNumber,
                'liters' => 1,
                'price_per_liter' => 80,
                'total_amount' => 80,
                'sold_at' => $soldAt,
                'recorded_by' => $manager->id,
            ]);
        }

        $monthFrom = now()->startOfMonth()->toDateString();
        $monthTo = now()->endOfMonth()->toDateString();
        $csvResponse = $this->actingAs($manager)->get(route('api.reports.sales.csv', [
            'from' => $monthFrom,
            'to' => $monthTo,
            'fuel_product_id' => $product->id,
        ]))->assertOk()
            ->assertHeader('content-type', 'text/csv; charset=UTF-8')
            ->assertStreamed();
        $csv = $csvResponse->streamedContent();
        $this->assertStringContainsString('SHIFT-001', $csv);
        $this->assertStringContainsString('MONTH-FIRST-001', $csv);
        $this->assertStringContainsString('MONTH-LAST-001', $csv);
        $this->assertStringNotContainsString('PREVIOUS-MONTH-001', $csv);
        $this->assertStringNotContainsString('EXPORT-OTHER-FUEL', $csv);

        $xlsxResponse = $this->actingAs($manager)->get(route('api.reports.sales.xlsx', [
            'from' => $monthFrom,
            'to' => $monthTo,
            'fuel_product_id' => $product->id,
        ]))->assertOk()
            ->assertHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
            ->assertStreamed();
        $xlsxPath = tempnam(sys_get_temp_dir(), 'fivece-report-test-');
        $this->assertNotFalse($xlsxPath);
        file_put_contents($xlsxPath, $xlsxResponse->streamedContent());
        $xlsx = new \ZipArchive;
        $this->assertTrue($xlsx->open($xlsxPath));
        $worksheet = $xlsx->getFromName('xl/worksheets/sheet1.xml');
        $styles = $xlsx->getFromName('xl/styles.xml');
        $xlsx->close();
        unlink($xlsxPath);
        $this->assertNotFalse($worksheet);
        $this->assertNotFalse($styles);
        $this->assertStringContainsString('width="20"', $worksheet);
        $this->assertStringContainsString('SHIFT-001', $worksheet);
        $this->assertStringContainsString('MONTH-FIRST-001', $worksheet);
        $this->assertStringContainsString('MONTH-LAST-001', $worksheet);
        $this->assertStringNotContainsString('PREVIOUS-MONTH-001', $worksheet);
        $this->assertStringContainsString('autoFilter ref="A1:J', $worksheet);
        $this->assertStringContainsString('ySplit="1"', $worksheet);
        $this->assertStringContainsString('horizontal="center"', $styles);
        $this->assertStringContainsString('vertical="center"', $styles);
    }

    public function test_inactive_accounts_cannot_sign_in_and_managers_can_deactivate_only_branch_staff(): void
    {
        [$branch, $otherBranch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $staff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $branch->id]);
        $remoteStaff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $otherBranch->id]);

        $this->actingAs($manager)->patch(route('users.status', $staff), ['is_active' => false])
            ->assertRedirect(route('users.index'));
        $this->assertFalse($staff->fresh()->is_active);
        $this->post('/logout')->assertRedirect(route('login'));
        $this->from(route('login'))->post('/login', ['email' => $staff->email, 'password' => 'password'])
            ->assertRedirect(route('login'))
            ->assertSessionHasErrors(['email' => 'This account has been deactivated. Contact the station owner.']);
        $this->get(route('login'))
            ->assertOk()
            ->assertSee('data-error="This account has been deactivated. Contact the station owner."', false);

        $this->actingAs($manager)->patch(route('users.status', $remoteStaff), ['is_active' => false])
            ->assertNotFound();
        $this->assertTrue($remoteStaff->fresh()->is_active);
    }

    public function test_delivery_approval_cannot_put_stock_over_capacity(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank] = $this->stationEquipment($branch);
        $tank->update(['capacity_liters' => 100]);

        $this->actingAs($manager)->post(route('deliveries.store'), [
            'fuel_tank_id' => $tank->id,
            'delivered_liters' => 101,
            'cost_per_liter' => 50,
            'received_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect();
        $delivery = FuelDelivery::firstOrFail();

        $this->actingAs($manager)->post(route('deliveries.approve', $delivery))
            ->assertSessionHasErrors('delivered_liters');

        $this->assertSame('pending', $delivery->fresh()->status);
        $this->assertSame(0, InventoryMovement::where('source_type', FuelDelivery::class)->count());
    }

    public function test_owner_can_disable_unreferenced_legacy_fuel_name_without_deleting_it(): void
    {
        $branch = Branch::create(['code' => 'manaoag', 'name' => 'Manaoag']);
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $legacy = FuelProduct::create(['name' => 'Unleaded']);
        $tankProduct = FuelProduct::create(['name' => 'Legacy tank fuel']);
        FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $tankProduct->id,
            'code' => 'T-1',
            'capacity_liters' => 5000,
        ]);

        $this->actingAs($owner)->patch(route('setup.products.status', $legacy), ['is_active' => false])
            ->assertRedirect();
        $this->assertFalse($legacy->fresh()->is_active);
        $this->assertDatabaseHas('fuel_products', ['id' => $legacy->id, 'name' => 'Unleaded']);

        $this->actingAs($owner)->patch(route('setup.products.status', $tankProduct), ['is_active' => false])
            ->assertSessionHasErrors('product');
        $this->assertTrue($tankProduct->fresh()->is_active);
    }

    public function test_global_owner_can_delete_products_across_branches_after_password_confirmation(): void
    {
        [$branch, $otherBranch] = $this->branches();
        $owner = User::factory()->create([
            'role' => UserRole::Owner,
            'branch_id' => null,
            'password' => 'admin-password',
        ]);
        $product = FuelProduct::create(['name' => 'Global delete fuel']);
        $otherProduct = FuelProduct::create(['name' => 'Unrelated fuel']);
        $tankIds = [];
        $priceIds = [];

        foreach ([$branch, $otherBranch] as $index => $stationBranch) {
            $tank = FuelTank::create([
                'branch_id' => $stationBranch->id,
                'fuel_product_id' => $product->id,
                'code' => "GLOBAL-DELETE-{$index}",
                'capacity_liters' => 5000,
            ]);
            $pump = FuelPump::create([
                'branch_id' => $stationBranch->id,
                'code' => "GLOBAL-PUMP-{$index}",
            ]);
            FuelNozzle::create([
                'branch_id' => $stationBranch->id,
                'fuel_pump_id' => $pump->id,
                'fuel_tank_id' => $tank->id,
                'code' => "GLOBAL-NOZZLE-{$index}",
            ]);
            $tankIds[] = $tank->id;
            $price = FuelPrice::create([
                'branch_id' => $stationBranch->id,
                'fuel_product_id' => $product->id,
                'price_per_liter' => 60,
                'effective_from' => now()->subHours($index + 1),
                'set_by' => $owner->id,
            ]);
            $priceIds[] = $price->id;
        }
        $unrelatedTank = FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $otherProduct->id,
            'code' => 'UNRELATED-KEEP',
            'capacity_liters' => 5000,
        ]);

        $this->actingAs($owner)->delete(route('setup.products.destroy', $product), [
            'current_password' => 'incorrect-password',
        ])->assertSessionHasErrors('current_password');
        $this->assertDatabaseHas('fuel_products', ['id' => $product->id]);
        $this->assertDatabaseHas('fuel_tanks', ['id' => $tankIds[0]]);
        $this->assertDatabaseHas('fuel_prices', ['id' => $priceIds[0]]);

        $this->delete(route('setup.products.destroy', $product), [
            'current_password' => 'admin-password',
        ])->assertRedirect(route('setup.products.index'))->assertSessionHas('success');

        $this->assertDatabaseMissing('fuel_products', ['id' => $product->id]);
        foreach ($tankIds as $tankId) {
            $this->assertDatabaseMissing('fuel_tanks', ['id' => $tankId]);
        }
        foreach ($priceIds as $priceId) {
            $this->assertDatabaseMissing('fuel_prices', ['id' => $priceId]);
        }
        $this->assertDatabaseHas('fuel_products', ['id' => $otherProduct->id]);
        $this->assertDatabaseHas('fuel_tanks', ['id' => $unrelatedTank->id]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'fuel-product.deleted',
            'subject_type' => FuelProduct::class,
            'subject_id' => $product->id,
        ]);
    }

    public function test_manager_can_reject_delivery_and_adjustment_without_moving_stock(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $reviewer = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank] = $this->stationEquipment($branch);

        $this->actingAs($manager)->post(route('deliveries.store'), [
            'fuel_tank_id' => $tank->id,
            'delivered_liters' => 100,
            'cost_per_liter' => 50,
            'received_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect();
        $delivery = FuelDelivery::firstOrFail();
        $this->actingAs($reviewer)->post(route('deliveries.reject', $delivery), [
            'review_notes' => 'Delivery reference could not be verified.',
        ])->assertRedirect();
        $this->assertSame('rejected', $delivery->fresh()->status);
        $this->assertSame(0, InventoryMovement::where('source_type', FuelDelivery::class)->count());

        $tank->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);
        $this->actingAs($manager)->post(route('adjustments.store'), [
            'fuel_tank_id' => $tank->id,
            'quantity_change_liters' => -5,
            'reason' => 'Physical variance report.',
        ])->assertRedirect();
        $adjustment = StockAdjustment::firstOrFail();
        $this->actingAs($reviewer)->post(route('adjustments.reject', $adjustment), [
            'review_notes' => 'Recount required before adjustment.',
        ])->assertRedirect();
        $this->assertSame('rejected', $adjustment->fresh()->status);
        $this->assertSame(100.0, (float) $tank->movements()->sum('signed_quantity_liters'));
    }

    public function test_manager_can_void_a_recorded_sale_with_audited_stock_reversal(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $recorder = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);
        $tank->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'unit_cost_per_liter' => 50,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);
        FuelPrice::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 60,
            'effective_from' => now()->subHour(),
            'set_by' => $manager->id,
        ]);
        $this->actingAs($recorder)->post(route('sales.store'), [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => 10,
            'receipt_number' => 'VOID-001',
            'sold_at' => now()->format('Y-m-d H:i:s'),
        ])->assertRedirect();
        $sale = FuelSale::where('receipt_number', 'VOID-001')->firstOrFail();

        $reason = 'Duplicate recording; verified against receipt.';
        $this->actingAs($manager)->post(route('sales.void', $sale))
            ->assertSessionHasErrors('reason');
        $this->post(route('sales.void', $sale), [
            'reason' => $reason,
        ])->assertRedirect();
        $this->assertSame('voided', $sale->fresh()->status);
        $this->assertSame($reason, $sale->fresh()->void_reason);
        $this->getJson(route('api.workspace', ['per_page' => 10]))
            ->assertOk()
            ->assertJsonPath('sales.0.void_reason', $reason);
        $this->assertSame(100.0, (float) $tank->movements()->sum('signed_quantity_liters'));
        $this->assertDatabaseHas('inventory_movements', [
            'source_type' => FuelSale::class,
            'source_id' => $sale->id,
            'movement_type' => 'sale_void',
            'signed_quantity_liters' => '10.000',
            'unit_cost_per_liter' => '50.00',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'fuel-sale.voided',
            'subject_type' => FuelSale::class,
            'subject_id' => $sale->id,
        ]);
        $this->actingAs($manager)->post(route('sales.void', $sale), [
            'reason' => 'Attempt duplicate void.',
        ])->assertStatus(409);
        $this->assertSame(0, FuelSale::where('status', 'completed')->count());
        $this->actingAs($manager)->getJson(route('api.reports.summary', [
            'from' => now()->toDateString(),
            'to' => now()->toDateString(),
        ]))->assertOk()
            ->assertJsonPath('sales.transaction_count', 0)
            ->assertJsonPath('sales.revenue', 0);
    }

    public function test_owner_can_edit_a_manual_sale_with_an_audited_stock_correction(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $recorder = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [$tank, $nozzle, $product] = $this->stationEquipment($branch);
        $tank->inventoryMovements()->create([
            'branch_id' => $branch->id,
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'opening_balance',
            'signed_quantity_liters' => 100,
            'unit_cost_per_liter' => 50,
            'recorded_by' => $manager->id,
            'occurred_at' => now()->subHour(),
        ]);
        FuelPrice::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'price_per_liter' => 60,
            'effective_from' => now()->subHour(),
            'set_by' => $manager->id,
        ]);

        $this->actingAs($recorder)->post(route('sales.store'), [
            'fuel_nozzle_id' => $nozzle->id,
            'liters' => 10,
            'receipt_number' => 'EDIT-001',
            'sold_at' => now()->subMinute()->toDateTimeString(),
        ])->assertRedirect();
        $sale = FuelSale::where('receipt_number', 'EDIT-001')->firstOrFail();

        $this->actingAs($manager)->put(route('sales.update', $sale), [
            'liters' => 8,
            'receipt_number' => 'EDIT-002',
            'payment_method' => 'cash',
            'reason' => 'Corrected from the signed POS receipt.',
        ])->assertRedirect();

        $this->assertSame('8.000', $sale->fresh()->liters);
        $this->assertSame('480.00', $sale->fresh()->total_amount);
        $this->assertEquals(92, (float) $tank->movements()->sum('signed_quantity_liters'));
        $this->assertDatabaseHas('inventory_movements', [
            'fuel_tank_id' => $tank->id,
            'movement_type' => 'sale_edit',
            'signed_quantity_liters' => '2.000',
        ]);
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'fuel-sale.edited',
            'subject_id' => $sale->id,
        ]);
        $this->getJson(route('api.workspace', ['per_page' => 10]))
            ->assertOk()
            ->assertJsonPath('sales.0.correction_reason', 'Corrected from the signed POS receipt.');
        $this->actingAs($manager)->getJson(route('api.reports.summary', [
            'from' => today()->toDateString(),
            'to' => today()->toDateString(),
        ]))->assertOk()
            ->assertJsonPath('sales.cost_of_goods_sold', 400)
            ->assertJsonPath('sales.estimated_gross_profit', 80);
    }

    public function test_equipment_lifecycle_is_branch_scoped_and_locked_during_open_shifts(): void
    {
        [$branch, $otherBranch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $otherManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $otherBranch->id]);
        [$tank, $nozzle] = $this->stationEquipment($branch);
        [$remoteTank] = $this->stationEquipment($otherBranch);

        $shift = Shift::create([
            'branch_id' => $branch->id,
            'opened_by' => $manager->id,
            'opened_at' => now(),
            'status' => 'open',
        ]);
        $this->actingAs($manager)->patch(route('setup.nozzles.status', $nozzle), ['is_active' => false])
            ->assertSessionHasErrors('equipment');
        $shift->update(['status' => 'closed', 'closed_at' => now(), 'closed_by' => $manager->id]);

        $this->actingAs($otherManager)->patch(route('setup.tanks.status', $tank), ['is_active' => false])
            ->assertNotFound();
        $this->actingAs($manager)->patch(route('setup.tanks.status', $tank), ['is_active' => false])
            ->assertSessionHasErrors('tank');
        $this->assertTrue($tank->fresh()->is_active);
        $this->actingAs($manager)->patch(route('setup.nozzles.status', $nozzle), ['is_active' => false])
            ->assertRedirect();
        $this->actingAs($manager)->patch(route('setup.pumps.status', $nozzle->pump), ['is_active' => false])
            ->assertRedirect();
        $this->actingAs($manager)->patch(route('setup.tanks.status', $tank), ['is_active' => false])
            ->assertRedirect();
        $this->assertFalse($tank->fresh()->is_active);
        $this->assertTrue($remoteTank->fresh()->is_active);
    }

    public function test_branch_owner_can_edit_staff_but_cannot_manage_owners_or_other_branches(): void
    {
        [$branch, $otherBranch] = $this->branches();
        $owner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $staff = User::factory()->create(['role' => UserRole::Staff, 'branch_id' => $branch->id]);
        $otherOwner = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $otherBranch->id]);

        $this->actingAs($owner)->put(route('users.update', $staff), [
            'name' => 'Updated Staff',
            'email' => 'updated-staff@example.test',
            'role' => 'staff',
            'password' => 'generated-reset-password',
        ])->assertRedirect(route('users.index'));
        $this->assertSame('Updated Staff', $staff->fresh()->name);
        $this->assertSame('updated-staff@example.test', $staff->fresh()->email);
        $this->assertSame($branch->id, $staff->fresh()->branch_id);
        $this->assertTrue(Hash::check('generated-reset-password', $staff->fresh()->password));
        $this->assertDatabaseHas('audit_logs', [
            'action' => 'user.updated',
            'subject_type' => User::class,
            'subject_id' => $staff->id,
        ]);

        $this->actingAs($owner)->put(route('users.update', $otherOwner), [
            'name' => 'Cross-branch Owner',
            'role' => 'owner',
            'branch_id' => $branch->id,
        ])->assertNotFound();
        $this->assertSame(UserRole::Owner, $owner->fresh()->role);
    }

    public function test_manager_can_edit_station_equipment_without_rewriting_history_or_crossing_branches(): void
    {
        [$branch, $otherBranch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        $otherManager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $otherBranch->id]);
        [$tank, $nozzle] = $this->stationEquipment($branch);
        [$otherTank, $otherNozzle] = $this->stationEquipment($otherBranch);
        $secondTank = FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $tank->fuel_product_id,
            'code' => 'T-2',
            'capacity_liters' => 5000,
        ]);
        $secondPump = FuelPump::create(['branch_id' => $branch->id, 'code' => 'P-2']);

        $this->actingAs($manager)->put(route('setup.tanks.update', $tank), [
            'code' => 'T-1-RENAMED',
            'capacity_liters' => 11000,
            'current_stock_liters' => 0,
        ])->assertRedirect();
        $this->actingAs($manager)->put(route('setup.pumps.update', $nozzle->pump), [
            'code' => 'P-1-RENAMED',
        ])->assertRedirect();
        $this->actingAs($manager)->put(route('setup.nozzles.update', $nozzle), [
            'code' => 'N-2',
            'fuel_pump_id' => $secondPump->id,
            'fuel_tank_id' => $secondTank->id,
        ])->assertRedirect();

        $this->assertSame('T-1-RENAMED', $tank->fresh()->code);
        $this->assertSame('P-1-RENAMED', $nozzle->pump->fresh()->code);
        $this->assertSame($secondTank->id, $nozzle->fresh()->fuel_tank_id);
        $this->actingAs($otherManager)->put(route('setup.nozzles.update', $otherNozzle), [
            'fuel_tank_id' => $tank->id,
        ])->assertNotFound();

        FuelSale::create([
            'branch_id' => $branch->id,
            'fuel_nozzle_id' => $nozzle->id,
            'fuel_product_id' => $tank->fuel_product_id,
            'receipt_number' => 'LOCK-NOZZLE',
            'liters' => 1,
            'price_per_liter' => 50,
            'total_amount' => 50,
            'sold_at' => now(),
            'recorded_by' => $manager->id,
        ]);
        $this->actingAs($manager)->put(route('setup.nozzles.update', $nozzle), [
            'fuel_tank_id' => $tank->id,
        ])->assertStatus(422);
        $this->assertSame($secondTank->id, $nozzle->fresh()->fuel_tank_id);
    }

    public function test_report_date_window_is_bounded_and_invalid_ranges_are_rejected(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);

        $this->actingAs($manager)->getJson(route('api.reports.summary', [
            'from' => '2024-01-01',
            'to' => '2026-10-27',
        ]))->assertUnprocessable()
            ->assertJsonValidationErrors('to');

        $this->actingAs($manager)->getJson(route('api.reports.sales', [
            'from' => '2026-10-28',
            'to' => '2026-10-27',
        ]))->assertUnprocessable()
            ->assertJsonValidationErrors('to');
    }

    public function test_sales_month_options_include_the_current_month_for_custom_ranges(): void
    {
        [$branch] = $this->branches();
        $manager = User::factory()->create(['role' => UserRole::Owner, 'branch_id' => $branch->id]);
        [, $nozzle, $product] = $this->stationEquipment($branch);
        $previousMonth = now()->subMonthNoOverflow();

        FuelSale::create([
        'branch_id' => $branch->id,
        'fuel_nozzle_id' => $nozzle->id,
        'fuel_product_id' => $product->id,
        'receipt_number' => 'CUSTOM-RANGE-OLDER-SALE',
        'liters' => 1,
        'price_per_liter' => 60,
        'total_amount' => 60,
        'sold_at' => $previousMonth,
        'recorded_by' => $manager->id,
        ]);

        $this->actingAs($manager)->getJson(route('api.reports.sales.months', ['branch_id' => $branch->id]))
        ->assertOk()
        ->assertJsonPath('data.0.value', now()->format('Y-m'))
        ->assertJsonPath('data.1.value', $previousMonth->format('Y-m'));
    }

    private function branches(): array
    {
        return [
            Branch::create(['code' => 'manaoag', 'name' => 'Manaoag']),
            Branch::create(['code' => 'san-fabian', 'name' => 'San Fabian']),
        ];
    }

    private function stationEquipment(Branch $branch): array
    {
        $product = FuelProduct::firstOrCreate(['name' => 'Regular']);
        $tank = FuelTank::create([
            'branch_id' => $branch->id,
            'fuel_product_id' => $product->id,
            'code' => 'T-1',
            'capacity_liters' => 10000,
        ]);
        $pump = FuelPump::create(['branch_id' => $branch->id, 'code' => 'P-1']);
        $nozzle = FuelNozzle::create([
            'branch_id' => $branch->id,
            'fuel_pump_id' => $pump->id,
            'fuel_tank_id' => $tank->id,
            'code' => 'N-1',
        ]);

        return [$tank, $nozzle, $product];
    }
}
