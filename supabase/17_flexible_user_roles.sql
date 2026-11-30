-- PackLens — Roles de usuario flexibles (custom desde Configuración)
-- Quita el CHECK fijo de public.users.role y permite cualquier texto no vacío.
-- Ejecutar en SQL Editor de cada instancia (Helios, Packaging-wework, …).

do $$
declare
  r record;
begin
  for r in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'users'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%role%'
  loop
    execute format('alter table public.users drop constraint %I', r.conname);
  end loop;
end $$;

-- Trigger Auth → perfil: acepta cualquier rol no vacío (fallback Marketing)
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_role text;
  v_initials text;
begin
  v_name := nullif(trim(coalesce(new.raw_user_meta_data->>'name', '')), '');
  if v_name is null then
    v_name := split_part(coalesce(new.email, 'user'), '@', 1);
  end if;

  v_role := nullif(trim(coalesce(new.raw_user_meta_data->>'role', '')), '');
  if v_role is null then
    v_role := 'Marketing';
  end if;

  v_initials := nullif(trim(coalesce(new.raw_user_meta_data->>'initials', '')), '');
  if v_initials is null then
    v_initials := upper(left(v_name, 2));
  end if;

  insert into public.users (id, name, email, role, status, initials)
  values (
    new.id,
    v_name,
    lower(coalesce(new.email, '')),
    v_role,
    'Activo',
    v_initials
  )
  on conflict (id) do update set
    email = excluded.email,
    name = case
      when public.users.name is null or btrim(public.users.name) = '' then excluded.name
      else public.users.name
    end;

  return new;
end;
$$;
