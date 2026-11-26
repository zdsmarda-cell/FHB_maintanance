import React, { useState, useEffect, useMemo } from 'react';
import { db, api, isProductionDomain } from '../../lib/db';
import { useI18n } from '../../lib/i18n';
import { Maintenance, Request, Technology, User } from '../../lib/types';
import { calculateNextMaintenanceDate, getLocalized, getTechIds } from '../../lib/helpers';
import { Loader, Euro, Calendar, CheckCircle2, ChevronLeft, ChevronRight, Eye, Wrench, ClipboardCheck, Filter, X } from 'lucide-react';
import { Modal, MultiSelect } from '../../components/Shared';

interface BudgetPageProps {
    user: User;
    onNavigate: (page: string, params?: any) => void;
}

interface PlannedOccurrence {
    template: Maintenance;
    date: Date;
    dateStr: string;
    price: number;
}

interface ClosedPaidRequestItem {
    request: Request;
    closedDate: Date;
    closedDateStr: string;
    cost: number;
}

interface MonthBudgetData {
    monthIndex: number; // 0 - 11
    plannedOccurrences: PlannedOccurrence[];
    plannedCost: number;
    closedRequests: ClosedPaidRequestItem[];
    closedCost: number;
    totalCost: number;
}

const toLocalDateStr = (input: string | Date | undefined | null): string => {
    if (!input) return '';
    if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
        return input.trim();
    }
    const d = new Date(input);
    if (isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

const parseLocalDate = (input: string | Date | undefined | null): Date | null => {
    if (!input) return null;
    if (input instanceof Date) {
        return isNaN(input.getTime()) ? null : input;
    }
    const str = String(input).trim();
    const datePart = str.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
        const [y, m, day] = datePart.split('-').map(Number);
        return new Date(y, m - 1, day, 12, 0, 0);
    }
    const d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
};

const getClosedDateForRequest = (r: Request): Date | null => {
    // Always use the resolution date attribute (plannedResolutionDate / Termín vyřešení), which can be set retroactively
    if (r.plannedResolutionDate) {
        const resDate = parseLocalDate(r.plannedResolutionDate);
        if (resDate) return resDate;
    }
    return parseLocalDate(r.createdDate);
};

