"""Import only source records with verified product-page images; keep original titles."""
import argparse
import json
import pathlib
import re
import urllib.request
import openpyxl

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / 'data' / 'fyndiq-import'
SOURCE = pathlib.Path.home() / 'Desktop' / 'Fyndiq选品总表_631条.xlsx'

def source_rows():
    sheet = openpyxl.load_workbook(SOURCE, read_only=True, data_only=False).active
    rows = []
    for values in list(sheet.values)[4:]:
        if not values[1]:
            continue
        record = dict(zip(['selection','sourceRow','batch','category','productDirection','imageNote','monthlyPurchases','priceEUR','site','referenceAsin','rank','evidenceType','amazonLink','evidenceLink','sourcingLink','originalTitle','reviewNote'],values))
        for key in ('amazonLink','evidenceLink','sourcingLink'):
            match = re.match(r'=HYPERLINK\("([^"]+)"',record[key] or '')
            if match:
                record[key] = match.group(1)
        rows.append(record)
    assert len(rows) == 631
    return rows

def request(path, body=None, token=None, method=None):
    headers = {'Content-Type':'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request('http://127.0.0.1:8080/api/' + path,
        data=json.dumps(body,ensure_ascii=False).encode('utf-8') if body is not None else None,
        headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=60) as response:
        result = json.load(response)
    if not result.get('success'):
        raise RuntimeError(result)
    return result['data']

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--import-ready',action='store_true')
    args=parser.parse_args()
    OUT.mkdir(exist_ok=True)
    rows=source_rows()
    (OUT/'source-records.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf-8')
    images=json.loads((OUT/'verified-images.json').read_text(encoding='utf-8')) if (OUT/'verified-images.json').exists() else {}
    references=json.loads((OUT/'reference-cache.json').read_text(encoding='utf-8')) if (OUT/'reference-cache.json').exists() else {}
    report=[]
    ready=[]
    for row in rows:
        proof=images.get(row['referenceAsin'])
        reason=None
        is_reference = row['batch'] != '德国站311款' or not proof or not proof.get('localImage')
        if is_reference:
            proof=references.get(str(row['sourceRow']))
        if not proof or not proof.get('localImage'):
            reason='尚未获得可用的真实商品图或对应产品方向参考图'
        if reason:
            report.append({'sourceRow':row['sourceRow'],'status':'deferred','reason':reason})
            continue
        if not is_reference:
            assert row['referenceAsin'] in proof['url']
        image_source = proof['selected']['url'] if is_reference else proof['url']
        payload={'platform':'FYNDIQ','title':row['originalTitle'],'category':row['category'],
                 'productDirection':row['productDirection'],'referenceAsin':row['referenceAsin'],
                 'site':row['site'],'linkUrl':row['amazonLink'] or row['sourcingLink'],'mainImageUrl':proof['localImage'],
                 'imageNote':'参考图，具体款式待确认' if is_reference else '商品实图',
                 'imageSourceUrl':image_source[:2000]}
        assert payload['title'] and len(payload['title']) <= 500
        ready.append((row,payload))
    if args.import_ready:
        token=request('auth/login',{'username':'admin','password':'admin123'})['token']
        existing=[]
        page=0
        while True:
            result=request(f'candidate-data?size=100&page={page}',token=token)
            existing.extend(result['items'])
            if len(existing)>=result['total']:
                break
            page+=1
        (OUT/'candidates-before-import.json').write_text(json.dumps(existing,ensure_ascii=False,indent=2),encoding='utf-8')
        known={(r['platform'],r['referenceAsin'],r['title'],r['productDirection']):r for r in existing}
        for row,payload in ready:
            key=(payload['platform'],payload['referenceAsin'],payload['title'],payload['productDirection'])
            result=known.get(key)
            status='already_exists'
            if not result:
                result=request('candidate-data',payload,token)
                known[key]=result
                status='imported'
            elif any(result.get(k)!=v for k,v in payload.items()):
                result=request(f"candidate-data/{result['id']}",payload,token,method='PUT')
                status='updated'
            saved=request(f"candidate-data/{result['id']}",token=token)
            assert all(saved.get(k)==v for k,v in payload.items()), (row['sourceRow'],'readback mismatch')
            report.append({'sourceRow':row['sourceRow'],'status':status,'id':saved['id'],'referenceAsin':saved['referenceAsin']})
            (OUT/'import-report.json').write_text(json.dumps(sorted(report,key=lambda r:r['sourceRow']),ensure_ascii=False,indent=2),encoding='utf-8')
    (OUT/'import-report.json').write_text(json.dumps(sorted(report,key=lambda r:r['sourceRow']),ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'source':len(rows),'ready':len(ready),'deferred':sum(r['status']=='deferred' for r in report),'imported':sum(r['status']=='imported' for r in report),'alreadyExists':sum(r['status']=='already_exists' for r in report)},ensure_ascii=False))
    if not args.import_ready:
        print('DE_ASINS='+' '.join(dict.fromkeys(r['referenceAsin'] for r in rows if r['batch']=='德国站311款')))

if __name__=='__main__':
    main()
