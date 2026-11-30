import { NextRequest } from 'next/server';
import { jsonError, jsonOk } from '@/lib/server/http';
import { requireOrg } from '@/lib/server/org';
import {
  LOCKED_ROLE_ID,
  normalizeRoleId,
  roleMatrixFromConfig,
  validateRolesPatch,
  type RolesPatchBody,
} from '@/lib/server/roleSettings';
import { getAdminClient } from '@/lib/supabase/admin';
import { mergeTenantConfig } from '@/lib/tenant/config';
import type { TenantSettingsOverride } from '@/lib/tenant/types';
import { isPlatformAdminRole } from '@/types';

function assertAdmin(ctx: { user: { role: string } }) {
  if (!isPlatformAdminRole(ctx.user.role)) {
    return jsonError('Solo Admin puede configurar roles y permisos', 403);
  }
  return null;
}

/** GET: roles + matriz de permisos (Admin). */
export async function GET(request: NextRequest) {
  const ctx = await requireOrg(request);
  if (ctx instanceof Response) return ctx;
  const denied = assertAdmin(ctx);
  if (denied) return denied;
  return jsonOk(roleMatrixFromConfig(ctx.config));
}

/** PATCH: guarda roles + permisos en organizations.settings. */
export async function PATCH(request: NextRequest) {
  const ctx = await requireOrg(request);
  if (ctx instanceof Response) return ctx;
  const denied = assertAdmin(ctx);
  if (denied) return denied;

  const body = (await request.json()) as RolesPatchBody;
  const validated = validateRolesPatch(ctx.config, body);
  if (!validated.ok) return jsonError(validated.error, 400);

  const prevIds = new Set(ctx.config.roles.map((r) => r.id));
  const nextIds = new Set(validated.roles.map((r) => r.id));
  const removed = [...prevIds].filter((id) => !nextIds.has(id));

  if (removed.includes(LOCKED_ROLE_ID)) {
    return jsonError('No se puede eliminar el rol Admin', 400);
  }

  const renames = Array.isArray(body.renames)
    ? body.renames
        .map((r) => ({
          from: normalizeRoleId(r?.from || ''),
          to: normalizeRoleId(r?.to || ''),
        }))
        .filter((r) => r.from && r.to && r.from !== r.to)
    : [];

  for (const r of renames) {
    if (r.from === LOCKED_ROLE_ID || r.to === LOCKED_ROLE_ID) {
      return jsonError('No se puede renombrar el rol Admin', 400);
    }
  }

  const admin = getAdminClient();
  const renamedFrom = new Set(renames.map((r) => r.from));

  for (const roleId of removed) {
    if (renamedFrom.has(roleId)) continue;
    const { count: memCount, error: memErr } = await admin
      .from('memberships')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', ctx.organizationId)
      .eq('role', roleId);
    if (memErr) return jsonError(memErr.message, 500);
    if ((memCount ?? 0) > 0) {
      return jsonError(
        `No se puede eliminar «${roleId}»: hay miembros con ese rol. Reasigna antes.`,
        409
      );
    }
    const { count: userCount, error: userErr } = await admin
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('role', roleId);
    if (userErr) return jsonError(userErr.message, 500);
    if ((userCount ?? 0) > 0) {
      return jsonError(
        `No se puede eliminar «${roleId}»: hay usuarios con ese rol. Reasigna antes.`,
        409
      );
    }
  }

  for (const { from, to } of renames) {
    if (!nextIds.has(to)) {
      return jsonError(`Renombre inválido: destino «${to}» no está en roles`, 400);
    }
    await admin
      .from('memberships')
      .update({ role: to })
      .eq('organization_id', ctx.organizationId)
      .eq('role', from);
    await admin.from('users').update({ role: to }).eq('role', from);
    await admin
      .from('invitations')
      .update({ role: to })
      .eq('organization_id', ctx.organizationId)
      .eq('role', from)
      .eq('status', 'pending');
  }

  const prevSettings = (ctx.organization.settings || {}) as TenantSettingsOverride;
  const nextSettings: TenantSettingsOverride = {
    ...prevSettings,
    roles: validated.roles,
    permissions: validated.permissions,
  };

  const { data, error } = await admin
    .from('organizations')
    .update({
      settings: nextSettings,
      updated_at: new Date().toISOString(),
    })
    .eq('id', ctx.organizationId)
    .select('*')
    .single();

  if (error || !data) {
    return jsonError(error?.message || 'No se pudo guardar roles', 500);
  }

  const config = mergeTenantConfig(data.template_key, nextSettings);
  return jsonOk({
    ...roleMatrixFromConfig(config),
    config,
  });
}
