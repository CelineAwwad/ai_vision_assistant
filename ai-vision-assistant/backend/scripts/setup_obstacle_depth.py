from pathlib import Path
from transformers import AutoImageProcessor, AutoModelForDepthEstimation
name='depth-anything/Depth-Anything-V2-Small-hf'
folder=Path(__file__).resolve().parents[1]/'models'/'depth-anything-v2-small'
folder.mkdir(parents=True,exist_ok=True)
AutoImageProcessor.from_pretrained(name).save_pretrained(folder)
AutoModelForDepthEstimation.from_pretrained(name).save_pretrained(folder)
print('Depth model saved:',folder)
