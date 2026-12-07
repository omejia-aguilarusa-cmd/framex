"""Index downloaded media for fast offline browsing and trim validation."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib, json, subprocess
from PIL import Image

root=Path(__file__).resolve().parents[1]/"library"
kinds={".ogg":"audio",".wav":"audio",".mp3":"audio",".mp4":"video",".png":"image",".jpg":"image",".webp":"image"}
def entry(file):
    rel=file.relative_to(root).as_posix()
    kind=kinds[file.suffix.lower()]
    row={"src":"assets/library/"+rel,"name":file.stem.replace("_"," "), "kind":kind,"category":file.parent.name.replace("-"," ").title(),"source":"library"}
    if kind=="image":
        with Image.open(file) as img: img.verify()
    else:
        info=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration:stream=codec_type","-of","json",str(file)]))
        assert any(s["codec_type"]==kind for s in info["streams"]),file
        row["duration"]=float(info["format"]["duration"])
    return row
with ThreadPoolExecutor(max_workers=7) as pool:
    rows=list(pool.map(entry,sorted(p for p in root.rglob("*") if p.suffix.lower() in kinds)))
(root/"catalog.json").write_text(json.dumps(rows,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
print("Verified and indexed",len(rows),"media files")
