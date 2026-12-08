<?php

namespace App\Http\Controllers;

use App\Enums\UserRole;
use App\Models\AuditLog;
use App\Models\Branch;
use App\Models\FuelDelivery;
use App\Models\FuelNozzle;
use App\Models\FuelPrice;
use App\Models\FuelProduct;
use App\Models\FuelPump;
use App\Models\FuelSale;
use App\Models\FuelTank;
use App\Models\InventoryMovement;
use App\Models\StockAdjustment;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class WorkspaceController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        $user = $request->user();
        $branches = Branch::visibleTo($user)->where('is_active', true)->orderBy('name')->get();
        $canSwitchBranch = $user->isOwner() && $user->branch_id === null;
        $activeBranchId = $canSwitchBranch
            ? $request->session()->get('active_branch_id')
            : $user->branch_id;
        $activeBranch = $branches->firstWhere('id', (int) $activeBranchId) ?? $branches->first();
        $activeBranchId = $activeBranch?->id;
        if ($canSwitchBranch && $activeBranchId !== null) {
            $request->session()->put('active_branch_id', $activeBranchId);
        }
        $branchIds = $branches
            ->where('id', $activeBranchId)
            ->pluck('id');
        $pageSize = $request->validate([
            'per_page' => ['nullable', 'integer', 'between:1,100'],
            'my_sales' => ['nullable', 'boolean'],
            'review_tank_id' => ['nullable', 'integer'],
        ])['per_page'] ?? 25;
        $reviewTankId = $request->integer('review_tank_id') ?: null;

        $tanks = FuelTank::query()
            ->whereIn('branch_id', $branchIds)
            ->with(['branch', 'fuelProduct', 'nozzles'])
            ->orderBy('branch_id')
            ->orderBy('code')
            ->get();
        if ($reviewTankId !== null && ! $tanks->contains('id', $reviewTankId)) {
            abort(404);
        }
        $pendingDeliveryCounts = FuelDelivery::query()
            ->whereIn('branch_id', $branchIds)
            ->where('status', 'pending')
            ->selectRaw('fuel_tank_id, COUNT(*) as total')
            ->groupBy('fuel_tank_id')
            ->pluck('total', 'fuel_tank_id');
        $pendingAdjustmentCounts = StockAdjustment::query()
            ->whereIn('branch_id', $branchIds)
            ->where('status', 'pending')
            ->selectRaw('fuel_tank_id, COUNT(*) as total')
            ->groupBy('fuel_tank_id')
            ->pluck('total', 'fuel_tank_id');
        $stockByTank = InventoryMovement::query()
            ->whereIn('branch_id', $branchIds)
            ->selectRaw('fuel_tank_id, SUM(signed_quantity_liters) as stock_liters')
            ->groupBy('fuel_tank_id')
            ->pluck('stock_liters', 'fuel_tank_id');

        $sales = FuelSale::query()
            ->whereIn('branch_id', $branchIds)
            ->whereDoesntHave('creditAgreement')
            ->where(fn ($query) => $query->whereNull('payment_method')->orWhere('payment_method', '!=', 'credit'))
            ->when($request->boolean('my_sales'), fn ($query) => $query->where('recorded_by', $user->id))
            ->with(['branch', 'fuelProduct', 'nozzle.pump', 'recorder'])
            ->latest('sold_at')
            ->orderByDesc('id')
            ->paginate($pageSize, ['*'], 'sales_page');
        $creditSales = FuelSale::query()
            ->whereIn('branch_id', $branchIds)
            ->where('payment_method', 'credit')
            ->with(['branch', 'fuelProduct', 'nozzle.pump', 'nozzle.tank', 'recorder', 'creditAgreement.customer', 'creditAgreement.payments', 'creditAgreement.nextPendingInstallment'])
            ->latest('sold_at')
            ->orderByDesc('id')
            ->paginate($pageSize, ['*'], 'credit_sales_page');
        $saleIds = $sales->getCollection()->pluck('id')
            ->merge($creditSales->getCollection()->pluck('id'))
            ->unique()
            ->values();
        $correctionReasons = AuditLog::query()
            ->whereIn('branch_id', $branchIds)
            ->where('subject_type', FuelSale::class)
            ->where('action', 'fuel-sale.edited')
            ->whereIn('subject_id', $saleIds)
            ->orderByDesc('id')
            ->get(['subject_id', 'after'])
            ->unique('subject_id')
            ->mapWithKeys(fn (AuditLog $log): array => [$log->subject_id => data_get($log->after, 'reason')]);
        $deliveries = FuelDelivery::query()
            ->whereIn('branch_id', $branchIds)
            ->when($reviewTankId !== null, fn ($query) => $query
                ->where('fuel_tank_id', $reviewTankId)
                ->where('status', 'pending'))
            ->with(['branch', 'tank.fuelProduct', 'recorder', 'reviewer'])
            ->when($reviewTankId === null, fn ($query) => $query->orderByRaw("CASE WHEN status = 'pending' THEN 0 ELSE 1 END"))
            ->latest('received_at')
            ->paginate($pageSize, ['*'], 'deliveries_page');
        $adjustments = StockAdjustment::query()
            ->whereIn('branch_id', $branchIds)
            ->when($reviewTankId !== null, fn ($query) => $query
                ->where('fuel_tank_id', $reviewTankId)
                ->where('status', 'pending'))
            ->with(['branch', 'tank.fuelProduct', 'requester', 'reviewer'])
            ->when($reviewTankId === null, fn ($query) => $query->orderByRaw("CASE WHEN status = 'pending' THEN 0 ELSE 1 END"))
            ->latest()
            ->paginate($pageSize, ['*'], 'adjustments_page');

        $priceRecords = FuelPrice::query()
            ->whereIn('branch_id', $branchIds)
            ->with(['branch', 'fuelProduct', 'setter'])
            ->orderByDesc('effective_from')
            ->get();
        $priceChangesById = [];
        $historyOrderAtById = [];
        foreach ($priceRecords->groupBy(fn (FuelPrice $price): string => $price->branch_id.'-'.$price->fuel_product_id) as $records) {
            $records = $records->values();
            foreach ($records as $index => $price) {
                $previousPrice = $records->get($index + 1);
                $newerPrice = $index > 0 ? $records->get($index - 1) : null;
                $priceChangesById[$price->id] = $previousPrice === null
                    ? null
                    : round((float) $price->price_per_liter - (float) $previousPrice->price_per_liter, 2);
                $historyOrderAtById[$price->id] = $newerPrice?->created_at ?? $price->created_at;
            }
        }
        $effectiveAt = now();
        $effectivePrices = $priceRecords
            ->filter(fn (FuelPrice $price): bool => $price->effective_from->lte($effectiveAt));
        $prices = $effectivePrices
            ->unique(fn (FuelPrice $price): string => $price->branch_id.'-'.$price->fuel_product_id)
            ->sortBy(fn (FuelPrice $price): string => $this->fuelSortKey($price->fuelProduct->name))
            ->values();
        $currentPriceIds = $prices->pluck('id')->all();
        $priceHistory = $priceRecords
            ->reject(fn (FuelPrice $price): bool => in_array($price->id, $currentPriceIds, true))
            ->sortByDesc(fn (FuelPrice $price): int => $historyOrderAtById[$price->id]?->getTimestamp() ?? 0)
            ->values();
        $mapPrice = fn (FuelPrice $price): array => [
            'id' => $price->id,
            'branch_id' => $price->branch_id,
            'branch' => $price->branch->name,
            'product_id' => $price->fuel_product_id,
            'fuel' => $price->fuelProduct->name,
            'price_per_liter' => (float) $price->price_per_liter,
            'effective_from' => $price->effective_from?->toIso8601String(),
            'setter' => $price->setter->name,
            'price_change' => $priceChangesById[$price->id] ?? null,
            'history_order_at' => $historyOrderAtById[$price->id]?->toIso8601String(),
        ];

        $pumps = FuelPump::query()
            ->whereIn('branch_id', $branchIds)
            ->with(['branch', 'nozzles.tank.fuelProduct'])
            ->orderBy('branch_id')
            ->orderBy('code')
            ->get();
        $products = FuelProduct::query()->orderBy('name')->get();
        $users = User::query()
            ->where('role', UserRole::Staff->value)
            ->whereIn('branch_id', $branchIds)
            ->with('branch')
            ->orderBy('name')
            ->get();

        $now = now();
        $monthStart = $now->copy()->startOfMonth();
        $monthSales = FuelSale::query()
            ->whereIn('branch_id', $branchIds)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$monthStart, $now]);
        $salesTotal = (clone $monthSales)->sum('total_amount');
        $litersTotal = (clone $monthSales)->sum('liters');
        $stockTotal = $tanks->sum(fn (FuelTank $tank): float => (float) ($stockByTank[$tank->id] ?? 0));
        $pendingDeliveries = FuelDelivery::query()
            ->whereIn('branch_id', $branchIds)
            ->where('status', 'pending')
            ->whereBetween('created_at', [$monthStart, $now])
            ->count();
        $pendingAdjustments = StockAdjustment::query()
            ->whereIn('branch_id', $branchIds)
            ->where('status', 'pending')
            ->whereBetween('created_at', [$monthStart, $now])
            ->count();

        return response()->json([
            'active_branch_id' => $activeBranchId,
            'branches' => $branches->map(fn (Branch $branch): array => [
                'id' => $branch->id,
                'code' => $branch->code,
                'name' => $branch->name,
                'address' => $branch->address,
                'is_active' => $branch->is_active,
            ])->values(),
            'products' => $products->map(fn (FuelProduct $product): array => [
                'id' => $product->id,
                'name' => $product->name,
                'unit' => $product->unit,
                'is_active' => $product->is_active,
            ])->values(),
            'inventory' => $tanks->map(fn (FuelTank $tank): array => [
                'id' => $tank->id,
                'branch_id' => $tank->branch_id,
                'branch' => $tank->branch->name,
                'fuel_product_id' => $tank->fuel_product_id,
                'fuel' => $tank->fuelProduct->name,
                'code' => $tank->code,
                'stock_liters' => (float) ($stockByTank[$tank->id] ?? 0),
                'capacity_liters' => (float) $tank->capacity_liters,
                'low_stock_threshold_liters' => $tank->low_stock_threshold_liters === null
                    ? null
                    : (float) $tank->low_stock_threshold_liters,
                'pending_delivery_count' => (int) ($pendingDeliveryCounts[$tank->id] ?? 0),
                'pending_adjustment_count' => (int) ($pendingAdjustmentCounts[$tank->id] ?? 0),
                'nozzle_count' => $tank->nozzles->count(),
                'is_active' => $tank->is_active,
            ])->values(),
            'sales' => $sales->getCollection()->map(fn (FuelSale $sale): array => [
                'id' => $sale->id,
                'receipt' => $sale->receipt_number,
                'fuel' => $sale->fuelProduct->name,
                'branch' => $sale->branch->name,
                'branch_id' => $sale->branch_id,
                'nozzle' => $sale->nozzle->code,
                'pump' => $sale->nozzle->pump->label ?: $sale->nozzle->pump->code,
                'sold_at' => $sale->sold_at?->toIso8601String(),
                'liters' => (float) $sale->liters,
                'price_per_liter' => (float) $sale->price_per_liter,
                'amount' => (float) $sale->total_amount,
                'status' => $sale->status,
                'void_reason' => $sale->void_reason,
                'correction_reason' => $correctionReasons->get($sale->id),
                'payment_method' => $sale->payment_method,
                'recorder' => $sale->recorder->name,
                'is_imported' => $sale->sales_import_batch_id !== null,
                'can_edit' => $user->isOwner() && $sale->sales_import_batch_id === null && $sale->status === 'completed',
                'can_void' => $user->isOwner() && $sale->sales_import_batch_id === null && $sale->status === 'completed',
            ])->values(),
            'credit_sales' => $creditSales->getCollection()->map(function (FuelSale $sale) use ($correctionReasons): array {
                $agreement = $sale->creditAgreement;
                $paid = (float) ($agreement?->payments->where('status', 'posted')->sum('amount') ?? 0);

                return [
                    'id' => $sale->id,
                    'receipt' => $sale->receipt_number,
                    'fuel' => $sale->fuelProduct->name,
                    'branch' => $sale->branch->name,
                    'branch_id' => $sale->branch_id,
                    'pump' => $sale->nozzle->pump->label ?: $sale->nozzle->pump->code,
                    'nozzle' => $sale->nozzle->code,
                    'tank' => $sale->nozzle->tank->code,
                    'sold_at' => $sale->sold_at?->toIso8601String(),
                    'liters' => (float) $sale->liters,
                    'price_per_liter' => (float) $sale->price_per_liter,
                    'amount' => (float) $sale->total_amount,
                    'status' => $sale->status,
                    'void_reason' => $sale->void_reason,
                    'correction_reason' => $correctionReasons->get($sale->id),
                    'recorder' => $sale->recorder->name,
                    'customer' => $agreement?->customer?->name ?? 'Credit customer',
                    'agreement_reference' => $agreement?->agreement_reference,
                    'balance' => $agreement ? max(0, (float) $agreement->principal_amount - $paid) : null,
                    'pending_payment_date' => $agreement?->status === 'active'
                        ? $agreement->nextPendingInstallment?->due_date?->toDateString()
                        : null,
                ];
            })->values(),
            'deliveries' => $deliveries->getCollection()->map(fn (FuelDelivery $delivery): array => [
                'id' => $delivery->id,
                'branch_id' => $delivery->branch_id,
                'branch' => $delivery->branch->name,
                'tank_id' => $delivery->fuel_tank_id,
                'tank' => $delivery->tank->code,
                'fuel' => $delivery->tank->fuelProduct->name,
                'supplier' => $delivery->supplier_name,
                'reference' => $delivery->delivery_reference,
                'liters' => (float) $delivery->delivered_liters,
                'cost_per_liter' => (float) $delivery->cost_per_liter,
                'total_cost' => (float) $delivery->total_cost,
                'received_at' => $delivery->received_at?->toIso8601String(),
                'status' => $delivery->status,
                'recorder' => $delivery->recorder->name,
                'review_notes' => $delivery->review_notes,
                'can_edit' => $user->isOwner() && $delivery->status === 'pending',
                'can_reverse' => $user->isOwner() && $delivery->status === 'approved',
            ])->values(),
            'adjustments' => $adjustments->getCollection()->map(fn (StockAdjustment $adjustment): array => [
                'id' => $adjustment->id,
                'branch_id' => $adjustment->branch_id,
                'branch' => $adjustment->branch->name,
                'tank_id' => $adjustment->fuel_tank_id,
                'tank' => $adjustment->tank->code,
                'fuel' => $adjustment->tank->fuelProduct->name,
                'quantity_change_liters' => (float) $adjustment->quantity_change_liters,
                'reason' => $adjustment->reason,
                'status' => $adjustment->status,
                'requester' => $adjustment->requester->name,
                'requested_at' => $adjustment->created_at?->toIso8601String(),
                'review_notes' => $adjustment->review_notes,
                'can_edit' => $user->isOwner() && $adjustment->status === 'pending',
                'can_reverse' => $user->isOwner() && $adjustment->status === 'approved',
            ])->values(),
            'pagination' => [
                'sales' => $this->paginationData($sales),
                'credit_sales' => $this->paginationData($creditSales),
                'deliveries' => $this->paginationData($deliveries),
                'adjustments' => $this->paginationData($adjustments),
            ],
            'prices' => $prices->map($mapPrice)->values(),
            'price_history' => $priceHistory->map($mapPrice)->values(),
            'pumps' => $pumps->map(fn (FuelPump $pump): array => [
                'id' => $pump->id,
                'branch_id' => $pump->branch_id,
                'branch' => $pump->branch->name,
                'code' => $pump->code,
                'label' => $pump->label,
                'is_active' => $pump->is_active,
                'nozzles' => $pump->nozzles->map(fn (FuelNozzle $nozzle): array => [
                    'id' => $nozzle->id,
                    'code' => $nozzle->code,
                    'tank_id' => $nozzle->fuel_tank_id,
                    'tank' => $nozzle->tank->code,
                    'fuel' => $nozzle->tank->fuelProduct->name,
                    'fuel_product_id' => $nozzle->tank->fuel_product_id,
                    'is_active' => $nozzle->is_active,
                ])->values(),
            ])->values(),
            'users' => $users->map(fn (User $staff): array => [
                'id' => $staff->id,
                'name' => $staff->name,
                'email' => $staff->email,
                'branch_id' => $staff->branch_id,
                'branch' => $staff->branch?->name,
                'role' => $staff->role->value,
                'is_active' => $staff->is_active,
            ])->values(),
            'summary' => [
                'month_sales' => (float) $salesTotal,
                'month_liters' => (float) $litersTotal,
                'month_transaction_count' => (clone $monthSales)->count(),
                'stock_liters' => (float) $stockTotal,
                'pending_deliveries' => $pendingDeliveries,
                'pending_adjustments' => $pendingAdjustments,
            ],
        ]);
    }

    private function paginationData(\Illuminate\Contracts\Pagination\LengthAwarePaginator $paginator): array
    {
        return [
            'current_page' => $paginator->currentPage(),
            'last_page' => $paginator->lastPage(),
            'per_page' => $paginator->perPage(),
            'total' => $paginator->total(),
        ];
    }

    private function fuelSortKey(string $name): string
    {
        $normalized = strtolower($name);
        $rank = str_contains($normalized, 'unleaded')
            ? 0
            : (str_contains($normalized, 'premium') ? 1 : (str_contains($normalized, 'diesel') ? 2 : 3));

        return sprintf('%d-%s', $rank, $normalized);
    }
}
