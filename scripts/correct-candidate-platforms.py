"""Apply the user's source-platform correction to previously imported records."""
import importlib.util,json,pathlib
ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('api',ROOT/'scripts/fyndiq-import.py')
api=importlib.util.module_from_spec(spec);spec.loader.exec_module(api)
token=api.request('auth/login',{'username':'admin','password':'admin123'})['token']
mapping=json.loads((ROOT/'data/fyndiq-import/import-report.json').read_text(encoding='utf-8'))
fields=['platform','di','mainImageUrl','imageNote','imageSourceUrl','linkUrl','title','category','referenceAsin','site','productDirection']
before=[];count=0
for r in mapping:
    item=api.request(f"candidate-data/{r['id']}",token=token)
    before.append(item)
    if item['platform']=='AMAZON':continue
    assert item['platform']=='FYNDIQ'
    payload={k:item.get(k) for k in fields};payload['platform']='AMAZON'
    saved=api.request(f"candidate-data/{item['id']}",payload,token,method='PUT')
    assert all(saved.get(k)==v for k,v in payload.items())
    count+=1
out=ROOT/'data/fyndiq-import/before-platform-correction.json'
if not out.exists():out.write_text(json.dumps(before,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'changed':count,'sourceRecords':len(mapping),'AMAZON':api.request('candidate-data?platform=AMAZON&size=1',token=token)['total'],'FYNDIQ':api.request('candidate-data?platform=FYNDIQ&size=1',token=token)['total']}))
