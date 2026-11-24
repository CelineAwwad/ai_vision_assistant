
from functools import lru_cache


@lru_cache(maxsize=1)
def get_embedding_model():
    """Load the embedding model only once."""
    from sentence_transformers import SentenceTransformer

    return SentenceTransformer("all-MiniLM-L6-v2")


def generate_embedding(text: str) -> list[float]:
    """Convert text into a 384-dimensional embedding."""
    if not text.strip():
        raise ValueError("Cannot generate an embedding for empty text")

    model = get_embedding_model()
    embedding = model.encode(text)

    return embedding.tolist()
