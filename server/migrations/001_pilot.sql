CREATE TABLE IF NOT EXISTS pms_departments (
    id text PRIMARY KEY,
    version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
    records jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(records) = 'array')
);
CREATE TABLE IF NOT EXISTS pms_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor text NOT NULL,
    department text NOT NULL REFERENCES pms_departments(id),
    action text NOT NULL,
    version bigint NOT NULL,
    at timestamptz NOT NULL DEFAULT current_timestamp
);
