-- Enable vector support for future AI embeddings
CREATE EXTENSION IF NOT EXISTS vector;

-- Store observations from the camera
CREATE TABLE IF NOT EXISTS observations (
    id BIGSERIAL PRIMARY KEY,
    observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    description TEXT NOT NULL,
    objects_detected JSONB NOT NULL DEFAULT '[]'::jsonb
);