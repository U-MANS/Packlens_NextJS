import { NextRequest } from 'next/server';
import { jsonError, jsonOk } from '@/lib/server/http';
import { getProjectInOrg, requireOrg } from '@/lib/server/org';
import { addActivity, getProjectRow, reloadProject } from '@/lib/server/workflow';
import { getAdminClient } from '@/lib/supabase/admin';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: Ctx) {
  const ctx = await requireOrg(request);
  if (ctx instanceof Response) return ctx;
  const { id } = await context.params;

  const scoped = await getProjectInOrg(id, ctx.organizationId);
  if (scoped.error) return jsonError(scoped.error, 500);

  let source = scoped.data;
  // Proyectos antiguos pueden tener organization_id null y no pasar el filtro de org.
  if (!source) {
    const legacy = await getProjectRow(id);
    if (!legacy) return jsonError('Proyecto no encontrado', 404);
    const legacyOrg = (legacy as { organization_id?: string | null }).organization_id;
    if (legacyOrg != null && legacyOrg !== ctx.organizationId) {
      return jsonError('Proyecto no encontrado', 404);
    }
    source = legacy as Record<string, unknown>;
  }

  const url = new URL(request.url);
  const substitution_type = url.searchParams.get('substitution_type');
  const temporal_end_date = url.searchParams.get('temporal_end_date');

  const admin = getAdminClient();
  const organizationId =
    (typeof source.organization_id === 'string' && source.organization_id) ||
    ctx.organizationId;
  const base = String(source.sku).replace(/-\d{3}$/, '');
  const { data: versions } = await admin.from('projects').select('version').like('sku', `${base}%`);
  const maxVersion = Math.max(
    Number(source.version) || 0,
    ...(versions ?? []).map((v) => Number(v.version) || 0),
  );
  const nextVersion = maxVersion + 1;
  const newSku = `${base}-${String(nextVersion).padStart(3, '0')}`;

  const insertPayload: Record<string, unknown> = {
    name: source.name,
    sku: newSku,
    market: source.market,
    language: source.language,
    flow_type: source.flow_type,
    status: 'En diseño',
    phase: 'Diseño',
    owner_id: source.owner_id,
    target_date: source.target_date,
    description: source.description,
    lifecycle_status: 'Borrador',
    version: nextVersion,
    previous_version_id: source.id,
    substitution_type,
    temporal_end_date,
    product_line: source.product_line,
    format: source.format,
    markets: source.markets,
    label_languages: source.label_languages,
    label_languages_front: source.label_languages_front,
    label_languages_back: source.label_languages_back,
    launch_date: source.launch_date,
    art_deadline: source.art_deadline,
    regulatory_contact: source.regulatory_contact,
    design_lead: source.design_lead,
    briefing: source.briefing,
    sap_code: source.sap_code,
    organization_id: organizationId,
  };

  let { data: created, error } = await admin
    .from('projects')
    .insert(insertPayload)
    .select('id')
    .single();

  // Compat: columna organization_id aún no migrada en alguna instancia
  if (error && /organization_id/i.test(error.message) && !/not-null|null value/i.test(error.message)) {
    delete insertPayload.organization_id;
    const retry = await admin.from('projects').insert(insertPayload).select('id').single();
    created = retry.data;
    error = retry.error;
  }

  if (error || !created) return jsonError(error?.message || 'Error creando versión', 500);

  // La versión anterior queda a la espera de ser sustituida.
  await admin
    .from('projects')
    .update({
      lifecycle_status: 'En proceso de cambio',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);

  await addActivity(
    created.id,
    ctx.user.id,
    'NEW_VERSION',
    `Nueva versión v${nextVersion} creada desde v${source.version}`,
  );
  await addActivity(
    id,
    ctx.user.id,
    'PHASE_CHANGED',
    `Marcado como «En proceso de cambio» por la nueva versión v${nextVersion} (${newSku})`,
  );

  return jsonOk(await reloadProject(created.id), { status: 201 });
}
