CREATE TABLE workspace_folders (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    parent_id uuid,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    UNIQUE (id, owner_id),
    FOREIGN KEY (parent_id, owner_id) REFERENCES workspace_folders(id, owner_id)
);
CREATE INDEX workspace_folders_owner_parent_idx ON workspace_folders(owner_id, parent_id) WHERE deleted_at IS NULL;

ALTER TABLE boards ADD COLUMN folder_id uuid;
ALTER TABLE boards ADD COLUMN folder_revision bigint NOT NULL DEFAULT 0 CHECK (folder_revision >= 0);
ALTER TABLE boards ADD CONSTRAINT boards_folder_owner_fkey
    FOREIGN KEY (folder_id, owner_id) REFERENCES workspace_folders(id, owner_id);
