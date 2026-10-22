
import express from 'express';
import pool from '../db.js';
import crypto from 'crypto';

const router = express.Router();

const parseTechIds = (techIdsRaw, fallbackTechId) => {
    if (Array.isArray(techIdsRaw) && techIdsRaw.length > 0) {
        return Array.from(new Set(techIdsRaw.filter(Boolean)));
    }
    if (typeof techIdsRaw === 'string' && techIdsRaw.trim().startsWith('[')) {
        try {
            const parsed = JSON.parse(techIdsRaw);
            if (Array.isArray(parsed) && parsed.length > 0) {
                return Array.from(new Set(parsed.filter(Boolean)));
            }
        } catch (e) {}
    }
    return fallbackTechId ? [fallbackTechId] : [];
};

router.get('/', async (req, res) => {
    try {
        // Updated query to include count of generated requests (excluding solved and cancelled)
        const [rows] = await pool.query(`
            SELECT m.*, (SELECT COUNT(*) FROM requests r WHERE r.maintenance_id = m.id AND r.state NOT IN ('solved', 'cancelled')) as request_count 
            FROM maintenances m
        `);
        
        // Parse JSON fields and map DB columns (snake_case) to Frontend Model (camelCase)
        const parsed = rows.map(r => {
            const techIds = parseTechIds(r.tech_ids, r.tech_id);
            return {
                id: r.id,
                techId: techIds[0] || r.tech_id || '',
                techIds,
                locationId: r.location_id || undefined,
                title: r.title,
                description: r.description,
                interval: r.interval_days,
                allowedDays: r.allowed_days ? (typeof r.allowed_days === 'string' ? JSON.parse(r.allowed_days) : r.allowed_days) : [],
                validFrom: r.valid_from ? (r.valid_from instanceof Date ? new Date(r.valid_from.getTime() - r.valid_from.getTimezoneOffset() * 60000).toISOString().split('T')[0] : String(r.valid_from).split('T')[0]) : undefined,
                responsiblePersonIds: r.responsible_person_ids ? (typeof r.responsible_person_ids === 'string' ? JSON.parse(r.responsible_person_ids) : r.responsible_person_ids) : [],
                isActive: !!r.is_active,
                supplierId: r.supplier_id,
                lastGeneratedDate: r.last_generated_at,
                createdAt: r.created_at,
                type: r.type,
                estimatedTime: r.estimated_time,
                price: r.price !== null && r.price !== undefined ? Number(r.price) : 0,
                generatedRequestCount: r.request_count || 0
            };
        });
        res.json(parsed);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET History Logs
router.get('/:id/history', async (req, res) => {
    const { id } = req.params;
    try {
        const [rows] = await pool.query('SELECT * FROM maintenance_logs WHERE maintenance_id = ? ORDER BY created_at DESC', [id]);
        res.json(rows.map(r => ({
            id: r.id,
            maintenanceId: r.maintenance_id,
            createdAt: r.created_at,
            executedAt: r.executed_at,
            status: r.status,
            errorMessage: r.error_message,
            requestId: r.request_id
        })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/', async (req, res) => {
    const data = req.body;
    const id = crypto.randomUUID();
    const price = data.price !== undefined && data.price !== null ? Number(data.price) : 0;
    const techIds = parseTechIds(data.techIds, data.techId);
    const primaryTechId = techIds[0] || '';
    try {
        await pool.query(`INSERT INTO maintenances 
            (id, tech_id, tech_ids, location_id, title, description, interval_days, allowed_days, is_active, supplier_id, responsible_person_ids, estimated_time, valid_from, price) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, primaryTechId, JSON.stringify(techIds), data.locationId || null, data.title, data.description, data.interval, JSON.stringify(data.allowedDays), data.isActive, data.supplierId, JSON.stringify(data.responsiblePersonIds), data.estimatedTime || null, data.validFrom || null, price]
        );
        res.json({ id, ...data, techId: primaryTechId, techIds, price });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Force Run Maintenance NOW (Updated to use logs - creates 1 request per maintenance plan with all techIds)
router.post('/:id/run', async (req, res) => {
    const { id } = req.params;
    try {
        const [templates] = await pool.query('SELECT * FROM maintenances WHERE id = ?', [id]);
        if (templates.length === 0) return res.status(404).json({ error: 'Template not found' });
        
        const template = templates[0];
        const todayStr = new Date().toISOString().split('T')[0];
        const logId = crypto.randomUUID();

        // 1. Log Start
        await pool.execute(
            `INSERT INTO maintenance_logs (id, maintenance_id, status, template_snapshot, created_at) 
             VALUES (?, ?, 'pending', ?, NOW())`,
            [logId, template.id, JSON.stringify(template)]
        );

        try {
            const responsibleIds = template.responsible_person_ids ? (typeof template.responsible_person_ids === 'string' ? JSON.parse(template.responsible_person_ids) : template.responsible_person_ids) : [];
            const solverId = responsibleIds.length > 0 ? responsibleIds[0] : null;
            const state = solverId ? 'assigned' : 'new';
            const authorId = req.user?.id || 'system';
            const requestId = crypto.randomUUID();
            const templatePrice = template.price !== null && template.price !== undefined ? Number(template.price) : 0;
            const techIds = parseTechIds(template.tech_ids, template.tech_id);
            const primaryTechId = techIds[0] || template.tech_id || null;

            await pool.execute(
                `INSERT INTO requests (id, tech_id, tech_ids, location_id, maintenance_id, title, author_id, solver_id, description, priority, state, planned_resolution_date, estimated_time, estimated_cost) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'priority', ?, ?, ?, ?)`,
                [requestId, primaryTechId, JSON.stringify(techIds), template.location_id || null, template.id, template.title, authorId, solverId, template.description, state, todayStr, template.estimated_time || null, templatePrice]
            );

            await pool.execute('UPDATE maintenances SET last_generated_at = ? WHERE id = ?', [todayStr, id]);
            
            // Log Success
            await pool.execute(
                `UPDATE maintenance_logs SET status = 'success', executed_at = NOW(), request_id = ? WHERE id = ?`,
                [requestId, logId]
            );

            res.json({ success: true, message: 'Maintenance request created successfully' });
        } catch (createErr) {
            // Log Error
            await pool.execute(
                `UPDATE maintenance_logs SET status = 'error', executed_at = NOW(), error_message = ? WHERE id = ?`,
                [createErr.message, logId]
            );
            throw createErr;
        }
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/:id', async (req, res) => {
    const { id } = req.params;
    const data = req.body;
    const price = data.price !== undefined && data.price !== null ? Number(data.price) : 0;
    const techIds = parseTechIds(data.techIds, data.techId);
    const primaryTechId = techIds[0] || '';
    try {
        await pool.query(`UPDATE maintenances SET 
            tech_id=?, tech_ids=?, location_id=?, title=?, description=?, interval_days=?, allowed_days=?, is_active=?, supplier_id=?, responsible_person_ids=?, estimated_time=?, valid_from=?, price=?
            WHERE id=?`,
            [primaryTechId, JSON.stringify(techIds), data.locationId || null, data.title, data.description, data.interval, JSON.stringify(data.allowedDays), data.isActive, data.supplierId, JSON.stringify(data.responsiblePersonIds), data.estimatedTime || null, data.validFrom || null, price, id]
        );
        res.json({ id, ...data, techId: primaryTechId, techIds, price });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await pool.query('DELETE FROM maintenances WHERE id = ?', [id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

export default router;
