<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\FuelCreditAgreement;
use App\Models\FuelCreditInstallment;
use App\Models\FuelCreditPayment;
use App\Models\FuelCreditPaymentAllocation;
use App\Models\FuelDelivery;
use App\Models\FuelNozzle;
use App\Models\FuelPrice;
use App\Models\FuelProduct;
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
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;

class FuelAssetDeletionService
{
    public function deleteTank(User $actor, FuelTank $tank): bool
    {
        $files = DB::transaction(function () use ($actor, $tank): array {
            $lockedTank = FuelTank::query()->whereKey($tank->id)->lockForUpdate()->firstOrFail();
            $related = $this->deleteLinkedRecords([(int) $lockedTank->id]);
            $before = $lockedTank->getAttributes();
            $lockedTank->delete();
            $this->audit($actor, 'fuel-tank.deleted', $lockedTank, $before, $related['counts']);

            return $related['paths'];
        });

        return $this->removeStoredFiles($files);
    }

    public function deleteProduct(User $actor, FuelProduct $product): bool
    {
        $files = DB::transaction(function () use ($actor, $product): array {
            $lockedProduct = FuelProduct::query()->whereKey($product->id)->lockForUpdate()->firstOrFail();
            $tankIds = FuelTank::query()
                ->where('fuel_product_id', $lockedProduct->id)
                ->orderBy('id')
                ->lockForUpdate()
                ->pluck('id')
                ->map(fn ($id): int => (int) $id)
                ->all();
            $related = $this->deleteLinkedRecords($tankIds, (int) $lockedProduct->id);
            if ($tankIds !== []) {
                FuelTank::query()->whereIn('id', $tankIds)->delete();
            }
            $before = $lockedProduct->getAttributes();
            $lockedProduct->delete();
            $this->audit($actor, 'fuel-product.deleted', $lockedProduct, $before, $related['counts']);

            return $related['paths'];
        });

        return $this->removeStoredFiles($files);
    }

