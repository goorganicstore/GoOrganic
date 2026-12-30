import { sendJson, methodNotAllowed, readJson } from '../../http.js';
import { requireAdmin, getSupabaseConfig, supabaseRest } from '../../supabase.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getPrimaryAdminEmail() {
  return String(process.env.PRIMARY_ADMIN_EMAIL || 'organicstorego@gmail.com').trim().toLowerCase();
}

export default async function handler(req, res) {
  try {
    const auth = await requireAdmin(req);
    const currentAdminEmail = String(auth.profile?.email || auth.user?.email || '').trim().toLowerCase();
    const primaryAdminEmail = getPrimaryAdminEmail();
    const isPrimaryAdmin = currentAdminEmail === primaryAdminEmail;

    if (req.method === 'GET') {
      const rows = await supabaseRest('profiles', {
        query: {
          select: 'id,full_name,email,phone,role,created_at',
          role: 'eq.admin',
          order: 'created_at.asc'
        },
        useSecret: true
      }).catch(() => []);

      return sendJson(res, 200, {
        ok: true,
        isPrimaryAdmin,
        primaryAdminEmail,
        admins: (Array.isArray(rows) ? rows : []).map((r) => ({
          id: r.id,
          name: r.full_name || '',
          email: r.email || '',
          phone: r.phone || '',
          role: r.role || 'admin',
          isPrimary: String(r.email || '').trim().toLowerCase() === primaryAdminEmail,
          createdAt: r.created_at
        }))
      });
    }

    if (!isPrimaryAdmin) {
      return sendJson(res, 403, {
        error: `Only the primary admin (${primaryAdminEmail}) can add or manage other admins.`
      });
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      const email = String(body.email || '').trim().toLowerCase().slice(0, 160);
      const fullName = String(body.fullName || '').trim().slice(0, 120) || 'Store Admin';
      const phone = String(body.phone || '').trim().replace(/[^\d+\-\s]/g, '').slice(0, 24);
      const password = String(body.password || '');

      if (!EMAIL_RE.test(email)) {
        return sendJson(res, 400, { error: 'Please enter a valid admin email address' });
      }

      const existingProfiles = await supabaseRest('profiles', {
        query: {
          select: 'id,email,full_name,phone,role',
          email: `eq.${email}`,
          limit: 1
        },
        useSecret: true
      }).catch(() => []);
      const existing = Array.isArray(existingProfiles) && existingProfiles[0] ? existingProfiles[0] : null;

      if (existing && existing.id) {
        const updatedRows = await supabaseRest('profiles', {
          method: 'PATCH',
          query: { id: `eq.${existing.id}` },
          prefer: 'return=representation',
          body: {
            role: 'admin',
            ...(fullName && !existing.full_name ? { full_name: fullName } : {}),
            ...(phone && !existing.phone ? { phone } : {})
          },
          useSecret: true
        });
        return sendJson(res, 200, {
          ok: true,
          promoted: true,
          admin: Array.isArray(updatedRows) ? updatedRows[0] : existing
        });
      }

      if (password.length < 6) {
        return sendJson(res, 400, {
          error: 'Password (min. 6 characters) is required when creating a new admin account'
        });
      }

      const supaCfg = getSupabaseConfig();
      if (!supaCfg.hasAdmin) {
        return sendJson(res, 503, { error: 'SUPABASE_SECRET_KEY is required on the server' });
      }

      const createRes = await fetch(`${supaCfg.url}/auth/v1/admin/users`, {
        method: 'POST',
        headers: {
          apikey: supaCfg.secretKey,
          Authorization: `Bearer ${supaCfg.secretKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email,
          password,
          email_confirm: true,
          user_metadata: {
            full_name: fullName,
            ...(phone ? { phone } : {})
          }
        })
      });
      const createdData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createdData.id) {
        return sendJson(res, createRes.status || 400, {
          error: createdData?.msg || createdData?.message || createdData?.error_description || 'Could not create admin user in Supabase Auth'
        });
      }

      const userId = createdData.id;
      const profileRows = await supabaseRest('profiles', {
        method: 'POST',
        query: { on_conflict: 'id' },
        prefer: 'resolution=merge-duplicates,return=representation',
        body: {
          id: userId,
          full_name: fullName,
          email,
          phone,
          role: 'admin'
        },
        useSecret: true
      });

      await supabaseRest('notification_preferences', {
        method: 'POST',
        query: { on_conflict: 'user_id' },
        prefer: 'resolution=merge-duplicates',
        body: { user_id: userId, order_updates: true, offers: true, newsletter: false },
        useSecret: true
      }).catch(() => {});

      return sendJson(res, 200, {
        ok: true,
        promoted: false,
        admin: Array.isArray(profileRows) ? profileRows[0] : { id: userId, email, full_name: fullName, role: 'admin' }
      });
    }

    if (req.method === 'DELETE') {
      const body = await readJson(req);
      const id = String(body.id || '').trim();
      if (!id) {
        return sendJson(res, 400, { error: 'Admin profile id is required' });
      }

      const rows = await supabaseRest('profiles', {
        query: { select: 'id,email,role', id: `eq.${id}`, limit: 1 },
        useSecret: true
      }).catch(() => []);
      const target = Array.isArray(rows) && rows[0] ? rows[0] : null;
      if (!target) {
        return sendJson(res, 404, { error: 'Admin profile not found' });
      }
      if (String(target.email || '').trim().toLowerCase() === primaryAdminEmail) {
        return sendJson(res, 400, { error: 'Primary admin access cannot be revoked' });
      }

      await supabaseRest('profiles', {
        method: 'PATCH',
        query: { id: `eq.${id}` },
        body: { role: 'customer' },
        useSecret: true
      });

      return sendJson(res, 200, { ok: true, id, role: 'customer' });
    }

    return methodNotAllowed(res, ['GET', 'POST', 'DELETE']);
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || 'Admin management error' });
  }
}
