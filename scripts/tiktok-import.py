"""Import only prior TikTok leads with confirmed original product images."""
import concurrent.futures,importlib.util,io,json,pathlib,urllib.request
from PIL import Image,ImageOps,ImageDraw,ImageFont
ROOT=pathlib.Path(__file__).resolve().parents[1]
DATA=ROOT/'data/tiktok-import';PUBLIC=ROOT/'frontend/public'
spec=importlib.util.spec_from_file_location('api',ROOT/'scripts/fyndiq-import.py')
api=importlib.util.module_from_spec(spec);spec.loader.exec_module(api)
rows=json.loads((DATA/'source-records.json').read_text(encoding='utf-8'))
pages=json.loads((DATA/'product-pages.json').read_text(encoding='utf-8'))
folder=PUBLIC/'tiktok-images';folder.mkdir(exist_ok=True)
def cache(r):
    p=pages.get(r['tiktok_id'],{})
    if r.get('hard_exclusion') or not p.get('image'):return None
    path=folder/(r['tiktok_id']+'.jpg')
    try:
        if not path.exists():
            req=urllib.request.Request(p['image'],headers={'User-Agent':'Mozilla/5.0'})
            with urllib.request.urlopen(req,timeout=30) as response:b=response.read(15_000_000)
            with Image.open(io.BytesIO(b)) as im:
                assert min(im.size)>=100
                im.convert('RGB').save(path,'JPEG',quality=92)
        p['localImage']='/tiktok-images/'+path.name
        with Image.open(path) as im:p['width'],p['height']=im.size
        return r,p
    except Exception as e:p['cacheError']=str(e);return None
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool: ready=[x for x in pool.map(cache,rows) if x]
(DATA/'product-pages.json').write_text(json.dumps(pages,ensure_ascii=False,indent=2),encoding='utf-8')
print('Cached TikTok images:',len(ready),flush=True)
font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',13)
canvas=Image.new('RGB',(1440,((len(ready)+7)//8)*185),'#eeeeee');draw=ImageDraw.Draw(canvas)
for i,(r,p) in enumerate(ready):
    with Image.open(PUBLIC/p['localImage'].lstrip('/')) as im:thumb=ImageOps.contain(im.convert('RGB'),(176,130))
    x=i%8*180;y=i//8*185;canvas.paste(thumb,(x+(180-thumb.width)//2,y))
    for line in range(3):draw.text((x+3,y+132+line*16),r['name'][line*23:(line+1)*23],font=font,fill='black')
canvas.save(DATA/'image-review.jpg')
token=api.request('auth/login',{'username':'admin','password':'admin123'})['token']
existing=[];page=0
while True:
    batch=api.request(f'candidate-data?platform=TK&size=100&page={page}',token=token);existing+=batch['items']
    if len(existing)>=batch['total']:break
    page+=1
known={r['linkUrl']:r for r in existing};report=[]
for r,p in ready:
    payload={'platform':'TK','title':r['name'],'category':r['category'],'productDirection':r['name'][:200],
             'site':r['market'],'referenceAsin':None,'linkUrl':p['url'],'mainImageUrl':p['localImage'],
             'imageSourceUrl':p['url'],'imageNote':'TikTok原商品图；选品待核'+('（销量来源冲突）' if r.get('supplementary') else '')}
    old=known.get(p['url']);saved=old
    if old is None:saved=api.request('candidate-data',payload,token)
    elif any(old.get(k)!=v for k,v in payload.items()):saved=api.request(f"candidate-data/{old['id']}",payload,token,method='PUT')
    check=api.request(f"candidate-data/{saved['id']}",token=token)
    assert all(check.get(k)==v for k,v in payload.items())
    with urllib.request.urlopen('http://127.0.0.1:5173'+p['localImage'],timeout=15) as response:assert response.status==200
    report.append({'productId':r['tiktok_id'],'id':saved['id'],'title':r['name'],'site':r['market'],'status':'imported','originalStatus':r['status']})
    known[p['url']]=saved
    (DATA/'import-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
deferred=[{'productId':r['tiktok_id'],'title':r['name'],'site':r['market'],'reason':pages.get(r['tiktok_id'],{}).get('cacheError') or pages.get(r['tiktok_id'],{}).get('error') or '未取得原商品图片'} for r in rows if not r['hard_exclusion'] and r['tiktok_id'] not in {x['productId'] for x in report}]
(DATA/'deferred.json').write_text(json.dumps(deferred,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'TK':api.request('candidate-data?platform=TK&size=1',token=token)['total'],'AMAZON':api.request('candidate-data?platform=AMAZON&size=1',token=token)['total'],'importedWithImages':len(report),'deferred':len(deferred),'excluded':sum(bool(r['hard_exclusion']) for r in rows)},ensure_ascii=False),flush=True)
