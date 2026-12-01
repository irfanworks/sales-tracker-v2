-- Link a sales pipeline to a project owned by the external Project Platform.
-- `project_id` here is that external id (text). It is not the old
-- project_updates.project_id column, which was renamed to pipeline_id.

ALTER TABLE public.pipelines
  ADD COLUMN IF NOT EXISTS project_id text,
  ADD COLUMN IF NOT EXISTS converted_to_project_at timestamptz;

COMMENT ON COLUMN public.pipelines.project_id IS
  'Project id from the external Project Platform. Null until the internal link API writes it.';
COMMENT ON COLUMN public.pipelines.converted_to_project_at IS
  'Timestamp when project_id was first stored.';

CREATE INDEX IF NOT EXISTS idx_pipelines_external_project_id
  ON public.pipelines (project_id)
  WHERE project_id IS NOT NULL;

-- Only the service-role internal API may set or change the link.
CREATE OR REPLACE FUNCTION public.protect_pipeline_external_project_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.project_id IS NOT NULL OR NEW.converted_to_project_at IS NOT NULL THEN
      IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Linking a pipeline to an external project is restricted';
      END IF;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.converted_to_project_at IS DISTINCT FROM OLD.converted_to_project_at THEN
      IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Linking a pipeline to an external project is restricted';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_pipeline_external_project_link ON public.pipelines;
CREATE TRIGGER trg_protect_pipeline_external_project_link
  BEFORE INSERT OR UPDATE ON public.pipelines
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_pipeline_external_project_link();