    private function deleteLinkedRecords(array $tankIds, ?int $productId = null): array
    {
        $tankIds = array_values(array_unique(array_map('intval', $tankIds)));
        $nozzleIds = $tankIds === []
            ? []
            : FuelNozzle::query()
                ->whereIn('fuel_tank_id', $tankIds)
                ->orderBy('id')
                ->lockForUpdate()
                ->pluck('id')
                ->map(fn ($id): int => (int) $id)
                ->all();

        $sales = collect();
        if ($nozzleIds !== [] || $productId !== null) {
            $sales = FuelSale::query()
                ->where(function (Builder $query) use ($nozzleIds, $productId): void {
                    $hasCondition = false;
                    if ($nozzleIds !== []) {
                        $query->whereIn('fuel_nozzle_id', $nozzleIds);
                        $hasCondition = true;
                    }
                    if ($productId !== null) {
                        $hasCondition
                            ? $query->orWhere('fuel_product_id', $productId)
                            : $query->where('fuel_product_id', $productId);
                    }
                })
                ->lockForUpdate()
                ->get(['id', 'sales_import_batch_id']);
        }
        $saleIds = $sales->pluck('id')->all();

        $deliveries = $tankIds === []
            ? collect()
            : FuelDelivery::query()
                ->whereIn('fuel_tank_id', $tankIds)
                ->lockForUpdate()
                ->get(['id', 'invoice_path']);
        $deliveryIds = $deliveries->pluck('id')->all();

        $adjustmentIds = $tankIds === []
            ? []
            : StockAdjustment::query()
                ->whereIn('fuel_tank_id', $tankIds)
                ->lockForUpdate()
                ->pluck('id')
                ->all();

        $agreements = collect();
        if ($productId !== null || $nozzleIds !== [] || $saleIds !== []) {
            $agreements = FuelCreditAgreement::query()
                ->where(function (Builder $query) use ($nozzleIds, $productId, $saleIds): void {
                    $hasCondition = false;
                    if ($productId !== null) {
                        $query->where('fuel_product_id', $productId);
                        $hasCondition = true;
                    }
                    if ($nozzleIds !== []) {
                        $hasCondition
                            ? $query->orWhereIn('fuel_nozzle_id', $nozzleIds)
                            : $query->whereIn('fuel_nozzle_id', $nozzleIds);
                        $hasCondition = true;
                    }
                    if ($saleIds !== []) {
                        $hasCondition
                            ? $query->orWhereIn('fuel_sale_id', $saleIds)
                            : $query->whereIn('fuel_sale_id', $saleIds);
                    }
                })
                ->lockForUpdate()
                ->get(['id', 'agreement_file_path']);
        }
        $agreementIds = $agreements->pluck('id')->all();

        $paymentIds = $agreementIds === []
            ? []
            : FuelCreditPayment::query()
                ->whereIn('fuel_credit_agreement_id', $agreementIds)
                ->lockForUpdate()
                ->pluck('id')
                ->all();
        $installmentIds = $agreementIds === []
            ? []
            : FuelCreditInstallment::query()
                ->whereIn('fuel_credit_agreement_id', $agreementIds)
                ->lockForUpdate()
                ->pluck('id')
                ->all();

        $importRows = $saleIds === []
            ? collect()
            : SalesImportRow::query()
                ->whereIn('fuel_sale_id', $saleIds)
                ->lockForUpdate()
                ->get(['id', 'sales_import_batch_id']);
        $batchIds = $importRows->pluck('sales_import_batch_id')
            ->merge($sales->pluck('sales_import_batch_id'))
            ->filter()
            ->unique()
            ->values()
            ->all();

        $tankReadingQuery = TankReading::query();
        if ($tankIds !== []) {
            $tankReadingQuery->whereIn('fuel_tank_id', $tankIds);
        }
        $tankReadings = $tankIds === [] ? collect() : $tankReadingQuery->get(['id', 'shift_id']);

        $nozzleReadings = $nozzleIds === []
            ? collect()
            : NozzleReading::query()
                ->whereIn('fuel_nozzle_id', $nozzleIds)
                ->get(['id', 'shift_id']);

        $shiftIds = $tankReadings->pluck('shift_id')
            ->merge($nozzleReadings->pluck('shift_id'))
            ->unique()
            ->values()
            ->all();
        $summaryCount = $this->removeEquipmentFromShiftSummaries($shiftIds, $tankIds, $nozzleIds);

        $movementQuery = InventoryMovement::query()->whereIn('fuel_tank_id', $tankIds);
        if ($saleIds !== []) {
            $movementQuery->orWhere(function (Builder $query) use ($saleIds): void {
                $query->where('source_type', (new FuelSale())->getMorphClass())
                    ->whereIn('source_id', $saleIds);
            });
        }
        $movementCount = (clone $movementQuery)->count();

        $paymentAllocationQuery = FuelCreditPaymentAllocation::query();
        if ($paymentIds !== [] || $installmentIds !== []) {
            $paymentAllocationQuery->where(function (Builder $query) use ($paymentIds, $installmentIds): void {
                if ($paymentIds !== []) {
                    $query->whereIn('fuel_credit_payment_id', $paymentIds);
                }
                if ($installmentIds !== []) {
                    $paymentIds !== []
                        ? $query->orWhereIn('fuel_credit_installment_id', $installmentIds)
                        : $query->whereIn('fuel_credit_installment_id', $installmentIds);
                }
            });
        }
        $allocationCount = $paymentIds === [] && $installmentIds === [] ? 0 : $paymentAllocationQuery->count();

        $counts = [
            'fuel_tanks' => count($tankIds),
            'fuel_nozzles' => count($nozzleIds),
            'fuel_prices' => $productId === null
                ? 0
                : FuelPrice::query()->where('fuel_product_id', $productId)->count(),
            'fuel_sales' => count($saleIds),
            'fuel_deliveries' => count($deliveryIds),
            'stock_adjustments' => count($adjustmentIds),
            'tank_readings' => $tankReadings->count(),
            'nozzle_readings' => $nozzleReadings->count(),
            'tank_calibration_points' => $tankIds === []
                ? 0
                : TankCalibrationPoint::query()->whereIn('fuel_tank_id', $tankIds)->count(),
            'inventory_movements' => $movementCount,
            'fuel_credit_agreements' => count($agreementIds),
            'fuel_credit_payments' => count($paymentIds),
            'fuel_credit_installments' => count($installmentIds),
            'fuel_credit_payment_allocations' => $allocationCount,
            'sales_import_rows' => $importRows->count(),
            'sales_import_batches' => 0,
            'shift_summaries_updated' => $summaryCount,
        ];

        $paths = array_merge(
            $deliveries->pluck('invoice_path')->all(),
            $agreements->pluck('agreement_file_path')->all(),
        );

        if ($allocationCount > 0) {
            $paymentAllocationQuery->delete();
        }
        if ($paymentIds !== []) {
            FuelCreditPayment::query()->whereIn('id', $paymentIds)->delete();
        }
        if ($installmentIds !== []) {
            FuelCreditInstallment::query()->whereIn('id', $installmentIds)->delete();
        }
        if ($agreementIds !== []) {
            FuelCreditAgreement::query()->whereIn('id', $agreementIds)->delete();
        }
        if ($importRows->isNotEmpty()) {
            SalesImportRow::query()->whereIn('id', $importRows->pluck('id'))->delete();
        }
        if ($saleIds !== []) {
            FuelSale::query()->whereIn('id', $saleIds)->delete();
        }
        if ($deliveryIds !== []) {
            FuelDelivery::query()->whereIn('id', $deliveryIds)->delete();
        }
        if ($adjustmentIds !== []) {
            StockAdjustment::query()->whereIn('id', $adjustmentIds)->delete();
        }
        if ($tankIds !== []) {
            TankReading::query()->whereIn('fuel_tank_id', $tankIds)->delete();
            TankCalibrationPoint::query()->whereIn('fuel_tank_id', $tankIds)->delete();
        }
        if ($nozzleIds !== []) {
            NozzleReading::query()->whereIn('fuel_nozzle_id', $nozzleIds)->delete();
        }
        $movementQuery->delete();

        foreach ($batchIds as $batchId) {
            $batch = SalesImportBatch::query()->whereKey($batchId)->lockForUpdate()->first();
            if ($batch === null
                || SalesImportRow::query()->where('sales_import_batch_id', $batchId)->exists()
                || FuelSale::query()->where('sales_import_batch_id', $batchId)->exists()) {
                continue;
            }

            $paths[] = $batch->file_path;
            $batch->delete();
            $counts['sales_import_batches']++;
        }

        if ($tankIds !== []) {
            FuelNozzle::query()->whereIn('id', $nozzleIds)->delete();
        }
        if ($productId !== null) {
            FuelPrice::query()->where('fuel_product_id', $productId)->delete();
        }

        return ['counts' => $counts, 'paths' => $paths];
    }

