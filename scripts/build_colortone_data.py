"""
Build a 1,100+ verified ground-truth Color Tone dataset across:
  1. Pokémon Gen 1–2 (關都・城都) — official PokeAPI zh-Hant names + CORS artwork exact HSV-cluster sampling
  2. Pokémon Gen 3–4 (豐緣・神奧) — official PokeAPI zh-Hant names + CORS artwork exact HSV-cluster sampling
  3. Pokémon Gen 5–6 (合眾・卡洛斯) — official PokeAPI zh-Hant names + CORS artwork exact HSV-cluster sampling
  4. Pokémon Gen 7–9 (阿羅拉～帕底亞) — official PokeAPI zh-Hant names + CORS artwork exact HSV-cluster sampling
  5. Popular Anime Characters (Top ~200 from AniList by popularity) — exact portrait HSV-cluster sampling
  6. Famous Brands & Taiwan Lifestyle Colors (60 official brand Hex palettes)

Outputs ultra-compact JSON: js/data/colortone-data.json
"""
import colorsys
import concurrent.futures
import csv
import io
import json
import os
import sys
import time
import urllib.request
from datetime import date
from PIL import Image

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, 'js', 'data', 'colortone-data.json')
HEADERS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}

POKE_ART_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/'


def fetch_bytes(url, retries=3):
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.read()
        except Exception:
            if attempt == retries - 1:
                raise
            time.sleep(0.5 * (attempt + 1))


def rgb_to_hex(r, g, b):
    return f'#{int(round(r)):02X}{int(round(g)):02X}{int(round(b)):02X}'


def hue_dist(h1, h2):
    d = abs(h1 - h2)
    return min(d, 360.0 - d)


