-- Opt-in migration. Existing observations are unchanged.
BEGIN;
CREATE TABLE memory_frames (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scope TEXT NOT NULL,
    stream TEXT NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    image BYTEA NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 10485760),
    media TEXT NOT NULL CHECK (media IN ('image/jpeg', 'image/png')),
    scene_description TEXT,
    ocr JSONB NOT NULL,
    objects_detected JSONB NOT NULL,
    search_document TSVECTOR NOT NULL,
    UNIQUE (scope, id)
);
CREATE INDEX memory_frame_time ON memory_frames (scope, observed_at DESC, id DESC);
CREATE INDEX memory_stream_time ON memory_frames (scope, stream, observed_at DESC, id DESC);
CREATE INDEX memory_search ON memory_frames USING GIN (search_document);
CREATE TABLE memory_answers (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scope TEXT NOT NULL,
    frame_id BIGINT NOT NULL,
    asked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('en', 'ar')),
    FOREIGN KEY (scope, frame_id) REFERENCES memory_frames (scope, id) ON DELETE CASCADE
);
CREATE INDEX memory_answer_time ON memory_answers (scope, asked_at DESC, id DESC);
CREATE INDEX memory_answer_frame ON memory_answers (scope, frame_id);
COMMIT;
