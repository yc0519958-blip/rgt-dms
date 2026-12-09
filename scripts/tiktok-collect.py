"""Read prior research and collect matching TikTok product-page metadata."""
import concurrent.futures, html, json, pathlib, re, time, urllib.request
from html.parser import HTMLParser
import openpyxl

ROOT=pathlib.Path(__file__).resolve().parents[1]
DATA=ROOT/'data/tiktok-import'
SOURCE=pathlib.Path('C:/Users/au252/Documents/Codex/2026-11-30/ee0bd54cb72530f839daccab2fe8996f')
DATA.mkdir(exist_ok=True)
wb=openpyxl.load_workbook(SOURCE/'outputs/TikTok_Social_Trend_Products.xlsx',read_only=True,data_only=True)
sheet=list(wb['TikTok商品趋势'].values)
headers=sheet[3]
rows=[dict(zip(headers,row)) for row in sheet[4:] if row and row[0]]
original=json.loads((SOURCE/'work/normalized.json').read_text(encoding='utf-8-sig'))
assert len(rows)==len(original)==300
for r,o in zip(rows,original):
    assert r['TikTok商品ID（TT-前缀）']=='TT-'+o['tiktok_id']
    o['workbookRow']=r
original.append({'market':'US','name':'UFIST 2-Pack Ergonomic Neck Support Pillows','category':'Textiles & Soft Furnishings','tiktok_id':'1732769268941165521','product_url':'https://shop.tiktok.com/us/pdp/1732769268941165521','status':'待核，不计入200','hard_exclusion':'','missing':'销量来源冲突、包装、材料、授权及Amazon同款待核','supplementary':True})
(DATA/'source-records.json').write_text(json.dumps(original,ensure_ascii=False,indent=2,default=str),encoding='utf-8')

class Meta(HTMLParser):
    def __init__(self): super().__init__(); self.tags={}
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='meta': self.tags[a.get('property') or a.get('name')]=a.get('content')

cachepath=DATA/'product-pages.json'
cached=json.loads(cachepath.read_text(encoding='utf-8')) if cachepath.exists() else {}
def collect(r):
    key=r['tiktok_id']
    if cached.get(key,{}).get('image'): return key,cached[key]
    url=f"https://shop.tiktok.com/{r['market'].lower()}/pdp/{key}"
    try:
        req=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'})
        with urllib.request.urlopen(req,timeout=25) as response:
            body=response.read(5_000_000).decode('utf-8'); final=response.url
        parser=Meta(); parser.feed(body)
        image=parser.tags.get('og:image');title=parser.tags.get('og:title')
        if not image or not title: raise ValueError('商品页未提供标题或主图')
        if key not in final: raise ValueError('跳转后商品ID不匹配')
        return key,{'url':final,'title':title,'image':image,'market':r['market'],'productId':key,'collectedAt':time.strftime('%Y-%m-%dT%H:%M:%S')}
    except Exception as e: return key,{'error':str(e),'url':url,'market':r['market']}

pending=original
with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
    for i,(key,r) in enumerate(pool.map(collect,pending),1):
        cached[key]=r
        cachepath.write_text(json.dumps(cached,ensure_ascii=False,indent=2),encoding='utf-8')
        if i%20==0: print(json.dumps({'checked':i,'images':sum(bool(x.get('image')) for x in cached.values())}),flush=True)
print(json.dumps({'total':len(pending),'images':sum(bool(x.get('image')) for x in cached.values()),'failed':[(r['market'],r['name'],cached[r['tiktok_id']].get('error')) for r in pending if not cached[r['tiktok_id']].get('image')]},ensure_ascii=False),flush=True)
