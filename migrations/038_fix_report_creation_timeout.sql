-- Al asociar un informe, el UPDATE de results dispara triggers FOR EACH ROW que
-- hacen trabajo redundante por fila. Con muchos resultados (p. ej. 46) el statement
-- excede el statement_timeout de Postgres y aborta con:
--   "canceling statement due to statement timeout"

-- 1) trg_update_report_test_areas: AFTER trigger que hace un UPDATE reports por cada
--    fila de results actualizada (anti-patrón). Además referencia reports.sample_id,
--    columna que no existe. Es redundante: el código ya fija reports.test_areas al
--    insertar el informe y en la regeneración del PDF. Se elimina.
DROP TRIGGER IF EXISTS trg_update_report_test_areas ON public.results;
DROP FUNCTION IF EXISTS public.update_report_test_areas();

-- 2) trg_results_set_test_area: re-derivaba test_area en CADA update de results,
--    aunque solo cambiara report_id. Se acota a INSERT y a cambios de sample_test_id,
--    de modo que asociar un informe (solo cambia report_id) no ejecute el join por fila.
DROP TRIGGER IF EXISTS trg_results_set_test_area ON public.results;
CREATE TRIGGER trg_results_set_test_area
  BEFORE INSERT OR UPDATE OF sample_test_id ON public.results
  FOR EACH ROW
  WHEN (NEW.sample_test_id IS NOT NULL)
  EXECUTE FUNCTION public.set_result_test_area();
