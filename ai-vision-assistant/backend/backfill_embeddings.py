
import json

from sqlalchemy import text

from app.database import engine
from app.embeddings import generate_embedding


with engine.begin() as connection:
    frames = connection.execute(
        text("""
            SELECT id, objects_detected
            FROM frames
            WHERE embedding IS NULL
            ORDER BY id
        """)
    ).mappings().all()

for frame in frames:
    objects = frame["objects_detected"] or []
    labels = [obj["label"] for obj in objects if obj.get("label")]

    if not labels:
        print(f"Skipping frame {frame['id']}: no detected objects")
        continue

    embedding_text = "Objects detected: " + ", ".join(labels)
    embedding = generate_embedding(embedding_text)

    with engine.begin() as connection:
        connection.execute(
            text("""
                UPDATE frames
                SET embedding = CAST(:embedding AS vector)
                WHERE id = :id AND embedding IS NULL
            """),
            {
                "embedding": json.dumps(embedding),
                "id": frame["id"]
            }
        )

    print(f"Updated frame {frame['id']} with 384-dimensional embedding")

print("Backfill completed.")
