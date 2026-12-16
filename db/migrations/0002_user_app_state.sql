CREATE TABLE IF NOT EXISTS public.user_app_state (
  user_id uuid PRIMARY KEY REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(state) = 'object')
);

INSERT INTO public.schema_migrations (version, description)
VALUES ('0002_user_app_state', 'Persist complete client application state for cross-device restore')
ON CONFLICT (version) DO NOTHING;
