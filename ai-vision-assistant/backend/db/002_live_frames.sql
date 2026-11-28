ALTER TABLE frames ADD COLUMN IF NOT EXISTS image BYTEA;
CREATE TABLE IF NOT EXISTS live_frames (
    id BIGSERIAL PRIMARY KEY,
    session_code TEXT NOT NULL,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    image BYTEA NOT NULL CHECK (octet_length(image) <= 1048576)
);
CREATE INDEX IF NOT EXISTS live_frames_session_id ON live_frames (session_code, id DESC);
CREATE TABLE IF NOT EXISTS live_frame_answers (
    frame_id BIGINT NOT NULL REFERENCES live_frames(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    language TEXT NOT NULL,
    answer TEXT NOT NULL,
    PRIMARY KEY (frame_id, question, language)
);