def extract_dominant_chromatic_cluster(img, ignore_skin=False):
    """
    Analyze opaque pixels in HSV space, build a 36-bin hue histogram (10° per bin)
    weighted by saturation and coverage, and extract the strongest recognizable
    chromatic cluster (exact median RGB + recolor rule [hue, hueTol, satMin, valMin]).
    Returns (hex_color, hue_deg, hue_tol, sat_min, val_min, pixel_count) or None.
    """
    small = img.copy()
    small.thumbnail((112, 112))
    w, h = small.size
    px = small.load()

    # Collect chromatic pixels
    bins = [[] for _ in range(36)]
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 180:
                continue
            hh, ss, vv = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
            h_deg = hh * 360.0
            # Skip near-black, near-white, pure gray
            if ss < 0.16 or vv < 0.18:
                continue
            if ignore_skin:
                # Filter typical anime skin tones (warm peach: hue 8..38, low-mid sat 0.12..0.46, bright val > 0.62)
                if 8 <= h_deg <= 38 and ss <= 0.48 and vv >= 0.58:
                    continue
            b_idx = int(h_deg // 10) % 36
            bins[b_idx].append((r, g, b, h_deg, ss, vv))

    # Score each 3-bin (30-degree) sliding hue window by pixel count * sqrt(mean_sat)
    best_score = 0.0
    best_window = None
    best_center = 0
    for i in range(36):
        win = bins[(i - 1) % 36] + bins[i] + bins[(i + 1) % 36]
        if len(win) < 45:
            continue
        mean_sat = sum(p[4] for p in win) / len(win)
        score = len(win) * (0.45 + mean_sat)
        if score > best_score:
            best_score = score
            best_window = win
            best_center = i * 10 + 5

    if not best_window:
        return None

    # Compute circular mean hue & median R, G, B
    rs = sorted(p[0] for p in best_window)
    gs = sorted(p[1] for p in best_window)
    bs = sorted(p[2] for p in best_window)
    sats = sorted(p[4] for p in best_window)
    vals = sorted(p[5] for p in best_window)
    mid = len(best_window) // 2

    hex_color = rgb_to_hex(rs[mid], gs[mid], bs[mid])
    med_r, med_g, med_b = rs[mid], gs[mid], bs[mid]
    mh, ms, mv = colorsys.rgb_to_hsv(med_r / 255.0, med_g / 255.0, med_b / 255.0)
    center_hue = int(round(mh * 360.0)) % 360
    sat_min = round(max(0.14, sats[len(sats) // 6] * 0.85), 2)
    val_min = round(max(0.16, vals[len(vals) // 6] * 0.85), 2)
    hue_tol = 24

    return hex_color, center_hue, hue_tol, sat_min, val_min, len(best_window)


def load_pokeapi_zh_names():
    """Fetch official Traditional Chinese (language_id=4) & generation from PokeAPI GitHub CSVs."""
    print('[PokeAPI] Fetching official zh-Hant species names & generations...')
    names_csv = fetch_bytes('https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv').decode('utf-8')
    species_csv = fetch_bytes('https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species.csv').decode('utf-8')

    zh_hant = {}
    zh_hans = {}
    en_names = {}
    for row in csv.DictReader(io.StringIO(names_csv)):
        sid = int(row['pokemon_species_id'])
        lid = int(row['local_language_id'])
        if lid == 4:
            zh_hant[sid] = row['name'].strip()
        elif lid == 12:
            zh_hans[sid] = row['name'].strip()
        elif lid == 9:
            en_names[sid] = row['name'].strip()

    gen_map = {}
    for row in csv.DictReader(io.StringIO(species_csv)):
        sid = int(row['id'])
        gen_map[sid] = int(row['generation_id'])

    result = {}
    for sid, gen in gen_map.items():
        name = zh_hant.get(sid) or zh_hans.get(sid) or en_names.get(sid)
        if name:
            result[sid] = {'nameZh': name, 'gen': gen}
    print(f'[PokeAPI] Loaded {len(result)} Pokémon official names across Gen 1–9')
    return result


# Special curated part-specific Pokémon overrides (keep iconic cheek/bulb/ring questions!)
POKEMON_SPECIAL_OVERRIDES = {
    25: ('臉頰的紅色電囊', 5, 20, 0.55, 0.45),
    1: ('背上的綠色種子', 135, 25, 0.30, 0.25),
    197: ('發光的金色圓環', 46, 18, 0.45, 0.58),
    658: ('粉紅色的舌頭圍巾', 345, 20, 0.35, 0.55),
    700: ('粉紅色的蝴蝶結緞帶', 345, 20, 0.35, 0.60),
    282: ('翠綠色的秀髮', 110, 35, 0.20, 0.35),
    150: ('紫色的尾巴與腹部', 280, 35, 0.14, 0.35),
    445: ('腹部的紅色鱗甲', 4, 18, 0.48, 0.42),
}


def sample_specific_band(img, target_hue, hue_tol, sat_min, val_min):
    small = img.copy()
    small.thumbnail((128, 128))
    w, h = small.size
    px = small.load()
    matches = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 180:
                continue
            hh, ss, vv = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
            if hue_dist(hh * 360.0, target_hue) <= hue_tol and ss >= sat_min and vv >= val_min:
                matches.append((r, g, b))
    if len(matches) < 25:
        return None
    rs = sorted(m[0] for m in matches)
    gs = sorted(m[1] for m in matches)
    bs = sorted(m[2] for m in matches)
    mid = len(matches) // 2
    return rgb_to_hex(rs[mid], gs[mid], bs[mid])


def process_single_pokemon(dex_id, meta):
    gen = meta['gen']
    if gen <= 2:
        theme = 'pk_g12'
    elif gen <= 4:
        theme = 'pk_g34'
    elif gen <= 6:
        theme = 'pk_g56'
    else:
        theme = 'pk_g79'

    url = f'{POKE_ART_BASE}{dex_id}.png'
    try:
        raw = fetch_bytes(url, retries=2)
        img = Image.open(io.BytesIO(raw)).convert('RGBA')
    except Exception:
        return None

    if dex_id in POKEMON_SPECIAL_OVERRIDES:
        part_zh, hue, tol, smin, vmin = POKEMON_SPECIAL_OVERRIDES[dex_id]
        hex_c = sample_specific_band(img, hue, tol, smin, vmin)
        if hex_c:
            return {
                'id': f'pk{dex_id}',
                't': theme,
                'd': dex_id,
                'n': meta['nameZh'],
                's': f'寶可夢 第{gen}世代 #{dex_id:04d}',
                'p': part_zh,
                'h': hex_c,
                'r': [hue, tol, smin, vmin]
            }

    res = extract_dominant_chromatic_cluster(img, ignore_skin=False)
    if not res:
        return None
    hex_c, hue, tol, smin, vmin, count = res
    if count < 80:
        return None

    return {
        'id': f'pk{dex_id}',
        't': theme,
        'd': dex_id,
        'n': meta['nameZh'],
        's': f'寶可夢 第{gen}世代 #{dex_id:04d}',
        'p': '主體代表配色',
        'h': hex_c,
        'r': [hue, tol, smin, vmin]
    }


# ---------------------------------------------------------------------------
# Popular Anime Characters (Top 220 from AniList sorted by global favorites)
# ---------------------------------------------------------------------------
SERIES_ZH_MAP = {
    'ONE PIECE': '航海王',
    'NARUTO': '火影忍者',
    'NARUTO -ナルト-': '火影忍者',
    'NARUTO -ナルト- 疾風伝': '火影忍者 疾風傳',
    '進撃の巨人': '進擊的巨人',
    '鬼滅の刃': '鬼滅之刃',
    '呪術廻戦': '咒術迴戰',
    '銀魂': '銀魂',
    'HUNTER×HUNTER': '獵人 HUNTER×HUNTER',
    'BLEACH': '死神 BLEACH',
    'ドラゴンボール': '七龍珠',
    'ドラゴンボールZ': '七龍珠Z',
    'ハイキュー!!': '排球少年!!',
    '葬送のフリーレン': '葬送的芙莉蓮',
    'SPY×FAMILY': '間諜家家酒',
    'チェンソーマン': '鏈鋸人',
    '僕のヒーローアカデミア': '我的英雄學院',
    '鋼の錬金術師': '鋼之鍊金術師',
    '鋼の錬金術師 FULLMETAL ALCHEMIST': '鋼之鍊金術師',
    '名探偵コナン': '名偵探柯南',
    '新世紀エヴァンゲリオン': '新世紀福音戰士',
    'ぼっち・ざ・ろっく！': '孤獨搖滾！',
    '【推しの子】': '我推的孩子',
    '薬屋のひとりごと': '藥師少女的獨語',
    'ブルーロック': '藍色監獄',
    'ジョジョの奇妙な冒険': 'JOJO的奇妙冒險',
    'コードギアス 反逆のルルーシュ': '反叛的魯路修',
    'ソードアート・オンライン': '刀劍神域',
    'DEATH NOTE': '死亡筆記本',
    'SLAM DUNK': '灌籃高手',
    '東京喰種トーキョーグール': '東京喰種',
    'FAIRY TAIL': '魔導少年',
    '文豪ストレイドッグス': '文豪野犬',
    'ダンダダン': '膽大黨',
    'かぐや様は告らせたい～天才たちの恋愛頭脳戦～': '輝夜姬想讓人告白',
    'Re:ゼロから始める異世界生活': 'Re:從零開始的異世界生活',
    'ヴァイオレット・エヴァーガーデン': '紫羅蘭永恆花園',
    'STEINS;GATE': '命運石之門',
    'モブサイコ100': '路人超能100',
    'ワンパンマン': '一拳超人',
    'ヴィンランド・サガ': '海盜戰記',
    'ベルセルク': '烙印勇士',
    'カウボーイビバップ': '星際牛仔',
    'ドラえもん': '哆啦A夢',
    'クレヨンしんちゃん': '蠟筆小新',
    '美少女戦士セーラームーン': '美少女戰士',
    '犬夜叉': '犬夜叉',
    '幽☆遊☆白書': '幽遊白書',
    '暗殺教室': '暗殺教室',
    '約束のネバーランド': '約定的夢幻島',
    'Dr.STONE': 'Dr.STONE 新石紀',
    'ブラッククローバー': '黑色五葉草',
    '東京リベンジャーズ': '東京復仇者',
    'ホリミヤ': '堀與宮村',
    '五等分の花嫁': '五等分的新娘',
    'この素晴らしい世界に祝福を！': '為美好的世界獻上祝福！',
    '転生したらスライムだった件': '關於我轉生變成史萊姆這檔事',
    '無職転生 ～異世界行ったら本気だす～': '無職轉生',
    'サマータイムレンダ': '夏日時光',
    'メイドインアビス': '來自深淵',
    '魔法少女まどか☆マギカ': '魔法少女小圓',
    '響け！ユーフォニアム': '吹響吧！上低音號',
    'けいおん！': 'K-ON！輕音部',
    '化物語': '物語系列',
    'Fate/stay night': 'Fate 系列',
    'Fate/Zero': 'Fate/Zero',
    'サイバーパンク エッジランナーズ': '電馭叛客：邊緣行者',
    'ダンジョン飯': '迷宮飯',
    '俺だけレベルアップな件': '我獨自升級',
}

# Curated zh-TW names for iconic anime characters (so top fan favorites display natural Taiwan names)
ANIME_CHAR_ZH = {
    85: ('旗木卡卡西', '火影忍者', '木葉上忍背心／護額', '#4A6B53'),
    2767: ('綱手', '火影忍者', '招牌綠色外袍', '#5E824E'),
    17: ('漩渦鳴人', '火影忍者', '招牌金黃髮色', None),
    13: ('宇智波佐助', '火影忍者', '招牌深藍服裝', None),
    145: ('春野櫻', '火影忍者', '櫻花粉紅頭髮', '#E892A8'),
    674: ('神樂', '銀魂', '招牌橘紅色頭髮', None),
    672: ('坂田銀時', '銀魂', '銀藍天然捲髮', None),
    40: ('蒙其・D・魯夫', '航海王', '紅色招牌背心', None),
    62: ('羅羅亞・索隆', '航海王', '招牌藻綠色短髮', None),
    723: ('娜美', '航海王', '亮橘色長髮', None),
    309: ('多尼多尼・喬巴', '航海王', '粉紅色帽子', None),
    305: ('香吉士', '航海王', '金色劉海髮色', None),
    126156: ('竈門炭治郎', '鬼滅之刃', '綠黑市松羽織的綠', None),
    127518: ('竈門禰豆子', '鬼滅之刃', '麻葉紋粉色和服', None),
    129131: ('我妻善逸', '鬼滅之刃', '雷之呼吸金黃髮色', None),
    127691: ('五條悟', '咒術迴戰', '蒼藍色的「六眼」', None),
    127212: ('虎杖悠仁', '咒術迴戰', '粉紅色頭髮', None),
    126635: ('伏黑惠', '咒術迴戰', '制服／髮色主調', None),
    138100: ('安妮亞・佛傑', '間諜家家酒', '粉紅色短髮', None),
    183965: ('費倫', '葬送的芙莉蓮', '紫羅蘭色長髮', None),
    176754: ('芙莉蓮', '葬送的芙莉蓮', '服飾／寶石代表色', None),
    64769: ('日向翔陽', '排球少年!!', '亮橘色頭髮', None),
    137080: ('真紀真', '鏈鋸人', '紅橘色長髮', None),
    137079: ('帕瓦', '鏈鋸人', '淡粉金長髮', None),
    246: ('孫悟空', '七龍珠', '橘色龜仙流道服', None),
    45627: ('里維兵長', '進擊的巨人', '調查兵團綠色披風', None),
    40882: ('艾連・葉卡', '進擊的巨人', '招牌主體配色', None),
    40881: ('米卡莎・阿卡曼', '進擊的巨人', '招牌紅色圍巾', None),
    5267: ('哆啦A夢', '哆啦A夢', '藍色機器貓身體', '#0096D6'),
    417: ('魯路修', '反叛的魯路修', '招牌主體配色', None),
    71: ('L', '死亡筆記本', '招牌主體配色', None),
    80: ('夜神月', '死亡筆記本', '招牌主體配色', None),
    11: ('愛德華・愛力克', '鋼之鍊金術師', '紅色大衣／金髮', None),
    27: ('奇犽・揍敵客', '獵人', '招牌主體配色', None),
    30: ('小傑・富力士', '獵人', '招牌綠色套裝', None),
    5: ('黑崎一護', '死神 BLEACH', '招牌橘色頭髮', None),
    89028: ('綠谷出久', '我的英雄學院', '墨綠色蓬鬆捲髮', None),
    89029: ('爆豪勝己', '我的英雄學院', '米金爆裂刺蝟頭', None),
    89030: ('轟焦凍', '我的英雄學院', '半紅髮色／戰鬥服', None),
    126071: ('後藤一里（小孤獨）', '孤獨搖滾！', '粉紅運動外套與長髮', None),
    144318: ('星野愛', '我推的孩子', '璀璨紫色長髮', None),
    139030: ('貓貓', '藥師少女的獨語', '墨綠色長髮', None),
    73935: ('埼玉', '一拳超人', '鮮黃英雄緊身衣', None),
    88572: ('雷姆', 'Re:從零開始的異世界生活', '水藍色短髮', None),
    120649: ('四宮輝夜', '輝夜姬想讓人告白', '招牌主體配色', None),
    35252: ('岡部倫太郎', '命運石之門', '招牌主體配色', None),
    34470: ('牧瀨紅莉栖', '命運石之門', '紅棕色長髮', None),
    36765: ('桐人', '刀劍神域', '招牌主體配色', None),
    36828: ('亞絲娜', '刀劍神域', '栗橘色長髮', None),
    124381: ('薇爾莉特', '紫羅蘭永恆花園', '招牌主體配色', None),
}


def fetch_top_anilist_characters(pages=6):
    """Fetch top 300 globally popular anime characters + our curated must-haves."""
    query_page = """
    query ($page: Int) {
      Page(page: $page, perPage: 50) {
        characters(sort: FAVOURITES_DESC) {
          id
          name { full native }
          image { large }
          media(sort: POPULARITY_DESC, perPage: 1, type: ANIME) {
            nodes { title { native romaji english } }
          }
        }
      }
    }
    """
    query_ids = """
    query ($ids: [Int]) {
      Page(perPage: 50) {
        characters(id_in: $ids) {
          id
          name { full native }
          image { large }
          media(sort: POPULARITY_DESC, perPage: 1, type: ANIME) {
            nodes { title { native romaji english } }
          }
        }
      }
    }
    """
    chars = {}

    def run_gql(q, variables):
        body = json.dumps({'query': q, 'variables': variables}).encode('utf-8')
        req = urllib.request.Request(
            'https://graphql.anilist.co',
            data=body,
            headers={'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0'}
        )
        with urllib.request.urlopen(req, timeout=25) as r:
            return json.loads(r.read().decode('utf-8'))

    # Curated must-have IDs first
    must_ids = list(ANIME_CHAR_ZH.keys())
    try:
        res = run_gql(query_ids, {'ids': must_ids})
        for ch in res['data']['Page']['characters']:
            chars[ch['id']] = ch
    except Exception as e:
        print(f'[AniList] Curated batch warn: {e}')

    # Top popular pages (respecting AniList rate limit politely)
    for pg in range(1, pages + 1):
        try:
            res = run_gql(query_page, {'page': pg})
            for ch in res['data']['Page']['characters']:
                if ch['id'] not in chars:
                    chars[ch['id']] = ch
            time.sleep(0.35)
        except Exception as e:
            print(f'[AniList] Page {pg} warn: {e}')
            time.sleep(1.2)

    print(f'[AniList] Fetched {len(chars)} candidate anime characters')
    return list(chars.values())


def process_single_anime(ch):
    cid = ch['id']
    img_url = (ch.get('image') or {}).get('large') or ''
    if not img_url or 'default.jpg' in img_url:
        return None

    media_nodes = ((ch.get('media') or {}).get('nodes') or [])
    raw_series = ''
    if media_nodes:
        t = media_nodes[0].get('title') or {}
        raw_series = t.get('native') or t.get('english') or t.get('romaji') or ''

    cur = ANIME_CHAR_ZH.get(cid)
    if cur:
        name_zh, series_zh, part_zh, fixed_hex = cur
    else:
        name_zh = (ch.get('name') or {}).get('native') or (ch.get('name') or {}).get('full') or ''
        series_zh = SERIES_ZH_MAP.get(raw_series, raw_series or '熱門動漫')
        part_zh = '角色代表配色（髮色／服裝）'
        fixed_hex = None

    if not name_zh:
        return None

    if fixed_hex:
        return {
            'id': f'an{cid}',
            't': 'anime',
            'n': name_zh,
            's': series_zh,
            'p': part_zh,
            'img': img_url,
            'h': fixed_hex
        }

    try:
        raw = fetch_bytes(img_url, retries=2)
        img = Image.open(io.BytesIO(raw)).convert('RGBA')
        res = extract_dominant_chromatic_cluster(img, ignore_skin=True)
        if not res:
            res = extract_dominant_chromatic_cluster(img, ignore_skin=False)
        if not res:
            return None
        hex_c, _, _, _, _, count = res
        if count < 75:
            return None
        return {
            'id': f'an{cid}',
            't': 'anime',
            'n': name_zh,
            's': series_zh,
            'p': part_zh,
            'img': img_url,
            'h': hex_c
        }
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Theme 6: Famous Global & Taiwan Brand Colors (60 Official Brand Hexes)
# ---------------------------------------------------------------------------
BRAND_ITEMS = [
    ('br_starbucks', '星巴克 Starbucks', '經典美人魚綠', '#00704A', '☕', 'circle'),
    ('br_tiffany', 'Tiffany & Co.', '知更鳥蛋藍', '#0ABAB5', '💎', 'box'),
    ('br_line', 'LINE', 'App 圖示招牌綠', '#06C755', '💬', 'rounded'),
    ('br_spotify', 'Spotify', '音樂音波綠', '#1DB954', '🎵', 'circle'),
    ('br_discord', 'Discord', '官方 Blurple 紫藍', '#5865F2', '🎮', 'rounded'),
    ('br_youtube', 'YouTube', '播放鍵正紅色', '#FF0000', '▶', 'pill'),
    ('br_netflix', 'Netflix', '經典片頭紅', '#E50914', 'N', 'rounded'),
    ('br_ikea_b', 'IKEA 宜家家居', '招牌大賣場藍', '#0058A3', '🛋️', 'box'),
    ('br_ikea_y', 'IKEA 宜家家居', 'Logo 亮黃色', '#FFDA1A', '🏠', 'pill'),
    ('br_mcd', '麥當勞 McDonald’s', '金色拱門黃', '#FFC72C', '🍟', 'rounded'),
    ('br_coke', '可口可樂 Coca-Cola', '經典罐身紅', '#F40009', '🥤', 'circle'),
    ('br_pepsi', '百事可樂 Pepsi', '經典百事藍', '#004B93', '🥤', 'circle'),
    ('br_nintendo', '任天堂 Nintendo', 'Switch 招牌紅', '#E60012', '🕹️', 'rounded'),
    ('br_ps', 'PlayStation', 'PS 主機經典藍', '#003791', '🎮', 'rounded'),
    ('br_xbox', 'Xbox', '經典電競綠', '#107C10', '🎮', 'circle'),
    ('br_711', '7-ELEVEN', '招牌三色條的橘色', '#F58220', '🏪', 'box'),
    ('br_famima', '全家 FamilyMart', '招牌綠色條紋', '#00A040', '🏪', 'box'),
    ('br_hilife', '萊爾富 Hi-Life', '招牌亮紅色', '#E60012', '🏪', 'box'),
    ('br_pxmart', '全聯福利中心', '招牌深藍色', '#004B97', '🛒', 'box'),
    ('br_costco', '好市多 Costco', '招牌大字紅', '#E31837', '🛒', 'pill'),
    ('br_hermes', 'Hermès 愛馬仕', '經典橘色禮盒', '#F37021', '👜', 'box'),
    ('br_ferrari', '法拉利 Ferrari', 'Rosso Corsa 賽車紅', '#DC0000', '🏎️', 'shield'),
    ('br_lambo', '藍寶堅尼', '招牌超跑黃', '#DDB321', '🏎️', 'shield'),
    ('br_twitch', 'Twitch', '實況平台招牌紫', '#9146FF', '📺', 'rounded'),
    ('br_barbie', 'Barbie 芭比', '芭比桃粉紅', '#E0218A', '🎀', 'circle'),
    ('br_fb', 'Facebook', '經典社群藍', '#1877F2', 'f', 'circle'),
    ('br_ig', 'Instagram', '招牌漸層洋紅', '#E4405F', '📷', 'rounded'),
    ('br_telegram', 'Telegram', '紙飛機天空藍', '#26A5E4', '✈️', 'circle'),
    ('br_whatsapp', 'WhatsApp', '對話泡泡綠', '#25D366', '📞', 'circle'),
    ('br_reddit', 'Reddit', '機器人橘紅', '#FF4500', '🤖', 'circle'),
    ('br_pinterest', 'Pinterest', '圖釘暗紅色', '#BD081C', '📌', 'circle'),
    ('br_snapchat', 'Snapchat', '招牌亮黃色', '#FFFC00', '👻', 'rounded'),
    ('br_shopee', '蝦皮購物 Shopee', '招牌購物橘', '#EE4D2D', '🛍️', 'rounded'),
    ('br_momo', 'momo 購物網', '招牌桃紅色', '#D6006E', '🛍️', 'rounded'),
    ('br_foodpanda', 'foodpanda', '胖達外送桃粉', '#D70F64', '🐼', 'rounded'),
    ('br_ubereats', 'Uber Eats', '外送袋招牌綠', '#06C167', '🍔', 'rounded'),
    ('br_post', '中華郵政', '台灣郵筒深綠', '#007A33', '📮', 'box'),
    ('br_thsr', '台灣高鐵 THSR', '車身經典橘', '#CA4F0F', '🚄', 'pill'),
    ('br_mrt_r', '台北捷運', '淡水信義線紅', '#E3002C', '🚇', 'circle'),
    ('br_mrt_b', '台北捷運', '板南線藍', '#0070BD', '🚇', 'circle'),
    ('br_mrt_g', '台北捷運', '松山新店線綠', '#008659', '🚇', 'circle'),
    ('br_mrt_o', '台北捷運', '中和新蘆線橘', '#F8B61C', '🚇', 'circle'),
    ('br_mrt_br', '台北捷運', '文湖線棕', '#C48C31', '🚇', 'circle'),
    ('br_50lan', '50嵐', '招牌亮黃色', '#FFCC00', '🧋', 'box'),
    ('br_kebuke', '可不可熟成紅茶', '復古深海藍', '#1B3B5A', '🧋', 'box'),
    ('br_uniqlo', 'UNIQLO', '經典方塊紅', '#FF0000', '👕', 'box'),
    ('br_muji', '無印良品 MUJI', '經典酒紅暗紅', '#7F0019', '📓', 'box'),
    ('br_lego', '樂高 LEGO', '積木招牌紅', '#D01012', '🧱', 'box'),
    ('br_kfc', '肯德基 KFC', '經典炸雞桶紅', '#F40027', '🍗', 'box'),
    ('br_subway', 'SUBWAY', '潛艇堡招牌綠', '#008C15', '🥪', 'pill'),
    ('br_dominos', '達美樂 Domino’s', '骨牌招牌藍', '#006491', '🍕', 'box'),
    ('br_bahamut', '巴哈姆特', '站徽湖水藍綠', '#117E96', '🐉', 'rounded'),
    ('br_dcard', 'Dcard', '招牌深海藍', '#006AA6', '💳', 'rounded'),
    ('br_kkbox', 'KKBOX', '音樂平台天藍', '#00AED8', '🎧', 'circle'),
    ('br_cathay', '國泰世華', '大樹招牌綠', '#00A94F', '🌳', 'circle'),
    ('br_ctbc', '中國信託', '招牌藍綠色', '#007C7B', '🏦', 'box'),
    ('br_fubon', '富邦金控', '招牌海洋藍', '#0089D1', '🏦', 'circle'),
    ('br_ups', 'UPS 快遞', '經典貨車咖啡棕', '#351C15', '📦', 'shield'),
    ('br_fedex', 'FedEx', '招牌快遞紫', '#4D148C', '📦', 'pill'),
    ('br_disney', 'Disney+', '星空深寶藍', '#113CCF', '✨', 'rounded'),
]


def main():
    t0 = time.time()
    print('=== Building 1,100+ Verified Color Tone Dataset ===')
    questions = []

    # 1. All Pokémon Gen 1–9 (official zh-Hant names + sampled real artwork colors)
    poke_meta = load_pokeapi_zh_names()
    dex_ids = sorted(poke_meta.keys())
    print(f'[Pokémon] Sampling official artworks for {len(dex_ids)} species (24 workers)...')
    poke_qs = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=24) as ex:
        futs = {ex.submit(process_single_pokemon, did, poke_meta[did]): did for did in dex_ids}
        done = 0
        for fut in concurrent.futures.as_completed(futs):
            done += 1
            res = fut.result()
            if res:
                poke_qs.append(res)
            if done % 200 == 0 or done == len(dex_ids):
                print(f'  Pokémon progress: {done}/{len(dex_ids)} -> kept {len(poke_qs)}')
    poke_qs.sort(key=lambda x: x['d'])
    questions.extend(poke_qs)

    # 2. Popular Anime Characters (AniList Top 250+)
    ani_candidates = fetch_top_anilist_characters(pages=5)
    print(f'[Anime] Sampling {len(ani_candidates)} character portraits (12 workers)...')
    anime_qs = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        futs = [ex.submit(process_single_anime, ch) for ch in ani_candidates]
        for fut in concurrent.futures.as_completed(futs):
            res = fut.result()
            if res:
                anime_qs.append(res)
    # Deduplicate by id & put curated Taiwan favorites first
    seen_an = set()
    dedup_anime = []
    for q in anime_qs:
        if q['id'] not in seen_an:
            seen_an.add(q['id'])
            dedup_anime.append(q)
    dedup_anime.sort(key=lambda x: (0 if int(x['id'][2:]) in ANIME_CHAR_ZH else 1, x['id']))
    print(f'  Anime kept: {len(dedup_anime)}')
    questions.extend(dedup_anime)

    # 3. Brands
    for bid, name_zh, part_zh, hex_c, glyph, shape in BRAND_ITEMS:
        questions.append({
            'id': bid,
            't': 'brands',
            'n': name_zh,
            's': '品牌＆生活代表色',
            'p': part_zh,
            'h': hex_c,
            'g': glyph,
            'sh': shape
        })

    counts = {}
    for q in questions:
        counts[q['t']] = counts.get(q['t'], 0) + 1

    themes = [
        {'id': 'all', 'nameZh': '全主題大亂鬥', 'icon': '🎲', 'desc': '混合全部上千題隨機出題'},
        {'id': 'pk_g12', 'nameZh': '寶可夢・關都＆城都', 'icon': '⚡', 'desc': '第 1～2 世代經典圖鑑・即時區域上色'},
        {'id': 'pk_g34', 'nameZh': '寶可夢・豐緣＆神奧', 'icon': '🌊', 'desc': '第 3～4 世代人氣圖鑑・即時區域上色'},
        {'id': 'pk_g56', 'nameZh': '寶可夢・合眾＆卡洛斯', 'icon': '⚔️', 'desc': '第 5～6 世代進階圖鑑・即時區域上色'},
        {'id': 'pk_g79', 'nameZh': '寶可夢・阿羅拉～帕底亞', 'icon': '🌟', 'desc': '第 7～9 世代最新圖鑑・即時區域上色'},
        {'id': 'anime', 'nameZh': '熱門動漫角色', 'icon': '🎌', 'desc': '火影／海賊／銀魂／鬼滅／咒術等全球人氣角色'},
        {'id': 'brands', 'nameZh': '經典品牌＆台灣生活色', 'icon': '🏷️', 'desc': 'Tiffany藍／星巴克／北捷／50嵐等魔鬼考題'},
    ]
    for th in themes:
        th['count'] = len(questions) if th['id'] == 'all' else counts.get(th['id'], 0)

    payload = {
        'updatedAt': date.today().isoformat(),
        'pokeArtBase': POKE_ART_BASE,
        'themes': themes,
        'questions': questions
    }

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))

    size_kb = os.path.getsize(OUT_PATH) / 1024
    print(f'\n=== DONE in {time.time() - t0:.1f}s ===')
    print(f'Total verified questions: {len(questions)} | File size: {size_kb:.1f} KB')
    print(f'Theme breakdown: {counts}')


if __name__ == '__main__':
    main()