    private function removeEquipmentFromShiftSummaries(array $shiftIds, array $tankIds, array $nozzleIds): int
    {
        if ($shiftIds === []) {
            return 0;
        }

        $updated = 0;
        $shifts = Shift::query()->whereIn('id', $shiftIds)->lockForUpdate()->get();
        foreach ($shifts as $shift) {
            $summary = $shift->closing_summary;
            if (! is_array($summary)) {
                continue;
            }

            $changed = false;
            foreach ($tankIds as $tankId) {
                if (isset($summary['tanks'][$tankId])) {
                    unset($summary['tanks'][$tankId]);
                    $changed = true;
                }
            }
            foreach ($nozzleIds as $nozzleId) {
                if (isset($summary['nozzles'][$nozzleId])) {
                    unset($summary['nozzles'][$nozzleId]);
                    $changed = true;
                }
            }
            if ($changed) {
                $shift->update(['closing_summary' => $summary]);
                $updated++;
            }
        }

        return $updated;
    }

    private function audit(User $actor, string $action, Model $subject, array $before, array $counts): void
    {
        AuditLog::create([
            'branch_id' => $subject->getAttribute('branch_id') ?? $actor->branch_id,
            'user_id' => $actor->id,
            'action' => $action,
            'subject_type' => $subject::class,
            'subject_id' => $subject->getKey(),
            'before' => $before,
            'after' => ['deleted_related_records' => $counts],
            'occurred_at' => now(),
        ]);
    }

    private function removeStoredFiles(array $paths): bool
    {
        $failed = [];
        $disk = Storage::disk('local');
        foreach (array_unique(array_filter($paths)) as $path) {
            if ($disk->exists($path) && ! $disk->delete($path)) {
                $failed[] = $path;
            }
        }

        if ($failed !== []) {
            Log::error('Fuel asset deletion left linked files on disk.', ['paths' => $failed]);

            return false;
        }

        return true;
    }
}
