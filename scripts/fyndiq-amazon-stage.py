import pathlib,json,html
ROOT=pathlib.Path(__file__).resolve().parents[1]
DATA=ROOT/'data/fyndiq-import'
rows={r['sourceRow']:r for r in json.loads((DATA/'source-records.json').read_text(encoding='utf-8'))}
queue=[{'row':int(line.split('|')[0]),'query':line.split('|')[1],'direction':rows[int(line.split('|')[0])]['productDirection']} for line in (DATA/'amazon-search-terms.txt').read_text(encoding='utf-8').splitlines() if line]
assert len(queue)==321
page='''<!doctype html><meta charset="utf-8"><title>Amazon 图片核对</title><label for="queue">检索清单</label><textarea id="queue">QUEUE</textarea><label for="records">图片记录</label><textarea id="records"></textarea><button id="save">下载图片记录</button><script>document.getElementById('save').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([document.getElementById('records').value],{type:'application/json'}));a.download='fyndiq-amazon-images.json';a.click()}</script>'''
(ROOT/'frontend/public/fyndiq-amazon-staging.html').write_text(page.replace('QUEUE',html.escape(json.dumps(queue,ensure_ascii=False))),encoding='utf-8')
print('Prepared',len(queue),'Amazon searches')
