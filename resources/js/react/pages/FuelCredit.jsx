import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { requestJson } from './api.js';

const money = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateOnly = (value) => value
    ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))
    : '—';
const repaymentTerms = Array.from({ length: 12 }, (_, index) => index + 1);
const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content ?? '';
const localDateTime = () => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

async function submitJson(url, method, data) {
    return requestJson(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
    });
}

function Field({ label, children }) {
    return <label className="grid gap-1.5 text-sm font-semibold text-slate-700">{label}{children}</label>;
}

function Input({ className = '', ...props }) {
    return <input className={`min-h-10 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-100 ${className}`} {...props} />;
}

function Select({ children, ...props }) {
    return <select className="min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800" {...props}>{children}</select>;
}

function Button({ children, className = '', ...props }) {
    return <button className={`primary-gradient min-h-10 rounded-xl px-4 py-2 text-sm font-bold text-white transition disabled:opacity-60 ${className}`} {...props}>{children}</button>;
}

function Panel({ title, children, subtitle }) {
    return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><header className="border-b border-slate-100 px-5 py-4"><h2 className="font-bold text-slate-900">{title}</h2>{subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}</header>{children}</section>;
}

function installmentBalanceCents(installment) {
    const balance = installment.balance ?? (Number(installment.amount_due) - Number(installment.amount_paid));
    return Math.max(0, Math.round(Number(balance) * 100));
}

function InstallmentPaymentForm({ agreement, busy, onSubmit }) {
    const unpaidInstallments = (agreement.installments ?? []).filter((installment) => (
        installment.status !== 'paid' && installmentBalanceCents(installment) > 0
    ));
    const [installmentsCount, setInstallmentsCount] = useState(1);
    const selectedCount = unpaidInstallments.length
        ? Math.min(Math.max(installmentsCount, 1), unpaidInstallments.length)
        : 0;
    const selectedInstallments = unpaidInstallments.slice(0, selectedCount);
    const amountCents = selectedInstallments.reduce((total, installment) => total + installmentBalanceCents(installment), 0);

    return (
        <div className="mx-4 mb-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:mx-5">
            <div className="mb-3">
                <h4 className="text-sm font-bold text-slate-900">Record a payment</h4>
                <p className="mt-0.5 text-xs text-slate-500">Choose how many outstanding monthly installments to pay.</p>
            </div>
            <div aria-live="polite" className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-100 bg-rose-50/70 px-4 py-3">
                <div>
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-rose-700">Computed payment total</p>
                    <p className="mt-0.5 text-lg font-extrabold text-slate-900">{money(amountCents / 100)}</p>
                </div>
                <p className="text-xs text-slate-600">{selectedCount || 0} {selectedCount === 1 ? 'month' : 'months'} selected · remaining balances included</p>
            </div>
            <form className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" onSubmit={(event) => onSubmit(event, agreement.id)}>
                <Field label="Months to pay">
                    <Select disabled={!unpaidInstallments.length} name="installments_count" onChange={(event) => setInstallmentsCount(Number(event.target.value))} required value={selectedCount || ''}>
                        {!unpaidInstallments.length && <option value="">No installments remaining</option>}
                        {unpaidInstallments.map((installment, index) => <option key={installment.installment_number} value={index + 1}>
                            Pay {index + 1} {index === 0 ? 'month' : 'months'} · through {dateOnly(installment.due_date)}
                        </option>)}
                    </Select>
                </Field>
                <Field label="Paid at"><Input defaultValue={localDateTime()} max={localDateTime()} name="paid_at" required type="datetime-local" /></Field>
                <Field label="Method"><Select name="payment_method" required><option disabled value="">Select method</option><option value="cash">Cash</option><option value="card">Card</option><option value="ewallet">E-wallet</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option></Select></Field>
                <Field label="Reference (optional)"><Input name="reference" /></Field>
                <div className="flex items-end"><Button className="w-full" disabled={busy || !unpaidInstallments.length} type="submit">Record payment</Button></div>
            </form>
        </div>
    );
}

