import json,pathlib
from PIL import Image,ImageDraw,ImageFont,ImageOps
ROOT=pathlib.Path(__file__).resolve().parents[1]
folder=ROOT/'data/fyndiq-import'
records=json.loads((folder/'reference-cache.json').read_text(encoding='utf-8'))
font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',14)
items=sorted(records.items(),key=lambda kv:int(kv[0]))
for start in range(0,len(items),80):
    page=Image.new('RGB',(1440,1700),'#eeeeee')
    draw=ImageDraw.Draw(page)
    for pos,(key,record) in enumerate(items[start:start+80]):
        if not record.get('localImage'):continue
        picture=Image.open(ROOT/'frontend/public'/record['localImage'].lstrip('/')).convert('RGB')
        thumb=ImageOps.contain(picture,(176,134))
        x=(pos%8)*180;y=(pos//8)*170
        page.paste(thumb,(x+(180-thumb.width)//2,y))
        label=key+' '+record['direction']
        draw.text((x+3,y+136),label[:11],font=font,fill='black')
        if len(label)>11:draw.text((x+3,y+152),label[11:22],font=font,fill='black')
    page.save(folder/f'reference-review-{start//80+1}.jpg')
print('Created reference review contact sheets')
