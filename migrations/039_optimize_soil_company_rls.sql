-- 039: Optimiza can_operate_soil_company para imports masivos de suelo.
--
-- Problema: can_operate_soil_company se evalúa por fila en las policies RLS de
-- soil_results (y del resto de soil_*). Su cuerpo encadenaba 4 funciones anidadas
-- (get_user_company_id, is_lab_user -> get_user_role, user_has_active_vertical),
-- todas SECURITY DEFINER y no inlineables por Postgres, así que un upsert masivo
-- de resultados disparaba miles de subconsultas por fila y superaba el
-- statement_timeout:
--   "canceling statement due to statement timeout"
--
-- Fix: la misma verificación se resuelve en UNA sola consulta SQL con dos EXISTS
-- (usuario+rol por PK, y vertical 'suelo' activa de la company por PK). No cambia
-- la semántica: sigue exigiendo un usuario de laboratorio (admin/validador/comun)
-- de la misma company con la vertical suelo activa. Se elimina la rama muerta de
-- user_clients: los consumidores no pasan is_lab_user, y la vertical que interesa
-- es la de la company del propio usuario (p_company_id = get_user_company_id()).
--
-- Seguro: solo reemplaza una función (CREATE OR REPLACE, idempotente). No toca
-- tablas ni datos, no deshabilita RLS, y las dos subconsultas son lecturas por
-- índice (users.id PK, company_verticals.company_id PK, verticals.key UNIQUE).
-- Requiere 027 y 028. Idempotente.

CREATE OR REPLACE FUNCTION public.can_operate_soil_company(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_company_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.users u
      JOIN public.roles r ON r.id = u.role_id
      WHERE u.id = auth.uid()
        AND u.company_id = p_company_id
        AND r.name IN ('admin', 'validador', 'comun')
    )
    AND EXISTS (
      SELECT 1
      FROM public.company_verticals cv
      JOIN public.verticals v ON v.id = cv.vertical_id
      WHERE cv.company_id = p_company_id
        AND cv.active
        AND v.key = 'suelo'
    );
$$;

REVOKE ALL ON FUNCTION public.can_operate_soil_company(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_operate_soil_company(uuid) TO authenticated;