export const BudgetPage: React.FC<BudgetPageProps> = ({ user, onNavigate }) => {
    const { t, lang } = useI18n();
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth();

    const [loading, setLoading] = useState(true);
    const [selectedYear, setSelectedYear] = useState<number>(currentYear);
    const [maintenances, setMaintenances] = useState<Maintenance[]>([]);
    const [requests, setRequests] = useState<Request[]>([]);
    const [technologies, setTechnologies] = useState<Technology[]>([]);
    const [selectedTechIds, setSelectedTechIds] = useState<string[]>([]);
    const [detailMonth, setDetailMonth] = useState<number | null>(null);

    useEffect(() => {
        const loadData = async () => {
            setLoading(true);
            try {
                const token = localStorage.getItem('auth_token');
                const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));

                if (isMock) {
                    setMaintenances(db.maintenances.list());
                    setRequests(db.requests.list());
                    setTechnologies(db.technologies.list());
                } else {
                    const [maintData, reqData, techData] = await Promise.all([
                        api.get('/maintenance'),
                        api.get('/requests'),
                        api.get('/technologies')
                    ]);
                    setMaintenances(maintData);
                    setRequests(reqData);
                    setTechnologies(techData);
                }
            } catch (err) {
                console.error('Failed to load budget data', err);
            } finally {
                setLoading(false);
            }
        };
        loadData();
    }, []);

    // Compute selectable years:
    // - Past years: years (< currentYear) where at least one existing request has a date
    // - Current & future years: currentYear up to currentYear + 3
    const availableYears = useMemo(() => {
        const yearsSet = new Set<number>();

        // Always include currentYear .. currentYear + 3
        for (let y = currentYear; y <= currentYear + 3; y++) {
            yearsSet.add(y);
        }

        // Check all existing requests for past years based on resolution date (or created date fallback)
        requests.forEach(r => {
            const d = parseLocalDate(r.plannedResolutionDate || r.createdDate);
            if (d) {
                const y = d.getFullYear();
                if (y < currentYear && y >= 2000) {
                    yearsSet.add(y);
                }
            }
        });

        return Array.from(yearsSet).sort((a, b) => a - b);
    }, [requests, currentYear]);

    // Ensure selectedYear is always valid
    useEffect(() => {
        if (availableYears.length > 0 && !availableYears.includes(selectedYear)) {
            setSelectedYear(currentYear);
        }
    }, [availableYears, selectedYear, currentYear]);

    const localizedTechOptions = useMemo(() => {
        return technologies
            .map(tech => ({
                id: tech.id,
                name: getLocalized(tech.name, lang)
            }))
            .sort((a, b) => a.name.localeCompare(b.name, lang));
    }, [technologies, lang]);

    // Project all planned maintenance occurrences up to currentYear + 3 for which requests have NOT yet been created
    const allPlannedOccurrences = useMemo(() => {
        const maxFutureYear = currentYear + 3;
        const occurrences: PlannedOccurrence[] = [];

        maintenances.forEach(m => {
            if (!m.isActive) return;
            if (selectedTechIds.length > 0) {
                const itemTechIds = getTechIds(m);
                if (!itemTechIds.some(id => selectedTechIds.includes(id))) return;
            }
            const price = Number(m.price) || 0;

            const firstDate = calculateNextMaintenanceDate(m);
            if (!firstDate) return;

            const interval = Math.max(1, Number(m.interval) || 1);
            const allowedDays = Array.isArray(m.allowedDays) ? m.allowedDays : [];

            let curr = new Date(firstDate.getFullYear(), firstDate.getMonth(), firstDate.getDate());
            let safety = 0;

            while (curr.getFullYear() <= maxFutureYear && safety < 2000) {
                safety++;
                const dateStr = toLocalDateStr(curr);

                // Check if a request has already been created for this template on this scheduled date
                // (or an active unresolved request already exists for this template in the same cycle/date)
                const requestAlreadyExists = requests.some(r => {
                    if (r.maintenanceId !== m.id) return false;
                    const plannedStr = toLocalDateStr(r.plannedResolutionDate);
                    const createdStr = toLocalDateStr(r.createdDate);
                    return plannedStr === dateStr || createdStr === dateStr;
                });

                if (!requestAlreadyExists) {
                    occurrences.push({
                        template: m,
                        date: new Date(curr),
                        dateStr,
                        price
                    });
                }

                // Step to next interval occurrence
                const next = new Date(curr);
                next.setDate(next.getDate() + interval);

                if (allowedDays.length > 0) {
                    let daySafety = 0;
                    while (daySafety < 366 && !allowedDays.includes(next.getDay())) {
                        next.setDate(next.getDate() + 1);
                        daySafety++;
                    }
                }
                curr = next;
            }
        });

        return occurrences;
    }, [maintenances, requests, currentYear, selectedTechIds]);

    // Closed & paid requests (state === 'solved' and estimatedCost > 0)
    const allClosedPaidRequests = useMemo(() => {
        const items: ClosedPaidRequestItem[] = [];
        requests.forEach(r => {
            if (r.state !== 'solved') return;
            if (selectedTechIds.length > 0) {
                const itemTechIds = getTechIds(r);
                if (!itemTechIds.some(id => selectedTechIds.includes(id))) return;
            }
            const cost = Number(r.estimatedCost) || 0;
            if (cost <= 0) return;
            const closedDate = getClosedDateForRequest(r);
            if (!closedDate) return;
            items.push({
                request: r,
                closedDate,
                closedDateStr: toLocalDateStr(closedDate),
                cost
            });
        });
        return items;
    }, [requests, selectedTechIds]);

    // Aggregate per calendar month (0..11) for selectedYear
    const monthsData: MonthBudgetData[] = useMemo(() => {
        return Array.from({ length: 12 }, (_, monthIndex) => {
            const monthPlanned = allPlannedOccurrences.filter(
                occ => occ.date.getFullYear() === selectedYear && occ.date.getMonth() === monthIndex
            );
            const plannedCost = monthPlanned.reduce((sum, item) => sum + item.price, 0);

            const monthClosed = allClosedPaidRequests.filter(
                item => item.closedDate.getFullYear() === selectedYear && item.closedDate.getMonth() === monthIndex
            );
            const closedCost = monthClosed.reduce((sum, item) => sum + item.cost, 0);

            return {
                monthIndex,
                plannedOccurrences: monthPlanned,
                plannedCost,
                closedRequests: monthClosed,
                closedCost,
                totalCost: plannedCost + closedCost
            };
        });
    }, [allPlannedOccurrences, allClosedPaidRequests, selectedYear]);

    const yearTotals = useMemo(() => {
        return monthsData.reduce(
            (acc, m) => ({
                plannedCost: acc.plannedCost + m.plannedCost,
                plannedCount: acc.plannedCount + m.plannedOccurrences.length,
                closedCost: acc.closedCost + m.closedCost,
                closedCount: acc.closedCount + m.closedRequests.length,
                totalCost: acc.totalCost + m.totalCost
            }),
            { plannedCost: 0, plannedCount: 0, closedCost: 0, closedCount: 0, totalCost: 0 }
        );
    }, [monthsData]);

    const maxMonthTotal = useMemo(() => {
        return Math.max(...monthsData.map(m => m.totalCost), 1);
    }, [monthsData]);

    const formatAmount = (val: number) => {
        return val.toLocaleString(lang === 'cs' ? 'cs-CZ' : lang === 'uk' ? 'uk-UA' : 'en-US', {
            minimumFractionDigits: val % 1 === 0 ? 0 : 2,
            maximumFractionDigits: 2
        });
    };

    const getTechNamesForItem = (item: { techId?: string; techIds?: string[] }) => {
        return getTechIds(item)
            .map(id => technologies.find(tItem => tItem.id === id))
            .filter(Boolean)
            .map(tItem => getLocalized(tItem!.name, lang));
    };

    if (user.role !== 'admin') {
        return null;
    }

    if (loading) {
        return (
            <div className="p-10 flex justify-center">
                <Loader className="animate-spin w-8 h-8 text-blue-600" />
            </div>
        );
    }

    const currentYearIdx = availableYears.indexOf(selectedYear);
    const canPrevYear = currentYearIdx > 0;
    const canNextYear = currentYearIdx >= 0 && currentYearIdx < availableYears.length - 1;
    const activeDetailData = detailMonth !== null ? monthsData[detailMonth] : null;

    return (
        <div className="space-y-6">
            {/* Header & Year Switcher */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-white p-5 rounded-lg shadow-sm border border-slate-200">
                <div>
                    <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                        <Euro className="w-6 h-6 text-blue-600" />
                        {t('headers.budget')} – {selectedYear}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                        {t('budget.planned_templates')} + {t('budget.closed_requests')}
                    </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                    <button
                        type="button"
                        disabled={!canPrevYear}
                        onClick={() => canPrevYear && setSelectedYear(availableYears[currentYearIdx - 1])}
                        className="p-2 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                        title="Předchozí rok"
                    >
                        <ChevronLeft className="w-4 h-4 text-slate-600" />
                    </button>

                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                        {availableYears.map(yr => (
                            <button
                                key={yr}
                                type="button"
                                onClick={() => setSelectedYear(yr)}
                                className={`px-3 py-1.5 rounded-md text-sm font-semibold transition-colors ${
                                    selectedYear === yr
                                        ? 'bg-blue-600 text-white shadow-xs'
                                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                                }`}
                            >
                                {yr}
                            </button>
                        ))}
                    </div>

                    <button
                        type="button"
                        disabled={!canNextYear}
                        onClick={() => canNextYear && setSelectedYear(availableYears[currentYearIdx + 1])}
                        className="p-2 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                        title="Další rok"
                    >
                        <ChevronRight className="w-4 h-4 text-slate-600" />
                    </button>
                </div>
            </div>

            {/* Technology Multi-Select Filter */}
            <div className="bg-white p-4 rounded-lg shadow-sm border border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div className="w-full sm:w-80">
                        <MultiSelect
                            label={t('col.technology')}
                            options={localizedTechOptions}
                            selectedIds={selectedTechIds}
                            onChange={setSelectedTechIds}
                            searchable
                        />
                    </div>
                    {selectedTechIds.length > 0 && (
                        <button
                            type="button"
                            onClick={() => setSelectedTechIds([])}
                            className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1 self-start sm:self-end py-1.5"
                        >
                            <X className="w-3.5 h-3.5" />
                            {t('common.clear_filter')}
                        </button>
                    )}
                </div>

                {selectedTechIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                        <span className="text-xs text-slate-400 flex items-center gap-1 mr-1">
                            <Filter className="w-3 h-3" />
                            {t('common.filter')}:
                        </span>
                        {selectedTechIds.map(id => {
                            const techOpt = localizedTechOptions.find(o => o.id === id);
                            if (!techOpt) return null;
                            return (
                                <span
                                    key={id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-xs font-medium"
                                >
                                    {techOpt.name}
                                    <button
                                        type="button"
                                        onClick={() => setSelectedTechIds(prev => prev.filter(x => x !== id))}
                                        className="hover:text-blue-900"
                                    >
                                        <X className="w-3 h-3" />
                                    </button>
                                </span>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Annual Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="bg-white p-5 rounded-lg shadow-sm border border-slate-200">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                                {t('budget.planned_templates')}
                            </p>
                            <p className="text-2xl font-bold text-indigo-700 mt-2">
                                {formatAmount(yearTotals.plannedCost)} €
                            </p>
                            <p className="text-xs text-slate-400 mt-1">
                                {yearTotals.plannedCount} {t('budget.items_count')} ({selectedYear})
                            </p>
                        </div>
                        <div className="p-3 rounded-full bg-indigo-50 text-indigo-600">
                            <Calendar className="w-6 h-6" />
                        </div>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-lg shadow-sm border border-slate-200">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                                {t('budget.closed_requests')}
                            </p>
                            <p className="text-2xl font-bold text-emerald-700 mt-2">
                                {formatAmount(yearTotals.closedCost)} €
                            </p>
                            <p className="text-xs text-slate-400 mt-1">
                                {yearTotals.closedCount} {t('budget.items_count')} ({selectedYear})
                            </p>
                        </div>
                        <div className="p-3 rounded-full bg-emerald-50 text-emerald-600">
                            <CheckCircle2 className="w-6 h-6" />
                        </div>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-lg shadow-sm border border-blue-200 bg-gradient-to-br from-white to-blue-50/40">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">
                                {t('budget.year_total')} ({selectedYear})
                            </p>
                            <p className="text-3xl font-bold text-slate-900 mt-2">
                                {formatAmount(yearTotals.totalCost)} €
                            </p>
                            <p className="text-xs text-slate-500 mt-1">
                                {yearTotals.plannedCount + yearTotals.closedCount} {t('budget.items_count')}
                            </p>
                        </div>
                        <div className="p-3 rounded-full bg-blue-600 text-white">
                            <Euro className="w-6 h-6" />
                        </div>
                    </div>
                </div>
            </div>

            {/* 12 Calendar Months Table */}
            <div className="bg-white rounded-lg shadow-sm border border-slate-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="text-xs text-slate-500 uppercase bg-slate-50 border-b border-slate-200">
                            <tr>
                                <th className="px-4 py-3.5">{t('budget.month')}</th>
                                <th className="px-4 py-3.5 text-right">{t('budget.planned_templates')}</th>
                                <th className="px-4 py-3.5 text-right">{t('budget.closed_requests')}</th>
                                <th className="px-4 py-3.5 text-right">{t('budget.month_total')}</th>
                                <th className="px-4 py-3.5 w-48 hidden lg:table-cell">Podíl v roce</th>
                                <th className="px-4 py-3.5 text-right">{t('common.actions')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {monthsData.map(m => {
                                const isCurrentMonth = selectedYear === currentYear && m.monthIndex === currentMonth;
                                const barPercent = m.totalCost > 0 ? Math.min(100, Math.round((m.totalCost / maxMonthTotal) * 100)) : 0;
                                const plannedPercent = m.totalCost > 0 ? Math.round((m.plannedCost / m.totalCost) * 100) : 0;

                                return (
                                    <tr
                                        key={m.monthIndex}
                                        onClick={() => setDetailMonth(m.monthIndex)}
                                        className={`hover:bg-slate-50 cursor-pointer transition-colors ${
                                            isCurrentMonth ? 'bg-blue-50/40' : ''
                                        }`}
                                    >
                                        <td className="px-4 py-3.5 font-medium text-slate-800 whitespace-nowrap">
                                            <div className="flex items-center gap-2">
                                                <span className="w-6 text-xs text-slate-400 font-mono">
                                                    {String(m.monthIndex + 1).padStart(2, '0')}.
                                                </span>
                                                <span className={isCurrentMonth ? 'font-bold text-blue-700' : ''}>
                                                    {t(`month.${m.monthIndex}`)}
                                                </span>
                                                {isCurrentMonth && (
                                                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold">
                                                        {t('action.today')}
                                                    </span>
                                                )}
                                            </div>
                                        </td>

                                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                            <div className="font-semibold text-indigo-700">
                                                {formatAmount(m.plannedCost)} €
                                            </div>
                                            <div className="text-[11px] text-slate-400">
                                                {m.plannedOccurrences.length} {t('budget.items_count')}
                                            </div>
                                        </td>

                                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                            <div className="font-semibold text-emerald-700">
                                                {formatAmount(m.closedCost)} €
                                            </div>
                                            <div className="text-[11px] text-slate-400">
                                                {m.closedRequests.length} {t('budget.items_count')}
                                            </div>
                                        </td>

                                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                                            <span className={`text-base font-bold ${m.totalCost > 0 ? 'text-slate-900' : 'text-slate-400'}`}>
                                                {formatAmount(m.totalCost)} €
                                            </span>
                                        </td>

                                        <td className="px-4 py-3.5 hidden lg:table-cell">
                                            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden flex">
                                                {barPercent > 0 && (
                                                    <div
                                                        style={{ width: `${barPercent}%` }}
                                                        className="h-full flex overflow-hidden rounded-full"
                                                    >
                                                        <div
                                                            style={{ width: `${plannedPercent}%` }}
                                                            className="bg-indigo-500 h-full"
                                                            title={`${t('budget.planned_templates')}: ${formatAmount(m.plannedCost)} €`}
                                                        />
                                                        <div
                                                            style={{ width: `${100 - plannedPercent}%` }}
                                                            className="bg-emerald-500 h-full"
                                                            title={`${t('budget.closed_requests')}: ${formatAmount(m.closedCost)} €`}
                                                        />
                                                    </div>
                                                )}
                                            </div>
                                        </td>

                                        <td className="px-4 py-3.5 text-right">
                                            <button
                                                type="button"
                                                onClick={e => {
                                                    e.stopPropagation();
                                                    setDetailMonth(m.monthIndex);
                                                }}
                                                className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors"
                                                title={t('budget.detail_title')}
                                            >
                                                <Eye className="w-4 h-4" />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                        <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-800">
                            <tr>
                                <td className="px-4 py-3.5 uppercase text-xs tracking-wider">
                                    {t('budget.year_total')} ({selectedYear})
                                </td>
                                <td className="px-4 py-3.5 text-right text-indigo-700 whitespace-nowrap">
                                    {formatAmount(yearTotals.plannedCost)} €
                                </td>
                                <td className="px-4 py-3.5 text-right text-emerald-700 whitespace-nowrap">
                                    {formatAmount(yearTotals.closedCost)} €
                                </td>
                                <td className="px-4 py-3.5 text-right text-lg text-slate-900 whitespace-nowrap">
                                    {formatAmount(yearTotals.totalCost)} €
                                </td>
                                <td className="px-4 py-3.5 hidden lg:table-cell"></td>
                                <td className="px-4 py-3.5"></td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>

            {/* Monthly Detail Modal */}
            {activeDetailData && (
                <Modal
                    title={`${t('budget.detail_title')}: ${t(`month.${activeDetailData.monthIndex}`)} ${selectedYear}`}
                    onClose={() => setDetailMonth(null)}
                >
                    <div className="space-y-6 max-h-[75vh] overflow-y-auto p-1">
                        {/* Summary Row */}
                        <div className="grid grid-cols-3 gap-3 bg-slate-50 p-3 rounded border border-slate-200 text-center">
                            <div>
                                <div className="text-[11px] text-slate-500">{t('budget.planned_templates')}</div>
                                <div className="font-bold text-indigo-700 text-base">
                                    {formatAmount(activeDetailData.plannedCost)} €
                                </div>
                            </div>
                            <div>
                                <div className="text-[11px] text-slate-500">{t('budget.closed_requests')}</div>
                                <div className="font-bold text-emerald-700 text-base">
                                    {formatAmount(activeDetailData.closedCost)} €
                                </div>
                            </div>
                            <div>
                                <div className="text-[11px] text-slate-500">{t('budget.month_total')}</div>
                                <div className="font-bold text-slate-900 text-base">
                                    {formatAmount(activeDetailData.totalCost)} €
                                </div>
                            </div>
                        </div>

                        {/* Section 1: Planned Templates without created request */}
                        <div>
                            <h4 className="text-sm font-bold text-slate-700 mb-2 flex items-center gap-1.5">
                                <Wrench className="w-4 h-4 text-indigo-600" />
                                {t('budget.planned_templates')} ({activeDetailData.plannedOccurrences.length})
                            </h4>
                            {activeDetailData.plannedOccurrences.length === 0 ? (
                                <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded border border-slate-100">
                                    {t('budget.no_items')}
                                </p>
                            ) : (
                                <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                                    {activeDetailData.plannedOccurrences.map((occ, idx) => {
                                        const techNames = getTechNamesForItem(occ.template);
                                        return (
                                            <div
                                                key={`${occ.template.id}-${occ.dateStr}-${idx}`}
                                                onClick={() => {
                                                    setDetailMonth(null);
                                                    onNavigate('maintenance');
                                                }}
                                                className="p-3 hover:bg-slate-50 flex items-start justify-between gap-3 cursor-pointer text-sm"
                                            >
                                                <div>
                                                    <div className="font-semibold text-slate-800">
                                                        {getLocalized(occ.template.title, lang)}
                                                    </div>
                                                    {techNames.length > 0 && (
                                                        <div className="mt-1 space-y-0.5 text-xs text-slate-500">
                                                            {techNames.map((name, i) => (
                                                                <div key={i}>• {name}</div>
                                                            ))}
                                                        </div>
                                                    )}
                                                    <div className="text-xs text-slate-400 mt-1">
                                                        {t('common.date')}: {occ.date.toLocaleDateString()}
                                                    </div>
                                                </div>
                                                <div className="font-bold text-indigo-700 whitespace-nowrap">
                                                    {formatAmount(occ.price)} €
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Section 2: Closed Paid Requests */}
                        <div>
                            <h4 className="text-sm font-bold text-slate-700 mb-2 flex items-center gap-1.5">
                                <ClipboardCheck className="w-4 h-4 text-emerald-600" />
                                {t('budget.closed_requests')} ({activeDetailData.closedRequests.length})
                            </h4>
                            {activeDetailData.closedRequests.length === 0 ? (
                                <p className="text-xs text-slate-400 italic bg-slate-50 p-3 rounded border border-slate-100">
                                    {t('budget.no_items')}
                                </p>
                            ) : (
                                <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                                    {activeDetailData.closedRequests.map(item => {
                                        const techNames = getTechNamesForItem(item.request);
                                        return (
                                            <div
                                                key={item.request.id}
                                                onClick={() => {
                                                    setDetailMonth(null);
                                                    onNavigate('requests', { status: ['solved'] });
                                                }}
                                                className="p-3 hover:bg-slate-50 flex items-start justify-between gap-3 cursor-pointer text-sm"
                                            >
                                                <div>
                                                    <div className="font-semibold text-slate-800">
                                                        {getLocalized(item.request.title, lang)}
                                                    </div>
                                                    {techNames.length > 0 && (
                                                        <div className="mt-1 space-y-0.5 text-xs text-slate-500">
                                                            {techNames.map((name, i) => (
                                                                <div key={i}>• {name}</div>
                                                            ))}
                                                        </div>
                                                    )}
                                                    <div className="text-xs text-slate-400 mt-1">
                                                        {t('form.planned_resolution_date')}: {item.closedDate.toLocaleDateString()}
                                                    </div>
                                                </div>
                                                <div className="font-bold text-emerald-700 whitespace-nowrap">
                                                    {formatAmount(item.cost)} €
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                </Modal>
            )}
        </div>
    );
};
