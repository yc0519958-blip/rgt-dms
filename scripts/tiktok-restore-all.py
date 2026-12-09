"""Restore all historical TK research rows, retaining unavailable-image flags."""
import concurrent.futures,importlib.util,io,json,pathlib,re,urllib.request
from PIL import Image

ROOT=pathlib.Path(__file__).resolve().parents[1]
DATA=ROOT/'data/tiktok-import';PUBLIC=ROOT/'frontend/public'
spec=importlib.util.spec_from_file_location('api',ROOT/'scripts/fyndiq-import.py')
api=importlib.util.module_from_spec(spec);spec.loader.exec_module(api)
rows=json.loads((DATA/'source-records.json').read_text(encoding='utf-8'))
pages=json.loads((DATA/'product-pages.json').read_text(encoding='utf-8'))
folder=PUBLIC/'tiktok-images';folder.mkdir(exist_ok=True)
token=api.request('auth/login',{'username':'admin','password':'admin123'})['token']
def get_all(platform):
    result=[];page=0
    while True:
        batch=api.request(f'candidate-data?platform={platform}&size=100&page={page}',token=token)
        result+=batch['items']
        if len(result)>=batch['total']:return result
        page+=1
before_tk=get_all('TK');amazon=get_all('AMAZON')
(DATA/'before-full-restore.json').write_text(json.dumps(before_tk,ensure_ascii=False,indent=2),encoding='utf-8')
known={re.search(r'(\d{19})',r.get('linkUrl') or '').group(1):r for r in before_tk if re.search(r'(\d{19})',r.get('linkUrl') or '')}
assert len(rows)==301 and len({r['tiktok_id'] for r in rows})==301

def cache(r):
    key=r['tiktok_id'];p=pages.get(key,{})
    if not p.get('image'):return
    assert key in p['url'] and 'tiktok.com/' in p['url']
    path=folder/(key+'.jpg')
    try:
        if not path.exists():
            req=urllib.request.Request(p['image'],headers={'User-Agent':'Mozilla/5.0'})
            with urllib.request.urlopen(req,timeout=25) as response:body=response.read(15_000_000)
            with Image.open(io.BytesIO(body)) as im:
                assert min(im.size)>=100
                im.convert('RGB').save(path,'JPEG',quality=92)
        with Image.open(path) as im:p['width'],p['height']=im.size
        p['localImage']='/tiktok-images/'+path.name
    except Exception as e:p.pop('localImage',None);p['cacheError']=str(e)
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:list(pool.map(cache,rows))
(DATA/'product-pages.json').write_text(json.dumps(pages,ensure_ascii=False,indent=2),encoding='utf-8')
print('Confirmed TK images:',sum(bool(pages.get(r['tiktok_id'],{}).get('localImage')) for r in rows),flush=True)
report=[];rejected=[]
for index,r in enumerate(rows,1):
    key=r['tiktok_id'];p=pages.get(key,{})
    excluded=bool(r.get('hard_exclusion'))
    local=p.get('localImage')
    note='TikTok原商品图' if local else 'TikTok原图待补：原商品页暂不可用，未使用其他平台图片'
    note+='；历史已筛除' if excluded else '；历史选品待核'
    if r.get('supplementary'):note+='（销量来源冲突）'
    payload={'platform':'TK','title':r['name'],'category':r['category'],'productDirection':r['name'][:200],
             'site':r['market'],'referenceAsin':None,'linkUrl':p['url'] if local else r['product_url'],
             'mainImageUrl':local,'imageSourceUrl':p['url'] if local else None,'imageNote':note}
    old=known.get(key)
    if old is None:saved=api.request('candidate-data',payload,token)
    elif any(old.get(k)!=v for k,v in payload.items()):saved=api.request(f"candidate-data/{old['id']}",payload,token,method='PUT')
    else:saved=old
    assert all(saved.get(k)==v for k,v in payload.items())
    if old:assert saved['id']==old['id']
    if excluded:rejected.append({'id':saved['id'],'grade':'DISQUALIFIED','note':('历史TK选品筛除原因：'+r['hard_exclusion'])[:500]})
    report.append({'productId':key,'id':saved['id'],'title':r['name'],'site':r['market'],'hasOriginalImage':bool(local),'originalStatus':r['status'],'exclusionReason':r.get('hard_exclusion')})
    (DATA/'full-restore-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    if index%50==0:print('Restored',index,flush=True)
if rejected:
    result=api.request('candidate-data/selection/apply',{'items':rejected},token)
    assert result['updated']==len(rejected)
after=get_all('TK');by_id={r['id']:r for r in after}
assert len(after)==301
for r,entry in zip(rows,report):
    saved=by_id[entry['id']]
    assert saved['title']==r['name'] and saved['platform']=='TK'
    assert r['tiktok_id'] in saved['linkUrl'] and 'tiktok.com/' in saved['linkUrl']
    if r.get('hard_exclusion'):assert saved['selectionGrade']=='DISQUALIFIED'
    if saved.get('mainImageUrl'):
        assert saved['mainImageUrl'].startswith('/tiktok-images/')
        with urllib.request.urlopen('http://127.0.0.1:5173'+saved['mainImageUrl'],timeout=10) as response:assert response.status==200
assert get_all('AMAZON')==amazon,'Unrelated Amazon records changed during TK restore'
(DATA/'candidates-after-full-restore.json').write_text(json.dumps(after,ensure_ascii=False,indent=2),encoding='utf-8')
missing=[r for r in report if not r['hasOriginalImage']]
(DATA/'missing-original-images.json').write_text(json.dumps(missing,ensure_ascii=False,indent=2),encoding='utf-8')
summary={'TK':len(after),'originalImages':len(after)-len(missing),'missingOriginalImages':len(missing),'historicallyExcluded':len(rejected),'originalPending':len(after)-len(rejected),'AMAZON':len(amazon),'amazonUnchanged':True,'existingTkIdsPreserved':True}
(DATA/'full-restore-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False),flush=True)
