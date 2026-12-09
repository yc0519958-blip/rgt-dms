"""Cache only real product images extracted from source product pages."""
import concurrent.futures
import io
import json
import pathlib
import urllib.request
from PIL import Image

ROOT=pathlib.Path(__file__).resolve().parents[1]
manifest=ROOT/'data/fyndiq-import/verified-images.json'
images=json.loads(manifest.read_text(encoding='utf-8'))
folder=ROOT/'frontend/public/fyndiq-images'
folder.mkdir(exist_ok=True)

def cache(entry):
    asin,proof=entry
    path=folder/(asin+'.jpg')
    try:
        if path.exists():
            content=path.read_bytes()
        else:
            req=urllib.request.Request(proof['image'],headers={'User-Agent':'Mozilla/5.0'})
            with urllib.request.urlopen(req,timeout=25) as response:
                content=response.read()
        with Image.open(io.BytesIO(content)) as image:
            width,height=image.size
            image.verify()
        if min(width,height)<100:
            raise ValueError('Image too small')
        path.write_bytes(content)
        return asin,{'localImage':'/fyndiq-images/'+asin+'.jpg','width':width,'height':height,'bytes':len(content)}
    except Exception as error:
        return asin,{'cacheError':str(error)}

with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
    for asin,result in executor.map(cache,images.items()):
        images[asin].update(result)
manifest.write_text(json.dumps(images,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'cached':sum(bool(p.get('localImage')) for p in images.values()),'failures':{k:p.get('cacheError') for k,p in images.items() if not p.get('localImage')}},ensure_ascii=False))