export function FuelCredit({ root, managementOnly = false }) {
    const [customers, setCustomers] = useState([]);
    const [agreements, setAgreements] = useState([]);
    const [pumps, setPumps] = useState([]);
    const [nozzles, setNozzles] = useState([]);
    const [prices, setPrices] = useState([]);
    const [selectedPumpId, setSelectedPumpId] = useState('');
    const [selectedNozzleId, setSelectedNozzleId] = useState('');
    const [agreementLiters, setAgreementLiters] = useState('');
    const [agreementTermMonths, setAgreementTermMonths] = useState('6');
    const [cancellationAgreement, setCancellationAgreement] = useState(null);
    const [archivingAgreement, setArchivingAgreement] = useState(null);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        const [customerResponse, agreementResponse, workspace] = await Promise.all([
            requestJson(root.dataset.creditCustomersUrl),
            requestJson(root.dataset.creditAgreementsUrl),
            requestJson(root.dataset.workspaceUrl),
        ]);
        setCustomers(customerResponse.data?.data ?? []);
        setAgreements(agreementResponse.data?.data ?? []);
        setPumps(workspace.pumps.filter((pump) => pump.is_active
            && (!root.dataset.activeBranchId || String(pump.branch_id) === root.dataset.activeBranchId)));
        setPrices(workspace.prices ?? []);
        setNozzles(workspace.pumps.flatMap((pump) => pump.nozzles
            .filter((nozzle) => pump.is_active && nozzle.is_active)
            .map((nozzle) => ({ ...nozzle, branch_id: pump.branch_id, branch: pump.branch, pump_id: pump.id, pump: pump.label || pump.code }))));
    }, [root]);

    useEffect(() => {
        let cancelled = false;
        Promise.all([
            requestJson(root.dataset.creditCustomersUrl),
            requestJson(root.dataset.creditAgreementsUrl),
            requestJson(root.dataset.workspaceUrl),
        ]).then(([customerResponse, agreementResponse, workspace]) => {
            if (cancelled) return;
            setCustomers(customerResponse.data?.data ?? []);
            setAgreements(agreementResponse.data?.data ?? []);
            setPumps(workspace.pumps.filter((pump) => pump.is_active
                && (!root.dataset.activeBranchId || String(pump.branch_id) === root.dataset.activeBranchId)));
            setPrices(workspace.prices ?? []);
            setNozzles(workspace.pumps.flatMap((pump) => pump.nozzles
                .filter((nozzle) => pump.is_active && nozzle.is_active)
                .map((nozzle) => ({ ...nozzle, branch_id: pump.branch_id, branch: pump.branch, pump_id: pump.id, pump: pump.label || pump.code }))));
        }).catch((loadError) => {
            if (!cancelled) setError(loadError.message);
        });
        return () => { cancelled = true; };
    }, [root]);

    const availableNozzles = useMemo(() => nozzles.filter((nozzle) => (
        !root.dataset.activeBranchId || String(nozzle.branch_id) === root.dataset.activeBranchId
    )), [nozzles, root]);
    const availablePumps = useMemo(() => pumps.filter((pump) => (
        !root.dataset.activeBranchId || String(pump.branch_id) === root.dataset.activeBranchId
    )), [pumps, root]);
    const pumpNozzles = useMemo(() => availableNozzles.filter((nozzle) => (
        String(nozzle.pump_id) === selectedPumpId
    )), [availableNozzles, selectedPumpId]);
    const selectedAgreementNozzle = availableNozzles.find((nozzle) => String(nozzle.id) === selectedNozzleId);
    const agreementPrice = selectedAgreementNozzle
        ? prices.find((price) => String(price.branch_id) === String(selectedAgreementNozzle.branch_id)
            && String(price.product_id) === String(selectedAgreementNozzle.fuel_product_id))?.price_per_liter
        : null;
    const agreementTotal = agreementPrice === null || agreementPrice === undefined || agreementLiters === ''
        ? null
        : Math.round(Number(agreementPrice) * Number(agreementLiters) * 100) / 100;
    const estimatedMonthlyPayment = agreementTotal === null
        ? null
        : Math.round(agreementTotal / Number(agreementTermMonths) * 100) / 100;

    async function runAction(action, successMessage) {
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await action();
            await load();
            setNotice(successMessage);
            return true;
        } catch (actionError) {
            setError(actionError.message);
            return false;
        } finally {
            setBusy(false);
        }
    }

    async function saveCustomer(event, customerId = null) {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        const payload = {
            name: formData.get('name'),
            email: formData.get('email') || null,
            phone: formData.get('phone') || null,
        };
        await runAction(
            () => submitJson(
                customerId ? `${root.dataset.creditCustomersUrl}/${customerId}` : root.dataset.creditCustomersUrl,
                customerId ? 'PUT' : 'POST',
                payload,
            ),
            customerId ? 'Customer details updated.' : 'Customer added.',
        );
    }

    async function saveAgreement(event) {
        event.preventDefault();
        const body = new FormData(event.currentTarget);
        if (await runAction(
            () => requestJson(root.dataset.creditAgreementsUrl, { method: 'POST', body }),
            'Agreement and monthly installment schedule recorded.',
        )) {
            event.currentTarget.reset();
            setSelectedPumpId('');
            setSelectedNozzleId('');
            setAgreementLiters('');
        }
    }

    async function recordPayment(event, agreementId) {
        event.preventDefault();
        const body = new FormData(event.currentTarget);
        const payload = Object.fromEntries(body.entries());
        if (await runAction(
            () => submitJson(`${root.dataset.creditAgreementsUrl}/${agreementId}/payments`, 'POST', payload),
            'Payment recorded for the selected monthly installments.',
        )) event.currentTarget.reset();
    }

    async function updateCustomerStatus(customer) {
        await runAction(
            () => submitJson(`${root.dataset.creditCustomersUrl}/${customer.id}/status`, 'PATCH', { is_active: !customer.is_active }),
            customer.is_active ? 'Customer archived; agreement history was retained.' : 'Customer reactivated.',
        );
    }

    async function cancelAgreement(event) {
        event.preventDefault();
        const reason = new FormData(event.currentTarget).get('reason');
        const cancelled = await runAction(
            () => submitJson(`${root.dataset.creditAgreementsUrl}/${cancellationAgreement.id}/void`, 'POST', { reason }),
            'Agreement cancelled and the inventory movement reversed.',
        );
        if (cancelled) setCancellationAgreement(null);
    }

    async function archiveAgreement() {
        const archived = await runAction(
            () => submitJson(`${root.dataset.creditAgreementsUrl}/${archivingAgreement.id}/archive`, 'POST', {}),
            'Agreement removed from the credit list. Its transaction and payment history remain available.',
        );
        if (archived) setArchivingAgreement(null);
    }

    async function reversePayment(event, payment) {
        event.preventDefault();
        const reason = new FormData(event.currentTarget).get('reason');
        await runAction(
            () => submitJson(`${root.dataset.creditPaymentsUrl}/${payment.id}/void`, 'POST', { reason }),
            'Payment reversed and the agreement balance recalculated.',
        );
    }

    return (
        <>
            {!managementOnly && <div className="mb-6"><p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Customer accounts</p><h1 className="text-3xl font-extrabold text-slate-900">Fuel credit</h1><p className="mt-1 text-sm text-slate-500">Customers can be edited or archived. Issued agreements and payments retain their financial audit history.</p></div>}
            {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{error}</div>}
            {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{notice}</div>}
            {!managementOnly && <div className="mb-5 grid gap-5 xl:grid-cols-2">
                <Panel title="Add customer" subtitle="Customer records belong to the selected branch">
                    <form className="grid gap-3 p-5" onSubmit={(event) => saveCustomer(event)}>
                        <Field label="Customer name"><Input name="name" required /></Field>
                        <Field label="Email (optional)"><Input autoComplete="email" name="email" type="email" /></Field>
                        <Field label="Phone"><Input name="phone" /></Field>
                        <Button disabled={busy} type="submit">Add customer</Button>
                    </form>
                </Panel>
                <Panel title="Issue a credit agreement" subtitle="Creates a sale and deducts stock from the selected pump nozzle">
                    <form className="grid gap-3 p-5" onSubmit={saveAgreement}>
                        <Field label="Customer"><Select name="fuel_credit_customer_id" required><option value="">Select customer</option>{customers.filter((customer) => customer.is_active).map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</Select></Field>
                        <Field label="Pump">
                            <Select onChange={(event) => {
                                setSelectedPumpId(event.target.value);
                                setSelectedNozzleId('');
                            }} value={selectedPumpId}>
                                <option value="">Select pump</option>
                                {availablePumps.map((pump) => <option key={pump.id} value={pump.id}>{pump.label || pump.code} · {pump.code} · {pump.branch}</option>)}
                            </Select>
                        </Field>
                        <Field label="Pump nozzle">
                            <Select disabled={!selectedPumpId || !pumpNozzles.length} name="fuel_nozzle_id" onChange={(event) => setSelectedNozzleId(event.target.value)} required value={selectedNozzleId}>
                                <option value="">{!selectedPumpId ? 'Select a pump first' : pumpNozzles.length ? 'Select pump nozzle' : 'No active nozzles on this pump'}</option>
                                {pumpNozzles.map((nozzle) => <option key={nozzle.id} value={nozzle.id}>{nozzle.code} · {nozzle.fuel} · {nozzle.tank}</option>)}
                            </Select>
                        </Field>
                        {!availablePumps.length && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" role="status">
                            No active pumps are configured for {root.dataset.branchName || 'this branch'}. <a className="font-bold underline" href="/setup">Open Station Setup to add a pump and nozzle.</a>
                        </div>}
                        {availablePumps.length > 0 && !availableNozzles.length && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" role="status">
                            No active pump nozzles are configured for {root.dataset.branchName || 'this branch'}. <a className="font-bold underline" href="/setup">Open Station Setup to connect a nozzle to a tank.</a>
                        </div>}
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="Liters"><Input min="0.001" name="liters" onChange={(event) => setAgreementLiters(event.target.value)} required step="0.001" type="number" value={agreementLiters} /></Field>
                            <Field label="Months to pay"><Select name="term_months" onChange={(event) => setAgreementTermMonths(event.target.value)} required value={agreementTermMonths}>{repaymentTerms.map((month) => <option key={month} value={month}>{month} {month === 1 ? 'month' : 'months'}</option>)}</Select></Field>
                        </div>
                        <div className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
                            <div><p className="text-xs font-semibold text-slate-500">Computed sale total</p><p className="mt-1 font-bold text-slate-900">{agreementTotal === null ? 'Select a nozzle and enter liters' : money(agreementTotal)}</p></div>
                            <div><p className="text-xs font-semibold text-slate-500">Estimated monthly payment</p><p className="mt-1 font-extrabold text-slate-900">{estimatedMonthlyPayment === null ? '—' : money(estimatedMonthlyPayment)}</p><p className="mt-1 text-[11px] text-slate-500">Installments are adjusted by centavos to match the total exactly.</p></div>
                        </div>
                        <Field label="First due date"><Input min={new Date().toISOString().slice(0, 10)} name="first_due_date" required type="date" /></Field>
                        <Button disabled={busy} type="submit">Create agreement</Button>
                    </form>
                </Panel>
            </div>}
            {managementOnly && <div className="mb-5">
                <Panel title="Add customer" subtitle="Customer records belong to the selected branch">
                    <form className="grid gap-3 p-5 sm:grid-cols-3" onSubmit={(event) => saveCustomer(event)}>
                        <Field label="Customer name"><Input name="name" required /></Field>
                        <Field label="Email (optional)"><Input autoComplete="email" name="email" type="email" /></Field>
                        <Field label="Phone"><Input name="phone" /></Field>
                        <Button className="sm:col-span-3 sm:justify-self-start" disabled={busy} type="submit">Add customer</Button>
                    </form>
                </Panel>
            </div>}
            <Panel title="Customers" subtitle={`${customers.length} records`}>
                <div className="grid gap-3 p-5">
                    {customers.map((customer) => <details className="rounded-xl border border-slate-200 p-4" key={customer.id}>
                        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3"><span><strong className="text-slate-900">{customer.name}</strong><small className="ml-2 text-slate-500">{customer.email || 'No email'} · {customer.phone || 'No phone'} · {customer.agreements_count} agreements</small></span><span className="text-xs font-bold">{customer.is_active ? 'Active' : 'Archived'}</span></summary>
                        <div className="mt-4 flex flex-wrap items-end gap-3">
                            <form className="grid flex-1 gap-3 sm:grid-cols-2" onSubmit={(event) => saveCustomer(event, customer.id)}>
                                <Field label="Name"><Input defaultValue={customer.name} name="name" required /></Field>
                                <Field label="Email"><Input autoComplete="email" defaultValue={customer.email || ''} name="email" type="email" /></Field>
                                <Field label="Phone"><Input defaultValue={customer.phone || ''} name="phone" /></Field>
                                <Button className="min-h-9 justify-self-start px-4 py-1.5" disabled={busy} type="submit">Save customer</Button>
                            </form>
                            <Button disabled={busy} onClick={() => updateCustomerStatus(customer)} type="button">{customer.is_active ? 'Archive customer' : 'Reactivate customer'}</Button>
                        </div>
                    </details>)}
                    {!customers.length && <p className="py-5 text-center text-sm text-slate-500">No customer records found.</p>}
                </div>
            </Panel>
            <div className="mt-5">
                <Panel title="Credit agreements" subtitle={`${agreements.length} records`}>
                    <div className="grid gap-4 p-5">
                        {agreements.map((agreement) => <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-rose-200 hover:shadow-md" key={agreement.id}>
                            <div className="h-1 bg-gradient-to-r from-rose-800 via-rose-600 to-amber-400" />
                            <div className="grid gap-4 p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-center">
                                <div className="flex min-w-0 items-start gap-3">
                                    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-rose-700">
                                        <svg className="size-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="M3 7h18M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" /><path d="M7 15h4" /></svg>
                                    </span>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="font-bold text-slate-900">{agreement.customer.name}</h3>
                                            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">{agreement.fuel}</span>
                                            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold capitalize ${agreement.status === 'active' ? 'bg-emerald-50 text-emerald-700' : agreement.status === 'paid' ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{agreement.status}</span>
                                        </div>
                                        <p className="mt-1.5 break-words text-xs text-slate-500 [overflow-wrap:anywhere]">{agreement.agreement_reference || `Agreement #${agreement.id}`} <span className="mx-1 text-slate-300">·</span> {agreement.liters} L</p>
                                    </div>
                                </div>
                                <div className="rounded-xl border border-rose-100 bg-rose-50/60 px-4 py-3 xl:min-w-56 xl:text-right">
                                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-rose-700">Outstanding balance</p>
                                    <p className="mt-0.5 text-xl font-extrabold tracking-tight text-slate-900">{money(agreement.balance)}</p>
                                    <p className="mt-1 text-xs text-slate-600">Borrowed {money(agreement.value_borrowed)}</p>
                                    <p className="mt-1 text-xs font-medium text-slate-600">{agreement.pending_payment_date ? `Monthly due ${dateOnly(agreement.pending_payment_date)} · ${money(agreement.pending_payment_amount)}` : agreement.status === 'paid' ? 'Monthly payments complete' : 'No upcoming monthly payment'}</p>
                                </div>
                            </div>
                            {agreement.cancellation_reason && <div className="mx-4 mb-4 min-w-0 rounded-xl border border-amber-200 bg-amber-50/70 p-3 sm:mx-5">
                                <p className="text-xs font-bold text-amber-800">Cancellation reason</p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">{agreement.cancellation_reason}</p>
                            </div>}
                            {!!agreement.installments?.length && <details className="mx-4 mb-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:mx-5">
                                <summary className="cursor-pointer text-sm font-bold text-slate-800">View monthly schedule · {agreement.term_months ?? agreement.installments.length} months</summary>
                                <div className="mt-3 grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2 xl:grid-cols-3">
                                    {agreement.installments.map((installment) => <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2" key={installment.installment_number}>
                                        <div><p className="text-xs font-bold text-slate-800">Month {installment.installment_number} · {dateOnly(installment.due_date)}</p><p className="mt-0.5 text-[11px] capitalize text-slate-500">{installment.status} · {money(installment.balance ?? (Number(installment.amount_due) - Number(installment.amount_paid)))} remaining</p></div>
                                        <p className="shrink-0 text-sm font-bold text-slate-900">{money(installment.amount_due)}</p>
                                    </div>)}
                                </div>
                            </details>}
                            {agreement.status === 'active' && <>
                                <InstallmentPaymentForm agreement={agreement} busy={busy} onSubmit={recordPayment} />
                                {agreement.can_cancel && <div className="mx-4 mb-4 border-t border-slate-200 px-1 pt-3 sm:mx-5">
                                    <button className="min-h-9 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60" disabled={busy} onClick={() => setCancellationAgreement(agreement)} type="button">Cancel and reverse agreement</button>
                                </div>}
                            </>}
                            {!!agreement.payments?.length && <div className="mt-4 border-t border-slate-100 px-4 pb-4 pt-4 sm:px-5">
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                    <h4 className="text-sm font-bold text-slate-900">Payment history</h4>
                                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">{agreement.payments.length} {agreement.payments.length === 1 ? 'payment' : 'payments'}</span>
                                </div>
                                <div className="grid gap-3">
                                    {agreement.payments.map((payment) => <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4" key={payment.id}>
                                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                            <span className="font-bold text-slate-900">{money(payment.amount)} <span className="font-medium text-slate-400">·</span> {payment.payment_method || 'Unspecified'}</span>
                                            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold capitalize ${payment.status === 'posted' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>{payment.status}</span>
                                        </div>
                                        <p className="mt-1 break-words text-xs text-slate-500 [overflow-wrap:anywhere]">{payment.paid_at ? new Date(payment.paid_at).toLocaleString() : 'Date unavailable'}{payment.reference ? ` · Ref: ${payment.reference}` : ''}</p>
                                        {payment.void_reason && <div className="mt-3 min-w-0 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                                            <p className="text-xs font-bold text-amber-800">Reversal reason</p>
                                            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">{payment.void_reason}</p>
                                        </div>}
                                        {payment.can_void && <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => reversePayment(event, payment)}>
                                            <div className="w-full sm:max-w-sm"><Field label="Reversal reason"><Input name="reason" required /></Field></div>
                                            <Button disabled={busy} type="submit">Reverse payment</Button>
                                        </form>}
                                    </div>)}
                                </div>
                            </div>}
                            {agreement.can_archive && <div className="mx-4 mb-4 flex justify-end border-t border-slate-100 pt-3 sm:mx-5">
                                <button className="min-h-9 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60" disabled={busy} onClick={() => setArchivingAgreement(agreement)} type="button">Delete agreement</button>
                            </div>}
                            <div className="mx-4 mb-4 flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-xs leading-5 text-slate-500 sm:mx-5">
                                <svg aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-slate-400" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></svg>
                                <p>Deleting a paid or cancelled agreement only removes it from this list. Its transaction and payment records remain in the audit history.</p>
                            </div>
                        </article>)}
                        {!agreements.length && <div className="grid justify-items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 px-5 py-10 text-center">
                            <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-white text-slate-400 shadow-sm">
                                <svg className="size-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="M3 7h18M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" /><path d="M7 15h4" /></svg>
                            </span>
                            <p className="text-sm font-bold text-slate-800">No credit agreements yet</p>
                            <p className="text-xs text-slate-500">Issued agreements will appear here with their balances and payment history.</p>
                        </div>}
                    </div>
                </Panel>
            </div>
            {cancellationAgreement && <div className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-slate-950/50 p-4" onMouseDown={(event) => {
                if (event.target === event.currentTarget && !busy) setCancellationAgreement(null);
            }}>
                <section aria-labelledby="cancel-agreement-title" aria-modal="true" className="my-auto w-full max-w-md rounded-2xl bg-white shadow-2xl" role="dialog">
                    <header className="border-b border-slate-100 px-5 py-4">
                        <h2 className="text-lg font-bold text-slate-900" id="cancel-agreement-title">Cancel credit agreement?</h2>
                        <p className="mt-1 text-sm text-slate-500">The inventory movement will be reversed. Enter a reason for the audit history.</p>
                    </header>
                    <form className="grid gap-4 p-5" onSubmit={cancelAgreement}>
                        <Field label="Cancellation reason"><Input autoFocus maxLength="1000" name="reason" required /></Field>
                        <div className="flex justify-end gap-2">
                            <button className="min-h-10 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50" disabled={busy} onClick={() => setCancellationAgreement(null)} type="button">Keep agreement</button>
                            <Button className="!bg-rose-700 hover:!bg-rose-800" disabled={busy} type="submit">{busy ? 'Cancelling…' : 'Confirm cancellation'}</Button>
                        </div>
                    </form>
                </section>
            </div>}
            {archivingAgreement && <div className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-slate-950/50 p-4" onMouseDown={(event) => {
                if (event.target === event.currentTarget && !busy) setArchivingAgreement(null);
            }}>
                <section aria-labelledby="archive-agreement-title" aria-modal="true" className="my-auto w-full max-w-md rounded-2xl bg-white shadow-2xl" role="dialog">
                    <header className="border-b border-slate-100 px-5 py-4">
                        <h2 className="text-lg font-bold text-slate-900" id="archive-agreement-title">Delete this agreement from the list?</h2>
                        <p className="mt-1 text-sm text-slate-500">The linked sale will remain in Transactions, and payment and audit records will be preserved. This will not reverse or delete any transaction.</p>
                    </header>
                    <div className="flex justify-end gap-2 p-5">
                        <button className="min-h-10 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50" disabled={busy} onClick={() => setArchivingAgreement(null)} type="button">Keep agreement</button>
                        <Button className="!bg-rose-700 hover:!bg-rose-800" disabled={busy} onClick={archiveAgreement} type="button">{busy ? 'Deleting…' : 'Delete from credit list'}</Button>
                    </div>
                </section>
            </div>}
        </>
    );
}
