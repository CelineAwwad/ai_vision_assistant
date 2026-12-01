"""Download the offline Arabic voice once, then verify synthesis."""
from tts_arabic import tts

if __name__ == "__main__":
    audio = tts("مرحباً، مساعد الرؤية جاهز.", speaker=2, model_id="fastpitch",
                vocoder_id="vocos44", vowelizer="shakkelha", cuda=None)
    assert len(audio) > 0
    print("FastPitch Arabic voice installed and verified for offline use.")
