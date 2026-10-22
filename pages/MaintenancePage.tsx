
import React, { useState, useEffect } from 'react';
import { db, api, isProductionDomain } from '../lib/db';
import { useI18n } from '../lib/i18n';
import { calculateNextMaintenanceDate, getLocalized, getTechIds } from '../lib/helpers';
import { User, Maintenance, Technology, Supplier, Location, Workplace } from '../lib/types';
import { Plus, Filter, ArrowLeft, Edit, Loader, X, Trash, Calendar, List, Zap, Clock, AlertTriangle, CheckCircle, ArrowUp, ArrowDown, ArrowUpDown, Euro } from 'lucide-react';
import { Modal, ConfirmModal, MultiSelect } from '../components/Shared';

interface MaintenancePageProps {
    user: User;
    onNavigate: (page: string, params?: any) => void;
}

export const MaintenancePage = ({ user, onNavigate }: MaintenancePageProps) => {
    const { t, lang } = useI18n();
    
    // --- Data States ---
    const [loading, setLoading] = useState(true);
    const [templates, setTemplates] = useState<Maintenance[]>([]);
    const [technologies, setTechnologies] = useState<Technology[]>([]);
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [users, setUsers] = useState<User[]>([]);
    const [locations, setLocations] = useState<Location[]>([]);
    const [workplaces, setWorkplaces] = useState<Workplace[]>([]);

    const [view, setView] = useState<'list' | 'detail'>('list');
    const [selectedTemplate, setSelectedTemplate] = useState<Maintenance | null>(null);

    // Filter States
    const [filters, setFilters] = useState({
        techName: '',
        serialNumber: '',
        supplierId: '',
        responsiblePersonId: '',
        groupType: 'all' as 'all' | 'multi' | 'single',
        locationIds: [] as string[],
        workplaceIds: [] as string[]
    });
    const [showFilters, setShowFilters] = useState(user.role !== 'operator');

    // Action States
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [runNowTemplate, setRunNowTemplate] = useState<Maintenance | null>(null);
    const [historyTemplate, setHistoryTemplate] = useState<Maintenance | null>(null);
    const [logs, setLogs] = useState<any[]>([]);
    const [logsLoading, setLogsLoading] = useState(false);

    const refresh = async () => {
        setLoading(true);
        try {
            const token = localStorage.getItem('auth_token');
            const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));

            if (isMock) {
                const reqs = db.requests.list();
                const maints = db.maintenances.list().map(m => {
                    const mTechIds = getTechIds(m);
                    return {
                        ...m,
                        techId: mTechIds[0] || m.techId || '',
                        techIds: mTechIds,
                        price: m.price !== undefined && m.price !== null ? m.price : 0,
                        generatedRequestCount: reqs.filter(r => r.maintenanceId === m.id && !['solved', 'cancelled'].includes(r.state)).length
                    };
                });
                setTemplates(maints);
                setTechnologies(db.technologies.list());
                setSuppliers(db.suppliers.list());
                setUsers(db.users.list());
                setLocations(db.locations.list());
                setWorkplaces(db.workplaces.list());
            } else {
                const [maintData, techData, supData, userData, locData, wpData] = await Promise.all([
                    api.get('/maintenance'),
                    api.get('/technologies'),
                    api.get('/suppliers'),
                    api.get('/users'),
                    api.get('/locations'),
                    api.get('/locations/workplaces')
                ]);
                setTemplates(maintData);
                setTechnologies(techData);
                setSuppliers(supData);
                setUsers(userData);
                setLocations(locData);
                setWorkplaces(wpData);
            }
        } catch (e) {
            console.error("Failed to load maintenance data", e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        refresh();
    }, []);

    // Load logs when history modal opens
    useEffect(() => {
        if (historyTemplate) {
            const fetchLogs = async () => {
                setLogsLoading(true);
                try {
                    const token = localStorage.getItem('auth_token');
                    const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));
                    
                    if (isMock) {
                        setLogs([]);
                    } else {
                        const data = await api.get(`/maintenance/${historyTemplate.id}/history`);
                        setLogs(data);
                    }
                } catch(e) { console.error(e); }
                finally { setLogsLoading(false); }
            }
            fetchLogs();
        }
    }, [historyTemplate]);

    const resetFilters = () => {
        setFilters({
            techName: '',
            serialNumber: '',
            supplierId: '',
            responsiblePersonId: '',
            groupType: 'all',
            locationIds: [],
            workplaceIds: []
        });
    };

    const handleRowClick = (m: Maintenance) => {
        setSelectedTemplate(m);
        setView('detail');
    };

    const handleDelete = async () => {
        if (!selectedTemplate) return;
        setLoading(true);
        try {
            const token = localStorage.getItem('auth_token');
            const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));

            if (isMock) {
                const current = db.maintenances.list().filter(x => x.id !== selectedTemplate.id);
                localStorage.setItem('tmp_maintenances', JSON.stringify(current));
            } else {
                await api.delete(`/maintenance/${selectedTemplate.id}`);
            }
            setShowDeleteConfirm(false);
            setSelectedTemplate(null);
            refresh();
        } catch (e) {
            console.error("Delete Error", e);
        } finally {
            setLoading(false);
        }
    };

    const handleRunNow = async () => {
        if (!runNowTemplate) return;
        setLoading(true);
        try {
            const token = localStorage.getItem('auth_token');
            const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));

            if (isMock) {
                const mTechIds = getTechIds(runNowTemplate);
                // Create 1 single request for the entire maintenance plan containing all its techIds
                const req = {
                    techId: mTechIds[0] || runNowTemplate.techId,
                    techIds: mTechIds,
                    locationId: runNowTemplate.locationId,
                    maintenanceId: runNowTemplate.id,
                    title: runNowTemplate.title,
                    authorId: user.id,
                    solverId: runNowTemplate.responsiblePersonIds?.[0] || '',
                    state: runNowTemplate.responsiblePersonIds?.length > 0 ? 'assigned' : 'new',
                    priority: 'priority',
                    description: runNowTemplate.description,
                    plannedResolutionDate: new Date().toISOString().split('T')[0],
                    estimatedCost: Number(runNowTemplate.price) || 0,
                    estimatedTime: runNowTemplate.estimatedTime || undefined
                };
                db.requests.add(req);
                db.maintenances.update(runNowTemplate.id, { lastGeneratedDate: new Date().toISOString() });
            } else {
                await api.post(`/maintenance/${runNowTemplate.id}/run`, {});
            }
            setRunNowTemplate(null);
            refresh();
        } catch (e) {
            console.error("Run Now Error", e);
        } finally {
            setLoading(false);
        }
    };

    // Filter Logic
    const filteredTemplates = templates.filter(m => {
        const mTechIds = getTechIds(m);
        const mTechs = mTechIds.map(id => technologies.find(t => t.id === id)).filter(Boolean) as Technology[];

        // Operator Restriction Logic
        if (user.role === 'operator') {
            if (mTechs.length === 0) return false;
            
            const hasAccess = mTechs.some(tech => {
                const techWorkplaceIds = tech.workplaceIds || [];
                return techWorkplaceIds.some(wpId => {
                    const workplace = workplaces.find(w => w.id === wpId);
                    if (!workplace) return false;
                    return (user.assignedWorkplaceIds || []).includes(workplace.id) || 
                           (user.assignedLocationIds || []).includes(workplace.locationId);
                });
            });
            
            if (!hasAccess) return false;
        }

        // --- FILTERS ---
        if (filters.groupType === 'multi' && mTechIds.length <= 1) return false;
        if (filters.groupType === 'single' && mTechIds.length > 1) return false;

        if (filters.techName) {
            const q = filters.techName.toLowerCase();
            const matchesAnyTech = mTechs.some(tech => getLocalized(tech.name, lang).toLowerCase().includes(q));
            const matchesTitle = (m.title || '').toLowerCase().includes(q);
            if (!matchesAnyTech && !matchesTitle) return false;
        }
        if (filters.serialNumber) {
            const q = filters.serialNumber.toLowerCase();
            const matchesAnySn = mTechs.some(tech => tech.serialNumber?.toLowerCase().includes(q));
            if (!matchesAnySn) return false;
        }
        if (filters.supplierId && m.supplierId !== filters.supplierId) return false;
        if (filters.responsiblePersonId) { if (!m.responsiblePersonIds?.includes(filters.responsiblePersonId)) return false; }
        
        const techWpIds = Array.from(new Set(mTechs.flatMap(tech => tech.workplaceIds || [])));
        const techLocIds = Array.from(new Set([
            ...(m.locationId ? [m.locationId] : []),
            ...(techWpIds.map(wpId => workplaces.find(w => w.id === wpId)?.locationId).filter(Boolean) as string[])
        ]));

        if (filters.locationIds.length > 0 && !techLocIds.some(locId => filters.locationIds.includes(locId))) return false;
        if (filters.workplaceIds.length > 0 && !techWpIds.some(wpId => filters.workplaceIds.includes(wpId))) return false;

        return true;
    });

    const filteredWorkplaces = filters.locationIds.length > 0
        ? workplaces.filter(w => filters.locationIds.includes(w.locationId))
        : workplaces;

    const localizedLocations = locations.map(l => ({ id: l.id, name: getLocalized(l.name, lang) }));
    const localizedWorkplaces = filteredWorkplaces.map(w => ({ id: w.id, name: getLocalized(w.name, lang) }));

    // --- SORTING STATE & LOGIC ---
    type MaintSortKey = 'tech' | 'group' | 'interval' | 'nextRun' | 'price' | 'requests' | 'status';
    const [sortConfig, setSortConfig] = useState<{
        key: MaintSortKey;
        direction: 'asc' | 'desc';
    }>({
        key: 'tech',
        direction: 'asc'
    });

    const handleSort = (key: MaintSortKey) => {
        setSortConfig(current => ({
            key,
            direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc'
        }));
    };

    const sortedTemplates = [...filteredTemplates].sort((a, b) => {
        let comp = 0;
        if (sortConfig.key === 'tech') {
            const namesA = getTechIds(a)
                .map(id => getLocalized(technologies.find(t => t.id === id)?.name, lang))
                .filter(Boolean)
                .join(', ')
                .toLowerCase() || (a.title || '').toLowerCase();
            const namesB = getTechIds(b)
                .map(id => getLocalized(technologies.find(t => t.id === id)?.name, lang))
                .filter(Boolean)
                .join(', ')
                .toLowerCase() || (b.title || '').toLowerCase();
            comp = namesA.localeCompare(namesB);
        } else if (sortConfig.key === 'group') {
            comp = getTechIds(a).length - getTechIds(b).length;
        } else if (sortConfig.key === 'interval') {
            comp = (a.interval || 0) - (b.interval || 0);
        } else if (sortConfig.key === 'nextRun') {
            const dateA = calculateNextMaintenanceDate(a)?.getTime() || (a.isActive ? Infinity : 0);
            const dateB = calculateNextMaintenanceDate(b)?.getTime() || (b.isActive ? Infinity : 0);
            comp = dateA - dateB;
        } else if (sortConfig.key === 'price') {
            comp = (Number(a.price) || 0) - (Number(b.price) || 0);
        } else if (sortConfig.key === 'requests') {
            comp = (a.generatedRequestCount || 0) - (b.generatedRequestCount || 0);
        } else if (sortConfig.key === 'status') {
            comp = (a.isActive ? 1 : 0) - (b.isActive ? 1 : 0);
        }
        return sortConfig.direction === 'asc' ? comp : -comp;
    });

    const SortableHeader = ({ 
        label, 
        sortKey, 
        align = 'left' 
    }: { 
        label: string; 
        sortKey: MaintSortKey; 
        align?: 'left' | 'center' | 'right';
    }) => {
        const isActive = sortConfig.key === sortKey;
        return (
            <th 
                className={`px-4 py-3 cursor-pointer hover:bg-slate-100 transition-colors select-none whitespace-nowrap group ${
                    align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left'
                }`}
                onClick={() => handleSort(sortKey)}
                title={`Seřadit: ${label}`}
            >
                <div className={`inline-flex items-center gap-1.5 ${
                    align === 'center' ? 'justify-center w-full' : align === 'right' ? 'justify-end w-full' : 'justify-start'
                }`}>
                    <span>{label}</span>
                    <span className="inline-flex items-center">
                        {isActive ? (
                            sortConfig.direction === 'asc' ? (
                                <ArrowUp className="w-3.5 h-3.5 text-blue-600 stroke-[2.5]" />
                            ) : (
                                <ArrowDown className="w-3.5 h-3.5 text-blue-600 stroke-[2.5]" />
                            )
                        ) : (
                            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 opacity-60 group-hover:opacity-100 transition-opacity" />
                        )}
                    </span>
                </div>
            </th>
        );
    };

    const renderActiveBadge = (isActive: boolean) => {
        return isActive 
            ? <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">{t('status.planned')}</span>
            : <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-800">{t('status.done')}</span>
    };

    // --- MODALS STATES ---
    const [isCreateOpen, setIsCreateOpen] = useState(false); 
    const [editingId, setEditingId] = useState<string | null>(null);
    
    // --- FORM STATES ---
    const [selectedLocId, setSelectedLocId] = useState('');
    const [techRows, setTechRows] = useState<{ wpId: string; techId: string }[]>([{ wpId: '', techId: '' }]);
    const [maintForm, setMaintForm] = useState<Partial<Maintenance>>({
        title: '', techId: '', techIds: [], locationId: '', supplierId: '', responsiblePersonIds: [],
        description: '', interval: 30, allowedDays: [1,2,3,4,5], isActive: true, price: 0
    });
    const [errors, setErrors] = useState<Record<string, string>>({});

    // --- CRUD OPERATIONS ---
    const openCreateModal = () => {
        setEditingId(null);
        setMaintForm({
            title: '', techId: '', techIds: [], locationId: '', supplierId: '', responsiblePersonIds: [],
            description: '', interval: 30, allowedDays: [1,2,3,4,5], isActive: true, price: 0
        });
        setSelectedLocId('');
        setTechRows([{ wpId: '', techId: '' }]);
        setErrors({});
        setIsCreateOpen(true);
    };

    const openEditModal = (m: Maintenance) => {
        setEditingId(m.id);
        const mTechIds = getTechIds(m);
        let locId = m.locationId || '';
        if (!locId && mTechIds.length > 0) {
            const firstTech = technologies.find(t => t.id === mTechIds[0]);
            if (firstTech && firstTech.workplaceIds && firstTech.workplaceIds.length > 0) {
                const wp = workplaces.find(w => w.id === firstTech.workplaceIds[0]);
                if (wp) locId = wp.locationId;
            }
        }
        setSelectedLocId(locId);

        const initialRows = mTechIds.map(tId => {
            const tech = technologies.find(t => t.id === tId);
            const wpId = tech?.workplaceIds?.find(id => workplaces.find(w => w.id === id)?.locationId === locId) 
                || tech?.workplaceIds?.[0] 
                || '';
            return { wpId, techId: tId };
        });

        setTechRows(initialRows.length > 0 ? initialRows : [{ wpId: '', techId: '' }]);
        setMaintForm({
            ...m,
            techId: mTechIds[0] || m.techId || '',
            techIds: mTechIds,
            locationId: locId,
            price: m.price !== undefined && m.price !== null ? m.price : 0
        });
        setErrors({});
        setIsCreateOpen(true);
    };

    // --- VALIDATION LOGIC ---
    const validate = () => {
        const newErrors: Record<string, string> = {};
        const selectedTechIds = Array.from(new Set(techRows.map(r => r.techId).filter(Boolean)));
        if (selectedTechIds.length === 0) newErrors.techId = t('validation.required');
        if (!maintForm.title) newErrors.title = t('validation.required');
        if (!maintForm.interval || maintForm.interval < 1) newErrors.interval = t('validation.required');
        if (!maintForm.allowedDays || maintForm.allowedDays.length === 0) newErrors.allowedDays = t('validation.required');

        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const handleSave = async () => {
        if (!validate()) return;
        setLoading(true);
        try {
            const token = localStorage.getItem('auth_token');
            const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));
            const selectedTechIds = Array.from(new Set(techRows.map(r => r.techId).filter(Boolean)));

            const payload = {
                ...maintForm,
                techId: selectedTechIds[0] || '',
                techIds: selectedTechIds,
                locationId: selectedLocId || maintForm.locationId || undefined,
                price: maintForm.price !== undefined && maintForm.price !== null ? Number(maintForm.price) : 0
            };

            if (isMock) {
                if (editingId) {
                    db.maintenances.update(editingId, payload);
                } else {
                    db.maintenances.add(payload as Omit<Maintenance, 'id'>);
                }
            } else {
                if (editingId) {
                    const updated = await api.put(`/maintenance/${editingId}`, payload);
                    if (updated && updated.id) {
                        setTemplates(prev => prev.map(item => item.id === editingId ? { ...item, ...updated, techIds: selectedTechIds, techId: selectedTechIds[0] || '' } : item));
                        if (selectedTemplate?.id === editingId) {
                            setSelectedTemplate(prev => prev ? { ...prev, ...updated, techIds: selectedTechIds, techId: selectedTechIds[0] || '' } : prev);
                        }
                    }
                } else {
                    const created = await api.post('/maintenance', payload);
                    if (created && created.id) {
                        setTemplates(prev => [...prev, { ...created, techIds: selectedTechIds, techId: selectedTechIds[0] || '', generatedRequestCount: 0 }]);
                    }
                }
            }
            setIsCreateOpen(false);
            await refresh();
        } catch (e) {
            console.error("Save Error", e);
        } finally {
            setLoading(false);
        }
    };

    if (loading && templates.length === 0) return <div className="p-10 flex justify-center"><Loader className="animate-spin w-8 h-8 text-blue-600"/></div>;

    // --- VIEW RENDER ---
    if (view === 'detail' && selectedTemplate) {
        const mTechs = getTechIds(selectedTemplate)
            .map(id => technologies.find(t => t.id === id))
            .filter(Boolean) as Technology[];
        const supplier = suppliers.find(s => s.id === selectedTemplate.supplierId);
        const responsibleNames = selectedTemplate.responsiblePersonIds
            ?.map(id => users.find(u => u.id === id)?.name).filter(Boolean).join(', ');
        const dayNames = selectedTemplate.allowedDays.sort().map(d => t(`day.${d}`)).join(', ');
        
        const nextRun = calculateNextMaintenanceDate(selectedTemplate);

        return (
            <div className="space-y-6">
                <div className="flex items-center justify-between">
                     <button onClick={() => setView('list')} className="text-blue-600 hover:underline flex items-center">
                        <ArrowLeft className="w-4 h-4 mr-1"/> {t('common.back')}
                     </button>
                </div>

                <div className="grid grid-cols-1 gap-6">
                    <div className="space-y-6">
                        <div className="bg-white rounded border border-slate-200 p-6 shadow-sm">
                            <div className="flex justify-between items-start mb-4">
                                <div>
                                    <h2 className="text-2xl font-bold text-slate-800">{selectedTemplate.title}</h2>
                                    <div className="mt-2 space-y-1.5">
                                        {mTechs.length > 0 ? mTechs.map(tech => (
                                            <div key={tech.id} className="text-slate-700 text-sm bg-slate-50 px-3 py-1.5 rounded border border-slate-100">
                                                <span className="font-semibold">{getLocalized(tech.name, lang)}</span>
                                                {tech.serialNumber && <span className="text-slate-500 ml-2 font-mono text-xs">({t('form.serial_number')}: {tech.serialNumber})</span>}
                                            </div>
                                        )) : (
                                            <div className="text-slate-500">Neznámá technologie</div>
                                        )}
                                    </div>
                                </div>
                                {renderActiveBadge(selectedTemplate.isActive)}
                            </div>
                            
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm mt-6">
                                <div><span className="text-slate-500 block">{t('form.interval')}</span> {selectedTemplate.interval} {t('common.days')}</div>
                                <div><span className="text-slate-500 block">{t('form.allowed_days')}</span> {dayNames}</div>
                                <div><span className="text-slate-500 block">{t('form.supplier')}</span> {supplier ? getLocalized(supplier.name, lang) : <span className="text-slate-400 italic">{t('form.internal_solution')}</span>}</div>
                                <div><span className="text-slate-500 block">{t('form.responsible_person')}</span> {responsibleNames || <span className="text-slate-400 italic">{t('option.unassigned')}</span>}</div>
                                <div><span className="text-slate-500 block">{t('col.cost')}</span> <span className="font-semibold text-slate-800">{selectedTemplate.price ?? 0} €</span></div>
                                <div><span className="text-slate-500 block">Platnost od</span> {selectedTemplate.validFrom ? new Date(selectedTemplate.validFrom).toLocaleDateString() : '-'}</div>
                                <div><span className="text-slate-500 block">Poslední generování</span> {selectedTemplate.lastGeneratedDate ? new Date(selectedTemplate.lastGeneratedDate).toLocaleDateString() : '-'}</div>
                                <div>
                                    <span className="text-slate-500 block">Příští generování</span>
                                    <span className="font-bold text-slate-800 flex items-center gap-2">
                                        {nextRun ? nextRun.toLocaleDateString() : 'Neaktivní'}
                                        {nextRun && nextRun <= new Date() && <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 rounded">Dnes/Zítra</span>}
                                    </span>
                                </div>
                            </div>
                            
                            <div className="mt-4 border-t pt-4">
                                <button 
                                    onClick={() => onNavigate('requests', { maintenanceId: selectedTemplate.id })}
                                    className="flex items-center gap-2 text-blue-600 hover:text-blue-800 bg-blue-50 px-3 py-2 rounded transition-colors w-full md:w-auto justify-center"
                                >
                                    <List className="w-4 h-4" /> 
                                    Zobrazit {selectedTemplate.generatedRequestCount} vygenerovaných požadavků
                                </button>
                            </div>

                            <div className="mt-6">
                                <h4 className="font-bold text-sm text-slate-700 mb-2">{t('form.description')}</h4>
                                <p className="text-slate-600 bg-slate-50 p-3 rounded">{selectedTemplate.description || '-'}</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    // --- LIST VIEW ---
    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <h2 className="text-2xl font-bold text-slate-800">{t('headers.maintenance_plan')}</h2>
                <div className="flex gap-2">
                    <button onClick={() => setShowFilters(!showFilters)} className={`px-3 py-2 rounded border ${showFilters ? 'bg-blue-50 border-blue-200 text-blue-600' : 'bg-white border-slate-200 text-slate-600'}`}>
                         <Filter className="w-5 h-5" />
                    </button>
                    {user.role !== 'operator' && (
                        <button onClick={openCreateModal} className="bg-blue-600 text-white px-4 py-2 rounded shadow-sm hover:bg-blue-700 flex items-center">
                            <Plus className="w-4 h-4 mr-2" /> {t('headers.new_maintenance')}
                        </button>
                    )}
                </div>
            </div>

            {/* Filters Toolbar */}
            {showFilters && (
                <div className="bg-white p-4 rounded border border-slate-200 shadow-sm text-sm">
                    <div className="flex justify-between items-center mb-3">
                        <span className="font-bold text-slate-700">{t('common.filter')}</span>
                        <button onClick={resetFilters} className="text-xs text-blue-600 hover:underline">Reset</button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
                        <div>
                            <label className="block text-xs text-slate-500 mb-1">Název technologie</label>
                            <input className="w-full p-1.5 border rounded" value={filters.techName} onChange={e => setFilters({...filters, techName: e.target.value})} />
                        </div>
                        <div>
                            <label className="block text-xs text-slate-500 mb-1">{t('form.serial_number')}</label>
                            <input className="w-full p-1.5 border rounded" placeholder="S.N." value={filters.serialNumber} onChange={e => setFilters({...filters, serialNumber: e.target.value})} />
                        </div>
                        <div><MultiSelect label={t('form.location')} options={localizedLocations} selectedIds={filters.locationIds} onChange={(ids) => setFilters({...filters, locationIds: ids, workplaceIds: []})} /></div>
                        <div><MultiSelect label={t('form.workplace')} options={localizedWorkplaces} selectedIds={filters.workplaceIds} onChange={(ids) => setFilters({...filters, workplaceIds: ids})} /></div>
                        <div>
                             <label className="block text-xs text-slate-500 mb-1">{t('form.supplier')} / {t('form.responsible_person')}</label>
                             <select className="w-full p-1.5 border rounded" value={filters.supplierId} onChange={e => setFilters({...filters, supplierId: e.target.value})}>
                                <option value="">{t('common.all')}</option>
                                {suppliers.map(s => <option key={s.id} value={s.id}>{getLocalized(s.name, lang)}</option>)}
                             </select>
                        </div>
                        <div>
                             <label className="block text-xs text-slate-500 mb-1">{t('col.group_maintenance')}</label>
                             <select 
                                className="w-full p-1.5 border rounded" 
                                value={filters.groupType} 
                                onChange={e => setFilters({...filters, groupType: e.target.value as 'all' | 'multi' | 'single'})}
                             >
                                <option value="all">{t('filter.group_all')}</option>
                                <option value="multi">{t('filter.group_multi')}</option>
                                <option value="single">{t('filter.group_single')}</option>
                             </select>
                        </div>
                    </div>
                </div>
            )}

            <div className="bg-white p-6 rounded shadow-sm border border-slate-200">
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="text-xs text-slate-500 uppercase bg-slate-50 border-b">
                            <tr>
                                <SortableHeader label="Technologie" sortKey="tech" />
                                <th className="px-4 py-3 whitespace-nowrap text-center">
                                    <div className="flex flex-col items-center gap-1">
                                        <button
                                            type="button"
                                            onClick={() => handleSort('group')}
                                            className="inline-flex items-center gap-1.5 uppercase font-bold text-xs text-slate-500 hover:text-slate-800"
                                            title={`Seřadit: ${t('col.group_maintenance')}`}
                                        >
                                            <span>{t('col.group_maintenance')}</span>
                                            {sortConfig.key === 'group' ? (
                                                sortConfig.direction === 'asc' ? (
                                                    <ArrowUp className="w-3.5 h-3.5 text-blue-600 stroke-[2.5]" />
                                                ) : (
                                                    <ArrowDown className="w-3.5 h-3.5 text-blue-600 stroke-[2.5]" />
                                                )
                                            ) : (
                                                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 opacity-60" />
                                            )}
                                        </button>
                                        <select
                                            className="text-[11px] normal-case font-normal border border-slate-200 rounded px-1.5 py-0.5 bg-white text-slate-700 cursor-pointer"
                                            value={filters.groupType}
                                            onClick={e => e.stopPropagation()}
                                            onChange={e => setFilters({ ...filters, groupType: e.target.value as 'all' | 'multi' | 'single' })}
                                        >
                                            <option value="all">{t('filter.group_all')}</option>
                                            <option value="multi">{t('filter.group_multi')}</option>
                                            <option value="single">{t('filter.group_single')}</option>
                                        </select>
                                    </div>
                                </th>
                                <SortableHeader label={t('form.interval')} sortKey="interval" />
                                <SortableHeader label="Generování" sortKey="nextRun" />
                                <SortableHeader label={t('col.cost')} sortKey="price" align="right" />
                                <SortableHeader label={t('col.open_requests')} sortKey="requests" align="center" />
                                <SortableHeader label={t('common.status')} sortKey="status" align="center" />
                                <th className="px-4 py-3 text-right">{t('common.actions')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sortedTemplates.length === 0 ? (
                                <tr><td colSpan={8} className="p-4 text-center text-slate-400">Žádné šablony údržby</td></tr>
                            ) : (
                                sortedTemplates.map(m => {
                                    const mTechIds = getTechIds(m);
                                    const mTechs = mTechIds.map(id => technologies.find(t => t.id === id)).filter(Boolean) as Technology[];
                                    const nextRun = calculateNextMaintenanceDate(m);
                                    const isGroup = mTechIds.length > 1;

                                    return (
                                        <tr key={m.id} onClick={() => handleRowClick(m)} className="border-b hover:bg-slate-50 cursor-pointer group">
                                            <td className="px-4 py-3 font-medium">
                                                <div className="space-y-1.5">
                                                    {mTechs.length > 0 ? (
                                                        mTechs.map(tech => (
                                                            <div key={tech.id} className="leading-tight">
                                                                <div className="text-slate-800">{getLocalized(tech.name, lang)}</div>
                                                                {tech.serialNumber && <div className="text-xs text-slate-500 font-mono">{tech.serialNumber}</div>}
                                                            </div>
                                                        ))
                                                    ) : (
                                                        <div>Neznámá technologie</div>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap text-center">
                                                {isGroup ? (
                                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-100 text-indigo-800">
                                                        {t('common.yes')} ({mTechIds.length})
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
                                                        {t('common.no')} ({mTechIds.length || 1})
                                                    </span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap">{m.interval} {t('common.days')}</td>
                                            <td className="px-4 py-3 whitespace-nowrap text-xs text-slate-600">
                                                <div className="flex items-center gap-1">
                                                    <Calendar className="w-3 h-3" />
                                                    {nextRun ? nextRun.toLocaleDateString() : '-'}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap text-right font-medium text-slate-700">
                                                <span className="inline-flex items-center justify-end">
                                                    <Euro className="w-3 h-3 text-slate-400 mr-1" />
                                                    {m.price !== undefined && m.price !== null ? m.price : 0}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap text-center">
                                                <button 
                                                    onClick={(e) => { e.stopPropagation(); onNavigate('requests', { maintenanceId: m.id }); }}
                                                    className="inline-flex items-center px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors text-xs font-medium border border-blue-100"
                                                    title="Zobrazit požadavky"
                                                >
                                                    <List className="w-3 h-3 mr-1" /> {m.generatedRequestCount || 0}
                                                </button>
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap text-center">{renderActiveBadge(m.isActive)}</td>
                                            <td className="px-4 py-3 text-right">
                                                {user.role !== 'operator' && (
                                                    <div className="flex justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                                        <button 
                                                            onClick={(e) => { e.stopPropagation(); setHistoryTemplate(m); }}
                                                            className="p-1.5 text-slate-400 hover:bg-slate-100 rounded transition-colors"
                                                            title="Historie spouštění"
                                                        >
                                                            <Clock className="w-4 h-4" />
                                                        </button>
                                                        <button 
                                                            onClick={(e) => { e.stopPropagation(); setRunNowTemplate(m); }}
                                                            className="p-1.5 text-amber-500 hover:bg-amber-50 rounded transition-colors"
                                                            title="Vytvořit požadavek ihned"
                                                        >
                                                            <Zap className="w-4 h-4" />
                                                        </button>
                                                        <button 
                                                            onClick={(e) => { e.stopPropagation(); openEditModal(m); }}
                                                            className="p-1.5 text-blue-500 hover:bg-blue-50 rounded transition-colors"
                                                            title="Editovat"
                                                        >
                                                            <Edit className="w-4 h-4" />
                                                        </button>
                                                        <button 
                                                            onClick={(e) => { e.stopPropagation(); setSelectedTemplate(m); setShowDeleteConfirm(true); }}
                                                            className="p-1.5 text-red-500 hover:bg-red-50 rounded transition-colors"
                                                            title="Smazat"
                                                        >
                                                            <Trash className="w-4 h-4" />
                                                        </button>
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {isCreateOpen && (
                <MaintModal 
                    isOpen={isCreateOpen} 
                    onClose={() => setIsCreateOpen(false)} 
                    data={maintForm} 
                    setData={setMaintForm} 
                    isEdit={!!editingId}
                    onSave={handleSave}
                    selectedLocId={selectedLocId}
                    setSelectedLocId={setSelectedLocId}
                    techRows={techRows}
                    setTechRows={setTechRows}
                    errors={errors}
                    t={t}
                    lang={lang}
                    locations={locations}
                    workplaces={workplaces}
                    technologies={technologies}
                    suppliers={suppliers}
                    users={users}
                />
            )}

            {showDeleteConfirm && (
                <ConfirmModal 
                    message={t('msg.confirm_delete')} 
                    onConfirm={handleDelete} 
                    onCancel={() => setShowDeleteConfirm(false)} 
                />
            )}

            {runNowTemplate && (
                <RunNowModal 
                    template={runNowTemplate} 
                    technologies={technologies}
                    lang={lang}
                    onConfirm={handleRunNow} 
                    onCancel={() => setRunNowTemplate(null)}
                    nextRunDate={calculateNextMaintenanceDate(runNowTemplate)}
                />
            )}

            {historyTemplate && (
                <HistoryModal 
                    template={historyTemplate} 
                    logs={logs}
                    loading={logsLoading}
                    onClose={() => { setHistoryTemplate(null); setLogs([]); }}
                />
            )}
        </div>
    );
};

const RunNowModal = ({ template, technologies, lang, onConfirm, onCancel, nextRunDate }: any) => {
    const mTechs = getTechIds(template)
        .map(id => technologies.find((t: Technology) => t.id === id))
        .filter(Boolean) as Technology[];

    return (
        <Modal title="Okamžité vytvoření požadavku" onClose={onCancel}>
            <div className="space-y-4">
                <div className="bg-amber-50 p-3 rounded border border-amber-100 text-sm text-amber-800">
                    <p className="font-bold mb-1 flex items-center"><Zap className="w-4 h-4 mr-1"/> Mimořádné spuštění</p>
                    <p>Chystáte se manuálně vytvořit požadavek pro šablonu: <strong>{template.title}</strong>.</p>
                    {mTechs.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-amber-200/60">
                            <span className="text-xs font-semibold block mb-1">Technologie v požadavku ({mTechs.length}):</span>
                            <div className="space-y-0.5 text-xs">
                                {mTechs.map(tech => (
                                    <div key={tech.id}>• {getLocalized(tech.name, lang)}{tech.serialNumber ? ` (${tech.serialNumber})` : ''}</div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
                
                <div className="text-sm text-slate-600">
                    <p className="mb-2">Standardní termín dalšího generování by byl: <strong>{nextRunDate ? nextRunDate.toLocaleDateString() : 'Není naplánováno'}</strong>.</p>
                    <p>Pokud vytvoříte požadavek nyní, interval pro další automatické generování se přepočítá od dnešního data.</p>
                    {template.price !== undefined && template.price !== null && Number(template.price) > 0 && (
                        <p className="mt-2 text-slate-700">Přednastavená cena požadavku: <strong>{template.price} €</strong></p>
                    )}
                </div>

                <div className="flex justify-end gap-2 pt-4 border-t">
                    <button onClick={onCancel} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded">Zrušit</button>
                    <button onClick={onConfirm} className="px-4 py-2 bg-amber-600 text-white rounded hover:bg-amber-700 flex items-center">
                        <Zap className="w-4 h-4 mr-1" /> Vytvořit ihned
                    </button>
                </div>
            </div>
        </Modal>
    );
}

const HistoryModal = ({ template, logs, loading, onClose }: any) => {
    return (
        <Modal title={`Historie spouštění: ${template.title}`} onClose={onClose}>
            <div className="max-h-[60vh] overflow-auto">
                {loading ? (
                    <div className="p-8 flex justify-center"><Loader className="animate-spin w-6 h-6 text-blue-600"/></div>
                ) : logs.length === 0 ? (
                    <div className="p-4 text-center text-slate-500">Žádná historie není k dispozici.</div>
                ) : (
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 border-b text-xs uppercase text-slate-500">
                            <tr>
                                <th className="p-2">Datum plánu</th>
                                <th className="p-2">Spuštěno</th>
                                <th className="p-2">Stav</th>
                                <th className="p-2">Info</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y">
                            {logs.map((log: any) => (
                                <tr key={log.id}>
                                    <td className="p-2 whitespace-nowrap">{new Date(log.createdAt).toLocaleDateString()}</td>
                                    <td className="p-2 whitespace-nowrap text-xs text-slate-500">
                                        {log.executedAt ? new Date(log.executedAt).toLocaleString() : '-'}
                                    </td>
                                    <td className="p-2">
                                        {log.status === 'success' && <span className="text-green-600 flex items-center gap-1 text-xs font-bold"><CheckCircle className="w-3 h-3"/> OK</span>}
                                        {log.status === 'error' && <span className="text-red-600 flex items-center gap-1 text-xs font-bold"><AlertTriangle className="w-3 h-3"/> Chyba</span>}
                                        {log.status === 'pending' && <span className="text-amber-600 text-xs font-bold">Čeká</span>}
                                    </td>
                                    <td className="p-2 text-xs">
                                        {log.status === 'error' ? <span className="text-red-600">{log.errorMessage}</span> : (log.requestId ? <span className="text-slate-400">ID: {log.requestId.slice(0,8)}...</span> : '-')}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
            <div className="flex justify-end pt-4 border-t mt-2">
                <button onClick={onClose} className="px-4 py-2 bg-slate-100 text-slate-600 rounded hover:bg-slate-200">Zavřít</button>
            </div>
        </Modal>
    );
};

const MaintModal = ({ 
    isOpen, onClose, data, setData, isEdit, onSave, 
    selectedLocId, setSelectedLocId, techRows, setTechRows, errors, t, lang,
    locations, workplaces, technologies, suppliers, users
}: any) => {
    const [confirmRemoveIdx, setConfirmRemoveIdx] = useState<number | null>(null);

    const syncTechIdsToData = (rows: { wpId: string; techId: string }[], locId = selectedLocId) => {
        const validIds = Array.from(new Set(rows.map(r => r.techId).filter(Boolean)));
        setData({
            ...data,
            locationId: locId,
            techId: validIds[0] || '',
            techIds: validIds
        });
    };

    const handleLocationChange = (newLocId: string) => {
        setSelectedLocId(newLocId);
        const resetRows = [{ wpId: '', techId: '' }];
        setTechRows(resetRows);
        syncTechIdsToData(resetRows, newLocId);
    };

    const handleWpChange = (idx: number, newWpId: string) => {
        const updated = techRows.map((row: any, i: number) => i === idx ? { wpId: newWpId, techId: '' } : row);
        setTechRows(updated);
        syncTechIdsToData(updated);
    };

    const handleTechChange = (idx: number, newTechId: string) => {
        const updated = techRows.map((row: any, i: number) => i === idx ? { ...row, techId: newTechId } : row);
        setTechRows(updated);
        syncTechIdsToData(updated);
    };

    const handleAddTechRow = () => {
        setTechRows([...techRows, { wpId: '', techId: '' }]);
    };

    const handleConfirmRemoveTech = () => {
        if (confirmRemoveIdx === null) return;
        const filtered = techRows.filter((_: any, i: number) => i !== confirmRemoveIdx);
        const nextRows = filtered.length > 0 ? filtered : [{ wpId: '', techId: '' }];
        setTechRows(nextRows);
        syncTechIdsToData(nextRows);
        setConfirmRemoveIdx(null);
    };

    const toggleAllowedDay = (day: number) => {
        const currentDays = data.allowedDays || [];
        const newDays = currentDays.includes(day) 
            ? currentDays.filter((d:number) => d !== day) 
            : [...currentDays, day];
        setData({...data, allowedDays: newDays});
    };

    const lastRowHasTech = techRows.length > 0 && Boolean(techRows[techRows.length - 1].techId);
    const availableWorkplacesForLoc = selectedLocId
        ? workplaces.filter((w: any) => w.locationId === selectedLocId)
        : [];

    return (
    <>
    <Modal title={isEdit ? t('headers.edit_maintenance') : t('headers.new_maintenance')} onClose={onClose}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[70vh] overflow-y-auto p-1">
            <div className="col-span-2 space-y-3 p-3 bg-slate-50 rounded border border-slate-200">
                <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.location')}</label>
                    <select 
                        className="w-full p-2 rounded border bg-white" 
                        value={selectedLocId} 
                        onChange={e => handleLocationChange(e.target.value)}
                    >
                        <option value="">{t('option.select_location')}</option>
                        {locations.map((l: any) => <option key={l.id} value={l.id}>{getLocalized(l.name, lang)}</option>)}
                    </select>
                </div>

                {selectedLocId && (
                    <div className="space-y-3">
                        {techRows.map((row: { wpId: string; techId: string }, idx: number) => {
                            const otherSelectedTechIds = techRows
                                .filter((_: any, i: number) => i !== idx)
                                .map((r: any) => r.techId)
                                .filter(Boolean);

                            const availableTechs = row.wpId
                                ? technologies.filter((tech: Technology) => 
                                    tech.workplaceIds?.includes(row.wpId) && 
                                    tech.isVisible && 
                                    !otherSelectedTechIds.includes(tech.id)
                                  )
                                : [];

                            return (
                                <div key={idx} className="p-3 bg-white rounded border border-slate-200 shadow-xs space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold text-slate-600">
                                            {t('form.technology')} #{idx + 1}
                                        </span>
                                        {(row.techId || techRows.length > 1) && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (row.techId) {
                                                        setConfirmRemoveIdx(idx);
                                                    } else {
                                                        const filtered = techRows.filter((_: any, i: number) => i !== idx);
                                                        setTechRows(filtered.length > 0 ? filtered : [{ wpId: '', techId: '' }]);
                                                    }
                                                }}
                                                className="p-1 text-red-500 hover:bg-red-50 rounded transition-colors flex items-center gap-1 text-xs"
                                                title={t('common.delete')}
                                            >
                                                <Trash className="w-4 h-4" />
                                            </button>
                                        )}
                                    </div>

                                    <div>
                                        <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.workplace')}</label>
                                        <select 
                                            className="w-full p-2 rounded border bg-white text-sm" 
                                            value={row.wpId} 
                                            onChange={e => handleWpChange(idx, e.target.value)}
                                        >
                                            <option value="">{t('option.select_wp')}</option>
                                            {availableWorkplacesForLoc.map((w: any) => (
                                                <option key={w.id} value={w.id}>{getLocalized(w.name, lang)}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div>
                                        <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.technology')} *</label>
                                        <div className="flex items-center gap-2">
                                            <select 
                                                className={`w-full border p-2 rounded text-sm ${errors.techId && idx === 0 && !row.techId ? 'border-red-500' : ''} ${!row.wpId ? 'bg-slate-100' : 'bg-white'}`}
                                                value={row.techId} 
                                                onChange={e => handleTechChange(idx, e.target.value)}
                                                disabled={!row.wpId}
                                            >
                                                <option value="">{row.wpId ? t('option.select_tech') : t('option.select_wp_first')}</option>
                                                {availableTechs.map((tech: any) => (
                                                    <option key={tech.id} value={tech.id}>
                                                        {getLocalized(tech.name, lang)}{tech.serialNumber ? ` - ${tech.serialNumber}` : ''}
                                                    </option>
                                                ))}
                                            </select>
                                            {row.techId && (
                                                <button
                                                    type="button"
                                                    onClick={() => setConfirmRemoveIdx(idx)}
                                                    className="p-2 text-red-500 hover:bg-red-50 rounded border border-red-200 transition-colors shrink-0"
                                                    title={t('common.delete')}
                                                >
                                                    <Trash className="w-4 h-4" />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}

                        {lastRowHasTech && (
                            <button
                                type="button"
                                onClick={handleAddTechRow}
                                className="w-full py-2 px-3 border-2 border-dashed border-blue-300 bg-blue-50/40 text-blue-600 hover:bg-blue-50 hover:border-blue-400 rounded flex items-center justify-center gap-1.5 text-sm font-medium transition-colors"
                            >
                                <Plus className="w-4 h-4" /> {t('action.add_next_technology')}
                            </button>
                        )}
                    </div>
                )}

                {errors.techId && <span className="text-xs text-red-500 font-bold block">{errors.techId}</span>}
            </div>

            <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.name')}</label>
                    <input className={`w-full border p-2 rounded ${errors.title ? 'border-red-500' : ''}`} value={data.title} onChange={e => setData({...data, title: e.target.value})} />
                    {errors.title && <span className="text-xs text-red-500">{errors.title}</span>}
            </div>
            
            <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.supplier')}</label>
                    <select className={`w-full border p-2 rounded ${errors.supplierId ? 'border-red-500' : ''}`} value={data.supplierId} onChange={e => setData({...data, supplierId: e.target.value})}>
                    <option value="">{t('option.internal_solution')}</option>
                    {suppliers.map((t: any) => <option key={t.id} value={t.id}>{getLocalized(t.name, lang)}</option>)}
                    </select>
                    {errors.supplierId && <span className="text-xs text-red-500">{errors.supplierId}</span>}
            </div>
            
            <div className="col-span-2">
                 <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                     <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.interval')}</label>
                        <div className="flex items-center">
                            <input type="number" min="1" className={`w-full border p-2 rounded ${errors.interval ? 'border-red-500' : ''}`} value={data.interval} onChange={e => setData({...data, interval: parseInt(e.target.value)})} />
                            <span className="ml-2 text-sm text-slate-500">{t('common.days')}</span>
                        </div>
                        {errors.interval && <span className="text-xs text-red-500">{errors.interval}</span>}
                     </div>
                     <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">{t('col.cost')} (€)</label>
                        <div className="flex items-center">
                            <input 
                                type="number" 
                                min="0" 
                                step="any"
                                className="w-full border p-2 rounded" 
                                value={data.price !== undefined && data.price !== null ? data.price : 0} 
                                onChange={e => setData({...data, price: e.target.value === '' ? 0 : parseFloat(e.target.value) || 0})} 
                            />
                            <span className="ml-2 text-sm text-slate-500">€</span>
                        </div>
                        <span className="text-[10px] text-slate-400 block mt-0.5">Přednastavená cena pro požadavek</span>
                     </div>
                     <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Odhad času (minuty)</label>
                        <div className="flex items-center">
                            <input type="number" min="0" className="w-full border p-2 rounded" value={data.estimatedTime || ''} onChange={e => setData({...data, estimatedTime: parseInt(e.target.value) || undefined})} />
                            <span className="ml-2 text-sm text-slate-500">min</span>
                        </div>
                     </div>
                 </div>
                 
                 <div className="mt-4">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Platnost od</label>
                    <input 
                        type="date" 
                        className="w-full border p-2 rounded text-sm text-slate-700" 
                        value={data.validFrom || ''} 
                        onChange={e => setData({...data, validFrom: e.target.value || undefined})} 
                    />
                    <span className="text-[10px] text-slate-500 block mt-1">Nepovinné. Pokud je vyplněno, interval pro další údržby se začne počítat od tohoto data namísto vytvoření nebo poslední realizace.</span>
                 </div>
            </div>

            <div className="col-span-2">
                 <label className="block text-xs font-medium text-slate-700 mb-2">{t('form.allowed_days')}</label>
                 <div className="flex gap-2 flex-wrap">
                     {[1,2,3,4,5,6,0].map(day => (
                         <label key={day} className={`
                             cursor-pointer px-3 py-1.5 rounded text-sm border transition-colors
                             ${data.allowedDays?.includes(day) 
                                ? 'bg-blue-600 text-white border-blue-600' 
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}
                         `}>
                             <input type="checkbox" className="hidden" checked={data.allowedDays?.includes(day)} onChange={() => toggleAllowedDay(day)} />
                             {t(`day.${day}`)}
                         </label>
                     ))}
                 </div>
                 {errors.allowedDays && <span className="text-xs text-red-500 block mt-1">{errors.allowedDays}</span>}
            </div>

            <div className="col-span-2 mt-2">
                <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={data.isActive} onChange={e => setData({...data, isActive: e.target.checked})} />
                    <span className="text-sm font-medium">{t('label.template_active')}</span>
                </label>
            </div>
            
            <div className="col-span-2 border-t pt-4 mt-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.responsible_person')} (max 1)</label>
                    <div className={`${errors.responsiblePersonIds ? 'border border-red-500 rounded' : ''}`}>
                        <select 
                            className="w-full border p-2 rounded"
                            value={data.responsiblePersonIds?.[0] || ''}
                            onChange={e => setData({
                                ...data, 
                                responsiblePersonIds: e.target.value ? [e.target.value] : [] 
                            })}
                        >
                            <option value="">{t('option.unassigned')}</option>
                            {users
                                .filter((u: any) => (u.role === 'admin' || u.role === 'maintenance') && !u.isBlocked)
                                .map((u: any) => (
                                    <option key={u.id} value={u.id}>{u.name}</option>
                                ))
                            }
                        </select>
                    </div>
            </div>

            <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">{t('form.description')}</label>
                    <textarea className="w-full border p-2 rounded" rows={3} value={data.description} onChange={e => setData({...data, description: e.target.value})} />
            </div>
        </div>
        <div className="flex justify-end pt-4 mt-4 border-t border-slate-100">
            <button onClick={onClose} className="mr-2 text-slate-500 hover:bg-slate-100 px-3 py-2 rounded">{t('common.cancel')}</button>
            <button onClick={onSave} className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700">{t('common.save')}</button>
        </div>
    </Modal>

    {confirmRemoveIdx !== null && (
        <ConfirmModal
            title={t('modal.remove_tech_title')}
            message={t('msg.confirm_remove_tech')}
            onConfirm={handleConfirmRemoveTech}
            onCancel={() => setConfirmRemoveIdx(null)}
        />
    )}
    </>
)};
