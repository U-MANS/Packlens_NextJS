import type {
  TenantConfig,
  TenantPermissions,
  TenantPhaseLabel,
  TenantRoleDef,
} from '@/lib/tenant/types';

export const LOCKED_ROLE_ID = 'Admin';

const ROLE_ID_MAX = 40;

export function normalizeRoleId(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, ROLE_ID_MAX);
}

export function approvablePhaseLabels(config: TenantConfig): TenantPhaseLabel[] {
  return config.phases
    .filter((p) => p.type === 'review' || p.label === 'Arte final')
    .map((p) => p.label);
}

export function roleMatrixFromConfig(config: TenantConfig) {
  const phases = approvablePhaseLabels(config);
  return {
    roles: config.roles.map((r) => ({ ...r })),
    approvablePhases: phases.map((label) => {
      const def = config.phases.find((p) => p.label === label);
      return { label, displayName: def?.displayName || label };
    }),
    permissions: {
      approvePhases: { ...config.permissions.approvePhases },
      uploadDesignRoles: [...config.permissions.uploadDesignRoles],
      uploadDesarrolloRoles: [...config.permissions.uploadDesarrolloRoles],
      uploadArteFinalRoles: [...config.permissions.uploadArteFinalRoles],
      manageBriefingRoles: [...config.permissions.manageBriefingRoles],
      manageUsersRoles: [...config.permissions.manageUsersRoles],
    },
    lockedRoleIds: [LOCKED_ROLE_ID],
  };
}

export type RolesPatchBody = {
  roles: TenantRoleDef[];
  permissions: {
    approvePhases: Record<string, string[]>;
    uploadDesignRoles: string[];
    uploadDesarrolloRoles: string[];
    uploadArteFinalRoles: string[];
    manageBriefingRoles: string[];
  };
  /** Renombres id→id para migrar users/memberships/invitations. */
  renames?: Array<{ from: string; to: string }>;
};

export function validateRolesPatch(
  config: TenantConfig,
  body: RolesPatchBody
): { ok: true; roles: TenantRoleDef[]; permissions: TenantPermissions } | { ok: false; error: string } {
  if (!Array.isArray(body.roles) || body.roles.length === 0) {
    return { ok: false, error: 'Debe haber al menos un rol' };
  }
  if (!body.permissions || typeof body.permissions !== 'object') {
    return { ok: false, error: 'permissions es obligatorio' };
  }

  const roles: TenantRoleDef[] = [];
  const seen = new Set<string>();
  for (const raw of body.roles) {
    const id = normalizeRoleId(typeof raw?.id === 'string' ? raw.id : '');
    const label = normalizeRoleId(typeof raw?.label === 'string' ? raw.label : id);
    if (!id) return { ok: false, error: 'Cada rol necesita un id/nombre' };
    if (seen.has(id.toLowerCase())) {
      return { ok: false, error: `Rol duplicado: ${id}` };
    }
    seen.add(id.toLowerCase());
    roles.push({ id, label: label || id });
  }

  if (!roles.some((r) => r.id === LOCKED_ROLE_ID)) {
    return { ok: false, error: 'El rol Admin es obligatorio' };
  }

  const prevAdmin = config.roles.find((r) => r.id === LOCKED_ROLE_ID);
  const nextAdmin = roles.find((r) => r.id === LOCKED_ROLE_ID)!;
  if (prevAdmin && nextAdmin.label !== prevAdmin.label && nextAdmin.label !== LOCKED_ROLE_ID) {
    // Permitimos label "Admin" fijo
  }
  if (nextAdmin.id !== LOCKED_ROLE_ID) {
    return { ok: false, error: 'No se puede renombrar el id Admin' };
  }

  const allowedPhases = new Set(approvablePhaseLabels(config));
  const roleIds = new Set(roles.map((r) => r.id));
  const approvePhases: Record<string, TenantPhaseLabel[]> = {};

  for (const role of roles) {
    const list = body.permissions.approvePhases?.[role.id];
    const cleaned: TenantPhaseLabel[] = [];
    if (Array.isArray(list)) {
      for (const phase of list) {
        if (typeof phase !== 'string') continue;
        if (!allowedPhases.has(phase as TenantPhaseLabel)) continue;
        cleaned.push(phase as TenantPhaseLabel);
      }
    }
    approvePhases[role.id] = cleaned;
  }

  // Admin siempre puede aprobar todas las fases review (+ Arte final)
  approvePhases[LOCKED_ROLE_ID] = [...allowedPhases];

  const filterRoleList = (list: unknown, ensureAdmin = true): string[] => {
    const arr = Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
    const next = arr.filter((id) => roleIds.has(id));
    if (ensureAdmin && !next.includes(LOCKED_ROLE_ID)) next.push(LOCKED_ROLE_ID);
    return [...new Set(next)];
  };

  const permissions: TenantPermissions = {
    approvePhases,
    uploadDesignRoles: filterRoleList(body.permissions.uploadDesignRoles),
    uploadDesarrolloRoles: filterRoleList(body.permissions.uploadDesarrolloRoles),
    uploadArteFinalRoles: filterRoleList(body.permissions.uploadArteFinalRoles),
    manageBriefingRoles: filterRoleList(body.permissions.manageBriefingRoles),
    manageUsersRoles: filterRoleList(
      config.permissions.manageUsersRoles?.length
        ? config.permissions.manageUsersRoles
        : ['Admin', 'Manager'],
      true
    ).filter((id) => roleIds.has(id) || id === LOCKED_ROLE_ID),
  };

  // Mantener Manager en manageUsers si sigue existiendo
  if (roleIds.has('Manager') && !permissions.manageUsersRoles.includes('Manager')) {
    permissions.manageUsersRoles.push('Manager');
  }
  if (!permissions.manageUsersRoles.includes(LOCKED_ROLE_ID)) {
    permissions.manageUsersRoles.unshift(LOCKED_ROLE_ID);
  }

  return { ok: true, roles, permissions };
}
