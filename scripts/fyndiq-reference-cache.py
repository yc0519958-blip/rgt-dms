"""Download real reference product photos and retain auditable source URLs."""
import concurrent.futures, io, json, pathlib, urllib.request
from PIL import Image

ROOT=pathlib.Path(__file__).resolve().parents[1]
DATA=ROOT/'data/fyndiq-import'
PUBLIC=ROOT/'frontend/public'
refs=json.loads((DATA/'reference-images.json').read_text(encoding='utf-8-sig'))
for name in ['web-reference-final.json','reference-repairs.json']:
    if (DATA/name).exists():
        for key,value in json.loads((DATA/name).read_text(encoding='utf-8-sig')).items():
            if value.get('candidates'):
                refs[key]=value
folder=PUBLIC/'fyndiq-images'
previous=json.loads((DATA/'reference-cache.json').read_text(encoding='utf-8')) if (DATA/'reference-cache.json').exists() else {}

def download(entry):
    row,record=entry
    path=folder/f'ref-{row}.jpg'
    candidates=record['candidates']
    old=previous.get(row)
    if old and path.exists() and old.get('selected') in candidates:
        return row,old
    errors=[]
    for candidate in candidates:
        for url in dict.fromkeys([candidate.get('image'),candidate.get('thumbnail')]):
            if not url:
                continue
            try:
                req=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'})
                with urllib.request.urlopen(req,timeout=15) as response:
                    content=response.read(12_000_000)
                with Image.open(io.BytesIO(content)) as image:
                    width,height=image.size
                    if min(width,height)<100:
                        raise ValueError('Image too small')
                    image.convert('RGB').save(path,'JPEG',quality=90)
                return row,dict(record,selected=candidate,localImage=f'/fyndiq-images/ref-{row}.jpg',width=width,height=height)
            except Exception as error:
                errors.append(str(error))
    return row,dict(record,downloadErrors=errors)

cached={}
with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
    for row,record in executor.map(download,refs.items()):
        cached[row]=record
(DATA/'reference-cache.json').write_text(json.dumps(cached,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'cached':sum(bool(r.get('localImage')) for r in cached.values()),'failed':[(k,r['direction']) for k,r in cached.items() if not r.get('localImage')]},ensure_ascii=False))
