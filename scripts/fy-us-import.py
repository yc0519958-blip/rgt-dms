"""Import FY US selection sheet (100 items) into candidate-data."""
import argparse
import importlib.util
import json
import pathlib
import re

import openpyxl

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / 'data' / 'fy-us-import'
SOURCE = pathlib.Path.home() / 'Desktop' / 'FY美国站选品100款.xlsx'
SHEET = '100款清单'

spec = importlib.util.spec_from_file_location('fyndiq_import', ROOT / 'scripts' / 'fyndiq-import.py')
api = importlib.util.module_from_spec(spec)
spec.loader.exec_module(api)


def _cell_link(cell):
    if cell.hyperlink and getattr(cell.hyperlink, 'target', None):
        return str(cell.hyperlink.target).strip()
    value = cell.value
    if isinstance(value, str):
        match = re.match(r'=HYPERLINK\("([^"]+)"', value)
        if match:
            return match.group(1).strip()
    return None


def source_rows():
    wb = openpyxl.load_workbook(SOURCE, data_only=False)
    sheet = wb[SHEET]
    rows = []
    for excel_row in range(9, sheet.max_row + 1):
        serial = sheet.cell(excel_row, 2).value
        try:
            source_row = int(serial)
        except (TypeError, ValueError):
            continue
        title = str(sheet.cell(excel_row, 4).value or '').strip()
        match_text = str(sheet.cell(excel_row, 5).value or '').strip()
        spec_text = str(sheet.cell(excel_row, 6).value or '').strip()
        asin = str(sheet.cell(excel_row, 7).value or '').strip()
        priority = str(sheet.cell(excel_row, 3).value or '').strip()
        link = _cell_link(sheet.cell(excel_row, 8)) or (f'https://www.amazon.com/dp/{asin}' if asin else '')
        category = match_text.split('/', 1)[0].strip() if match_text else ''
        product_direction = match_text
        note_parts = [p for p in (priority, '待补商品图', spec_text) if p]
        image_note = '；'.join(note_parts)[:200]
        record = {
            'sourceRow': source_row,
            'priority': priority,
            'title': title,
            'category': category[:200],
            'productDirection': product_direction[:200],
            'matchText': match_text,
            'spec': spec_text,
            'referenceAsin': asin,
            'linkUrl': link[:1000],
            'site': '美国站',
            'imageNote': image_note,
        }
        assert record['title'] and len(record['title']) <= 500
        assert record['referenceAsin']
        rows.append(record)
    assert len(rows) == 100, len(rows)
    asins = [r['referenceAsin'] for r in rows]
    assert len(set(asins)) == 100, 'duplicate ASINs'
    return rows


def to_payload(row):
    return {
        'platform': 'FYNDIQ',
        'title': row['title'],
        'category': row['category'] or None,
        'productDirection': row['productDirection'] or None,
        'referenceAsin': row['referenceAsin'],
        'site': row['site'],
        'linkUrl': row['linkUrl'] or None,
        'mainImageUrl': None,
        'imageNote': row['imageNote'] or None,
        'imageSourceUrl': None,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--import-ready', action='store_true')
    args = parser.parse_args()
    do_import = args.import_ready or not args.dry_run

    OUT.mkdir(parents=True, exist_ok=True)
    rows = source_rows()
    (OUT / 'source-records.json').write_text(
        json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8'
    )
    ready = [(row, to_payload(row)) for row in rows]
    (OUT / 'payloads.json').write_text(
        json.dumps([p for _, p in ready], ensure_ascii=False, indent=2), encoding='utf-8'
    )

    report = []
    summary = {
        'source': len(rows),
        'ready': len(ready),
        'imported': 0,
        'updated': 0,
        'alreadyExists': 0,
    }

    if do_import and not args.dry_run:
        token = api.request('auth/login', {'username': 'admin', 'password': 'admin123'})['token']
        existing = []
        page = 0
        while True:
            result = api.request(f'candidate-data?platform=FYNDIQ&size=100&page={page}', token=token)
            existing.extend(result['items'])
            if len(existing) >= result['total']:
                break
            page += 1
        (OUT / 'candidates-before-import.json').write_text(
            json.dumps(existing, ensure_ascii=False, indent=2), encoding='utf-8'
        )
        known = {}
        for item in existing:
            asin = item.get('referenceAsin')
            if item.get('platform') == 'FYNDIQ' and asin:
                known[asin] = item

        for row, payload in ready:
            current = known.get(payload['referenceAsin'])
            status = 'already_exists'
            if current is None:
                current = api.request('candidate-data', payload, token)
                known[payload['referenceAsin']] = current
                status = 'imported'
                summary['imported'] += 1
            elif any(current.get(k) != v for k, v in payload.items()):
                current = api.request(f"candidate-data/{current['id']}", payload, token, method='PUT')
                known[payload['referenceAsin']] = current
                status = 'updated'
                summary['updated'] += 1
            else:
                summary['alreadyExists'] += 1
            saved = api.request(f"candidate-data/{current['id']}", token=token)
            for key, value in payload.items():
                assert saved.get(key) == value, (row['sourceRow'], key, saved.get(key), value)
            report.append({
                'sourceRow': row['sourceRow'],
                'status': status,
                'id': saved['id'],
                'referenceAsin': saved['referenceAsin'],
                'title': saved['title'],
            })
            (OUT / 'import-report.json').write_text(
                json.dumps(sorted(report, key=lambda r: r['sourceRow']), ensure_ascii=False, indent=2),
                encoding='utf-8',
            )
    else:
        for row, payload in ready:
            report.append({
                'sourceRow': row['sourceRow'],
                'status': 'dry_run',
                'referenceAsin': payload['referenceAsin'],
                'title': payload['title'],
                'payload': payload,
            })
        (OUT / 'import-report.json').write_text(
            json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8'
        )

    print(json.dumps(summary if do_import and not args.dry_run else {
        'source': len(rows),
        'ready': len(ready),
        'mode': 'dry_run',
    }, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
