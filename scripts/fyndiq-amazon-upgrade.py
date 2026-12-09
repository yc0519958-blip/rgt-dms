"""Replace reference photos with paired Amazon images without creating records."""
import concurrent.futures, importlib.util, io, json, pathlib, urllib.request
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = ROOT/'data/fyndiq-import'
PUBLIC = ROOT/'frontend/public'
spec = importlib.util.spec_from_file_location('importer', ROOT/'scripts/fyndiq-import.py')
api = importlib.util.module_from_spec(spec)
spec.loader.exec_module(api)
refs = json.loads((DATA/'amazon-reference-images.json').read_text(encoding='utf-8-sig'))
mapping = {str(r['sourceRow']):r['id'] for r in json.loads((DATA/'import-report.json').read_text(encoding='utf-8'))}
token = api.request('auth/login', {'username':'admin','password':'admin123'})['token']

def all_records():
    result=[]
    page=0
    while True:
        batch=api.request(f'candidate-data?platform=FYNDIQ&size=100&page={page}',token=token)
        result.extend(batch['items'])
        if len(result)>=batch['total']: return result
        page+=1

before=all_records()
backup=DATA/'candidates-before-amazon-upgrade.json'
if not backup.exists(): backup.write_text(json.dumps(before,ensure_ascii=False,indent=2),encoding='utf-8')
assert len(before)==631
current={r['id']:r for r in before}

def download(entry):
    row,record=entry
    path=PUBLIC/f'fyndiq-images/amazon-ref-{row}.jpg'
    if not path.exists():
        req=urllib.request.Request(record['image'],headers={'User-Agent':'Mozilla/5.0'})
        with urllib.request.urlopen(req,timeout=30) as response: content=response.read(15_000_000)
        with Image.open(io.BytesIO(content)) as im:
            assert min(im.size)>=100
            im.convert('RGB').save(path,'JPEG',quality=92)
    with Image.open(path) as im: record['width'],record['height']=im.size
    record['localImage']=f'/fyndiq-images/amazon-ref-{row}.jpg'
    return row,record

with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
    refs=dict(pool.map(download,refs.items()))
(DATA/'amazon-reference-cache.json').write_text(json.dumps(refs,ensure_ascii=False,indent=2),encoding='utf-8')
print('Downloaded',len(refs),'Amazon images',flush=True)
font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',14)
items=sorted(refs.items(),key=lambda p:int(p[0]))
for start in range(0,len(items),80):
    canvas=Image.new('RGB',(1440,1700),'#eeeeee'); draw=ImageDraw.Draw(canvas)
    for pos,(row,r) in enumerate(items[start:start+80]):
        with Image.open(PUBLIC/r['localImage'].lstrip('/')) as im: thumb=ImageOps.contain(im.convert('RGB'),(176,134))
        x=(pos%8)*180; y=(pos//8)*170
        canvas.paste(thumb,(x+(180-thumb.width)//2,y))
        label=row+' '+r['direction']
        draw.text((x+3,y+136),label[:11],font=font,fill='black')
        draw.text((x+3,y+152),label[11:22],font=font,fill='black')
    canvas.save(DATA/f'amazon-review-{start//80+1}.jpg')

fields=['platform','di','mainImageUrl','imageNote','imageSourceUrl','linkUrl','title','category','referenceAsin','site','productDirection']
report=[]
for row,r in items:
    old=current[mapping[row]]
    assert r['asin'] in r['url'] and 'amazon.' in r['url']
    payload={k:old.get(k) for k in fields}
    payload.update(mainImageUrl=r['localImage'],imageNote='亚马逊参考图，具体款式待确认',imageSourceUrl=r['url'],linkUrl=r['url'],referenceAsin=r['asin'],site=r['site'])
    saved=api.request(f"candidate-data/{old['id']}",payload,token,method='PUT')
    assert all(saved.get(k)==v for k,v in payload.items())
    report.append({'sourceRow':int(row),'id':old['id'],'asin':r['asin'],'site':r['site'],'detailVerified':r['detailVerified']})
    (DATA/'amazon-upgrade-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
after=all_records()
assert {r['id'] for r in before}=={r['id'] for r in after}
for r in after:
    original=current[r['id']]
    assert all(r[k]==original[k] for k in ['title','category','productDirection'])
    assert 'amazon.' in r['linkUrl'] and r['referenceAsin'] in r['linkUrl']
    with urllib.request.urlopen('http://127.0.0.1:5173'+r['mainImageUrl'],timeout=15) as response: assert response.status==200
(DATA/'candidates-after-amazon-upgrade.json').write_text(json.dumps(after,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'total':len(after),'upgraded':len(report),'amazonLinks':sum('amazon.' in r['linkUrl'] for r in after),'imagesHttp200':len(after),'titlesPreserved':True,'idsPreserved':True},ensure_ascii=False),flush=True)
