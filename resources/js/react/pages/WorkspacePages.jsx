import React, { useEffect, useMemo, useRef, useState } from 'react';
import { requestJson } from './api.js';
import { FuelCredit } from './FuelCredit.jsx';

const csrf = () => document.querySelector('meta[name="csrf-token"]')?.content ?? '';
const money = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const liters = (value) => `${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 3 })} L`;
const dateTime = (value) => value
    ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
    : '—';
const dateOnly = (value) => value
    ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))
    : '—';
const repaymentTerms = Array.from({ length: 12 }, (_, index) => index + 1);
const fuelOrder = (name) => {
    const normalized = name.toLowerCase();
    if (normalized.includes('unleaded')) return 0;
    if (normalized.includes('premium')) return 1;
    if (normalized.includes('diesel')) return 2;
    return 3;
};
const fuelTextTone = (name) => ['text-emerald-700', 'text-rose-700', 'text-amber-700', 'text-blue-700'][fuelOrder(name)];
const fuelBarTone = (name) => ['bg-emerald-600', 'bg-rose-600', 'bg-amber-500', 'bg-blue-600'][fuelOrder(name)];
const compareFuelNames = (left, right) => fuelOrder(left) - fuelOrder(right) || left.localeCompare(right);
const localDateTime = (offsetMinutes = 0) => {
    const now = new Date();
    return new Date(now.getTime() + offsetMinutes * 60000 - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const staffPasswordCharacterSets = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    'abcdefghijkmnopqrstuvwxyz',
    '23456789',
    '!@#$%&*+-_',
];
function generateStaffPassword() {
    const characters = staffPasswordCharacterSets.join('');
    const randomIndex = (maximum) => {
        const limit = Math.floor(256 / maximum) * maximum;
        const bytes = new Uint8Array(1);
        do {
            window.crypto.getRandomValues(bytes);
        } while (bytes[0] >= limit);
        return bytes[0] % maximum;
    };
    const password = staffPasswordCharacterSets.map((set) => set[randomIndex(set.length)]);
    while (password.length < 20) password.push(characters[randomIndex(characters.length)]);
    for (let index = password.length - 1; index > 0; index -= 1) {
        const swapIndex = randomIndex(index + 1);
        [password[index], password[swapIndex]] = [password[swapIndex], password[index]];
    }
    return password.join('');
}

function GeneratedPasswordField({ id, label, buttonLabel, value, onChange }) {
    const [error, setError] = useState('');
    const generatePassword = () => {
        if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
            setError('Secure password generation is unavailable in this browser.');
            return;
        }
        onChange(generateStaffPassword());
        setError('');
    };

    return (
        <div className="grid min-w-0 gap-1.5">
            <label className="text-sm font-semibold text-slate-700" htmlFor={id}>{label}</label>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                <Input autoComplete="off" className="font-mono" id={id} name="password" placeholder="Click Generate password" readOnly value={value} />
                <ActionButton className="min-h-10 shrink-0" onClick={generatePassword} type="button">{buttonLabel}</ActionButton>
            </div>
            <p className="text-xs text-slate-500">{value ? 'Copy this password and share it with the staff member securely before saving.' : "Generate a password to set the staff member's login password."}</p>
            {error && <p className="text-xs font-semibold text-rose-700" role="alert">{error}</p>}
        </div>
    );
}

function ActionButton({ children, className = '', ...props }) {
    return <button className={`primary-gradient inline-flex min-h-9 items-center justify-center rounded-xl px-3 py-2 text-xs font-bold text-white shadow-sm transition disabled:opacity-60 ${className}`} {...props}>{children}</button>;
}

function Panel({ title, children, subtitle, action, allowOverflow = false, pinFooter = false }) {
    return (
        <section className={`min-w-0 ${pinFooter ? 'flex flex-col' : ''} ${allowOverflow ? 'overflow-visible' : 'overflow-hidden'} rounded-2xl border border-slate-200 bg-white shadow-sm`}>
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div><h2 className="font-bold text-slate-900">{title}</h2>{subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}</div>
                {action}
            </header>
            {children}
        </section>
    );
}

function Field({ label, children }) {
    return <label className="grid min-w-0 gap-1.5 text-sm font-semibold text-slate-700">{label}{children}</label>;
}

function Input({ className = '', ...props }) {
    return <input className={`min-h-10 min-w-0 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-100 ${className}`} {...props} />;
}

function Select({ children, ...props }) {
    return <select className="min-h-10 min-w-0 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-100" {...props}>{children}</select>;
}

function Form({ action, method = 'POST', children, className = '', encType, onSubmit }) {
    return (
        <form action={action} className={className} encType={encType} method="POST" onSubmit={onSubmit}>
            <input name="_token" type="hidden" value={csrf()} />
            {method !== 'POST' && <input name="_method" type="hidden" value={method} />}
            {children}
        </form>
    );
}

function EditModal({ title, onClose, children }) {
    useEffect(() => {
        const closeOnEscape = (event) => {
            if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', closeOnEscape);
        return () => window.removeEventListener('keydown', closeOnEscape);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-slate-950/50 p-4" onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
        }}>
            <section aria-labelledby="edit-modal-title" aria-modal="true" className="my-auto max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl" role="dialog">
                <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-slate-100 bg-white px-5 py-4">
                    <h2 className="text-lg font-bold text-slate-900" id="edit-modal-title">{title}</h2>
                    <button aria-label="Close edit dialog" className="grid size-9 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50" onClick={onClose} type="button">
                        <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" /></svg>
                    </button>
                </header>
                <div className="p-5">{children}</div>
            </section>
        </div>
    );
}

