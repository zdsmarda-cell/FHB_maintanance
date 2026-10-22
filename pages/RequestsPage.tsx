
import React, { useState, useEffect, useMemo } from 'react';
import { db, api, isProductionDomain } from '../lib/db';
import { useI18n } from '../lib/i18n';
import { Request, User, Technology, Supplier, Project } from '../lib/types';
import { Loader, Plus, Filter, Download } from 'lucide-react';
import { Modal, AlertModal } from '../components/Shared';
import { RequestsTable } from '../components/requests/RequestsTable';
import { RequestForm } from '../components/requests/RequestForm';
import { RequestDetail } from '../components/requests/RequestDetail';
import { GalleryModal } from '../components/requests/modals/GalleryModal';
import { AssignModal } from '../components/requests/modals/AssignModal';
import { CancelModal } from '../components/requests/modals/CancelModal';
import { ApprovalModal } from '../components/requests/modals/ApprovalModal';
import { StatusModal } from '../components/requests/modals/StatusModal';
import { generateWorkListPDF } from '../lib/pdf';
import { getLocalized, prepareMultilingual, getTechIds } from '../lib/helpers';

interface RequestsPageProps {
    user: User;
    initialFilters?: any;
}

export type SortDirection = 'asc' | 'desc' | null;

export interface SortConfig {
    key: string | null;
    direction: SortDirection;
}

