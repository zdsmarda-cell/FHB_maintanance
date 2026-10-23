
import { db, api, isProductionDomain } from './db';
import { Maintenance } from './types';

// Helper to parse JSON string (e.g., '{"cs":"Sklad","en":"Warehouse"}') or Object and return current lang
export const getLocalized = (data: any, lang: string): string => {
    if (!data) return '';
    
    let parsed = data;

    // If it's a string, try to parse it (handle potential double-stringification)
    while (typeof parsed === 'string' && (parsed.trim().startsWith('{') || parsed.trim().startsWith('"'))) {
        try {
            const nextParsed = JSON.parse(parsed);
            if (typeof nextParsed === 'string' && nextParsed === parsed) {
                break; // Prevent infinite loop if JSON.parse returns the same string
            }
            parsed = nextParsed;
        } catch (e) {
            break; // Not valid JSON, stop parsing
        }
    }

    // If we have an object (either passed directly or parsed above)
    if (typeof parsed === 'object' && parsed !== null) {
        // Return requested lang, fallback to CS, fallback to EN, fallback to first key
        return parsed[lang] || parsed['cs'] || parsed['en'] || Object.values(parsed)[0] || '';
    }

    // Fallback for plain strings
    return String(parsed);
};

// Helper to normalize techId / techIds into an array of unique non-empty technology IDs
export const getTechIds = (item: { techId?: string; techIds?: string[] | string } | null | undefined): string[] => {
    if (!item) return [];
    if (Array.isArray(item.techIds) && item.techIds.length > 0) {
        return Array.from(new Set(item.techIds.filter(Boolean)));
    }
    if (typeof item.techIds === 'string' && item.techIds.trim().startsWith('[')) {
        try {
            const parsed = JSON.parse(item.techIds);
            if (Array.isArray(parsed) && parsed.length > 0) {
                return Array.from(new Set(parsed.filter(Boolean)));
            }
        } catch (e) {}
    }
    if (item.techId) {
        if (typeof item.techId === 'string' && item.techId.trim().startsWith('[')) {
            try {
                const parsed = JSON.parse(item.techId);
                if (Array.isArray(parsed)) return Array.from(new Set(parsed.filter(Boolean)));
            } catch (e) {}
        }
        return [item.techId];
    }
    return [];
};

// Shared Logic for calculating Next Run Date
// Ensures Dashboard and Maintenance Page show the exact same date
export const calculateNextMaintenanceDate = (m: Maintenance): Date | null => {
    if (!m.isActive) return null;
    
    // Helper: Safely parse YYYY-MM-DD or ISO string to Local Midnight Date
    const toLocalMidnight = (dateInput: string | Date | undefined): Date => {
        const now = new Date();
        const currentYear = now.getFullYear();
        
        if (!dateInput) return new Date(currentYear, now.getMonth(), now.getDate());

        let dateStr = '';

        if (dateInput instanceof Date) {
            const y = dateInput.getFullYear();
            const mo = String(dateInput.getMonth() + 1).padStart(2, '0');
            const d = String(dateInput.getDate()).padStart(2, '0');
            dateStr = `${y}-${mo}-${d}`;
        } else if (typeof dateInput === 'string') {
            dateStr = dateInput.substring(0, 10);
        }

        if (dateStr.match(/^\d{4}-\d{2}-\d{2}$/)) {
            const [y, m, d] = dateStr.split('-').map(Number);
            return new Date(y, m - 1, d);
        }

        return new Date(currentYear, now.getMonth(), now.getDate());
    };

    // 1. Determine Base Date (Last Generated OR Created At)
    // If validFrom is set, it overrides the base calculation
    const baseDate = toLocalMidnight(m.validFrom ? m.validFrom : (m.lastGeneratedDate || m.createdAt));
    
    // 2. Determine "Floor" Date (The earliest possible Next Run)
    // The worker runs at 00:01. If we are viewing this app, "today's" 00:01 has already passed.
    // Therefore, the earliest possible auto-generation is TOMORROW.
    // We treat "Today" effectively as "Tomorrow" for the catch-up logic.
    const earliestPossibleRun = toLocalMidnight(new Date());
    earliestPossibleRun.setDate(earliestPossibleRun.getDate() + 1); // Shift to Tomorrow

    // 3. Add Interval
    const interval = Number(m.interval) || 1;
    let targetDate = new Date(baseDate);
    
    if (m.validFrom) {
        // If validFrom is set, the very first run should be exactly on validFrom (if it's in the future)
        // Or if it's in the past, we find the next validFrom + N * interval that is >= earliestPossibleRun
        if (targetDate.getTime() >= earliestPossibleRun.getTime() && !m.lastGeneratedDate) {
            // First run is on validFrom
        } else {
            // Calculate how many days we are behind earliestPossibleRun
            const diffTime = earliestPossibleRun.getTime() - targetDate.getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            
            if (diffDays > 0) {
                const intervalsToCatchUp = Math.ceil(diffDays / interval);
                targetDate.setDate(targetDate.getDate() + (intervalsToCatchUp * interval));
            } else {
                // targetDate is >= earliestPossibleRun, but we've already generated it
                // so we need the NEXT interval
                targetDate.setDate(targetDate.getDate() + interval);
            }
        }
    } else {
        // Legacy behavior: just add interval to lastGeneratedDate or createdAt
        targetDate.setDate(baseDate.getDate() + interval);

        // 4. Catch-up Logic
        // If the theoretical target is older than the earliest possible run (Tomorrow),
        // jump to the earliest possible run.
        if (targetDate.getTime() < earliestPossibleRun.getTime()) {
            targetDate = new Date(earliestPossibleRun);
        }
    }

    // 5. Allowed Days Logic (skip weekends etc.)
    const allowedDays = m.allowedDays || [];
    if (allowedDays.length > 0) {
        let safetyCounter = 0;
        while (safetyCounter < 366) { 
            const day = targetDate.getDay(); // 0 = Sunday
            if (allowedDays.includes(day)) {
                return targetDate;
            }
            targetDate.setDate(targetDate.getDate() + 1);
            safetyCounter++;
        }
    }
    
    return targetDate;
};

// Helper to prepare data for saving - calls API if translation enabled
export const prepareMultilingual = async (text: string): Promise<string> => {
    if (!text) return '';
    
    if (typeof text === 'string' && text.trim().startsWith('{')) {
        try {
            JSON.parse(text);
            return text; // Already a JSON string
        } catch (e) {
            // Not valid JSON, proceed
        }
    }

    console.log(`[Translate] Preparing: "${text}"`);

    let settings;
    try {
        const isMock = !isProductionDomain || (localStorage.getItem('auth_token')?.startsWith('mock-token-'));
        if (isMock) {
            settings = db.settings.get();
        } else {
            settings = await api.get('/settings');
        }

        while (typeof settings === 'string') {
            try {
                const parsed = JSON.parse(settings);
                settings = parsed;
            } catch (e) {
                break;
            }
        }
    } catch (e) {
        console.warn("[Translate] Failed to load settings, defaulting to false", e);
        settings = { enableOnlineTranslation: false };
    }

    if (!settings?.enableOnlineTranslation) {
        return text; 
    }

    try {
        const translations = await api.post('/translate', { text });
        if (!translations || typeof translations !== 'object' || translations.error) {
            return text;
        }
        const cleanTranslations = {
            cs: translations.cs || text,
            en: translations.en || text,
            uk: translations.uk || text
        };
        return JSON.stringify(cleanTranslations);
    } catch (e) {
        console.error("[Translate] API Failed, saving raw text:", e);
        return text;
    }
};

