"""Backfill missing candidate images from exact Amazon ASIN product pages."""
import concurrent.futures,io,json,pathlib,urllib.request,time
from html.parser import HTMLParser
from PIL import Image
ROOT=pathlib.Path(__file__).resolve().parents[1]
OUT=ROOT/'data/image-backfill'; PUBLIC=ROOT/'frontend/public'
FOLDER=PUBLIC/'candidate-images';FOLDER.mkdir(exist_ok=True)
HEADERS={'User-Agent':'Mozilla/5.0','Accept-Language':'en-US,en;q=0.9'}
def api(path,body=None,token=None,method=None):
 h={'Content-Type':'application/json'}
 if token:h['Authorization']='Bearer '+token
 req=urllib.request.Request('http://127.0.0.1:8080/api/'+path,data=json.dumps(body).encode() if body is not None else None,headers=h,method=method)
 with urllib.request.urlopen(req,timeout=40) as f:r=json.load(f)
 assert r['success'],r
 return r['data']
class Product(HTMLParser):
 def __init__(self):super().__init__();self.asin=None;self.image=None
 def handle_starttag(self,t,a):
  d=dict(a)
  if d.get('id')=='ASIN':self.asin=d.get('value')
  if t=='img' and d.get('id') in ('landingImage','imgBlkFront'):self.image=d

def collect(row):
 key=row['referenceAsin'];url=row['linkUrl'];result={'id':row['id'],'asin':key,'title':row['title'],'source':url}
 try:
  req=urllib.request.Request(url,headers=HEADERS)
  with urllib.request.urlopen(req,timeout=35) as f:body=f.read(6_000_000).decode('utf-8');final=f.url
  p=Product();p.feed(body)
  if p.asin!=key:raise ValueError('Page ASIN mismatch or unavailable: '+str(p.asin))
  if not p.image:raise ValueError('Product main image unavailable')
  d=p.image;image=d.get('data-old-hires')
  if not image:
   choices=json.loads(d.get('data-a-dynamic-image') or '{}')
   image=max(choices,key=lambda u:choices[u][0]*choices[u][1]) if choices else d.get('src')
  if not image or not image.startswith('https://'):raise ValueError('No valid product image URL')
  with urllib.request.urlopen(urllib.request.Request(image,headers=HEADERS),timeout=35) as f:content=f.read(20_000_000)
  with Image.open(io.BytesIO(content)) as im:
   im.load();width,height=im.size
   if min(width,height)<150:raise ValueError('Image too small')
   im.convert('RGB').save(FOLDER/(key+'.jpg'),'JPEG',quality=94)
  result.update(localImage='/candidate-images/'+key+'.jpg',image=image,width=width,height=height,pageTitle=d.get('alt'),source=final)
 except Exception as e:result['error']=str(e)
 return result

def main():
 token=api('auth/login',{'username':'admin','password':'admin123'})['token']
 rows=[];page=0
 while True:
  batch=api(f'candidate-data?size=100&page={page}',token=token);rows+=batch['items']
  if len(rows)>=batch['total']:break
  page+=1
 backup=OUT/'before-live.json'
 if not backup.exists():backup.write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf-8')
 pending=[r for r in rows if not r.get('mainImageUrl')]
 results=[]
 with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
  for result in pool.map(collect,pending):
   results.append(result)
   (OUT/'collection.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
   print(json.dumps({'checked':len(results),'ready':sum('localImage'in r for r in results),'id':result['id'],'error':result.get('error')},ensure_ascii=False),flush=True)
 fields=['platform','di','title','category','referenceAsin','site','productDirection','linkUrl','mainImageUrl','imageNote','imageSourceUrl']
 for result in results:
  if 'localImage' not in result:continue
  current=api('candidate-data/'+str(result['id']),token=token)
  if current.get('mainImageUrl'):continue
  assert current['referenceAsin']==result['asin']
  payload={k:current.get(k) for k in fields}
  payload.update(mainImageUrl=result['localImage'],imageSourceUrl=result['source'],imageNote=(current.get('imageNote') or '商品实图').replace('待补商品图','Amazon对应ASIN商品实图')[:200])
  saved=api('candidate-data/'+str(result['id']),payload,token,'PUT')
  assert all(saved.get(k)==v for k,v in payload.items())
  for k in ['selectionGrade','selectionNote','selectionBatchId','selectionCheckedAt']:assert saved.get(k)==current.get(k)
  result['applied']=True
 (OUT/'report.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
 print(json.dumps({'total':len(rows),'missingBefore':len(pending),'updated':sum(r.get('applied',False) for r in results),'failed':sum('error'in r for r in results)}),flush=True)
if __name__=='__main__':main()
