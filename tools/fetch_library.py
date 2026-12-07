"""Rebuild the optional CC0 downloads explicitly. Frame X never calls this at launch."""
import concurrent.futures as futures
import hashlib
import io
import json
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

from urllib.request import Request, build_opener, HTTPCookieProcessor
from http.cookiejar import CookieJar
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / "library"
CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"
PACKS = ["interface-sounds", "ui-audio", "digital-audio", "music-jingles", "impact-sounds",
         "rpg-audio", "sci-fi-sounds", "casino-audio", "particle-pack"]
TEXTURES = ["brown_leather", "blue_metal_plate", "black_painted_planks", "blue_painted_planks",
            "brushed_concrete", "aerial_asphalt_01", "asphalt_snow", "rusty_metal", 
             "wood_planks", "concrete_floor_worn_02", "rusty_metal_02", "wood_floor",
            "red_brick_03", "wood_planks_dirt",  "rock_boulder_dry"]
SKIES = ["kloppenheim_06_puresky", "venice_sunset", "kiara_1_dawn", "dikhololo_night", "moonless_golf",
         "industrial_sunset_02", "kloofendal_48d_partly_cloudy", "spruit_sunrise", "rooftop_night",
         "autumn_forest_04", "syferfontein_18d_clear", "urban_alley_01"]
def get(url, opener=None, referer=None):
    headers = {"User-Agent": "Frame-X-Asset-Library/1.0 (local ORX editor)"}
    if referer:
        headers["Referer"] = referer
    with (opener or build_opener()).open(Request(url,headers=headers),timeout=90) as response:
        return response.read()

def pack(slug):
    source = "https://kenney.nl/assets/" + slug
    session = build_opener(HTTPCookieProcessor(CookieJar()))
    page = get(source, session).decode()
    if "creativecommons.org/publicdomain/zero" not in page:
        raise ValueError("CC0 license not found")
    ident = re.search(r"data-download-id=['\"]([^'\"]+)",page).group(1)
    url = json.loads(get("https://kenney.nl/download-link/"+ident,session,source))["url"]
    folder = ROOT / "Kenney" / slug
    folder.mkdir(parents=True,exist_ok=True)
    n=0
    with zipfile.ZipFile(io.BytesIO(get(url,session,source))) as archive:
        for member in archive.infolist():
            path=Path(member.filename)
            if "__MACOSX" in path.parts or path.name.startswith(".") or member.is_dir(): continue
            if path.suffix.lower() not in (".ogg",".wav",".mp3",".png",".webp"): continue
            if any(t in path.name.lower() for t in ("preview","sample.png")): continue
            # Some packs ship multiple encodings of the same PNG. Keep distinct assets.
            name=re.sub(r"[^\w. -]","_",path.name)
            dest=folder/name
            if dest.exists():
                if dest.read_bytes()==archive.read(member): continue
                name=re.sub(r"[^\w. -]","_",path.parent.name+" - "+path.name)
                dest=folder/name
            dest.write_bytes(archive.read(member))
            n+=1
    return {"collection": "Kenney/"+slug, "source":source, "license":CC0, "files":sum(1 for p in folder.iterdir() if p.is_file())}

def poly(slug, panorama):
    source="https://polyhaven.com/a/"+slug
    data=json.loads(get("https://api.polyhaven.com/files/"+slug))
    entry=data["tonemapped"] if panorama else data["Diffuse"]["2k"]["jpg"]
    raw=get(entry["url"])
    if hashlib.md5(raw).hexdigest()!=entry["md5"]: raise ValueError("source digest mismatch")
    if not panorama:
        folder=ROOT/"Poly Haven"/"Surfaces";folder.mkdir(parents=True,exist_ok=True)
        (folder/(slug+".jpg")).write_bytes(raw)
        return {"collection":"Poly Haven/Surfaces/"+slug+".jpg","source":source,"license":CC0,"files":1}
    folder=ROOT/"Poly Haven"/"Locations";folder.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="frame-x-scout-") as tmp:
        src=Path(tmp)/"source.jpg"
        with Image.open(io.BytesIO(raw)) as im:
            im.thumbnail((7168,3584))
            im.convert("RGB").save(src,quality=96)
        for yaw in (30,150,-90):
            dest=folder/(slug+" - "+str(yaw)+".jpg")
            subprocess.run(["ffmpeg","-v","error","-y","-i",str(src),"-vf",f"v360=input=equirect:output=flat:w=1920:h=1080:h_fov=80:v_fov=50:yaw={yaw}:pitch=1","-frames:v","1","-q:v","2",str(dest)],check=True)
        dest=folder/(slug+" - slow push.mp4")
        subprocess.run(["ffmpeg","-v","error","-y","-i",str(folder/(slug+" - 150.jpg")),"-vf",
                        "scale=3000:-2,zoompan=z='1+0.07*on/149':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=150:s=1280x720:fps=30",
                        "-frames:v","150","-an","-c:v","libx264","-threads","2","-preset","veryfast","-crf","18","-pix_fmt","yuv420p","-movflags","+faststart",str(dest)],check=True)
    return {"collection":"Poly Haven/Locations/"+slug,"source":source,"license":CC0,"files":4,"derivative":"Three rectilinear views and one 5-second animated photographic push"}

def main():
    ROOT.mkdir(parents=True,exist_ok=True)
    tasks=[(name,pack,(name,)) for name in PACKS]+[(name,poly,(name,sky)) for sky,names in [(False,TEXTURES),(True,SKIES)] for name in names]
    rows=[]
    with futures.ThreadPoolExecutor(max_workers=4) as pool:
        pending={pool.submit(fn,*args):name for name,fn,args in tasks}
        for task in futures.as_completed(pending):
            try:
                result=task.result()
                rows.append(result)
                print(result["collection"],result["files"],flush=True)
            except Exception as ex:
                print("Skipped",pending[task],str(ex)[:150],flush=True)
    rows.sort(key=lambda row:row["collection"])
    (ROOT/"sources.json").write_text(json.dumps(rows,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print("Media entries",sum(row["files"] for row in rows),flush=True)
if __name__=="__main__":
    main()
