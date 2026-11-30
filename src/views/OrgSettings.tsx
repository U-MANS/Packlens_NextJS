'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Settings2, Trash2 } from 'lucide-react';
import * as api from '../api';
import type { RoleSettingsPayload } from '../api';
import { toast } from '../components/ui/Toast';
import { useAuthStore } from '../store/useAuthStore';
import { getErrorMessage } from '../utils/errors';
import { isPlatformAdminRole } from '../types';

type NavToggle = { id: string; label: string; path: string; enabled: boolean };
type RoleRow = { id: string; label: string };

const LOCKED = 'Admin';

function emptyPermissions(roles: RoleRow[]): RoleSettingsPayload['permissions'] {
  const approvePhases: Record<string, string[]> = {};
  for (const r of roles) approvePhases[r.id] = [];
  return {
    approvePhases,
    uploadDesignRoles: [LOCKED],
    uploadDesarrolloRoles: [LOCKED],
    uploadArteFinalRoles: [LOCKED],
    manageBriefingRoles: [LOCKED],
    manageUsersRoles: [LOCKED, 'Manager'],
  };
}

export default function OrgSettings() {
  const user = useAuthStore((s) => s.user);
  const applyMe = useAuthStore((s) => s.applyMe);
  const [loading, setLoading] = useState(true);
  const [savingNav, setSavingNav] = useState(false);
  const [savingRoles, setSavingRoles] = useState(false);
  const [items, setItems] = useState<NavToggle[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  /** currentId → id original en DB (para migrar al guardar). */
  const [renameOrigins, setRenameOrigins] = useState<Record<string, string>>({});
  const [approvablePhases, setApprovablePhases] = useState<
    Array<{ label: string; displayName: string }>
  >([]);
  const [permissions, setPermissions] = useState<RoleSettingsPayload['permissions']>(
    emptyPermissions([])
  );
  const [selectedRoleId, setSelectedRoleId] = useState<string>('Marketing');
  const [newRoleName, setNewRoleName] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [nav, roleData] = await Promise.all([api.getNavSettings(), api.getRoleSettings()]);
      setItems(nav.items);
      setRoles(roleData.roles);
      setRenameOrigins({});
      setApprovablePhases(roleData.approvablePhases);
      setPermissions(roleData.permissions);
      setSelectedRoleId((prev) =>
        roleData.roles.some((r) => r.id === prev)
          ? prev
          : roleData.roles.find((r) => r.id !== LOCKED)?.id || roleData.roles[0]?.id || LOCKED
      );
    } catch (e) {
      toast.error(getErrorMessage(e, 'No se pudo cargar la configuración'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isPlatformAdminRole(user?.role)) return;
    void reload();
  }, [reload, user?.role]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || null,
    [roles, selectedRoleId]
  );

  if (!isPlatformAdminRole(user?.role)) {
    return (
      <div className="p-8">
        <p className="text-sm text-slate-500">
          Solo Admin puede configurar pestañas, roles y permisos de la organización.
        </p>
      </div>
    );
  }

  const toggleNav = (id: string) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item))
    );
  };

  const saveNav = async () => {
    setSavingNav(true);
    try {
      const navVisibility = Object.fromEntries(items.map((i) => [i.id, i.enabled]));
      await api.updateNavSettings(navVisibility);
      const me = await api.getMe();
      applyMe(me);
      toast.success('Pestañas guardadas');
    } catch (e) {
      toast.error(getErrorMessage(e, 'No se pudo guardar'));
    } finally {
      setSavingNav(false);
    }
  };

  const addRole = () => {
    const label = newRoleName.trim().replace(/\s+/g, ' ');
    if (!label) return;
    if (roles.some((r) => r.id.toLowerCase() === label.toLowerCase())) {
      toast.error('Ya existe un rol con ese nombre');
      return;
    }
    const next = [...roles, { id: label, label }];
    setRoles(next);
    setPermissions((prev) => ({
      ...prev,
      approvePhases: { ...prev.approvePhases, [label]: [] },
    }));
    setSelectedRoleId(label);
    setNewRoleName('');
  };

  const renameSelected = (label: string) => {
    if (!selectedRole || selectedRole.id === LOCKED) return;
    const nextLabel = label.trim().replace(/\s+/g, ' ');
    if (!nextLabel) return;
    setRoles((prev) =>
      prev.map((r) => (r.id === selectedRole.id ? { ...r, label: nextLabel } : r))
    );
  };

  const commitRenameId = () => {
    if (!selectedRole || selectedRole.id === LOCKED) return;
    const nextId = selectedRole.label.trim().replace(/\s+/g, ' ');
    if (!nextId || nextId === selectedRole.id) return;
    if (roles.some((r) => r.id.toLowerCase() === nextId.toLowerCase() && r.id !== selectedRole.id)) {
      toast.error('Ya existe un rol con ese nombre');
      return;
    }
    const from = selectedRole.id;
    setRoles((prev) => prev.map((r) => (r.id === from ? { id: nextId, label: nextId } : r)));
    setRenameOrigins((prev) => {
      const origin = prev[from] ?? from;
      const next = { ...prev };
      delete next[from];
      if (origin !== nextId) next[nextId] = origin;
      return next;
    });
    setPermissions((prev) => {
      const approvePhases = { ...prev.approvePhases };
      approvePhases[nextId] = approvePhases[from] || [];
      delete approvePhases[from];
      const remap = (list: string[]) => list.map((id) => (id === from ? nextId : id));
      return {
        ...prev,
        approvePhases,
        uploadDesignRoles: remap(prev.uploadDesignRoles),
        uploadDesarrolloRoles: remap(prev.uploadDesarrolloRoles),
        uploadArteFinalRoles: remap(prev.uploadArteFinalRoles),
        manageBriefingRoles: remap(prev.manageBriefingRoles),
        manageUsersRoles: remap(prev.manageUsersRoles),
      };
    });
    setSelectedRoleId(nextId);
  };

  const removeSelected = () => {
    if (!selectedRole || selectedRole.id === LOCKED) return;
    const id = selectedRole.id;
    setRoles((prev) => prev.filter((r) => r.id !== id));
    setRenameOrigins((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setPermissions((prev) => {
      const approvePhases = { ...prev.approvePhases };
      delete approvePhases[id];
      const drop = (list: string[]) => list.filter((x) => x !== id);
      return {
        ...prev,
        approvePhases,
        uploadDesignRoles: drop(prev.uploadDesignRoles),
        uploadDesarrolloRoles: drop(prev.uploadDesarrolloRoles),
        uploadArteFinalRoles: drop(prev.uploadArteFinalRoles),
        manageBriefingRoles: drop(prev.manageBriefingRoles),
        manageUsersRoles: drop(prev.manageUsersRoles),
      };
    });
    setSelectedRoleId((prev) => (prev === id ? LOCKED : prev));
  };

  const toggleApprove = (phase: string) => {
    if (!selectedRole || selectedRole.id === LOCKED) return;
    setPermissions((prev) => {
      const current = prev.approvePhases[selectedRole.id] || [];
      const next = current.includes(phase)
        ? current.filter((p) => p !== phase)
        : [...current, phase];
      return {
        ...prev,
        approvePhases: { ...prev.approvePhases, [selectedRole.id]: next },
      };
    });
  };

  const toggleList = (
    key:
      | 'uploadDesignRoles'
      | 'uploadDesarrolloRoles'
      | 'uploadArteFinalRoles'
      | 'manageBriefingRoles'
  ) => {
    if (!selectedRole || selectedRole.id === LOCKED) return;
    setPermissions((prev) => {
      const list = prev[key];
      const has = list.includes(selectedRole.id);
      return {
        ...prev,
        [key]: has ? list.filter((id) => id !== selectedRole.id) : [...list, selectedRole.id],
      };
    });
  };

  const saveRoles = async () => {
    setSavingRoles(true);
    try {
      const renames = Object.entries(renameOrigins)
        .filter(([to, from]) => to !== from)
        .map(([to, from]) => ({ from, to }));

      await api.updateRoleSettings({
        roles,
        permissions: {
          approvePhases: permissions.approvePhases,
          uploadDesignRoles: permissions.uploadDesignRoles,
          uploadDesarrolloRoles: permissions.uploadDesarrolloRoles,
          uploadArteFinalRoles: permissions.uploadArteFinalRoles,
          manageBriefingRoles: permissions.manageBriefingRoles,
        },
        renames: renames.length ? renames : undefined,
      });
      const me = await api.getMe();
      applyMe(me);
      setRenameOrigins({});
      toast.success('Roles y permisos guardados');
    } catch (e) {
      toast.error(getErrorMessage(e, 'No se pudo guardar roles'));
    } finally {
      setSavingRoles(false);
    }
  };

  const isLocked = selectedRole?.id === LOCKED;
  const approveSet = new Set(permissions.approvePhases[selectedRoleId] || []);

  return (
    <div className="p-6 sm:p-8 max-w-4xl space-y-10">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 p-2 rounded-lg bg-slate-100 text-slate-600">
          <Settings2 size={20} />
        </div>
        <div>
          <h1 className="text-2xl font-semibold text-primary">Configuración</h1>
          <p className="mt-1 text-sm text-slate-500">
            Pestañas visibles para el resto del equipo, y roles con permisos por fase.
          </p>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Cargando…</p>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-primary">Pestañas</h2>
            <p className="text-sm text-slate-500">
              Elige qué ven el resto de miembros. Tú, como Admin, sigues viendo todas.
            </p>
            {items.map((item) => (
              <label
                key={item.id}
                className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-primary">{item.label}</p>
                  <p className="text-xs text-slate-400 truncate">{item.path}</p>
                </div>
                <input
                  type="checkbox"
                  checked={item.enabled}
                  onChange={() => toggleNav(item.id)}
                  className="h-4 w-4 rounded border-slate-300 text-accent focus:ring-accent"
                />
              </label>
            ))}
            <button
              type="button"
              onClick={() => void saveNav()}
              disabled={savingNav}
              className="inline-flex items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60"
            >
              {savingNav ? 'Guardando…' : 'Guardar pestañas'}
            </button>
          </section>

          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-primary">Roles y permisos</h2>
              <p className="text-sm text-slate-500 mt-1">
                Crea roles y define qué pueden aprobar, subir o editar en el flujo.
              </p>
            </div>

            <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
              <div className="space-y-2">
                {roles.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedRoleId(role.id)}
                    className={`w-full text-left px-3 py-2 rounded-md text-sm font-medium border transition-colors ${
                      selectedRoleId === role.id
                        ? 'border-accent bg-accent/10 text-accent'
                        : 'border-border bg-surface text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {role.label}
                    {role.id === LOCKED ? (
                      <span className="ml-1 text-[10px] uppercase text-slate-400">fijo</span>
                    ) : null}
                  </button>
                ))}
                <div className="flex gap-2 pt-2">
                  <input
                    value={newRoleName}
                    onChange={(e) => setNewRoleName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addRole();
                      }
                    }}
                    placeholder="Nuevo rol"
                    className="flex-1 min-w-0 rounded-md border border-border bg-surface px-2 py-1.5 text-sm"
                  />
                  <button
                    type="button"
                    onClick={addRole}
                    className="shrink-0 rounded-md border border-border px-2 py-1.5 text-slate-600 hover:bg-slate-50"
                    title="Añadir rol"
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-surface p-4 space-y-4">
                {selectedRole ? (
                  <>
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="flex-1 min-w-[160px] text-sm">
                        <span className="block text-slate-500 mb-1">Nombre</span>
                        <input
                          value={selectedRole.label}
                          disabled={isLocked}
                          onChange={(e) => renameSelected(e.target.value)}
                          onBlur={commitRenameId}
                          className="w-full rounded-md border border-border px-3 py-2 text-sm disabled:opacity-60"
                        />
                      </label>
                      {!isLocked && (
                        <button
                          type="button"
                          onClick={removeSelected}
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
                        >
                          <Trash2 size={14} />
                          Eliminar
                        </button>
                      )}
                    </div>

                    {isLocked ? (
                      <p className="text-xs text-slate-500">
                        Admin tiene acceso completo y no se puede eliminar ni restringir.
                      </p>
                    ) : (
                      <>
                        <div>
                          <h3 className="text-sm font-semibold text-primary mb-2">
                            Aprobar / rechazar
                          </h3>
                          <div className="space-y-2">
                            {approvablePhases.map((phase) => (
                              <label
                                key={phase.label}
                                className="flex items-center justify-between gap-3 text-sm"
                              >
                                <span>{phase.displayName}</span>
                                <input
                                  type="checkbox"
                                  checked={approveSet.has(phase.label)}
                                  onChange={() => toggleApprove(phase.label)}
                                  className="h-4 w-4 rounded border-slate-300 text-accent focus:ring-accent"
                                />
                              </label>
                            ))}
                          </div>
                        </div>

                        <div>
                          <h3 className="text-sm font-semibold text-primary mb-2">Subir archivos</h3>
                          <div className="space-y-2">
                            {(
                              [
                                ['uploadDesignRoles', 'Fase Diseño'],
                                ['uploadDesarrolloRoles', 'Creación Desarrollo'],
                                ['uploadArteFinalRoles', 'Arte final'],
                              ] as const
                            ).map(([key, label]) => (
                              <label
                                key={key}
                                className="flex items-center justify-between gap-3 text-sm"
                              >
                                <span>{label}</span>
                                <input
                                  type="checkbox"
                                  checked={permissions[key].includes(selectedRoleId)}
                                  onChange={() => toggleList(key)}
                                  className="h-4 w-4 rounded border-slate-300 text-accent focus:ring-accent"
                                />
                              </label>
                            ))}
                          </div>
                        </div>

                        <label className="flex items-center justify-between gap-3 text-sm">
                          <span className="font-semibold text-primary">Editar briefing</span>
                          <input
                            type="checkbox"
                            checked={permissions.manageBriefingRoles.includes(selectedRoleId)}
                            onChange={() => toggleList('manageBriefingRoles')}
                            className="h-4 w-4 rounded border-slate-300 text-accent focus:ring-accent"
                          />
                        </label>
                      </>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-slate-500">Selecciona un rol</p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void saveRoles()}
              disabled={savingRoles}
              className="inline-flex items-center justify-center rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60"
            >
              {savingRoles ? 'Guardando…' : 'Guardar roles y permisos'}
            </button>
          </section>
        </>
      )}
    </div>
  );
}