export const RequestsPage = ({ user, initialFilters }: RequestsPageProps) => {
    const { t, lang } = useI18n();
    const [loading, setLoading] = useState(false);
    
    // Data State
    const [requests, setRequests] = useState<Request[]>([]);
    const [technologies, setTechnologies] = useState<Technology[]>([]);
    const [suppliers, setSuppliers] = useState<Supplier[]>([]);
    const [users, setUsers] = useState<User[]>([]);
    const [locations, setLocations] = useState<any[]>([]);
    const [workplaces, setWorkplaces] = useState<any[]>([]);
    const [projects, setProjects] = useState<Project[]>([]); // New state for projects

    // View & Action States
    const [selectedRequest, setSelectedRequest] = useState<Request | null>(null); // Purely for Detail Modal
    const [editingRequest, setEditingRequest] = useState<Request | null>(null); // Purely for Edit Logic
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [isEditMode, setIsEditMode] = useState(false);
    
    // Sorting State
    const [sortConfig, setSortConfig] = useState<SortConfig>({ key: null, direction: null });

    // Action Modals State
    const [assignModalOpen, setAssignModalOpen] = useState(false);
    const [assignTargetReq, setAssignTargetReq] = useState<Request | null>(null);
    const [assignDate, setAssignDate] = useState('');
    const [assignSolverId, setAssignSolverId] = useState('');

    const [cancelModalOpen, setCancelModalOpen] = useState(false);
    const [cancelTargetReq, setCancelTargetReq] = useState<Request | null>(null);
    const [cancelReason, setCancelReason] = useState('');

    const [approvalModalOpen, setApprovalModalOpen] = useState(false);
    const [approvalTargetReq, setApprovalTargetReq] = useState<Request | null>(null);
    const [approvalHasLimit, setApprovalHasLimit] = useState(true);

    const [statusModalOpen, setStatusModalOpen] = useState(false);
    const [statusTargetReq, setStatusTargetReq] = useState<Request | null>(null);

    const [alertMsg, setAlertMsg] = useState<string | null>(null);

    // Form Data
    const emptyForm = { title: '', description: '', techId: '', locationId: '', workplaceId: '', priority: 'basic', estimatedCost: 0, estimatedTime: 0, photoUrls: [], assignedSupplierId: 'internal', projectId: '' };
    const [formData, setFormData] = useState<any>(emptyForm);
    const [formErrors, setFormErrors] = useState<Record<string, string>>({});
    const [isUploading, setIsUploading] = useState(false);
    const [saving, setSaving] = useState(false);

    // Filter State
    const [fLocationIds, setFLocationIds] = useState<string[]>([]);
    const [fWorkplaceIds, setFWorkplaceIds] = useState<string[]>([]);
    const [fTitle, setFTitle] = useState('');
    const [fTechIds, setFTechIds] = useState<string[]>([]);
    // Resolution Date Filters
    const [fDateResFrom, setFDateResFrom] = useState('');
    const [fDateResTo, setFDateResTo] = useState('');
    // Created Date Filters
    const [fDateCreatedFrom, setFDateCreatedFrom] = useState('');
    const [fDateCreatedTo, setFDateCreatedTo] = useState('');
    
    const [fSolverIds, setFSolverIds] = useState<string[]>([]);
    const [fSupplierIds, setFSupplierIds] = useState<string[]>([]);
    const [fStatusIds, setFStatusIds] = useState<string[]>([]);
    const [fPriorities, setFPriorities] = useState<string[]>([]);
    const [fAuthorIds, setFAuthorIds] = useState<string[]>([]);
    const [fApproved, setFApproved] = useState('all');
    const [fMaintenanceId, setFMaintenanceId] = useState<string | null>(null);
    const [fProjectIds, setFProjectIds] = useState<string[]>([]); // Changed to array for MultiSelect compatibility
    const [fOverdue, setFOverdue] = useState(false); // Special overdue filter for projects
    const [showFilters, setShowFilters] = useState(false);

    // Initialize filters from props
    useEffect(() => {
        if (initialFilters) {
            if (initialFilters.status) {
                const statuses = Array.isArray(initialFilters.status) ? initialFilters.status : [initialFilters.status];
                setFStatusIds(statuses);
            }
            if (initialFilters.solverId) setFSolverIds([initialFilters.solverId]);
            if (initialFilters.authorId) { setFAuthorIds([initialFilters.authorId]); }
            if (initialFilters.mode === 'approval') setFApproved('pending');
            if (initialFilters.maintenanceId) {
                setFMaintenanceId(initialFilters.maintenanceId);
                setShowFilters(true); // Auto-show filters context
            }
            if (initialFilters.projectId) {
                setFProjectIds([initialFilters.projectId]);
                setShowFilters(true);
            }
            if (initialFilters.isOverdue) {
                setFOverdue(true);
            }
            if (initialFilters.techId) setFTechIds([initialFilters.techId]);
            if (initialFilters.supplierId) {
                setFSupplierIds([initialFilters.supplierId]);
            }
            if (initialFilters.date) {
                // If generic date is passed, apply to resolution date by default
                setFDateResFrom(initialFilters.date);
                setFDateResTo(initialFilters.date);
            }
        }
    }, [initialFilters]);

    // Data Loading
    const loadData = async () => {
        setLoading(true);
        try {
            const token = localStorage.getItem('auth_token');
            const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));

            if (isMock) {
                setRequests(db.requests.list());
                setTechnologies(db.technologies.list());
                setSuppliers(db.suppliers.list());
                setUsers(db.users.list());
                setLocations(db.locations.list());
                setWorkplaces(db.workplaces.list());
                setProjects(db.projects.list());
            } else {
                const [reqRes, techRes, supRes, userRes, locRes, wpRes, projRes] = await Promise.all([
                    api.get('/requests'),
                    api.get('/technologies'),
                    api.get('/suppliers'),
                    api.get('/users'),
                    api.get('/locations'),
                    api.get('/locations/workplaces'),
                    api.get('/projects')
                ]);
                setRequests(reqRes);
                setTechnologies(techRes);
                setSuppliers(supRes);
                setUsers(userRes);
                setLocations(locRes);
                setWorkplaces(wpRes);
                setProjects(projRes);
            }
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { loadData(); }, []);

    // --- Actions ---

    const handleSort = (key: string) => {
        setSortConfig(current => {
            if (current.key === key) {
                if (current.direction === 'desc') return { key, direction: 'asc' };
                if (current.direction === 'asc') return { key: null, direction: null };
            }
            return { key, direction: 'desc' }; // Default first click is Descending
        });
    };

    // 1. Create / Edit Handlers
    const handleOpenCreate = () => {
        setFormData(emptyForm);
        setFormErrors({});
        setIsEditMode(false);
        setIsCreateOpen(true);
    };

    const handleOpenEdit = (req: Request) => {
        setFormData({
            title: getLocalized(req.title, lang),
            description: getLocalized(req.description, lang),
            techId: req.techId,
            locationId: req.locationId || '',
            workplaceId: req.workplaceId || '',
            priority: req.priority,
            estimatedCost: req.estimatedCost,
            estimatedTime: req.estimatedTime,
            photoUrls: req.photoUrls || [],
            assignedSupplierId: req.assignedSupplierId || 'internal',
            projectId: req.projectId || '',
            plannedResolutionDate: req.plannedResolutionDate ? String(req.plannedResolutionDate).split('T')[0] : ''
        });
        setEditingRequest(req);
        setFormErrors({});
        setIsEditMode(true);
        setIsCreateOpen(true);
    };

    const handleSaveRequest = async () => {
        // Validation
        const errs: Record<string, string> = {};
        if (!formData.title) errs.title = t('validation.required');
        
        const todayStr = new Date().toISOString().split('T')[0];
        if (formData.plannedResolutionDate && formData.plannedResolutionDate < todayStr && user.role !== 'admin') {
            errs.plannedResolutionDate = t('validation.date_in_past');
        }
        
        if (Object.keys(errs).length > 0) {
            setFormErrors(errs);
            return;
        }

        setSaving(true);
        try {
            const token = localStorage.getItem('auth_token');
            const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));
            
            // Translate title and description
            let translatedTitle = formData.title;
            if (isEditMode && editingRequest && formData.title === getLocalized(editingRequest.title, lang)) {
                translatedTitle = editingRequest.title;
            } else {
                translatedTitle = await prepareMultilingual(formData.title);
            }

            let translatedDesc = formData.description;
            if (isEditMode && editingRequest && formData.description === getLocalized(editingRequest.description, lang)) {
                translatedDesc = editingRequest.description;
            } else {
                translatedDesc = await prepareMultilingual(formData.description);
            }

            const payload = {
                ...formData,
                title: translatedTitle,
                description: translatedDesc,
                authorId: user.id
            };

            if (isMock) {
                if (isEditMode && editingRequest) {
                    db.requests.update(editingRequest.id, payload);
                } else {
                    db.requests.add(payload);
                }
            } else {
                if (isEditMode && editingRequest) {
                    await api.put(`/requests/${editingRequest.id}`, payload);
                } else {
                    await api.post('/requests', payload);
                }
            }
            setIsCreateOpen(false);
            setEditingRequest(null);
            loadData();
        } catch (e) {
            console.error(e);
        } finally {
            setSaving(false);
        }
    };

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setIsUploading(true);
            try {
                const token = localStorage.getItem('auth_token');
                const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));

                if (isMock) {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                        setFormData((prev: any) => ({ ...prev, photoUrls: [...prev.photoUrls, reader.result] }));
                        setIsUploading(false);
                    };
                    reader.readAsDataURL(file);
                } else {
                    const fd = new FormData();
                    fd.append('image', file);
                    const res = await fetch(`${api.baseUrl}/api/upload`, {
                        method: 'POST',
                        headers: { 'Authorization': `Bearer ${token}` },
                        body: fd
                    });
                    if (res.ok) {
                        const data = await res.json();
                        const fullUrl = data.url.startsWith('http') ? data.url : `${api.baseUrl}${data.url}`;
                        setFormData((prev: any) => ({ ...prev, photoUrls: [...prev.photoUrls, fullUrl] }));
                    }
                    setIsUploading(false);
                }
            } catch (e) { setIsUploading(false); }
        }
    };

    const removePhoto = (index: number) => {
        setFormData((prev: any) => ({ ...prev, photoUrls: prev.photoUrls.filter((_: any, i: number) => i !== index) }));
    };

    // 2. Assign / Take Over Logic
    const openAssignModal = (req: Request) => {
        setAssignTargetReq(req);
        // Prefill current date if empty
        setAssignDate(req.plannedResolutionDate ? req.plannedResolutionDate : new Date().toISOString().split('T')[0]);
        setAssignSolverId(req.solverId || ''); 
        setAssignModalOpen(true);
    };

    const handleAssignConfirm = async () => {
        if (!assignTargetReq || !assignDate || !assignSolverId) return;
        setLoading(true);
        try {
            const updates = { 
                solverId: assignSolverId, 
                plannedResolutionDate: assignDate,
                state: assignTargetReq.state === 'new' ? 'assigned' : assignTargetReq.state
            };
            await updateRequest(assignTargetReq.id, updates, 'assigned');
            setAssignModalOpen(false);
            loadData();
        } catch(e) { console.error(e); setLoading(false); }
    };

    const handleRemoveSolver = async () => {
        if (!assignTargetReq) return;
        setLoading(true);
        try {
            await updateRequest(assignTargetReq.id, { solverId: null, state: 'new' }, 'edited');
            setAssignModalOpen(false);
            loadData();
        } catch(e) { console.error(e); setLoading(false); }
    }

    // 3. Cancel Logic
    const openCancelModal = (req: Request) => {
        setCancelTargetReq(req);
        setCancelReason('');
        setCancelModalOpen(true);
    };

    const handleCancelConfirm = async () => {
        if (!cancelTargetReq || !cancelReason) return;
        setLoading(true);
        try {
            await updateRequest(cancelTargetReq.id, { 
                state: 'cancelled', 
                cancellationReason: cancelReason 
            }, 'status_change');
            setCancelModalOpen(false);
            loadData();
        } catch(e) { console.error(e); setLoading(false); }
    };

    // 4. Approval Logic
    const openApprovalModal = (req: Request) => {
        let locationIds: string[] = [];

        if (req.locationId) {
            locationIds.push(req.locationId);
        } else {
            const reqTechs = getTechIds(req).map(id => technologies.find(t => t.id === id)).filter(Boolean) as Technology[];
            const techWorkplaceIds = reqTechs.flatMap(t => t.workplaceIds || []);
            
            // Get all location IDs associated with these technologies
            locationIds = Array.from(new Set(
                techWorkplaceIds
                    .map(wpId => workplaces.find(w => w.id === wpId)?.locationId)
                    .filter((id): id is string => !!id)
            ));
        }
        
        // CRITICAL FIX: Use the fresh user data from the 'users' state array (loaded from API)
        // instead of the potentially stale 'user' prop (from session storage).
        const freshUser = users.find(u => u.id === user.id) || user;

        let hasLimit = false;
        const cost = Number(req.estimatedCost) || 0;

        if (locationIds.length === 0) {
             // Fallback if no location found (e.g. tech deleted workplace relation or not assigned)
             // Allow only if cost is 0
             hasLimit = cost === 0; 
        } else {
            // Check if user has sufficient limit in ANY of the tech's locations
            hasLimit = locationIds.some(locId => {
                const limit = Number(freshUser.approvalLimits?.[locId] || 0);
                return cost <= limit;
            });
        }

        setApprovalTargetReq(req);
        setApprovalHasLimit(hasLimit);
        setApprovalModalOpen(true);
    };

    const handleApprovalConfirm = async (approved: boolean) => {
        if (!approvalTargetReq) return;
        
        // Re-validate just in case, though Modal UI should block it
        if (!approvalHasLimit) {
            setAlertMsg(t('msg.approval_limit_exceeded'));
            setApprovalModalOpen(false);
            return;
        }

        setLoading(true);
        try {
            await updateRequest(approvalTargetReq.id, { isApproved: approved }, approved ? 'approved' : 'rejected');
            setApprovalModalOpen(false);
            loadData();
        } catch(e) { console.error(e); setLoading(false); }
    };

    // 5. Status Change Logic
    const openStatusModal = (req: Request) => {
        setStatusTargetReq(req);
        setStatusModalOpen(true);
    };

    const handleStatusConfirm = async (newStatus: string) => {
        if (!statusTargetReq) return;
        
        // Special logic: If changing to 'new', warn about removing solver (handled in Modal UI warning)
        const updates: any = { state: newStatus };
        if (newStatus === 'new') {
            updates.solverId = null;
        }

        setLoading(true);
        try {
            await updateRequest(statusTargetReq.id, updates, 'status_change');
            setStatusModalOpen(false);
            // Also update selectedRequest if detail is open so it reflects the change immediately
            if (selectedRequest && selectedRequest.id === statusTargetReq.id) {
                setSelectedRequest({ ...selectedRequest, state: newStatus as any });
            }
            loadData();
        } catch(e) { console.error(e); setLoading(false); }
    };

    // Helper to update request
    const updateRequest = async (id: string, updates: any, action: string) => {
        const token = localStorage.getItem('auth_token');
        const isMock = !isProductionDomain || (token && token.startsWith('mock-token-'));
        
        if (isMock) {
            db.requests.updateState(id, updates.state, updates.cancellationReason || '', user.id, updates);
        } else {
            // Append history entry
            const historyEntry = {
                date: new Date().toISOString(),
                userId: user.id,
                action: action,
                note: updates.cancellationReason || ''
            };
            
            const req = requests.find(r => r.id === id);
            const currentHistory = req ? req.history : [];
            const newHistory = [...currentHistory, historyEntry];

            await api.put(`/requests/${id}`, { ...updates, history: newHistory });
        }
    };

    // --- PDF Export ---
    const handleExportPDF = () => {
        generateWorkListPDF(filteredRequests, user, 'Filtered List', t, lang, technologies, suppliers, users);
    };

    // Helper to get YYYY-MM-DD in local time from an ISO string or Date object
    // This prevents "off by one day" issues when database returns UTC (e.g. 23:00 prev day)
    const getLocalDateString = (dateInput: string | undefined) => {
        if (!dateInput) return '';
        const d = new Date(dateInput);
        if (isNaN(d.getTime())) return '';
        
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    // --- Filtering & Sorting Logic ---
    const filteredRequests = useMemo(() => {
        // 1. Filter
        const result = requests.filter(r => {
            if (fTitle && !getLocalized(r.title, lang).toLowerCase().includes(fTitle.toLowerCase())) return false;
            
            const rTechIds = getTechIds(r);
            const reqTechs = rTechIds.map(id => technologies.find(t => t.id === id)).filter(Boolean) as Technology[];
            
            let reqLocIds: string[] = [];
            let reqWpIds: string[] = [];

            if (r.locationId) reqLocIds.push(r.locationId);
            if (r.workplaceId) reqWpIds.push(r.workplaceId);

            if (reqTechs.length > 0) {
                const techWpIds = reqTechs.flatMap(t => t.workplaceIds || []);
                reqWpIds = Array.from(new Set([...reqWpIds, ...techWpIds]));
                const techLocIds = techWpIds.map(wpId => workplaces.find(w => w.id === wpId)?.locationId).filter(Boolean) as string[];
                reqLocIds = Array.from(new Set([...reqLocIds, ...techLocIds]));
            }

            if (fLocationIds.length > 0 && !reqLocIds.some(locId => fLocationIds.includes(locId))) return false;
            if (fWorkplaceIds.length > 0 && !reqWpIds.some(wpId => fWorkplaceIds.includes(wpId))) return false;
            
            if (fTechIds.length > 0 && !rTechIds.some(id => fTechIds.includes(id))) return false;
            
            // Resolution Date Filter Logic
            const rDateLocal = getLocalDateString(r.plannedResolutionDate);
            if (fDateResFrom && (!rDateLocal || rDateLocal < fDateResFrom)) return false;
            if (fDateResTo && (!rDateLocal || rDateLocal > fDateResTo)) return false;
            
            // Created Date Filter Logic
            const rCreatedLocal = getLocalDateString(r.createdDate);
            if (fDateCreatedFrom && rCreatedLocal < fDateCreatedFrom) return false;
            if (fDateCreatedTo && rCreatedLocal > fDateCreatedTo) return false;

            if (fSolverIds.length > 0) {
                if (!r.solverId || !fSolverIds.includes(r.solverId)) return false;
            }

            if (fAuthorIds.length > 0) {
                if (!r.authorId || !fAuthorIds.includes(r.authorId)) return false;
            }

            // Status Filter
            if (fStatusIds.length > 0 && !fStatusIds.includes(r.state)) return false;

            // Priority Filter
            if (fPriorities.length > 0 && !fPriorities.includes(r.priority)) return false;

            // Supplier Filter
            if (fSupplierIds.length > 0) {
                const effectiveSupplierId = r.assignedSupplierId || 
                    technologies.find(t => t.id === r.techId)?.supplierId || 'internal';
                
                if (fSupplierIds.includes('external')) {
                    if (effectiveSupplierId !== 'internal') {
                        return true; 
                    }
                    if (!fSupplierIds.includes('internal')) return false;
                } else {
                    if (!fSupplierIds.includes(effectiveSupplierId)) return false;
                }
            }

            if (fApproved !== 'all') {
                if (fApproved === 'yes' && !r.isApproved) return false;
                if (fApproved === 'no' && r.isApproved) return false;
                if (fApproved === 'pending') {
                    // Pending = Not Approved AND Active AND (Cost > 0)
                    if (r.isApproved) return false;
                    if (r.state === 'solved' || r.state === 'cancelled') return false;
                    if ((r.estimatedCost || 0) <= 0) return false; // No approval needed if cost is 0
                }
            }

            if (fMaintenanceId && r.maintenanceId !== fMaintenanceId) return false;
            
            // Project Filter
            if (fProjectIds.length > 0) {
                if (!r.projectId || !fProjectIds.includes(r.projectId)) return false;
            }

            // Overdue Filter (Special Logic: Past deadline AND active)
            if (fOverdue) {
                const today = new Date().toISOString().split('T')[0];
                if (r.state === 'solved' || r.state === 'cancelled') return false;
                if (!r.plannedResolutionDate || r.plannedResolutionDate >= today) return false;
            }

            return true;
        });

        // 2. Sort
        if (sortConfig.key && sortConfig.direction) {
            result.sort((a, b) => {
                let valA: any = '';
                let valB: any = '';

                switch (sortConfig.key) {
                    case 'createdDate':
                        valA = new Date(a.createdDate).getTime();
                        valB = new Date(b.createdDate).getTime();
                        break;
                    case 'title':
                        valA = getLocalized(a.title, lang).toLowerCase();
                        valB = getLocalized(b.title, lang).toLowerCase();
                        break;
                    case 'techId': // Sort by Tech Name
                        valA = getTechIds(a).map(id => getLocalized(technologies.find(t => t.id === id)?.name, lang)).filter(Boolean).join(', ').toLowerCase();
                        valB = getTechIds(b).map(id => getLocalized(technologies.find(t => t.id === id)?.name, lang)).filter(Boolean).join(', ').toLowerCase();
                        break;
                    case 'plannedResolutionDate':
                        valA = a.plannedResolutionDate ? new Date(a.plannedResolutionDate).getTime() : 0;
                        valB = b.plannedResolutionDate ? new Date(b.plannedResolutionDate).getTime() : 0;
                        break;
                    case 'solverId': // Sort by Solver Name
                        valA = users.find(u => u.id === a.solverId)?.name.toLowerCase() || '';
                        valB = users.find(u => u.id === b.solverId)?.name.toLowerCase() || '';
                        break;
                    case 'estimatedCost':
                        valA = a.estimatedCost || 0;
                        valB = b.estimatedCost || 0;
                        break;
                    case 'estimatedTime':
                        valA = a.estimatedTime || 0;
                        valB = b.estimatedTime || 0;
                        break;
                    case 'state':
                        valA = t(`status.${a.state}`).toLowerCase();
                        valB = t(`status.${b.state}`).toLowerCase();
                        break;
                    case 'isApproved':
                        valA = a.isApproved ? 1 : 0;
                        valB = b.isApproved ? 1 : 0;
                        break;
                    default:
                        return 0;
                }

                if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
                if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
                return 0;
            });
        }

        return result;
    }, [requests, fTitle, fLocationIds, fWorkplaceIds, fTechIds, fDateResFrom, fDateResTo, fDateCreatedFrom, fDateCreatedTo, fSolverIds, fAuthorIds, fSupplierIds, fStatusIds, fPriorities, fApproved, fMaintenanceId, fProjectIds, fOverdue, lang, technologies, users, sortConfig]);

    // Pagination State
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(20);

    // Reset pagination when filters or sort change
    useEffect(() => { setCurrentPage(1); }, [filteredRequests.length, sortConfig]);

    if (loading && requests.length === 0) return <div className="p-10 flex justify-center"><Loader className="animate-spin w-8 h-8 text-blue-600"/></div>;

    // BADGE RENDERERS WITH LOCALIZATION
    const renderStatusBadge = (s: string) => {
        const styles: any = {
            'new': 'bg-blue-100 text-blue-800',
            'assigned': 'bg-amber-100 text-amber-800',
            'solved': 'bg-green-100 text-green-800',
            'cancelled': 'bg-red-100 text-red-800'
        };
        return <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${styles[s] || 'bg-gray-100 text-gray-800'}`}>{t(`status.${s}`)}</span>;
    };

    const renderPrioBadge = (p: string) => {
        const styles: any = {
            'urgent': 'text-red-600 bg-red-50 border border-red-100',
            'priority': 'text-amber-600 bg-amber-50 border border-amber-100',
            'basic': 'text-slate-500 bg-slate-50 border border-slate-100'
        };
        return <span className={`px-2 py-0.5 rounded text-xs font-bold uppercase border ${styles[p] || ''}`}>{t(`prio.${p}`)}</span>;
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <h2 className="text-2xl font-bold text-slate-800">{t('menu.requests')}</h2>
                <div className="flex gap-2">
                    <button 
                        onClick={handleExportPDF} 
                        className="px-3 py-2 bg-slate-100 text-slate-600 rounded hover:bg-slate-200 flex items-center shadow-sm"
                        title="Exportovat seznam do PDF"
                    >
                        <Download className="w-5 h-5" />
                    </button>
                    <button onClick={() => setShowFilters(!showFilters)} className={`px-3 py-2 rounded border ${showFilters ? 'bg-blue-50 border-blue-200 text-blue-600' : 'bg-white border-slate-200 text-slate-600'}`}>
                         <Filter className="w-5 h-5" />
                    </button>
                    <button onClick={handleOpenCreate} className="bg-blue-600 text-white px-4 py-2 rounded shadow-sm hover:bg-blue-700 flex items-center">
                        <Plus className="w-4 h-4 mr-2" /> {t('headers.new_request')}
                    </button>
                </div>
            </div>

            <div className="bg-white rounded border border-slate-200 shadow-sm overflow-hidden">
                <RequestsTable 
                    requests={filteredRequests}
                    currentUser={user}
                    technologies={technologies}
                    suppliers={suppliers}
                    users={users}
                    locations={locations}
                    workplaces={workplaces}
                    projects={projects} // Pass projects to table
                    onDetail={(r) => setSelectedRequest(r)}
                    onEdit={handleOpenEdit}
                    onCancel={openCancelModal}
                    onTakeOver={openAssignModal}
                    onApproval={openApprovalModal}
                    onStatusChange={openStatusModal}
                    currentPage={currentPage}
                    itemsPerPage={itemsPerPage}
                    onPageChange={setCurrentPage}
                    onItemsPerPageChange={setItemsPerPage}
                    filterState={{
                        fLocationIds, setFLocationIds,
                        fWorkplaceIds, setFWorkplaceIds,
                        fTitle, setFTitle,
                        fTechIds, setFTechIds,
                        fDateResFrom, setFDateResFrom,
                        fDateResTo, setFDateResTo,
                        fDateCreatedFrom, setFDateCreatedFrom,
                        fDateCreatedTo, setFDateCreatedTo,
                        fSolverIds, setFSolverIds,
                        fAuthorIds, setFAuthorIds,
                        fSupplierIds, setFSupplierIds,
                        fStatusIds, setFStatusIds,
                        fPriorities, setFPriorities,
                        fApproved, setFApproved,
                        fMaintenanceId, setFMaintenanceId,
                        fProjectId: fProjectIds, setFProjectId: setFProjectIds, // Pass renamed props if needed or keep consistent
                        fOverdue, setFOverdue
                    }}
                    showFilters={showFilters}
                    sortConfig={sortConfig}
                    onSort={handleSort}
                />
            </div>

            {/* Modals */}
            {isCreateOpen && (
                <Modal title={isEditMode ? t('common.edit') : t('headers.new_request')} onClose={() => setIsCreateOpen(false)}>
                    <RequestForm 
                        formData={formData} 
                        setFormData={setFormData} 
                        errors={formErrors}
                        user={user}
                        locations={locations}
                        workplaces={workplaces}
                        technologies={technologies}
                        suppliers={suppliers} 
                        handleImageUpload={handleImageUpload}
                        removePhoto={removePhoto}
                        isEditMode={isEditMode}
                        isUploading={isUploading}
                    />
                    <div className="flex justify-end pt-4 mt-4 border-t border-slate-100">
                        <button onClick={() => setIsCreateOpen(false)} className="mr-2 text-slate-500 hover:bg-slate-100 px-3 py-2 rounded">{t('common.cancel')}</button>
                        <button onClick={handleSaveRequest} disabled={saving} className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700 flex items-center">
                            {saving && <Loader className="animate-spin w-4 h-4 mr-2" />} {t('common.save')}
                        </button>
                    </div>
                </Modal>
            )}

            {selectedRequest && (
                <Modal title={t('headers.request_detail')} onClose={() => setSelectedRequest(null)}>
                    <div className="max-h-[80vh] overflow-y-auto -m-4">
                        <RequestDetail 
                            request={selectedRequest}
                            currentUser={user}
                            technologies={technologies}
                            locations={locations}
                            workplaces={workplaces}
                            onBack={() => setSelectedRequest(null)}
                            onGallery={() => {}} 
                            renderStatusBadge={renderStatusBadge}
                            renderPrioBadge={renderPrioBadge}
                            refresh={loadData}
                            onStatusChange={openStatusModal} 
                        />
                    </div>
                </Modal>
            )}

            {assignModalOpen && assignTargetReq && (
                <AssignModal 
                    isOpen={assignModalOpen} 
                    onClose={() => setAssignModalOpen(false)} 
                    onConfirm={handleAssignConfirm}
                    onRemove={handleRemoveSolver} 
                    assignDate={assignDate} 
                    setAssignDate={setAssignDate} 
                    assignSolverId={assignSolverId} 
                    setAssignSolverId={setAssignSolverId}
                    candidates={users.filter(u => u.role !== 'operator' && !u.isBlocked)} 
                    currentUser={user}
                    isAlreadyAssigned={!!assignTargetReq.solverId} 
                />
            )}

            {cancelModalOpen && cancelTargetReq && (
                <CancelModal 
                    isOpen={cancelModalOpen} 
                    onClose={() => setCancelModalOpen(false)} 
                    onConfirm={handleCancelConfirm} 
                    reason={cancelReason} 
                    setReason={setCancelReason} 
                    error={''}
                />
            )}

            {approvalModalOpen && approvalTargetReq && (
                <ApprovalModal 
                    request={approvalTargetReq} 
                    technologies={technologies} 
                    hasSufficientLimit={approvalHasLimit} 
                    onClose={() => setApprovalModalOpen(false)} 
                    onApprove={handleApprovalConfirm} 
                />
            )}

            {statusModalOpen && statusTargetReq && (
                <StatusModal 
                    isOpen={statusModalOpen}
                    onClose={() => setStatusModalOpen(false)}
                    onConfirm={handleStatusConfirm}
                    currentStatus={statusTargetReq.state}
                />
            )}

            {alertMsg && <AlertModal message={alertMsg} onClose={() => setAlertMsg(null)} />}
        </div>
    );
};
