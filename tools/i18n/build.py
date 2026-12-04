"""번역 결과(tools/i18n/out/<code>.json)를 검사하고 js/lang/<code>.js 로 만든다.
실행: python3 -I tools/i18n/build.py (윈도우는 py -I tools/i18n/build.py)
"""
import collections
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = json.loads((ROOT / 'tools' / 'i18n' / 'source.json').read_text(encoding='utf-8'))
OUT = ROOT / 'tools' / 'i18n' / 'out'
LANG_DIR = ROOT / 'js' / 'lang'
CODES = ['en', 'es', 'ru', 'mn', 'fr', 'de', 'ja', 'zh-CN', 'zh-TW', 'tl', 'ceb', 'it', 'th', 'ne', 'id', 'pt', 'ky', 'km', 'vi']

PLACE = re.compile(r'\{\w+\}')
TAG = re.compile(r'</?([a-zA-Z][a-zA-Z0-9]*)\b')
# GLOSSARY.md 가 한국어 그대로 두라고 한 말: 서비스 이름, 구글 시트의 메뉴 · 탭 · 창 이름(시트가 한국어라 화면에 한국어로 보인다).
# 긴 것부터 지워야 '좌석 예약 처음 설정' 이 '좌석 예약' 에 먼저 먹히지 않는다.
KEEP_KOREAN = sorted([
    '찜콩',
    '좌석 예약', '1. 처음 설정 시작', '2. 연결 QR 보기', '웹 앱 주소 다시 넣기', '관리자 키 새로 만들기', '좌석 예약 처음 설정',
    '설정', '좌석', '예약', '지난 예약', '기록',
    '유저용', '관리자용',
], key=len, reverse=True)


def problems_for(data):
    found = []
    dictionary = data.get('dict', {})
    for entry in SOURCE['keys']:
        key = entry['key']
        value = dictionary.get(key)
        if not isinstance(value, str) or not value.strip():
            found.append(f'빠짐: {key[:60]}')
            continue
        if collections.Counter(PLACE.findall(key)) != collections.Counter(PLACE.findall(value)):
            found.append(f'자리표시 다름: {key[:60]} → {value[:60]}')
        if collections.Counter(TAG.findall(key)) != collections.Counter(TAG.findall(value)):
            found.append(f'태그 다름: {key[:60]} → {value[:60]}')
    guide = data.get('guide', '')
    if TAG.findall(guide) != TAG.findall(SOURCE['guide']):
        found.append('사용법 태그 순서가 원문과 다름')
    if re.search('[가-힣]{6,}', re.sub(r'<!--.*?-->|\[[^\]]*\]|\([^)]*\)', '', guide, flags=re.S)):
        found.append('사용법에 번역 안 된 한국어 문장이 남은 듯함')
    return found


def korean_left(text):
    """허용한 병기(KEEP_KOREAN)와 주석을 빼고도 한글이 남은 조각을 돌려준다. 짧은 잔재('목차', '[확인]')까지 잡는다."""
    text = re.sub(r'<!--.*?-->', '', text, flags=re.S)
    for word in KEEP_KOREAN:
        text = text.replace(word, '')
    return [text[max(0, m.start() - 20):m.end() + 20].replace('\n', ' ').strip()
            for m in re.finditer('[가-힣][가-힣 ·]*', text)]


def warnings_for(data):
    """빌드는 막지 않지만 사람이 한 번 봐야 하는 것: 원문에 없는 죽은 열쇠, 번역에 남은 한국어."""
    notes = []
    keys = {entry['key'] for entry in SOURCE['keys']}
    dictionary = data.get('dict', {})
    dead = [key for key in dictionary if key not in keys]
    if dead:
        notes.append(f'죽은 열쇠 {len(dead)}개(source.json 에 없음, out 에서 지우세요): ' + ' / '.join(key[:30] for key in dead[:5]) + (' …' if len(dead) > 5 else ''))
    for key, value in dictionary.items():
        if key in keys and isinstance(value, str):
            for piece in korean_left(value):
                notes.append(f'한국어 남음: {key[:40]} → …{piece}…')
    for piece in korean_left(data.get('guide', '')):
        notes.append(f'사용법에 한국어 남음: …{piece}…')
    return notes


def main():
    LANG_DIR.mkdir(exist_ok=True)
    bad = 0
    for code in CODES:
        path = OUT / f'{code}.json'
        if not path.exists():
            print(f'{code}: 아직 없음')
            continue
        data = json.loads(path.read_text(encoding='utf-8'))
        found = problems_for(data)
        notes = warnings_for(data)
        if found:
            bad += 1
            print(f'{code}: 문제 {len(found)}개')
            for line in found[:15]:
                print('   ', line)
            for line in notes[:20]:
                print('    경고:', line)
            continue
        keys = {entry['key'] for entry in SOURCE['keys']}
        dictionary = {k: v for k, v in data['dict'].items() if k in keys}
        body = ('window.JJIM_DICT = ' + json.dumps(dictionary, ensure_ascii=False, indent=0) + ';\n'
                'window.JJIM_GUIDE = ' + json.dumps(data['guide'], ensure_ascii=False) + ';\n')
        # write_text 의 newline 인자는 파이썬 3.10 부터라, 맥 기본 파이썬(3.9)에서도 돌게 open 으로 쓴다.
        with open(LANG_DIR / f'{code}.js', 'w', encoding='utf-8', newline='\n') as out:
            out.write(body.replace('</script', '<\\/script'))
        print(f'{code}: 좋음 → js/lang/{code}.js' + (f' (경고 {len(notes)}개)' if notes else ''))
        for line in notes[:20]:
            print('    경고:', line)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