function Table({ headers, children, columnWidths }) {
    return (
        <div className="min-w-0 max-w-full flex-1 overflow-x-auto">
            <table className={`w-full min-w-[760px] text-left text-sm ${columnWidths ? 'table-fixed' : ''}`}>
                {columnWidths && <colgroup>{columnWidths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>}
                <thead className="bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-500"><tr>{headers.map((header) => <th className={`px-4 py-3 ${header === 'Trend' ? 'w-20 text-center' : ''}`} key={header}>{header}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">{children}</tbody>
            </table>
        </div>
    );
}

function PriceChangeIndicator({ change }) {
    const amount = Number(change);
    if (change === null || !Number.isFinite(amount)) {
        return <span aria-label="No previous price" className="text-slate-400" role="img">—</span>;
    }
    if (amount === 0) {
        return <span aria-label="No price change" className="text-slate-400" role="img">—</span>;
    }

    const increased = amount > 0;
    const label = increased ? 'Price increased' : 'Price decreased';
    return (
        <span
            aria-label={label}
            className={`inline-flex justify-center ${increased ? 'text-emerald-700' : 'text-rose-700'}`}
            role="img"
            title={`${label} by ${money(Math.abs(amount))}/L`}
        >
            <svg aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" viewBox="0 0 24 24">
                {increased
                    ? <path d="M12 19V5m-7 7 7-7 7 7" />
                    : <path d="M12 5v14m7-7-7 7-7-7" />}
            </svg>
        </span>
    );
}

function PageNavigation({ pagination, parameter, editablePage = false, showSinglePage = false, summary }) {
    if (!pagination || (pagination.last_page < 2 && (!showSinglePage || pagination.total === 0))) return null;
    const firstRecord = pagination.total
        ? (pagination.current_page - 1) * pagination.per_page + 1
        : 0;
    const lastRecord = Math.min(pagination.current_page * pagination.per_page, pagination.total);
    const pageUrl = (page) => {
        const url = new URL(window.location.href);
        if (page <= 1) url.searchParams.delete(parameter);
        else url.searchParams.set(parameter, page);
        return `${url.pathname}${url.search}${url.hash}`;
    };
    const goToPage = (event) => {
        event.preventDefault();
        const page = Number(new FormData(event.currentTarget).get('page'));
        if (Number.isInteger(page) && page >= 1 && page <= pagination.last_page) {
            window.location.assign(pageUrl(page));
        }
    };

    return (
        <nav aria-label="Pagination" className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs">
            <span className="text-slate-500">{summary || (editablePage
                ? `Showing ${firstRecord}–${lastRecord} of ${pagination.total}`
                : `Page ${pagination.current_page} of ${pagination.last_page} · ${pagination.total} records`)}</span>
            {editablePage ? (
                <div className="flex items-center gap-2">
                    <button aria-label="Previous page" className="grid size-9 place-items-center rounded-lg border border-slate-200 text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40" disabled={pagination.current_page <= 1} onClick={() => window.location.assign(pageUrl(pagination.current_page - 1))} title="Previous page" type="button">
                        <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6" /></svg>
                    </button>
                    <form className="flex items-center gap-2" onSubmit={goToPage}>
                        <label className="sr-only" htmlFor="transactions-page-number">Go to page</label>
                        <input aria-label="Go to page" className="h-9 w-16 rounded-lg border border-slate-200 px-2 text-center text-sm font-semibold text-slate-800 outline-none focus:border-rose-400 focus:ring-4 focus:ring-rose-100" defaultValue={pagination.current_page} id="transactions-page-number" max={pagination.last_page} min="1" name="page" required type="number" />
                        <span className="text-slate-500">of {pagination.last_page}</span>
                        <button className="rounded-lg border border-slate-200 px-3 py-2 font-bold text-slate-700 transition hover:bg-slate-50" type="submit">Go</button>
                    </form>
                    <button aria-label="Next page" className="grid size-9 place-items-center rounded-lg border border-slate-200 text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40" disabled={pagination.current_page >= pagination.last_page} onClick={() => window.location.assign(pageUrl(pagination.current_page + 1))} title="Next page" type="button">
                        <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6" /></svg>
                    </button>
                </div>
            ) : (
                <div className="flex gap-2">
                    {pagination.current_page > 1 && <a className="rounded-lg border border-slate-200 px-3 py-2 font-bold text-slate-700" href={pageUrl(pagination.current_page - 1)}>Previous</a>}
                    {pagination.current_page < pagination.last_page && <a className="rounded-lg border border-slate-200 px-3 py-2 font-bold text-slate-700" href={pageUrl(pagination.current_page + 1)}>Next</a>}
                </div>
            )}
        </nav>
    );
}

function Status({ children }) {
    const tone = String(children).toLowerCase();
    const styles = tone.includes('void') || tone.includes('reject') || tone.includes('inactive')
        ? 'bg-slate-100 text-slate-600'
        : tone.includes('pending') || tone.includes('active')
            ? 'bg-amber-50 text-amber-700'
            : 'bg-emerald-50 text-emerald-700';
    return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${styles}`}>{children}</span>;
}

function BranchField({ root }) {
    if (root.dataset.canSwitchBranch !== 'true') return null;
    return <input name="branch_id" type="hidden" value={root.dataset.activeBranchId || ''} />;
}

function SalesTable({ sales, emptyMessage = 'No sales recorded in this database yet.' }) {
    const [editingSaleId, setEditingSaleId] = useState(null);
    const editingSale = sales.find((sale) => sale.id === editingSaleId);
    return (
        <>
            <div className="grid gap-3 p-3 lg:hidden">
                {sales.map((sale) => <article className="min-w-0 rounded-xl border border-slate-200 p-3" key={sale.id}>
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                            <p className="break-words text-sm font-bold text-slate-900">{sale.receipt || `Sale #${sale.id}`} · {sale.fuel}</p>
                            <p className="mt-1 break-words text-xs text-slate-500">{sale.branch} · {sale.pump} / {sale.nozzle}</p>
                        </div>
                        <Status>{sale.status}</Status>
                    </div>
                    <div className="mt-3 grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
                        <div className="min-w-0"><p className="text-[11px] font-semibold text-slate-500">Date &amp; time</p><p className="mt-1 break-words text-xs text-slate-700">{dateTime(sale.sold_at)}</p></div>
                        <div className="min-w-0"><p className="text-[11px] font-semibold text-slate-500">Recorded by</p><p className="mt-1 break-words text-xs text-slate-700">{sale.recorder}</p></div>
                        <div><p className="text-[11px] font-semibold text-slate-500">Liters</p><p className="mt-1 text-xs text-slate-700">{liters(sale.liters)}</p></div>
                        <div><p className="text-[11px] font-semibold text-slate-500">Amount</p><p className="mt-1 text-xs font-bold text-slate-800">{money(sale.amount)}</p></div>
                        {sale.is_imported && <p className="col-span-2 text-[11px] font-bold text-slate-500 sm:col-span-3">Imported · read-only</p>}
                    </div>
                    {sale.void_reason && <div className="mt-3 min-w-0 rounded-lg bg-slate-50 p-3">
                        <p className="text-xs font-semibold text-slate-500">Void reason</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">{sale.void_reason}</p>
                    </div>}
                    {sale.correction_reason && <div className="mt-3 min-w-0 rounded-lg bg-slate-50 p-3">
                        <p className="text-xs font-semibold text-slate-500">Correction reason</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">{sale.correction_reason}</p>
                    </div>}
                    {sale.can_edit && <div className="mt-3 flex justify-end">
                        <button aria-label="Edit sale" className="grid size-9 place-items-center rounded-lg border border-violet-200 text-violet-600 transition hover:bg-violet-50" onClick={() => setEditingSaleId(sale.id)} title="Edit" type="button">
                            <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" /></svg>
                        </button>
                    </div>}
                </article>)}
                {!sales.length && <p className="py-8 text-center text-sm text-slate-500">{emptyMessage}</p>}
            </div>
            <div className="hidden lg:block">
                <Table headers={['Receipt', 'Fuel', 'Branch · pump/nozzle', 'Date & time', 'Recorded by', 'Liters', 'Amount', 'Source / status / reason', 'Actions']}>
                    {sales.map((sale) => (
                        <tr key={sale.id}>
                            <td className="px-4 py-3 font-semibold">{sale.receipt || `Sale #${sale.id}`}</td>
                            <td className="px-4 py-3">{sale.fuel}</td>
                            <td className="px-4 py-3">{sale.branch} · {sale.pump} / {sale.nozzle}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{dateTime(sale.sold_at)}</td>
                            <td className="px-4 py-3">{sale.recorder}</td>
                            <td className="px-4 py-3">{liters(sale.liters)}</td>
                            <td className="px-4 py-3 font-bold">{money(sale.amount)}</td>
                            <td className="px-4 py-3"><div className="grid min-w-0 justify-items-start gap-1"><Status>{sale.status}</Status>{sale.void_reason && <p className="max-w-full whitespace-pre-wrap break-words text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">Void reason: {sale.void_reason}</p>}{sale.correction_reason && <p className="max-w-full whitespace-pre-wrap break-words text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">Correction reason: {sale.correction_reason}</p>}{sale.is_imported && <span className="text-[10px] font-bold text-slate-500">Imported · read-only</span>}</div></td>
                            <td className="px-4 py-3">
                                {sale.can_edit ? <button aria-label="Edit sale" className="grid size-9 place-items-center rounded-lg border border-violet-200 text-violet-600 transition hover:bg-violet-50" onClick={() => setEditingSaleId(sale.id)} title="Edit" type="button">
                                    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" /></svg>
                                </button> : <span className="text-xs text-slate-400">{sale.is_imported ? 'Locked' : '—'}</span>}
                            </td>
                        </tr>
                    ))}
                    {!sales.length && <tr><td className="px-4 py-8 text-center text-slate-500" colSpan="9">{emptyMessage}</td></tr>}
                </Table>
            </div>
            {editingSale && <EditModal onClose={() => setEditingSaleId(null)} title={`Edit sale · ${editingSale.receipt || `Sale #${editingSale.id}`}`}>
                <Form action={`/sales/${editingSale.id}`} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <Field label="Receipt number"><Input defaultValue={editingSale.receipt ?? ''} maxLength="100" name="receipt_number" /></Field>
                        <Field label="Liters"><Input defaultValue={editingSale.liters} min="0.001" name="liters" required step="0.001" type="number" /></Field>
                        <Field label="Payment method"><Select defaultValue={editingSale.payment_method || ''} name="payment_method"><option value="">Not specified</option><option value="cash">Cash</option><option value="card">Card</option><option value="ewallet">E-wallet</option><option value="other">Other</option></Select></Field>
                        <Field label="Reason"><Input maxLength="2000" name="reason" placeholder="Required for audit" required /></Field>
                        <div className="flex flex-wrap items-end gap-2 sm:col-span-2 xl:col-span-4">
                            <ActionButton name="_method" type="submit" value="PUT">Save correction</ActionButton>
                            <ActionButton formAction={`/sales/${editingSale.id}/void`} type="submit">Void and reverse stock</ActionButton>
                        </div>
                </Form>
            </EditModal>}
        </>
    );
}

function Dashboard({ data, userName }) {
    const summary = data.summary;
    const recentSales = data.sales;

    const fuelSummary = data.inventory.reduce((products, tank) => {
        const current = products.get(tank.fuel) || {
            fuel: tank.fuel,
            stock: 0,
            capacity: 0,
            minimum: 0,
        };
        current.stock += tank.stock_liters;
        current.capacity += tank.capacity_liters;
        current.minimum += tank.low_stock_threshold_liters ?? 0;
        products.set(tank.fuel, current);
        return products;
    }, new Map());
    const fuelCards = [...fuelSummary.values()].sort((left, right) => compareFuelNames(left.fuel, right.fuel));
    const chartMaximum = Math.max(1, ...fuelCards.map((fuel) => fuel.capacity));
    const fuelTone = (index) => [
        { icon: 'text-emerald-700', soft: 'bg-emerald-50', label: 'text-emerald-800' },
        { icon: 'text-rose-700', soft: 'bg-rose-50', label: 'text-rose-800' },
        { icon: 'text-amber-600', soft: 'bg-amber-50', label: 'text-amber-800' },
    ][index % 3];

    return (
        <div className="grid min-w-0 gap-5">
            <div>
                <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">Dashboard</h1>
                <p className="mt-1 text-sm text-slate-500">Welcome back, {userName}. Current fuel stock: {liters(summary.stock_liters)}.</p>
            </div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {fuelCards.map((fuel, index) => {
                    const tone = fuelTone(index);
                    const low = fuel.minimum > 0 && fuel.stock <= fuel.minimum;
                    return (
                        <article className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:gap-4 sm:p-5" key={fuel.fuel}>
                            <span className={`grid size-12 shrink-0 place-items-center rounded-xl ${tone.soft} ${tone.icon}`} aria-hidden="true">
                                <svg className="size-8" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 32 32">
                                    <path d="M7 27V6a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v21M5 27h19M9 8h11v7H9zM22 10h3l3 4v9a2 2 0 0 1-4 0v-5h-2" />
                                </svg>
                            </span>
                            <div className="min-w-0">
                                <p className={`text-xs font-bold ${tone.label}`}>{fuel.fuel}</p>
                                <p className="truncate text-xl font-extrabold tracking-tight text-slate-900">{liters(fuel.stock)}</p>
                                <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${low ? 'bg-rose-100 text-rose-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                    {low ? 'Low stock' : 'In stock'}
                                </span>
                            </div>
                        </article>
                    );
                })}
                {!fuelCards.length && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">No fuel inventory is configured for this branch.</p>}
            </div>
            <div className="grid min-w-0 items-stretch gap-5 xl:grid-cols-2">
                <Panel title="Fuel inventory level" subtitle="Current stock compared with configured low-stock thresholds">
                    <div className="grid min-h-64 grid-cols-2 items-end gap-3 px-4 pb-5 pt-4 sm:grid-cols-3 sm:gap-5 sm:px-6">
                        {fuelCards.map((fuel, index) => {
                            const tone = fuelTone(index);
                            const stockHeight = Math.max(fuel.stock > 0 ? 3 : 0, fuel.stock / chartMaximum * 100);
                            const minimumHeight = fuel.minimum > 0 ? Math.max(2, fuel.minimum / chartMaximum * 100) : 0;
                            return (
                                <div className="grid min-w-0 gap-2 text-center" key={fuel.fuel}>
                                    <div className="flex h-44 items-end justify-center gap-2 border-b border-slate-200 px-2">
                                        <div aria-label={`${fuel.fuel} current stock ${liters(fuel.stock)}`} className="w-8 max-w-[42%] rounded-t-md bg-blue-600" style={{ height: `${Math.min(100, stockHeight)}%` }} title={`Current stock: ${liters(fuel.stock)}`} />
                                        <div aria-label={`${fuel.fuel} low-stock threshold ${liters(fuel.minimum)}`} className="w-8 max-w-[42%] rounded-t-md bg-slate-300" style={{ height: `${Math.min(100, minimumHeight)}%` }} title={`Low-stock threshold: ${liters(fuel.minimum)}`} />
                                    </div>
                                    <strong className="truncate text-xs text-slate-700">{fuel.fuel}</strong>
                                    <span className="text-[10px] text-slate-500">{liters(fuel.stock)} on hand</span>
                                </div>
                            );
                        })}
                        {!fuelCards.length && <p className="col-span-full self-center py-10 text-center text-sm text-slate-500">No stock data to chart.</p>}
                    </div>
                    <div className="flex flex-wrap gap-4 border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
                        <span className="flex items-center gap-2"><i className="size-2.5 rounded-sm bg-blue-600" />Current stock</span>
                        <span className="flex items-center gap-2"><i className="size-2.5 rounded-sm bg-slate-300" />Low-stock threshold</span>
                    </div>
                </Panel>
                <Panel pinFooter title="Recent transactions" subtitle="Latest recorded sales">
                    <Table headers={['Date', 'Fuel', 'Branch', 'Liters', 'Amount']}>
                        {recentSales.map((sale) => (
                            <tr key={sale.id}>
                                <td className="whitespace-nowrap px-4 py-3 text-xs">{dateTime(sale.sold_at)}</td>
                                <td className="px-4 py-3 font-semibold">{sale.fuel}</td>
                                <td className="px-4 py-3">{sale.branch}</td>
                                <td className="whitespace-nowrap px-4 py-3">{liters(sale.liters)}</td>
                                <td className="whitespace-nowrap px-4 py-3 font-bold">{money(sale.amount)}</td>
                            </tr>
                        ))}
                        {!data.sales.length && <tr><td className="px-4 py-8 text-center text-slate-500" colSpan="5">No sales recorded in this branch yet.</td></tr>}
                    </Table>
                    <PageNavigation editablePage pagination={data.pagination.sales} parameter="sales_page" showSinglePage summary={`Showing ${data.pagination.sales.total ? (data.pagination.sales.current_page - 1) * data.pagination.sales.per_page + 1 : 0}–${Math.min(data.pagination.sales.current_page * data.pagination.sales.per_page, data.pagination.sales.total)} of ${data.pagination.sales.total}`} />
                </Panel>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                    ['Sales this month', money(summary.month_sales)],
                    ['Fuel dispensed this month', liters(summary.month_liters)],
                    ['Transactions this month', summary.month_transaction_count],
                    ['Pending reviews this month', summary.pending_deliveries + summary.pending_adjustments],
                ].map(([label, value]) => <article className="rounded-xl border border-slate-200 bg-white p-4" key={label}><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-1 text-lg font-extrabold text-slate-900">{value}</p></article>)}
            </div>
        </div>
    );
}

function Inventory({ data, isOwner, root }) {
    const [stockTankId, setStockTankId] = useState(null);
    const [adjustmentTankId, setAdjustmentTankId] = useState(null);
    const [approvalTankId, setApprovalTankId] = useState(null);
    const [historyDialog, setHistoryDialog] = useState(() => (
        new URLSearchParams(window.location.search).get('inventory_dialog') === 'inventory' ? 'inventory' : null
    ));
    const branchName = data.branches.find((branch) => branch.id === data.active_branch_id)?.name;
    const highlightedTankId = new URLSearchParams(window.location.search).get('highlight_tank');
    const highlightedTank = data.inventory.find((tank) => String(tank.id) === highlightedTankId);
    const stockTank = data.inventory.find((tank) => tank.id === stockTankId);
    const adjustmentTank = data.inventory.find((tank) => tank.id === adjustmentTankId);
    const approvalTank = data.inventory.find((tank) => tank.id === approvalTankId);
    const activeTankIdsWithNozzles = new Set(data.pumps.flatMap((pump) => (
        pump.is_active
            ? pump.nozzles.filter((nozzle) => nozzle.is_active).map((nozzle) => nozzle.tank_id)
            : []
    )));
    const activePumps = data.pumps
        .filter((pump) => pump.is_active)
        .map((pump) => ({
            ...pump,
            nozzles: pump.nozzles.filter((nozzle) => nozzle.is_active)
                .map((nozzle) => ({
                    ...nozzle,
                    tankRecord: data.inventory.find((tank) => tank.id === nozzle.tank_id),
                }))
                .filter((nozzle) => nozzle.tankRecord),
        }))
        .filter((pump) => pump.nozzles.length);
    const unconnectedTanks = data.inventory.filter((tank) => (
        tank.is_active && !activeTankIdsWithNozzles.has(tank.id)
    ));
    const fuelSummary = data.inventory.reduce((groups, tank) => {
        const group = groups.get(tank.fuel) || {
            fuel: tank.fuel,
            stock: 0,
            capacity: 0,
            minimum: 0,
            tankCount: 0,
            activeCount: 0,
        };
        group.stock += tank.stock_liters;
        group.capacity += tank.capacity_liters;
        group.minimum += tank.low_stock_threshold_liters ?? 0;
        group.tankCount += 1;
        if (tank.is_active) group.activeCount += 1;
        groups.set(tank.fuel, group);
        return groups;
    }, new Map());
    const fuels = [...fuelSummary.values()].sort((left, right) => compareFuelNames(left.fuel, right.fuel));
    const tones = [
        { icon: 'bg-emerald-50 text-emerald-700', bar: 'bg-emerald-600', value: 'text-emerald-700' },
        { icon: 'bg-rose-50 text-rose-700', bar: 'bg-rose-600', value: 'text-rose-700' },
        { icon: 'bg-amber-50 text-amber-700', bar: 'bg-amber-500', value: 'text-amber-700' },
    ];
    function openHistoryDialog(dialog) {
        const url = new URL(window.location.href);
        url.searchParams.set('inventory_dialog', dialog);
        window.history.replaceState({}, '', url.toString());
        setHistoryDialog(dialog);
    }

    function closeHistoryDialog() {
        const url = new URL(window.location.href);
        url.searchParams.delete('inventory_dialog');
        window.history.replaceState({}, '', url.toString());
        setHistoryDialog(null);
    }

    function TankActionCard({ tank, nozzle }) {
        const percent = tank.capacity_liters > 0
            ? Math.max(0, Math.min(100, tank.stock_liters / tank.capacity_liters * 100))
            : 0;
        return (
            <article className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <p className="font-bold text-slate-900">{tank.code} · <span className={fuelTextTone(tank.fuel)}>{tank.fuel}</span></p>
                        <p className="mt-1 text-xs font-medium text-slate-500">{tank.branch} · {tank.capacity_liters.toLocaleString('en-PH')} L capacity{nozzle ? ` · ${nozzle.code}` : ''}</p>
                    </div>
                    <div className="flex items-center gap-3">
                        <strong className="text-sm text-slate-800">{liters(tank.stock_liters)}</strong>
                        {isOwner && <button className="min-h-9 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-900 transition hover:bg-amber-100" onClick={() => setApprovalTankId(tank.id)} type="button">
                            Approvals ({(tank.pending_delivery_count ?? 0) + (tank.pending_adjustment_count ?? 0)})
                        </button>}
                    </div>
                </div>
                <div aria-label={`${tank.code} stock level`} className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className={`h-full rounded-full ${fuelBarTone(tank.fuel)}`} style={{ width: `${percent}%` }} />
                </div>
                {isOwner && <div className="mt-4 flex flex-wrap gap-2">
                    <ActionButton onClick={() => setStockTankId(tank.id)} type="button">＋ Add stock</ActionButton>
                    <button className="min-h-9 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50" onClick={() => setAdjustmentTankId(tank.id)} type="button">Adjust stock</button>
                </div>}
            </article>
        );
    }

    return (
        <>
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
                <div><h1 className="text-3xl font-extrabold text-slate-900">Fuel inventory</h1><p className="mt-1 text-sm text-slate-500">Monitor current fuel stock{branchName ? ` at ${branchName}` : ''}.</p></div>
                <div className="flex flex-wrap gap-2">
                    <button className="min-h-10 rounded-xl border-2 border-slate-300 bg-white px-4 py-2 text-sm font-extrabold text-slate-700 transition hover:bg-slate-50" onClick={() => openHistoryDialog('inventory')} type="button">Inventory details</button>
                    <a className="inline-flex min-h-10 items-center rounded-xl border-2 border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50" href="/setup">Manage tanks</a>
                </div>
            </div>
            {highlightedTank && <section aria-labelledby="notification-tank-title" className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4">
                <p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Low-stock notification</p>
                <h2 className="mt-1 font-bold text-slate-900" id="notification-tank-title">{highlightedTank.branch} · {highlightedTank.code} · {highlightedTank.fuel}</h2>
                <p className="mt-1 text-sm text-slate-600">Current stock: {liters(highlightedTank.stock_liters)} · Alert threshold: {highlightedTank.low_stock_threshold_liters === null ? 'Not set' : liters(highlightedTank.low_stock_threshold_liters)}</p>
            </section>}
            <div className="mb-5 grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {fuels.map((fuel, index) => {
                    const tone = tones[index % tones.length];
                    const percent = fuel.capacity > 0 ? Math.max(0, Math.min(100, fuel.stock / fuel.capacity * 100)) : 0;
                    const low = fuel.minimum > 0 && fuel.stock <= fuel.minimum;
                    return (
                        <article className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" key={fuel.fuel}>
                            <div className="flex items-center gap-3">
                                <span className={`grid size-11 shrink-0 place-items-center rounded-lg ${tone.icon}`} aria-hidden="true">
                                    <svg className="size-7" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 32 32">
                                        <path d="M7 27V6a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v21M5 27h19M9 8h11v7H9zM22 10h3l3 4v9a2 2 0 0 1-4 0v-5h-2" />
                                    </svg>
                                </span>
                                <div className="min-w-0 flex-1">
                                    <p className={`text-xs font-bold ${tone.value}`}>{fuel.fuel}</p>
                                    <p className="truncate text-xl font-extrabold text-slate-900">{liters(fuel.stock)}</p>
                                </div>
                                <strong className="shrink-0 text-xs text-slate-600">{percent.toFixed(0)}%</strong>
                            </div>
                            <div aria-label={`${fuel.fuel} tank capacity usage`} className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
                                <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${percent}%` }} />
                            </div>
                            <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                                <span>{fuel.activeCount} active {fuel.activeCount === 1 ? 'tank' : 'tanks'}</span>
                                <span className={`font-bold ${low ? 'text-rose-700' : 'text-emerald-700'}`}>{low ? 'Low stock' : 'In stock'}</span>
                            </div>
                        </article>
                    );
                })}
                {!fuels.length && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">No tank data found for this branch.</p>}
            </div>
            <Panel
                title="Pump and nozzle stock"
                subtitle="View stock by connected tank and record deliveries or stock corrections."
            >
                <div className="grid gap-4 p-5">
                    {activePumps.map((pump) => <section className="rounded-xl border border-slate-200 p-4" key={pump.id}>
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-bold text-slate-900">{pump.label || pump.code}</h3>
                            <span className="text-xs text-slate-500">{pump.branch} · {pump.code}</span>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                            {pump.nozzles.map((nozzle) => <TankActionCard key={nozzle.id} nozzle={nozzle} tank={nozzle.tankRecord} />)}
                        </div>
                    </section>)}
                    {unconnectedTanks.length > 0 && <section>
                        <h3 className="mb-3 text-sm font-bold text-slate-700">Tanks without an active nozzle</h3>
                        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                            {unconnectedTanks.map((tank) => <TankActionCard key={tank.id} tank={tank} />)}
                        </div>
                    </section>}
                    {!activePumps.length && !unconnectedTanks.length && <p className="py-5 text-center text-sm text-slate-500">No active tanks are configured for this branch.</p>}
                </div>
            </Panel>
            {data.inventory.some((tank) => !tank.is_active) && (
                <p className="mt-3 text-xs text-slate-500">Archived tanks remain included in the stock and capacity totals for audit visibility.</p>
            )}
            {stockTank && isOwner && <EditModal onClose={() => setStockTankId(null)} title={`Add stock · ${stockTank.code}`}>
                <p className="mb-4 text-sm leading-6 text-slate-600">This creates a pending delivery record. Stock is added to the inventory ledger after approval.</p>
                <Form action="/deliveries" className="grid gap-4 sm:grid-cols-2">
                    <input name="fuel_tank_id" type="hidden" value={stockTank.id} />
                    <Field label="Tank"><p className="flex min-h-10 items-center rounded-xl bg-slate-50 px-3 text-sm font-semibold text-slate-700">{stockTank.branch} · {stockTank.code} · {stockTank.fuel}</p></Field>
                    <Field label="Delivered liters"><Input min="0.001" name="delivered_liters" required step="0.001" type="number" /></Field>
                    <Field label="Cost per liter"><Input min="0" name="cost_per_liter" required step="0.01" type="number" /></Field>
                    <Field label="Supplier"><Input maxLength="255" name="supplier_name" /></Field>
                    <Field label="Reference"><Input maxLength="100" name="delivery_reference" /></Field>
                    <Field label="Received at"><Input defaultValue={localDateTime()} max={localDateTime()} name="received_at" required type="datetime-local" /></Field>
                    <div className="flex items-end justify-end"><ActionButton className="min-h-10 px-4 text-sm" type="submit">Submit stock-in</ActionButton></div>
                </Form>
            </EditModal>}
            {adjustmentTank && isOwner && <EditModal onClose={() => setAdjustmentTankId(null)} title={`Adjust stock · ${adjustmentTank.code}`}>
                <p className="mb-4 text-sm leading-6 text-slate-600">Enter a positive quantity to add stock or a negative quantity to remove stock. Every request requires a reason and is recorded for review.</p>
                <Form action="/adjustments" className="grid gap-4 sm:grid-cols-2">
                    <input name="fuel_tank_id" type="hidden" value={adjustmentTank.id} />
                    <Field label="Tank"><p className="flex min-h-10 items-center rounded-xl bg-slate-50 px-3 text-sm font-semibold text-slate-700">{adjustmentTank.branch} · {adjustmentTank.code} · {adjustmentTank.fuel}</p></Field>
                    <Field label="Quantity change (L)"><Input name="quantity_change_liters" required step="0.001" type="number" /></Field>
                    <Field label="Reason"><Input maxLength="1000" name="reason" required /></Field>
                    <div className="flex items-end justify-end"><ActionButton className="min-h-10 px-4 text-sm" type="submit">Submit adjustment</ActionButton></div>
                </Form>
            </EditModal>}
            {approvalTank && isOwner && <TankApprovalDialog key={approvalTank.id} root={root} tank={approvalTank} onClose={() => setApprovalTankId(null)} />}
            {historyDialog === 'inventory' && <EditModal onClose={closeHistoryDialog} title="Inventory details">
                <Panel title="Inventory details" subtitle="Stock and minimum levels are totaled by fuel type for the selected branch">
                    <Table headers={['Fuel type', 'Current stock', 'Minimum level', 'Status']}>
                        {fuels.map((fuel) => {
                            const low = fuel.activeCount > 0 && fuel.minimum > 0 && fuel.stock <= fuel.minimum;
                            const status = fuel.activeCount === 0 ? 'Archived' : low ? 'Low stock' : 'In stock';
                            return (
                                <tr key={fuel.fuel}>
                                    <td className="px-4 py-3 font-semibold text-slate-900">
                                        {fuel.fuel}
                                        <small className="mt-1 block text-xs font-normal text-slate-500">{fuel.activeCount} active · {fuel.tankCount} total tanks</small>
                                    </td>
                                    <td className="px-4 py-3 font-semibold">{liters(fuel.stock)}</td>
                                    <td className="px-4 py-3">{liters(fuel.minimum)}</td>
                                    <td className="px-4 py-3"><Status>{status}</Status></td>
                                </tr>
                            );
                        })}
                        {!fuels.length && <tr><td className="px-4 py-8 text-center text-slate-500" colSpan="4">No inventory records for this branch.</td></tr>}
                    </Table>
                </Panel>
            </EditModal>}
        </>
    );
}

function InventoryHistory({ data, root }) {
    return (
        <>
            <div className="mb-6">
                <p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Inventory ledger</p>
                <h1 className="text-3xl font-extrabold text-slate-900">Delivery records &amp; adjustment history</h1>
                <p className="mt-1 text-sm text-slate-500">Read-only records of stock deliveries and adjustments for the selected branch.</p>
            </div>
            <div className="grid gap-5">
                <Deliveries data={data} historyOnly root={root} />
                <Adjustments data={data} historyOnly root={root} />
            </div>
        </>
    );
}

function TankApprovalDialog({ root, tank, onClose }) {
    const [reviewData, setReviewData] = useState(null);
    const [error, setError] = useState('');
    const [deliveryPage, setDeliveryPage] = useState(1);
    const [adjustmentPage, setAdjustmentPage] = useState(1);

    useEffect(() => {
        let cancelled = false;
        const url = new URL(root.dataset.workspaceUrl, window.location.origin);
        url.searchParams.set('review_tank_id', String(tank.id));
        url.searchParams.set('per_page', '10');
        url.searchParams.set('deliveries_page', String(deliveryPage));
        url.searchParams.set('adjustments_page', String(adjustmentPage));
        requestJson(url)
            .then((response) => {
                if (!cancelled) setReviewData(response);
            })
            .catch((loadError) => {
                if (!cancelled) setError(loadError.message);
            });
        return () => { cancelled = true; };
    }, [root, tank.id, deliveryPage, adjustmentPage]);

    return (
        <EditModal onClose={onClose} title={`Stock approvals · ${tank.code}`}>
            <p className="mb-4 text-sm text-slate-600">Review requests for {tank.branch} · {tank.code} ({tank.fuel}). Approving a request posts its stock movement to the inventory ledger.</p>
            {error && <p className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">Could not load approvals: {error}</p>}
            {!reviewData && !error && <p className="py-8 text-center text-sm text-slate-500">Loading pending approvals…</p>}
            {reviewData && <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Stock-in approvals" subtitle={`${reviewData.pagination.deliveries.total} pending`}>
                    <div className="grid gap-3 p-4">
                        {reviewData.deliveries.map((delivery) => <article className="rounded-xl border border-slate-200 p-3" key={delivery.id}>
                            <div className="flex flex-wrap justify-between gap-2"><strong className="text-sm text-slate-900">{liters(delivery.liters)}</strong><Status>{delivery.status}</Status></div>
                            <p className="mt-1 text-xs text-slate-600">{delivery.supplier || 'Supplier not specified'} · {money(delivery.total_cost)}</p>
                            {delivery.reference && <p className="mt-1 text-xs text-slate-500">Reference: {delivery.reference}</p>}
                            <p className="mt-1 text-xs text-slate-500">Received {dateTime(delivery.received_at)} · Requested by {delivery.recorder}</p>
                            <div className="mt-3 flex gap-2">
                                <Form action={`/deliveries/${delivery.id}/approve`}><ActionButton className="bg-emerald-700 hover:bg-emerald-800" type="submit">Approve stock-in</ActionButton></Form>
                                <Form action={`/deliveries/${delivery.id}/reject`}><input name="review_notes" type="hidden" value="Rejected by reviewer from tank approvals." /><button className="min-h-9 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50" type="submit">Reject</button></Form>
                            </div>
                        </article>)}
                        {!reviewData.deliveries.length && <p className="py-5 text-center text-sm text-slate-500">No stock-in approvals are waiting for this tank.</p>}
                    </div>
                    <ApprovalPagination pagination={reviewData.pagination.deliveries} onPageChange={setDeliveryPage} />
                </Panel>
                <Panel title="Adjustment approvals" subtitle={`${reviewData.pagination.adjustments.total} pending`}>
                    <div className="grid gap-3 p-4">
                        {reviewData.adjustments.map((adjustment) => <article className="rounded-xl border border-slate-200 p-3" key={adjustment.id}>
                            <div className="flex flex-wrap justify-between gap-2"><strong className="text-sm text-slate-900">{liters(adjustment.quantity_change_liters)}</strong><Status>{adjustment.status}</Status></div>
                            <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">{adjustment.reason}</p>
                            <p className="mt-1 text-xs text-slate-500">Requested by {adjustment.requester} · {dateTime(adjustment.requested_at)}</p>
                            <div className="mt-3 flex gap-2">
                                <Form action={`/adjustments/${adjustment.id}/approve`}><ActionButton className="bg-emerald-700 hover:bg-emerald-800" type="submit">Approve adjustment</ActionButton></Form>
                                <Form action={`/adjustments/${adjustment.id}/reject`}><input name="review_notes" type="hidden" value="Rejected by reviewer from tank approvals." /><button className="min-h-9 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50" type="submit">Reject</button></Form>
                            </div>
                        </article>)}
                        {!reviewData.adjustments.length && <p className="py-5 text-center text-sm text-slate-500">No adjustment approvals are waiting for this tank.</p>}
                    </div>
                    <ApprovalPagination pagination={reviewData.pagination.adjustments} onPageChange={setAdjustmentPage} />
                </Panel>
            </div>}
        </EditModal>
    );
}

function ApprovalPagination({ pagination, onPageChange }) {
    if (pagination.last_page < 2) return null;

    return (
        <nav aria-label="Approval request pages" className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs">
            <span className="text-slate-500">Page {pagination.current_page} of {pagination.last_page}</span>
            <div className="flex gap-2">
                <button className="rounded-lg border border-slate-200 px-3 py-2 font-bold text-slate-700 disabled:opacity-40" disabled={pagination.current_page <= 1} onClick={() => onPageChange((page) => page - 1)} type="button">Previous</button>
                <button className="rounded-lg border border-slate-200 px-3 py-2 font-bold text-slate-700 disabled:opacity-40" disabled={pagination.current_page >= pagination.last_page} onClick={() => onPageChange((page) => page + 1)} type="button">Next</button>
            </div>
        </nav>
    );
}

function Transactions({ data, isOwner }) {
    const [query, setQuery] = useState('');
    const filtered = useMemo(() => data.sales.filter((sale) => `${sale.receipt || `Sale #${sale.id}`} ${sale.fuel} ${sale.branch} ${sale.pump} ${sale.nozzle} ${sale.recorder}`.toLowerCase().includes(query.toLowerCase())), [data.sales, query]);
    const filteredCreditSales = useMemo(() => (data.credit_sales ?? []).filter((sale) => `${sale.receipt || `Sale #${sale.id}`} ${sale.customer} ${sale.fuel} ${sale.branch} ${sale.pump} ${sale.nozzle} ${sale.tank} ${sale.recorder}`.toLowerCase().includes(query.toLowerCase())), [data.credit_sales, query]);
    const hasSearchQuery = query.trim().length > 0;
    const resultCount = hasSearchQuery
        ? `${filtered.length} matching ${filtered.length === 1 ? 'sale' : 'sales'} on this page`
        : `${filtered.length} records on this page`;
    const paginationSummary = hasSearchQuery
        ? `${filtered.length} matching ${filtered.length === 1 ? 'sale' : 'sales'} on this page · ${data.pagination.sales.total} total records`
        : undefined;
    const mySalesOnly = new URLSearchParams(window.location.search).get('my_sales') === '1';
    const salesFilterUrl = () => {
        const url = new URL(window.location.href);
        if (mySalesOnly) url.searchParams.delete('my_sales');
        else url.searchParams.set('my_sales', '1');
        url.searchParams.delete('sales_page');
        return `${url.pathname}${url.search}${url.hash}`;
    };
    return (
        <>
            <div className="mb-6"><p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Activity ledger</p><h1 className="text-3xl font-extrabold text-slate-900">Transactions</h1><p className="mt-1 text-sm text-slate-500">Imported transactions are marked read-only and cannot be changed or voided.</p></div>
            <div className="grid gap-5">
                <Panel allowOverflow pinFooter title="Sales" subtitle={`${resultCount} · ${data.pagination.sales.total} total`} action={<div className="flex flex-wrap items-center gap-3"><Input aria-label="Search sales on this page" onChange={(event) => setQuery(event.target.value)} placeholder="Search this page…" value={query} />{!isOwner && <a className="whitespace-nowrap text-xs font-bold text-rose-700 hover:text-rose-900" href={salesFilterUrl()}>{mySalesOnly ? 'Show all branch sales' : 'My sales'}</a>}</div>}>
                    <SalesTable sales={filtered} emptyMessage={hasSearchQuery ? 'No sales match your search on this page.' : undefined} />
                    <PageNavigation editablePage pagination={data.pagination.sales} parameter="sales_page" showSinglePage summary={paginationSummary} />
                </Panel>
                <Panel allowOverflow pinFooter title="Credit sales" subtitle={`${data.credit_sales?.length ?? 0} records on this page · ${data.pagination.credit_sales.total} total`}>
                    <div className="grid gap-3 p-3 lg:hidden">
                        {filteredCreditSales.map((sale) => <article className="min-w-0 rounded-xl border border-slate-200 p-3" key={sale.id}>
                            <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="break-words text-sm font-bold text-slate-900">{sale.customer}</p>
                                    {sale.agreement_reference && <p className="mt-1 break-words text-xs text-slate-500">{sale.agreement_reference}</p>}
                                </div>
                                <Status>{sale.status}</Status>
                            </div>
                            <p className="mt-2 break-words text-xs text-slate-600">{sale.branch} · {sale.pump} / {sale.nozzle} / {sale.tank}</p>
                            <div className="mt-3 grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
                                <div><p className="text-[11px] font-semibold text-slate-500">Fuel</p><p className="mt-1 text-xs text-slate-700">{sale.fuel}</p></div>
                                <div className="min-w-0"><p className="text-[11px] font-semibold text-slate-500">Date &amp; time</p><p className="mt-1 break-words text-xs text-slate-700">{dateTime(sale.sold_at)}</p></div>
                                <div><p className="text-[11px] font-semibold text-slate-500">Liters</p><p className="mt-1 text-xs text-slate-700">{liters(sale.liters)}</p></div>
                                <div><p className="text-[11px] font-semibold text-slate-500">Amount</p><p className="mt-1 text-xs font-bold text-slate-800">{money(sale.amount)}</p></div>
                                <div><p className="text-[11px] font-semibold text-slate-500">Balance</p><p className="mt-1 text-xs text-slate-700">{sale.balance === null ? '—' : money(sale.balance)}</p></div>
                                <div><p className="text-[11px] font-semibold text-slate-500">Monthly due date</p><p className="mt-1 text-xs text-slate-700">{dateOnly(sale.pending_payment_date)}</p></div>
                            </div>
                            {sale.void_reason && <div className="mt-3 min-w-0 rounded-lg bg-slate-50 p-3">
                                <p className="text-xs font-semibold text-slate-500">Void reason</p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">{sale.void_reason}</p>
                            </div>}
                            {sale.correction_reason && <div className="mt-3 min-w-0 rounded-lg bg-slate-50 p-3">
                                <p className="text-xs font-semibold text-slate-500">Correction reason</p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">{sale.correction_reason}</p>
                            </div>}
                        </article>)}
                        {!filteredCreditSales.length && <p className="py-8 text-center text-sm text-slate-500">{hasSearchQuery ? 'No credit sales match your search on this page.' : 'No credit sales recorded.'}</p>}
                    </div>
                    <div className="hidden lg:block">
                        <Table headers={['Customer', 'Fuel', 'Branch · pump/nozzle/tank', 'Date & time', 'Liters', 'Amount', 'Balance', 'Monthly due date', 'Status / reason']}>
                            {filteredCreditSales.map((sale) => <tr key={sale.id}>
                                <td className="px-4 py-3"><strong>{sale.customer}</strong>{sale.agreement_reference && <small className="mt-1 block text-xs text-slate-500">{sale.agreement_reference}</small>}</td>
                                <td className="px-4 py-3">{sale.fuel}</td>
                                <td className="px-4 py-3">{sale.branch} · {sale.pump} / {sale.nozzle} / {sale.tank}</td>
                                <td className="whitespace-nowrap px-4 py-3">{dateTime(sale.sold_at)}</td>
                                <td className="px-4 py-3">{liters(sale.liters)}</td>
                                <td className="px-4 py-3 font-semibold">{money(sale.amount)}</td>
                                <td className="px-4 py-3">{sale.balance === null ? '—' : money(sale.balance)}</td>
                                <td className="whitespace-nowrap px-4 py-3">{dateOnly(sale.pending_payment_date)}</td>
                                <td className="px-4 py-3"><div className="grid min-w-0 justify-items-start gap-1"><Status>{sale.status}</Status>{sale.void_reason && <p className="max-w-full whitespace-pre-wrap break-words text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">Void reason: {sale.void_reason}</p>}{sale.correction_reason && <p className="max-w-full whitespace-pre-wrap break-words text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">Correction reason: {sale.correction_reason}</p>}</div></td>
                            </tr>)}
                            {!filteredCreditSales.length && <tr><td className="px-4 py-8 text-center text-slate-500" colSpan="9">{hasSearchQuery ? 'No credit sales match your search on this page.' : 'No credit sales recorded.'}</td></tr>}
                        </Table>
                    </div>
                    <PageNavigation editablePage pagination={data.pagination.credit_sales} parameter="credit_sales_page" showSinglePage />
                </Panel>
            </div>
        </>
    );
}

function Sales({ data, root }) {
    const [activeView, setActiveView] = useState('sale');
    const [selectedPumpId, setSelectedPumpId] = useState('');
    const [selectedNozzleId, setSelectedNozzleId] = useState('');
    const [litersInput, setLitersInput] = useState('');
    const [paymentMethod, setPaymentMethod] = useState('');
    const [termMonths, setTermMonths] = useState('6');
    const [customers, setCustomers] = useState([]);
    const [customersError, setCustomersError] = useState('');
    const [saleError, setSaleError] = useState('');
    const [saleNotice, setSaleNotice] = useState('');
    const [savingCreditSale, setSavingCreditSale] = useState(false);
    const branchId = root.dataset.activeBranchId;
    const availablePumps = data.pumps.filter((pump) => pump.is_active
        && (!branchId || String(pump.branch_id) === String(branchId)));
    const pumpNozzles = data.pumps
        .find((pump) => String(pump.id) === selectedPumpId)
        ?.nozzles.filter((nozzle) => nozzle.is_active) ?? [];
    const selectedNozzle = pumpNozzles.find((nozzle) => String(nozzle.id) === selectedNozzleId);
    const selectedPump = availablePumps.find((pump) => String(pump.id) === selectedPumpId);
    const activeCustomers = customers.filter((customer) => customer.is_active);
    const pricePerLiter = selectedNozzle
        ? data.prices.find((price) => price.branch_id === selectedPump?.branch_id && price.product_id === selectedNozzle.fuel_product_id)?.price_per_liter ?? null
        : null;
    const totalAmount = pricePerLiter === null ? null : Math.round(Number(litersInput || 0) * pricePerLiter * 100) / 100;
    const estimatedMonthlyPayment = totalAmount === null
        ? null
        : Math.round(totalAmount / Number(termMonths) * 100) / 100;

    useEffect(() => {
        if (activeView !== 'sale') return undefined;
        let cancelled = false;
        const customerUrl = new URL(root.dataset.creditCustomersUrl, window.location.origin);
        customerUrl.searchParams.set('per_page', '100');
        requestJson(customerUrl, { cache: 'no-store' })
            .then((response) => {
                if (!cancelled) {
                    setCustomers(response.data?.data ?? []);
                    setCustomersError('');
                }
            })
            .catch((error) => {
                if (!cancelled) setCustomersError(error.message);
            });
        return () => { cancelled = true; };
    }, [activeView, root]);

    async function recordCreditSale(event) {
        if (paymentMethod !== 'credit') return;
        event.preventDefault();
        setSavingCreditSale(true);
        setSaleError('');
        setSaleNotice('');
        try {
            const form = event.currentTarget;
            const formData = new FormData(form);
            formData.set('branch_id', branchId || '');
            const result = await requestJson(root.dataset.creditAgreementsUrl, {
                method: 'POST',
                body: formData,
            });
            setSaleNotice(`Credit sale for ${result.data.customer.name} recorded: ${money(result.data.value_borrowed)}. Inventory stock was deducted.`);
            form.reset();
            setSelectedPumpId('');
            setSelectedNozzleId('');
            setLitersInput('');
            setPaymentMethod('');
            setTermMonths('6');
        } catch (error) {
            setSaleError(error.message);
        } finally {
            setSavingCreditSale(false);
        }
    }

    return (
        <>
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                <div><p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Point of sale</p><h1 className="text-3xl font-extrabold text-slate-900">{activeView === 'sale' ? 'Record fuel sale' : 'Credit customers & payments'}</h1><p className="mt-1 text-sm text-slate-500">{activeView === 'sale' ? 'Select the pump and nozzle; the connected tank and price are filled automatically.' : 'Manage credit customers, installments, and payments for this branch.'}</p></div>
                <div className="flex flex-wrap gap-2">
                    {root.dataset.isOwner === 'true' && <button className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50" onClick={() => setActiveView((view) => view === 'sale' ? 'credit-management' : 'sale')} type="button">{activeView === 'sale' ? 'Credit customers & payments' : 'Back to sale'}</button>}
                    <a className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50" href="/transactions">View transactions</a>
                </div>
            </div>
            {activeView === 'credit-management' ? <FuelCredit managementOnly root={root} /> : <>
                {saleError && <p className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{saleError}</p>}
                {saleNotice && <p className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{saleNotice}</p>}
                <Panel title="New sale" subtitle="The current effective price is applied automatically">
                    <Form action="/sales" className="grid gap-4 p-5 md:grid-cols-2" onSubmit={recordCreditSale}>
                        <BranchField root={root} />
                        <Field label="Pump"><Select name="pump_id" onChange={(event) => {
                            setSelectedPumpId(event.target.value);
                            const nextPump = availablePumps.find((pump) => String(pump.id) === event.target.value);
                            const nextNozzles = nextPump?.nozzles.filter((nozzle) => nozzle.is_active) ?? [];
                            setSelectedNozzleId(nextNozzles.length === 1 ? String(nextNozzles[0].id) : '');
                        }} required value={selectedPumpId}><option value="">Choose pump</option>{availablePumps.map((pump) => <option key={pump.id} value={pump.id}>{pump.label || pump.code} · {pump.code}</option>)}</Select></Field>
                        <Field label="Nozzle"><Select disabled={!selectedPumpId} name="fuel_nozzle_id" onChange={(event) => setSelectedNozzleId(event.target.value)} required value={selectedNozzleId}><option value="">{selectedPumpId ? 'Choose nozzle' : 'Choose pump first'}</option>{pumpNozzles.map((nozzle) => <option key={nozzle.id} value={nozzle.id}>{nozzle.code} · {nozzle.fuel}</option>)}</Select></Field>
                        <Field label="Connected tank"><span className="flex min-h-10 items-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{selectedNozzle?.tank ?? 'Choose a nozzle to see its tank'}</span></Field>
                        <Field label="Liters dispensed"><Input max="100000" min="0.001" name="liters" onChange={(event) => setLitersInput(event.target.value)} required step="0.001" type="number" value={litersInput} /></Field>
                        <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 md:col-span-2">
                            <div><p className="text-xs font-semibold text-slate-500">Price per liter</p><p className="mt-1 font-bold text-slate-900">{pricePerLiter === null ? 'Select nozzle' : `${money(pricePerLiter)} / L`}</p></div>
                            <div><p className="text-xs font-semibold text-slate-500">Computed sale total</p><p className="mt-1 font-extrabold text-slate-900">{totalAmount === null ? '—' : money(totalAmount)}</p></div>
                        </div>
                        <Field label="Payment method"><Select name="payment_method" onChange={(event) => setPaymentMethod(event.target.value)} required value={paymentMethod}><option value="">Choose payment method</option><option value="cash">Cash</option><option value="card">Card</option><option value="ewallet">E-wallet</option><option value="other">Other</option><option value="credit">Credit</option></Select></Field>
                        {paymentMethod && <Field label="Receipt number"><Input maxLength="100" name="receipt_number" placeholder="Optional" /></Field>}
                        {paymentMethod === 'credit' && <>
                            <Field label="Credit customer"><Select disabled={!activeCustomers.length} name="fuel_credit_customer_id" required><option value="">{activeCustomers.length ? 'Choose customer' : 'No active customers registered'}</option>{activeCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</Select></Field>
                            <Field label="Months to pay"><Select name="term_months" onChange={(event) => setTermMonths(event.target.value)} required value={termMonths}>{repaymentTerms.map((month) => <option key={month} value={month}>{month} {month === 1 ? 'month' : 'months'}</option>)}</Select></Field>
                            <Field label="First due date"><Input defaultValue={localDateTime().slice(0, 10)} min={localDateTime().slice(0, 10)} name="first_due_date" required type="date" /></Field>
                            <div className="grid gap-3 rounded-xl border border-rose-100 bg-rose-50/60 p-3 sm:grid-cols-2 md:col-span-2">
                                <div><p className="text-xs font-semibold text-slate-600">Computed sale total</p><p className="mt-1 font-bold text-slate-900">{totalAmount === null ? '—' : money(totalAmount)}</p></div>
                                <div><p className="text-xs font-semibold text-slate-600">Estimated monthly payment</p><p className="mt-1 font-extrabold text-slate-900">{estimatedMonthlyPayment === null ? '—' : money(estimatedMonthlyPayment)}</p><p className="mt-1 text-[11px] text-slate-500">Monthly installments are adjusted by centavos to match the total.</p></div>
                            </div>
                            {customersError && <p className="text-sm text-rose-700 md:col-span-2" role="alert">Could not load credit customers: {customersError}</p>}
                            {!activeCustomers.length && !customersError && <p className="text-sm text-amber-700 md:col-span-2">Ask an owner to add an active credit customer using Credit customers &amp; payments.</p>}
                        </>}
                        <Field label="Sale time"><Input defaultValue={localDateTime()} max={localDateTime()} name="sold_at" required type="datetime-local" /></Field>
                        <div className="flex items-end"><ActionButton className="min-h-11 w-full text-sm" disabled={savingCreditSale || (paymentMethod === 'credit' && !activeCustomers.length)} type="submit">{savingCreditSale ? 'Recording credit sale…' : paymentMethod === 'credit' ? 'Record credit sale' : 'Record sale'}</ActionButton></div>
                    </Form>
                </Panel>
            </>}
        </>
    );
}

function Deliveries({ data, root, historyOnly = false }) {
    const [editingDeliveryId, setEditingDeliveryId] = useState(null);
    const [reversingDeliveryId, setReversingDeliveryId] = useState(null);
    const editingDelivery = data.deliveries.find((delivery) => delivery.id === editingDeliveryId);
    const reversingDelivery = data.deliveries.find((delivery) => delivery.id === reversingDeliveryId);
    const isOwner = root.dataset.isOwner === 'true';
    const availableTanks = data.inventory.filter((tank) => tank.is_active && (!root.dataset.activeBranchId || String(tank.branch_id) === root.dataset.activeBranchId));
    return (
        <>
            {!historyOnly && <div className="mb-6"><p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Stock-in</p><h1 className="text-3xl font-extrabold text-slate-900">Fuel deliveries</h1><p className="mt-1 text-sm text-slate-500">Pending deliveries can be edited or archived; approved volumes remain in the audit ledger.</p></div>}
            <div className={historyOnly ? '' : 'mb-5 grid gap-5 2xl:grid-cols-[.8fr_1.2fr]'}>
                {!historyOnly && <Panel title="Record delivery" subtitle="Stock is added after approval">
                    <Form action="/deliveries" className="grid gap-4 p-5" encType="multipart/form-data">
                        <BranchField root={root} />
                        <Field label="Receiving tank"><Select name="fuel_tank_id" required><option value="">Choose tank</option>{availableTanks.map((tank) => <option key={tank.id} value={tank.id}>{tank.branch} · {tank.code} · {tank.fuel}</option>)}</Select></Field>
                        <div className="grid gap-3 sm:grid-cols-2"><Field label="Delivered liters"><Input min="0.001" name="delivered_liters" required step="0.001" type="number" /></Field><Field label="Cost per liter"><Input min="0" name="cost_per_liter" required step="0.01" type="number" /></Field></div>
                        <div className="grid gap-3 sm:grid-cols-2"><Field label="Supplier"><Input maxLength="255" name="supplier_name" /></Field><Field label="Reference"><Input maxLength="100" name="delivery_reference" /></Field></div>
                        <Field label="Received at"><Input defaultValue={localDateTime()} max={localDateTime()} name="received_at" required type="datetime-local" /></Field>
                        <ActionButton className="min-h-11 text-sm" type="submit">Submit delivery</ActionButton>
                    </Form>
                </Panel>}
                <Panel pinFooter title="Delivery records" subtitle={historyOnly ? `${data.pagination.deliveries.total} total records` : `Pending reviews first · ${data.pagination.deliveries.total} total records`}>
                    <Table
                        columnWidths={historyOnly
                            ? ['18%', '18%', '15%', '9%', '10%', '30%']
                            : ['16%', '15%', '13%', '8%', '9%', '26%', '13%']}
                        headers={historyOnly
                            ? ['Branch · Tank', 'Supplier / reference', 'Received', 'Liters', 'Cost', 'Status / review reason']
                            : ['Branch · Tank', 'Supplier / reference', 'Received', 'Liters', 'Cost', 'Status / review reason', 'Actions']}
                    >
                        {data.deliveries.map((delivery) => (
                            <React.Fragment key={delivery.id}>
                                <tr>
                                    <td className="px-4 py-3 align-middle">{delivery.branch} · {delivery.tank} ({delivery.fuel})</td>
                                    <td className="px-4 py-3 align-middle">{delivery.supplier || '—'} / {delivery.reference || '—'}</td>
                                    <td className="whitespace-nowrap px-4 py-3 align-middle">{dateTime(delivery.received_at)}</td>
                                    <td className="px-4 py-3 align-middle">{liters(delivery.liters)}</td>
                                    <td className="px-4 py-3 align-middle">{money(delivery.total_cost)}</td>
                                    <td className="px-4 py-3 align-middle">
                                        <Status>{delivery.status}</Status>
                                        {delivery.review_notes && <p className="mt-2 min-w-0 max-w-full whitespace-pre-wrap break-words text-xs leading-5 text-slate-500 [overflow-wrap:anywhere]">{delivery.review_notes}</p>}
                                    </td>
                                    {!historyOnly && <td className="px-4 py-3 align-middle">
                                        <div className="flex items-center gap-2">
                                            {delivery.status === 'pending' && delivery.can_edit && <button aria-label="Edit delivery" className="grid size-9 place-items-center rounded-lg border border-violet-200 text-violet-600 transition hover:bg-violet-50" onClick={() => setEditingDeliveryId(delivery.id)} title="Edit" type="button">
                                                <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" /></svg>
                                            </button>}
                                            {isOwner && delivery.status === 'pending' && <Form action={`/deliveries/${delivery.id}/approve`}><button aria-label="Approve delivery" className="grid size-9 place-items-center rounded-lg border border-emerald-200 text-emerald-700 transition hover:bg-emerald-50" title="Approve" type="submit"><svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6" /></svg></button></Form>}
                                            {isOwner && delivery.status === 'pending' && <Form action={`/deliveries/${delivery.id}/reject`}><input name="review_notes" type="hidden" value="Archived by the reviewer from delivery records." /><button aria-label="Archive delivery" className="grid size-9 place-items-center rounded-lg border border-rose-200 text-rose-600 transition hover:bg-rose-50" title="Archive" type="submit"><svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" /></svg></button></Form>}
                                            {delivery.can_reverse && <button aria-label={`Reverse delivery for ${delivery.tank}`} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-amber-200 px-3 text-xs font-bold text-amber-800 transition hover:bg-amber-50" onClick={() => setReversingDeliveryId(delivery.id)} title="Reverse delivery" type="button">
                                                <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
                                                <span>Reverse</span>
                                            </button>}
                                        </div>
                                    </td>}
                                </tr>
                            </React.Fragment>
                        ))}
                        {!data.deliveries.length && <tr><td className="px-4 py-8 text-center text-slate-500" colSpan={historyOnly ? 6 : 7}>No deliveries recorded.</td></tr>}
                    </Table>
                    <PageNavigation editablePage pagination={data.pagination.deliveries} parameter="deliveries_page" showSinglePage />
                </Panel>
            </div>
            {!historyOnly && editingDelivery && editingDelivery.can_edit && <EditModal onClose={() => setEditingDeliveryId(null)} title={`Edit delivery · ${editingDelivery.tank}`}>
                <Form action={`/deliveries/${editingDelivery.id}`} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" method="PUT">
                    <Field label="Tank"><Select defaultValue={editingDelivery.tank_id} name="fuel_tank_id" required>{availableTanks.filter((tank) => tank.branch_id === editingDelivery.branch_id).map((tank) => <option key={tank.id} value={tank.id}>{tank.code} · {tank.fuel}</option>)}</Select></Field>
                    <Field label="Liters"><Input defaultValue={editingDelivery.liters} min="0.001" name="delivered_liters" required step="0.001" type="number" /></Field>
                    <Field label="Cost per liter"><Input defaultValue={editingDelivery.cost_per_liter} min="0" name="cost_per_liter" required step="0.01" type="number" /></Field>
                    <Field label="Supplier"><Input defaultValue={editingDelivery.supplier || ''} name="supplier_name" /></Field>
                    <Field label="Reference"><Input defaultValue={editingDelivery.reference || ''} name="delivery_reference" /></Field>
                    <Field label="Received at"><Input defaultValue={localDateTime()} name="received_at" required type="datetime-local" /></Field>
                    <div className="flex items-end gap-2 sm:col-span-2 xl:col-span-3"><ActionButton type="submit">Save pending delivery</ActionButton></div>
                </Form>
            </EditModal>}
            {!historyOnly && reversingDelivery && reversingDelivery.can_reverse && <EditModal onClose={() => setReversingDeliveryId(null)} title={`Reverse delivery · ${reversingDelivery.tank}`}>
                <div className="grid gap-4">
                    <p className="text-sm leading-6 text-slate-600">This reverses the approved stock-in entry. Provide a reason so the change remains clear in the audit history.</p>
                    <Form action={`/deliveries/${reversingDelivery.id}/void`} className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                        <Field label="Reversal reason"><Input autoComplete="off" maxLength="2000" name="void_reason" placeholder="Explain why this delivery is being reversed" required /></Field>
                        <div className="flex items-center gap-2">
                            <button className="min-h-10 rounded-lg border border-slate-200 px-4 text-sm font-bold text-slate-700 hover:bg-slate-50" onClick={() => setReversingDeliveryId(null)} type="button">Cancel</button>
                            <ActionButton type="submit">Confirm reversal</ActionButton>
                        </div>
                    </Form>
                </div>
            </EditModal>}
        </>
    );
}

function Adjustments({ data, root, historyOnly = false, isOwner = root.dataset.isOwner === 'true' }) {
    const [adjustmentDialog, setAdjustmentDialog] = useState(null);
    const activeAdjustment = data.adjustments.find((adjustment) => adjustment.id === adjustmentDialog?.id);
    const tanks = data.inventory.filter((tank) => tank.is_active && (!root.dataset.activeBranchId || String(tank.branch_id) === root.dataset.activeBranchId));

    return (
        <>
            {!historyOnly && <div className="mb-6"><p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Variance control</p><h1 className="text-3xl font-extrabold text-slate-900">Stock adjustments</h1><p className="mt-1 text-sm text-slate-500">All posted stock changes remain auditable.</p></div>}
            <div className={historyOnly ? '' : 'mb-5 grid gap-5 xl:grid-cols-[.75fr_1.25fr]'}>
                {!historyOnly && <Panel title="Request adjustment" subtitle="Positive adds stock; negative removes stock">
                    <Form action="/adjustments" className="grid gap-4 p-5">
                        <BranchField root={root} />
                        <Field label="Tank"><Select name="fuel_tank_id" required><option value="">Choose tank</option>{tanks.map((tank) => <option key={tank.id} value={tank.id}>{tank.branch} · {tank.code} · {tank.fuel} · {liters(tank.stock_liters)} on hand</option>)}</Select></Field>
                        <Field label="Quantity change (L)"><Input name="quantity_change_liters" required step="0.001" type="number" /></Field>
                        <Field label="Reason"><Input name="reason" required /></Field>
                        <ActionButton className="min-h-11 text-sm" type="submit">Submit for review</ActionButton>
                    </Form>
                </Panel>}
                <Panel allowOverflow pinFooter title="Adjustment history" subtitle={historyOnly ? `${data.pagination.adjustments.total} total records` : `Pending reviews first · ${data.pagination.adjustments.total} total records`}>
                    <div className="grid gap-3 p-3">
                        {data.adjustments.map((adjustment) => <article className="min-w-0 rounded-xl border border-slate-200 p-4" key={adjustment.id}>
                            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="break-words text-sm font-bold text-slate-900">{adjustment.branch} · {adjustment.tank} ({adjustment.fuel})</p>
                                    <p className="mt-1 text-xs text-slate-500">Requested by {adjustment.requester}</p>
                                </div>
                                <div className="flex shrink-0 items-center gap-3">
                                    <strong className="text-sm text-slate-800">{liters(adjustment.quantity_change_liters)}</strong>
                                    <Status>{adjustment.status}</Status>
                                </div>
                            </div>
                            <div className="mt-3 min-w-0 rounded-lg bg-slate-50 p-3">
                                <p className="text-xs font-semibold text-slate-500">Reason</p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-5 text-slate-700 [overflow-wrap:anywhere]">{adjustment.reason}</p>
                            </div>
                            {!historyOnly && <div className="mt-3 flex flex-wrap gap-2">
                                {adjustment.status === 'pending' && adjustment.can_edit && <button className="min-h-9 rounded-lg border border-violet-200 px-3 text-xs font-bold text-violet-700 transition hover:bg-violet-50" onClick={() => setAdjustmentDialog({ id: adjustment.id, action: 'edit' })} type="button">Edit</button>}
                                {isOwner && adjustment.status === 'pending' && <Form action={`/adjustments/${adjustment.id}/approve`}><ActionButton className="min-h-9" type="submit">Approve</ActionButton></Form>}
                                {isOwner && adjustment.status === 'pending' && <Form action={`/adjustments/${adjustment.id}/reject`}><input name="review_notes" type="hidden" value="Archived by the reviewer from adjustment history." /><button className="min-h-9 rounded-lg border border-rose-200 px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-50" type="submit">Reject</button></Form>}
                                {adjustment.can_reverse && <button className="min-h-9 rounded-lg border border-amber-200 px-3 text-xs font-bold text-amber-800 transition hover:bg-amber-50" onClick={() => setAdjustmentDialog({ id: adjustment.id, action: 'reverse' })} type="button">Reverse</button>}
                            </div>}
                        </article>)}
                        {!data.adjustments.length && <p className="py-8 text-center text-sm text-slate-500">No adjustments recorded.</p>}
                    </div>
                    <PageNavigation editablePage pagination={data.pagination.adjustments} parameter="adjustments_page" showSinglePage />
                </Panel>
            </div>
            {!historyOnly && activeAdjustment && adjustmentDialog?.action === 'edit' && activeAdjustment.can_edit && <EditModal onClose={() => setAdjustmentDialog(null)} title={`Edit adjustment · ${activeAdjustment.tank}`}>
                <Form action={`/adjustments/${activeAdjustment.id}`} className="grid gap-4 sm:grid-cols-2" method="PUT">
                    <Field label="Tank"><Select defaultValue={activeAdjustment.tank_id} name="fuel_tank_id" required>{tanks.filter((tank) => tank.branch_id === activeAdjustment.branch_id).map((tank) => <option key={tank.id} value={tank.id}>{tank.code} · {tank.fuel}</option>)}</Select></Field>
                    <Field label="Quantity change (L)"><Input defaultValue={activeAdjustment.quantity_change_liters} name="quantity_change_liters" required step="0.001" type="number" /></Field>
                    <Field label="Reason"><Input defaultValue={activeAdjustment.reason} name="reason" required /></Field>
                    <div className="flex items-end"><ActionButton type="submit">Save pending adjustment</ActionButton></div>
                </Form>
            </EditModal>}
            {!historyOnly && activeAdjustment && adjustmentDialog?.action === 'reverse' && activeAdjustment.can_reverse && <EditModal onClose={() => setAdjustmentDialog(null)} title={`Reverse adjustment · ${activeAdjustment.tank}`}>
                <Form action={`/adjustments/${activeAdjustment.id}/void`} className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <Field label="Reversal reason"><Input name="void_reason" required /></Field>
                    <ActionButton type="submit">Reverse posted adjustment</ActionButton>
                </Form>
            </EditModal>}
        </>
    );
}

function Prices({ data, root }) {
    const effectiveFromChanged = useRef(false);
    const [historyPageInput, setHistoryPageInput] = useState('1');
    const activeProducts = data.products.filter((product) => product.is_active);
    const branchPrices = [...data.prices].sort((left, right) => compareFuelNames(left.fuel, right.fuel));
    const priceHistory = [...data.price_history].sort(
        (left, right) => Date.parse(right.history_order_at) - Date.parse(left.history_order_at),
    );
    const historyPageSize = 5;
    const historyPageCount = Math.max(1, Math.ceil(priceHistory.length / historyPageSize));
    const requestedHistoryPage = Number(historyPageInput);
    const historyPage = historyPageInput === ''
        ? 1
        : Math.min(historyPageCount, Math.max(1, Number.isInteger(requestedHistoryPage) ? requestedHistoryPage : 1));
    const visiblePriceHistory = priceHistory.slice(
        (historyPage - 1) * historyPageSize,
        historyPage * historyPageSize,
    );
    const priceTone = (index) => [
        'bg-emerald-50 text-emerald-800',
        'bg-rose-50 text-rose-800',
        'bg-amber-50 text-amber-800',
    ][index % 3];
    return (
        <>
            <div className="mb-6">
                <p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Price management</p>
                <h1 className="text-3xl font-extrabold text-slate-900">Fuel prices</h1>
                <p className="mt-1 text-sm text-slate-500">Price changes sync across all branches and are recorded in the audit history.</p>
            </div>
            <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {branchPrices.map((price, index) => (
                    <article className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm" key={price.id}>
                        <span className={`grid size-11 shrink-0 place-items-center rounded-lg ${priceTone(index)}`} aria-hidden="true">
                            <svg className="size-7" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 32 32">
                                <path d="M7 27V6a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v21M5 27h19M9 8h11v7H9zM22 10h3l3 4v9a2 2 0 0 1-4 0v-5h-2" />
                            </svg>
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold">{price.fuel}</p>
                            <p className="text-xl font-extrabold text-slate-900">{money(price.price_per_liter)}<span className="ml-1 text-xs font-semibold text-slate-500">/ L</span></p>
                            <p className="truncate text-[10px] text-slate-500">Effective {dateTime(price.effective_from)}</p>
                        </div>
                    </article>
                ))}
                {!branchPrices.length && <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">No current fuel prices configured for this branch.</p>}
            </div>
            <div className="mb-5 grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,.8fr)]">
                <div className="grid min-w-0 gap-5">
                    <Panel allowOverflow title="Current price list" subtitle="Current effective price by fuel">
                        <Table headers={['Fuel', 'Price per liter', 'Effective from', 'Set by', 'Trend']}>
                            {branchPrices.map((price) => <tr key={price.id}>
                                <td className="px-4 py-3 font-semibold">{price.fuel}</td>
                                <td className="px-4 py-3 font-bold">{money(price.price_per_liter)}</td>
                                <td className="px-4 py-3 whitespace-nowrap">{dateTime(price.effective_from)}</td>
                                <td className="px-4 py-3">{price.setter}</td>
                                <td className="w-20 px-4 py-3 text-center"><PriceChangeIndicator change={price.price_change} /></td>
                            </tr>)}
                            {!branchPrices.length && <tr><td className="px-4 py-8 text-center text-slate-500" colSpan="5">No current prices for this branch.</td></tr>}
                        </Table>
                    </Panel>
                    <Panel allowOverflow pinFooter title="Price history" subtitle="Previous and scheduled prices, newest entered first">
                        <Table headers={['Fuel', 'Price per liter', 'Effective from', 'Set by', 'Trend']}>
                            {visiblePriceHistory.map((price) => <tr key={price.id}>
                                <td className="px-4 py-3 font-semibold">{price.fuel}</td>
                                <td className="px-4 py-3 font-bold">{money(price.price_per_liter)}</td>
                                <td className="px-4 py-3 whitespace-nowrap">{dateTime(price.effective_from)}</td>
                                <td className="px-4 py-3">{price.setter}</td>
                                <td className="w-20 px-4 py-3 text-center"><PriceChangeIndicator change={price.price_change} /></td>
                            </tr>)}
                            {!priceHistory.length && <tr><td className="px-4 py-8 text-center text-slate-500" colSpan="5">No previous or scheduled prices for this branch.</td></tr>}
                        </Table>
                        {priceHistory.length > historyPageSize && <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
                            <span>Showing {(historyPage - 1) * historyPageSize + 1}–{Math.min(historyPage * historyPageSize, priceHistory.length)} of {priceHistory.length}</span>
                            <div className="flex items-center gap-2 font-semibold">
                                <span>Page</span>
                                <button
                                    aria-label="Previous price history page"
                                    className="grid size-8 place-items-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                                    disabled={historyPage <= 1}
                                    onClick={() => setHistoryPageInput(String(historyPage - 1))}
                                    type="button"
                                >
                                    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6" /></svg>
                                </button>
                                <input
                                    aria-label="Price history page number"
                                    className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-center text-sm text-slate-800 outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                                    max={historyPageCount}
                                    min="1"
                                    onBlur={() => setHistoryPageInput(String(historyPage))}
                                    onChange={(event) => {
                                        const value = event.currentTarget.value;
                                        if (value === '') {
                                            setHistoryPageInput('');
                                            return;
                                        }
                                        const page = Number(value);
                                        if (Number.isInteger(page)) {
                                            setHistoryPageInput(String(Math.min(historyPageCount, Math.max(1, page))));
                                        }
                                    }}
                                    type="number"
                                    value={historyPageInput === '' ? '' : historyPage}
                                />
                                <button
                                    aria-label="Next price history page"
                                    className="grid size-8 place-items-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                                    disabled={historyPage >= historyPageCount}
                                    onClick={() => setHistoryPageInput(String(historyPage + 1))}
                                    type="button"
                                >
                                    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6" /></svg>
                                </button>
                                <span>of {historyPageCount}</span>
                            </div>
                        </div>}
                    </Panel>
                </div>
                <Panel title="Update fuel prices" subtitle="Creates a synchronized effective price record for every branch">
                    <Form action="/setup/prices" className="grid gap-3 p-4 sm:p-5" onSubmit={(event) => {
                        if (!effectiveFromChanged.current) {
                            const effectiveFromInput = event.currentTarget.elements.namedItem('effective_from');
                            if (effectiveFromInput instanceof HTMLInputElement) {
                                effectiveFromInput.value = localDateTime();
                            }
                        }
                    }}>
                        <BranchField root={root} />
                        <Field label="Fuel"><Select name="fuel_product_id" required>{activeProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</Select></Field>
                        <Field label="Price per liter"><Input min="0.01" name="price_per_liter" required step="0.01" type="number" /></Field>
                        <Field label="Effective from"><Input defaultValue={localDateTime()} name="effective_from" onChange={() => { effectiveFromChanged.current = true; }} required type="datetime-local" /></Field>
                        <ActionButton className="min-h-10" type="submit">Add effective price</ActionButton>
                    </Form>
                </Panel>
            </div>
        </>
    );
}

function Reports({ data, root }) {
    const chartContainerRef = useRef(null);
    const formatDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const today = new Date();
    const initialMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const initialMonthLabel = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric' }).format(today);
    const [reportType, setReportType] = useState('liters');
    const [fuelProductId, setFuelProductId] = useState('all');
    const [selectedMonth, setSelectedMonth] = useState(initialMonth);
    const [rangeStartMonth, setRangeStartMonth] = useState(initialMonth);
    const [rangeEndMonth, setRangeEndMonth] = useState(initialMonth);
    const [monthOptions, setMonthOptions] = useState([{ value: initialMonth, label: initialMonthLabel }]);
    const [monthsError, setMonthsError] = useState('');
    const [report, setReport] = useState(null);
    const [error, setError] = useState('');
    const [hoveredPoint, setHoveredPoint] = useState(null);
    const [reportDialogOpen, setReportDialogOpen] = useState(false);
    const [exportFormat, setExportFormat] = useState('xlsx');

    const isCustomRange = selectedMonth === 'custom';
    const [fromDate, toDate] = useMemo(() => {
        const fromMonth = isCustomRange ? rangeStartMonth : selectedMonth;
        const toMonth = isCustomRange ? rangeEndMonth : selectedMonth;
        const [fromYear, fromMonthNumber] = fromMonth.split('-').map(Number);
        const [toYear, toMonthNumber] = toMonth.split('-').map(Number);
        const lastDay = new Date(toYear, toMonthNumber, 0).getDate();
        return [
            `${fromMonth}-01`,
            `${toMonth}-${String(lastDay).padStart(2, '0')}`,
        ];
    }, [isCustomRange, rangeEndMonth, rangeStartMonth, selectedMonth]);

    useEffect(() => {
        let cancelled = false;
        const query = new URLSearchParams({ branch_id: root.dataset.activeBranchId });
        requestJson(`${root.dataset.reportsMonthsUrl}?${query}`)
            .then((response) => {
                if (cancelled) return;
                const availableMonths = response.data?.length
                    ? response.data
                    : [{ value: initialMonth, label: initialMonthLabel }];
                setMonthOptions(availableMonths);
                setSelectedMonth((current) => current === 'custom' || availableMonths.some((month) => month.value === current)
                    ? current
                    : availableMonths[0].value);
                setRangeStartMonth((current) => availableMonths.some((month) => month.value === current)
                    ? current
                    : availableMonths[0].value);
                setRangeEndMonth((current) => availableMonths.some((month) => month.value === current)
                    ? current
                    : availableMonths[0].value);
                setMonthsError('');
            })
            .catch((requestError) => {
                if (!cancelled) setMonthsError(requestError.message);
            });
        return () => { cancelled = true; };
    }, [initialMonth, initialMonthLabel, root]);

    useEffect(() => {
        let cancelled = false;
        const query = new URLSearchParams({
            from: fromDate,
            to: toDate,
            branch_id: root.dataset.activeBranchId,
        });
        requestJson(`${root.dataset.reportsSummaryUrl}?${query}`)
            .then((response) => {
                if (!cancelled) {
                    setReport(response);
                    setError('');
                }
            })
            .catch((requestError) => {
                if (!cancelled) setError(requestError.message);
            });
        return () => { cancelled = true; };
    }, [fromDate, root, toDate]);

    const sales = report?.sales;
    const isOwner = root.dataset.isOwner === 'true';
    const days = useMemo(() => {
        const result = [];
        if (!fromDate || !toDate || fromDate > toDate) return result;
        const cursor = new Date(`${fromDate}T12:00:00`);
        const end = new Date(`${toDate}T12:00:00`);
        while (cursor <= end && result.length < 367) {
            result.push(formatDate(cursor));
            cursor.setDate(cursor.getDate() + 1);
        }
        return result;
    }, [fromDate, toDate]);
    const productsWithSales = new Set((report?.sales_by_fuel ?? []).map((entry) => String(entry.fuel_product_id)));
    const fuelProducts = data.products.filter((product) => product.is_active || productsWithSales.has(String(product.id)));
    const selectedProducts = fuelProductId === 'all'
        ? fuelProducts
        : fuelProducts.filter((product) => String(product.id) === fuelProductId);
    const dailyFuelSales = report?.sales_by_day_and_fuel ?? [];
    const productTotals = report?.sales_by_fuel ?? [];
    const chartColors = ['#22c55e', '#ef4444', '#fbbf24', '#3b82f6', '#a855f7', '#f97316'];
    const chartSeries = selectedProducts.map((product) => {
        const points = days.map((day) => {
            const entry = dailyFuelSales.find((item) => item.date === day && String(item.fuel_product_id) === String(product.id));
            return { date: day, entry, value: entry?.[reportType] ?? 0 };
        });
        const canonicalIndex = fuelOrder(product.name);
        const stableIndex = data.products.findIndex((item) => item.id === product.id);
        const colorIndex = canonicalIndex < 3 ? canonicalIndex : stableIndex % chartColors.length;
        return { ...product, color: chartColors[colorIndex], points, values: points.map((point) => point.value) };
    });
    const chartMaximum = Math.max(0, ...chartSeries.flatMap((series) => series.values));
    const chartStep = chartMaximum > 0 ? Math.pow(10, Math.floor(Math.log10(chartMaximum)) - 1) : 1;
    const chartTop = chartMaximum > 0 ? Math.ceil(chartMaximum / chartStep) * chartStep : 4;
    const chartHeight = 280;
    const chartWidth = 900;
    const chartLeft = 76;
    const chartRight = 20;
    const chartTopPadding = 24;
    const chartBottom = chartTopPadding + chartHeight;
    const xPosition = (index) => chartLeft + (days.length > 1 ? index / (days.length - 1) : 0.5) * (chartWidth - chartLeft - chartRight);
    const yPosition = (value) => chartBottom - (value / chartTop) * chartHeight;
    const xLabelIndexes = [...new Set([0, Math.floor((days.length - 1) / 4), Math.floor((days.length - 1) / 2), Math.floor((days.length - 1) * 3 / 4), days.length - 1])];
    const dateLabel = (day) => new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00`));
    const metricLabel = reportType === 'liters' ? 'Liters sold' : 'Sales revenue';
    const reportLiters = (value) => `${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 3 })} ${Number(value) === 1 ? 'Liter' : 'Liters'}`;
    const downloadReport = (format) => {
        const exportUrl = new URL(
            format === 'xlsx' ? root.dataset.reportsSalesXlsxUrl : root.dataset.reportsSalesCsvUrl,
            window.location.origin,
        );
        exportUrl.searchParams.set('from', fromDate);
        exportUrl.searchParams.set('to', toDate);
        exportUrl.searchParams.set('branch_id', root.dataset.activeBranchId);
        if (fuelProductId !== 'all') exportUrl.searchParams.set('fuel_product_id', fuelProductId);
        window.location.assign(exportUrl.toString());
    };
    const generateReport = (event) => {
        event.preventDefault();
        setReportDialogOpen(false);
        downloadReport(exportFormat);
    };

    return (
        <>
            <div className="mb-6"><p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Operations report</p><h1 className="text-3xl font-extrabold text-slate-900">Sales Reports</h1><p className="mt-1 text-sm text-slate-500">Generate and view fuel sales reports for the selected branch.</p></div>
            <section aria-label="Sales report generation" className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div>
                    <h2 className="font-bold text-slate-900">Report options</h2>
                    <p className="mt-1 text-sm text-slate-500">Customize the format, fuel type, and date range. Includes completed credit sales.</p>
                </div>
                <ActionButton className="min-h-10" onClick={() => setReportDialogOpen(true)} type="button">
                    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 17v4h14v-4" /></svg>
                    Generate report
                </ActionButton>
            </section>
            {reportDialogOpen && <EditModal onClose={() => setReportDialogOpen(false)} title="Customize sales report">
                <form aria-label="Sales report filters" className="grid gap-4 sm:grid-cols-2" onSubmit={generateReport}>
                    <Field label="Report style"><Select onChange={(event) => setReportType(event.target.value)} value={reportType}><option value="liters">Sales volume (liters)</option><option value="revenue">Sales revenue (₱)</option></Select></Field>
                    <Field label="Fuel type"><Select onChange={(event) => setFuelProductId(event.target.value)} value={fuelProductId}><option value="all">All fuel types</option>{fuelProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</Select></Field>
                    <Field label="Sales month"><Select onChange={(event) => {
                        const value = event.target.value;
                        setSelectedMonth(value);
                        if (value !== 'custom') {
                            setRangeStartMonth(value);
                            setRangeEndMonth(value);
                        }
                    }} value={selectedMonth}>
                        {monthOptions.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}
                        <option value="custom">Custom range…</option>
                    </Select></Field>
                    {isCustomRange && <>
                        <Field label="From month"><Select onChange={(event) => {
                            const value = event.target.value;
                            setRangeStartMonth(value);
                            if (value > rangeEndMonth) setRangeEndMonth(value);
                        }} value={rangeStartMonth}>{monthOptions.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}</Select></Field>
                        <Field label="To month"><Select onChange={(event) => {
                            const value = event.target.value;
                            setRangeEndMonth(value);
                            if (value < rangeStartMonth) setRangeStartMonth(value);
                        }} value={rangeEndMonth}>{monthOptions.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}</Select></Field>
                    </>}
                    <fieldset className="sm:col-span-2">
                        <legend className="mb-2 text-sm font-semibold text-slate-700">File format</legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {[
                                ['csv', 'Plain CSV', 'Editable text file; spreadsheet apps choose column widths'],
                                ['xlsx', 'Formatted Excel workbook', 'Editable workbook with readable columns and filters'],
                            ].map(([format, label, description]) => <label
                                className={`cursor-pointer rounded-xl border p-3 text-left transition ${exportFormat === format ? 'border-rose-500 bg-rose-50 ring-2 ring-rose-100' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                                key={format}
                            >
                                <input checked={exportFormat === format} className="sr-only" name="export_format" onChange={() => setExportFormat(format)} type="radio" value={format} />
                                <span className="block text-sm font-bold text-slate-900">{label}</span>
                                <span className="mt-1 block text-xs text-slate-500">{description}</span>
                            </label>)}
                        </div>
                    </fieldset>
                    <div className="flex justify-end gap-2 sm:col-span-2">
                        <button className="min-h-10 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50" onClick={() => setReportDialogOpen(false)} type="button">Cancel</button>
                        <ActionButton className="min-h-10" type="submit">Generate report</ActionButton>
                    </div>
                </form>
            </EditModal>}
            {monthsError && <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="status">Could not load sales months: {monthsError}</div>}
            {error && <div className="mb-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" role="alert">Could not load sales statistics: {error}</div>}
            <div className="report-layout grid min-w-0 items-start gap-4">
                <Panel title="Sales Summary" subtitle={`${dateLabel(fromDate)} – ${dateLabel(toDate)} · ${metricLabel.toLowerCase()}`}>
                    <div aria-label={`Daily ${metricLabel.toLowerCase()} by fuel type`} className="relative overflow-x-auto px-3 pb-3 pt-5 sm:px-5" ref={chartContainerRef} role="img">
                        <svg className="sales-report-chart" role="presentation" viewBox={`0 0 ${chartWidth} 370`} xmlns="http://www.w3.org/2000/svg">
                            {[0, 1, 2, 3, 4].map((tick) => {
                                const value = chartTop * tick / 4;
                                const y = yPosition(value);
                                const formattedValue = Math.round(value).toLocaleString('en-PH');
                                const label = reportType === 'liters' ? (value === 0 ? '0 Liters' : `${formattedValue} L`) : `₱${formattedValue}`;
                                return <g key={tick}><line stroke="#d1d5db" strokeWidth="1" x1={chartLeft} x2={chartWidth - chartRight} y1={y} y2={y} /><text fill="#6b7280" fontSize="13" textAnchor="end" x={chartLeft - 10} y={y + 4}>{label}</text></g>;
                            })}
                            {xLabelIndexes.map((index) => <g key={`${days[index]}-${index}`}><line stroke="#d1d5db" strokeWidth="1" x1={xPosition(index)} x2={xPosition(index)} y1={chartTopPadding} y2={chartBottom} /><text fill="#6b7280" fontSize="13" textAnchor="middle" x={xPosition(index)} y={chartBottom + 25}>{dateLabel(days[index])}</text></g>)}
                            {chartSeries.map((series) => {
                                const points = series.values.map((value, index) => `${index === 0 ? 'M' : 'L'} ${xPosition(index)} ${yPosition(value)}`).join(' ');
                                return <g key={series.id}><path d={points} fill="none" stroke={series.color} strokeWidth="2" />{series.points.map((point, index) => {
                                    const tooltipText = `${series.name} · ${dateLabel(point.date)}: ${reportLiters(point.entry?.liters ?? 0)}, ${money(point.entry?.revenue ?? 0)}, ${point.entry?.transaction_count ?? 0} transactions`;
                                    const showPointTooltip = (event) => {
                                        if (!isOwner || !chartContainerRef.current) return;
                                        const bounds = chartContainerRef.current.getBoundingClientRect();
                                        setHoveredPoint({
                                            name: series.name,
                                            date: dateLabel(point.date),
                                            liters: reportLiters(point.entry?.liters ?? 0),
                                            revenue: money(point.entry?.revenue ?? 0),
                                            transactions: point.entry?.transaction_count ?? 0,
                                            left: Math.max(8, Math.min(bounds.width - 228, event.clientX - bounds.left + 12)),
                                            top: Math.max(8, Math.min(bounds.height - 118, event.clientY - bounds.top + 12)),
                                            color: series.color,
                                        });
                                    };
                                    return <circle cx={xPosition(index)} cy={yPosition(point.value)} fill={series.color} key={`${series.id}-${point.date}`} onMouseEnter={showPointTooltip} onMouseMove={showPointTooltip} onMouseLeave={() => setHoveredPoint(null)} r="5"><title>{tooltipText}</title></circle>;
                                })}</g>;
                            })}
                            {days.length === 0 && <text fill="#64748b" fontSize="16" textAnchor="middle" x={chartWidth / 2} y={chartBottom / 2}>Choose a valid date range to view the report.</text>}
                        </svg>
                        {isOwner && hoveredPoint && <div className="pointer-events-none absolute z-10 w-56 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg" style={{ left: `${hoveredPoint.left}px`, top: `${hoveredPoint.top}px` }}>
                            <p className="mb-2 flex items-center gap-2 font-bold text-slate-900"><i className="size-2.5 rounded-full" style={{ backgroundColor: hoveredPoint.color }} />{hoveredPoint.name} · {hoveredPoint.date}</p>
                            <p className="text-slate-600">Sales details</p>
                            <p className="mt-1 text-slate-700">{hoveredPoint.liters} · {hoveredPoint.revenue}</p>
                            <p className="text-slate-600">{hoveredPoint.transactions} transactions</p>
                        </div>}
                    </div>
                    <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-slate-100 px-5 py-4 text-sm text-slate-600">
                        {chartSeries.map((series) => <span className="flex items-center gap-2" key={series.id}><i className="size-2.5 rounded-full" style={{ backgroundColor: series.color }} />{series.name}</span>)}
                        {!report && !error && <span role="status">Loading sales data…</span>}
                        {report && !dailyFuelSales.length && <span>No sales recorded for this period.</span>}
                    </div>
                </Panel>
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-3">
                <article className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-sm font-semibold text-slate-500">Gross sales</p><p className="mt-1 text-xl font-extrabold text-slate-900">{sales ? money(sales.revenue) : '—'}</p></article>
                <article className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-sm font-semibold text-slate-500">Liters sold</p><p className="mt-1 text-xl font-extrabold text-slate-900">{sales ? liters(sales.liters) : '—'}</p></article>
                <article className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-sm font-semibold text-slate-500">Transactions</p><p className="mt-1 text-xl font-extrabold text-slate-900">{sales?.transaction_count ?? '—'}</p></article>
            </div>
            <div className="mt-5"><Panel title="Inventory balances"><Table headers={['Branch', 'Tank', 'Fuel', 'Stock', 'Capacity']}>{data.inventory.filter((tank) => fuelProductId === 'all' || String(tank.fuel_product_id) === fuelProductId).map((tank) => <tr key={tank.id}><td className="px-4 py-3">{tank.branch}</td><td className="px-4 py-3">{tank.code}</td><td className="px-4 py-3">{tank.fuel}</td><td className="px-4 py-3">{liters(tank.stock_liters)}</td><td className="px-4 py-3">{liters(tank.capacity_liters)}</td></tr>)}</Table></Panel></div>
        </>
    );
}

function Users({ data, root }) {
    const editableUsers = data.users;
    const [newPassword, setNewPassword] = useState('');
    const [staffPasswords, setStaffPasswords] = useState({});
    return (
        <>
            <div className="mb-6"><p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Access management</p><h1 className="text-3xl font-extrabold text-slate-900">Team management</h1><p className="mt-1 text-sm text-slate-500">Staff accounts can be edited or deactivated; accounts are not physically deleted.</p></div>
            <div className="mb-5">
                <Panel title="Add staff member">
                    <Form action="/users" className="grid gap-3 p-5 md:grid-cols-3">
                        <BranchField root={root} />
                        <Field label="Name"><Input maxLength="255" name="name" required /></Field>
                        <Field label="Email"><Input name="email" required type="email" /></Field>
                        <input name="role" type="hidden" value="staff" />
                        <GeneratedPasswordField buttonLabel="Generate password" id="new-staff-password" label="Generated password" onChange={setNewPassword} value={newPassword} />
                        <div className="flex items-end"><ActionButton className="min-h-10" disabled={!newPassword} type="submit">Create account</ActionButton></div>
                    </Form>
                </Panel>
            </div>
            <Panel title="Staff accounts" subtitle={`${editableUsers.length} accounts in this branch scope`}>
                <div className="grid gap-3 p-5">
                    {editableUsers.map((member) => <details className="rounded-xl border border-slate-200 p-4" key={member.id}>
                        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
                            <span><strong className="text-slate-900">{member.name}</strong><small className="ml-2 text-slate-500">{member.email} · {member.branch}</small></span><Status>{member.is_active ? 'Active' : 'Inactive'}</Status>
                        </summary>
                        <div className="mt-4 grid gap-4 md:grid-cols-2">
                            <Form action={`/users/${member.id}`} className="grid gap-3" method="PUT">
                                <Field label="Name"><Input defaultValue={member.name} name="name" required /></Field>
                                <Field label="Email"><Input defaultValue={member.email} name="email" required type="email" /></Field>
                                <input name="role" type="hidden" value="staff" />
                                <GeneratedPasswordField buttonLabel="Generate new password" id={`staff-password-${member.id}`} label="New password (optional)" onChange={(password) => setStaffPasswords((current) => ({ ...current, [member.id]: password }))} value={staffPasswords[member.id] ?? ''} />
                                <ActionButton type="submit">Save staff changes</ActionButton>
                            </Form>
                            <Form action={`/users/${member.id}/status`} className="flex items-end" method="PATCH">
                                <input name="is_active" type="hidden" value={member.is_active ? '0' : '1'} />
                                <ActionButton type="submit">{member.is_active ? 'Deactivate account' : 'Reactivate account'}</ActionButton>
                            </Form>
                        </div>
                    </details>)}
                    {!editableUsers.length && <p className="py-6 text-center text-sm text-slate-500">No staff accounts found.</p>}
                </div>
            </Panel>
        </>
    );
}

function Settings({ theme, onThemeChange }) {
    return (
        <>
            <div className="mb-6">
                <p className="text-[11px] font-extrabold uppercase tracking-widest text-rose-700">Preferences</p>
                <h1 className="text-3xl font-extrabold text-slate-900">Theme</h1>
                <p className="mt-1 text-sm text-slate-500">Personalize how Five CE Gas looks on this device.</p>
            </div>
            <section aria-labelledby="theme-preferences-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex items-start gap-3">
                    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-rose-50 text-lg text-rose-700">🖌</span>
                    <div className="min-w-0">
                        <h2 className="font-bold text-slate-900" id="theme-preferences-title">Theme Preferences</h2>
                        <p className="mt-1 text-xs text-slate-500">Choose your preferred appearance for the system.</p>
                        <fieldset className="mt-4">
                            <legend className="mb-2 text-xs font-bold text-slate-700">Theme</legend>
                            <div aria-label="Theme" className="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3" role="group">
                                <button aria-pressed={theme === 'light'} className={`theme-preference-option flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-bold transition ${theme === 'light' ? 'border-rose-300 bg-rose-50 text-rose-700 ring-2 ring-rose-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`} onClick={() => onThemeChange('light')} type="button">
                                    <span aria-hidden="true">☀</span> Light
                                </button>
                                <button aria-pressed={theme === 'dark'} className={`theme-preference-option flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-bold transition ${theme === 'dark' ? 'border-rose-300 bg-rose-50 text-rose-700 ring-2 ring-rose-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`} onClick={() => onThemeChange('dark')} type="button">
                                    <span aria-hidden="true">☾</span> Dark
                                </button>
                                <button aria-pressed={theme === 'comic'} className={`theme-preference-option flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-bold transition ${theme === 'comic' ? 'border-rose-300 bg-rose-50 text-rose-700 ring-2 ring-rose-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`} onClick={() => onThemeChange('comic')} type="button">
                                    <svg aria-hidden="true" className="size-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" viewBox="0 0 24 24">
                                        <circle cx="12" cy="12" r="3" />
                                        <circle cx="12" cy="12" r="6" />
                                        <circle cx="12" cy="12" r="10" />
                                        <path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93 4.93 19.07" />
                                    </svg>
                                    Spider-verse
                                </button>
                            </div>
                        </fieldset>
                    </div>
                </div>
            </section>
        </>
    );
}

export default function WorkspacePage({ page, data, root, userName, theme, onThemeChange }) {
    switch (page) {
        case 'dashboard': return <Dashboard data={data} userName={userName} />;
        case 'inventory': return <Inventory data={data} isOwner={root.dataset.isOwner === 'true'} root={root} />;
        case 'inventory-history': return <InventoryHistory data={data} root={root} />;
        case 'sales': return <Sales data={data} root={root} />;
        case 'transactions': return <Transactions data={data} isOwner={root.dataset.isOwner === 'true'} />;
        case 'deliveries': return <Deliveries data={data} root={root} />;
        case 'adjustments': return <Adjustments data={data} root={root} />;
        case 'prices': return <Prices data={data} root={root} />;
        case 'reports': return <Reports data={data} root={root} />;
        case 'users': return <Users data={data} root={root} />;
        case 'settings': return <Settings theme={theme} onThemeChange={onThemeChange} />;
        default: return <Dashboard data={data} userName={userName} />;
    }
}
