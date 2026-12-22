"""
Build comprehensive Pokémon Pokopia furniture/items & Pokémon likes dataset
combining:
  1. Serebii.net (complete datamined item attributes & Pokémon likes, incl. Bubbly Basin & Dazzling Decorations DLC)
  2. Pokopia Wiki zh-TW (pokopia.gamertw.com) for official Traditional Chinese names, categories, descriptions & recipes.

Outputs: js/data/pokopia-data.json
"""
import concurrent.futures
import html as html_lib
import json
import os
import re
import sys
import time
import urllib.request
from datetime import date

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, 'js', 'data', 'pokopia-data.json')

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
}

# Friendly emoji icons for all 43 item favorite attributes
ATTR_ICONS = {
    'blockystuff': '🧊',
    'cleanliness': '✨',
    'colorfulstuff': '🌈',
    'complicatedstuff': '⚙️',
    'construction': '🏗️',
    'containers': '📦',
    'cutestuff': '🎀',
    'electronics': '⚡',
    'exercise': '🏋️',
    'fabric': '🧶',
    'garbage': '🗑️',
    'gatherings': '🎉',
    'glassstuff': '💠',
    'groupactivities': '🤝',
    'hardstuff': '🧱',
    'healing': '💚',
    'lettersandwords': '📖',
    'lookslikefood': '🍰',
    'lotsofdirt': '🌱',
    'lotsoffire': '🔥',
    'lotsofnature': '🌿',
    'lotsofwater': '💧',
    'luxury': '👑',
    'metalstuff': '🔩',
    'nicebreezes': '🍃',
    'noisystuff': '🔔',
    'oceanvibes': '🌊',
    'playspaces': '🎪',
    'prettyflowers': '🌸',
    'rides': '🎡',
    'roundstuff': '⚪',
    'sharpstuff': '🗡️',
    'shinystuff': '💎',
    'slenderobjects': '🥢',
    'softstuff': '☁️',
    'spinningstuff': '🌀',
    'spookystuff': '👻',
    'stonestuff': '🗿',
    'strangestuff': '🛸',
    'symbols': '🪧',
    'watchingstuff': '📺',
    'wobblystuff': '🍮',
    'woodenstuff': '🌳',
}

# Official Traditional Chinese fallback names for DLC2 (Dazzling Decorations) or any Pokémon not yet on GamerTW
EXTRA_POKEMON_ZH = {
    'alcremie': '霜奶仙',
    'braixen': '長尾火狐',
    'butterfree': '巴大蝶',
    'caterpie': '綠毛蟲',
    'cresselia': '克雷色利亞',
    'delcatty': '優雅貓',
    'delphox': '妖火紅狐',
    'dodrio': '嘟嘟利',
    'doduo': '嘟嘟',
    'fennekin': '火狐狸',
    'flabebe': '花蓓蓓',
    'floette': '花葉蒂',
    'florges': '花潔夫人',
    'furfrou': '多麗米亞',
    'metapod': '鐵甲蛹',
    'milcery': '小仙奶',
    'minior': '小隕星',
    'skitty': '向尾喵',
    'togekiss': '波克基斯',
    'togepi': '波克比',
    'togetic': '波克基古',
    'smeargle': '圖圖犬',
    'vivid': '彩粉蝶',
    'vivillon': '彩粉蝶',
    'scatterbug': '粉蝶蟲',
    'spewpa': '粉蝶蛹',
    'cutiefly': '萌虻',
    'ribombee': '蝶結萌虻',
    'comfey': '花療環環',
    'hatenna': '迷布莉姆',
    'hattrem': '提布莉姆',
    'hatterene': '布莉姆溫',
    'tinkatink': '小鍛匠',
    'tinkatuff': '巧鍛匠',
    'tinkaton': '巨鍛匠',
    'dachsbun': '麻花犬',
    'fidough': '狗仔包',
    'sinistea': '來悲茶',
    'polteageist': '怖思壺',
    'poltchageist': '斯魔茶',
    'sinistcha': '來悲粗茶',
    'diancie': '蒂安希',
    'shaymin': '謝米',
    'meloetta': '美洛耶塔',
    'gardevoir': '沙奈朵',
    'gallade': '艾路雷朵',
    'ralts': '拉魯拉絲',
    'kirlia': '奇魯莉安',
    'gothita': '哥德寶寶',
    'gothorita': '哥德小童',
    'gothitelle': '哥德小姐',
    'indeedee': '愛管侍',
    'maushold': '一家鼠',
    'tandemaus': '一對鼠',
    'audino': '差不多娃娃',
    'chansey': '吉利蛋',
    'blissey': '幸福蛋',
    'happiny': '小福蛋',
    'igglybuff': '寶寶丁',
    'jigglypuff': '胖丁',
    'wigglytuff': '胖可丁',
    'cleffa': '皮寶寶',
    'clefairy': '皮皮',
    'clefable': '皮可西',
    'swirlix': '綿綿泡芙',
    'slurpuff': '胖甜妮',
    'spritzee': '粉香香',
    'aromatisse': '芳香精',
    'lilligant': '裙兒小姐',
    'petilil': '百合根娃娃',
    'tsareena': '甜冷美后',
    'steenee': '甜舞妮',
    'bounsweet': '甜竹竹',
    'roserade': '羅絲雷朵',
    'roselia': '毒薔薇',
    'budew': '含羞苞',
    'lurantis': '蘭螳花',
    'fomantis': '偽螳草',
    'bellossom': '美麗花',
    'gloom': '臭臭花',
    'oddish': '走路草',
    'vileplume': '霸王花',
    'snubbull': '布魯',
    'granbull': '布魯皇',
    'mimikyu': '謎擬Q',
    'sylveon': '仙子伊布',
    'espeon': '太陽伊布',
    'umbreon': '月亮伊布',
    'leafeon': '葉伊布',
    'glaceon': '冰伊布',
    'vaporeon': '水伊布',
    'jolteon': '雷伊布',
    'flareon': '火伊布',
    'eevee': '伊布',
    'paldeanwooper': '烏波（帕底亞的樣子）',
    'stereorotom': '音響洛托姆',
    'turtwig': '草苗龜',
    'grotle': '樹林龜',
    'torterra': '土台龜',
    'delibird': '信使鳥',
}

# Traditional Chinese names for newest DLC2 / Event items & placeables not yet indexed by GamerTW
EXTRA_ITEMS_ZH = {
    'fittingroom': ('試衣間', 'Furniture'),
    'sweetbed': ('甜美床鋪', 'Furniture'),
    'sweetseat': ('甜美座椅', 'Furniture'),
    'sweetsofa': ('甜美沙發', 'Furniture'),
    'sweettable': ('甜美桌子', 'Furniture'),
    'sweetlight': ('甜美燈飾', 'Furniture'),
    'accessorycase': ('飾品收納盒', 'Furniture'),
    'accessorydisplay': ('飾品展示架', 'Furniture'),
    'industrialshelf': ('工業風置物架', 'Furniture'),
    'cooler': ('保冷箱', 'Furniture'),
    'futon': ('日式布團', 'Furniture'),
    'wall-mountedshelf': ('壁掛置物架', 'Furniture'),
    'grandpiano': ('三角鋼琴', 'Furniture'),
    'jukebox': ('點唱機', 'Furniture'),
    'partition': ('隔間屏風', 'Furniture'),
    'partitionshelves': ('隔間置物架', 'Furniture'),
    'clothingrack': ('掛衣架', 'Furniture'),
    'retrotelevision': ('復古電視機', 'Furniture'),
    'hugewallmonitor': ('巨型壁掛螢幕', 'Furniture'),
    'tallwallmonitor': ('直立壁掛螢幕', 'Furniture'),
    'logseesaw': ('原木翹翹板', 'Outdoor'),
    'luminousheart': ('發光愛心擺飾', 'Misc'),
    'sleigh': ('聖誕雪橇', 'Outdoor'),
    'torterrabonsai': ('土台龜盆栽', 'Misc'),
    'bigphotocutoutboard': ('大型拍照立牌', 'Outdoor'),
    'countdownfireworkslauncher': ('跨年煙火發射台', 'Outdoor'),
    'magicbox': ('魔術箱', 'Misc'),
    'presents': ('節慶禮物堆', 'Misc'),
    'balloonart': ('氣球藝術裝飾', 'Misc'),
    'superspectacularballoons': ('超華麗氣球束', 'Misc'),
    'delibirdclock': ('信使鳥掛鐘', 'Furniture'),
    'festivewalldecoration': ('節慶牆面裝飾', 'Misc'),
    'festiveawning': ('節慶遮雨棚', 'Outdoor'),
    'decoratedtree': ('裝飾聖誕樹', 'Outdoor'),
    'dippycramorant': ('古月鳥飲水玩具', 'Misc'),
    'ornamentalstantler': ('驚角鹿裝飾雕像', 'Outdoor'),
    'poliwagincense': ('蚊香蝌蚪薰香座', 'Misc'),
    'poketoy': ('皮皮玩偶', 'Misc'),
    'schoolhandbag': ('學生書包', 'Misc'),
    'smokemachine': ('煙霧機', 'Utility'),
    'softdice': ('軟綿綿骰子', 'Misc'),
    'stocking': ('聖誕襪', 'Misc'),
    'toytrainset': ('玩具火車組', 'Misc'),
    'wallphotodisplay': ('牆面相片展示架', 'Misc'),
    'butterfreedoll': ('巴大蝶玩偶', 'Misc'),
    'decorativelureball': ('裝飾用誘餌球', 'Misc'),
    'hide-and-sneaktrophy': ('捉迷藏獎盃', 'Misc'),
    'jumpropetrophy': ('跳繩獎盃', 'Misc'),
    'metronome': ('節拍器', 'Misc'),
    'shirtstack': ('摺疊襯衫堆', 'Misc'),
    'squeezyhorn': ('按壓喇叭', 'Misc'),
    'flowersticker': ('花朵貼紙', 'Misc'),
    'meowthsticker': ('喵喵貼紙', 'Misc'),
    'drifloonsticker': ('飄飄球貼紙', 'Misc'),
    'gengarsticker': ('耿鬼貼紙', 'Misc'),
    'heartsticker': ('愛心貼紙', 'Misc'),
    'questionmarksticker': ('問號貼紙', 'Misc'),
    'exclamationmarksticker': ('驚嘆號貼紙', 'Misc'),
    'lovelyflowers': ('可愛花束', 'Nature'),
    'paper-chainwalldecoration': ('紙環牆面裝飾', 'Misc'),
    'specialplatter': ('特製大拼盤', 'Food'),
    'redgiftbox': ('紅色禮物盒', 'Misc'),
    'whitegiftbox': ('白色禮物盒', 'Misc'),
    'buriedpearl': ('埋藏的珍珠', 'Misc'),
    'brokenbookcase': ('破損書櫃', 'Furniture'),
    'brokenstreetlight': ('破損路燈', 'Outdoor'),
    'coiffureclips': ('造型髮夾組', 'Misc'),
}

# Clean Traditional Chinese category labels
CAT_ZH = {
    'Furniture': '家具',
    'Outdoor': '戶外家具',
    'Utility': '實用設施',
    'Misc': '雜貨擺設',
    'Building': '建築組件',
    'Block': '方塊建材',
    'Nature': '自然植物',
    'Kit': '建築套組',
    'Food': '食物料理',
    'Fossil': '化石',
    'Lost Relic L': '大遺失物',
    'Lost Relic S': '小遺失物',
    'Material': '素材',
    'Other': '其他道具',
    'Key Item': '重要道具',
}


def fetch_url(url, retries=3):
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=25) as resp:
                return resp.read().decode('utf-8', errors='replace')
        except Exception as e:
            if attempt == retries - 1:
                raise
            time.sleep(0.8 * (attempt + 1))


def clean_text(raw):
    if not raw:
        return ''
    txt = re.sub(r'<[^>]+>', ' ', raw)
    txt = html_lib.unescape(txt)
    txt = re.sub(r'\s+', ' ', txt).strip()
    return txt


def norm_key(s):
    return re.sub(r'[^a-z0-9]', '', str(s or '').lower())


def extract_rsc_text(html):
    chunks = re.findall(r'self\.__next_f\.push\(\[1,"(.*?)"\]\)', html, re.S)
    out = []
    for c in chunks:
        try:
            out.append(json.loads('"' + c + '"'))
        except Exception:
            pass
    return ''.join(out)


def parse_gamertw_favorites():
    """Return dict mapping normalized slug (e.g. 'cutestuff') -> {slug, nameZh}."""
    html = fetch_url('https://pokopia.gamertw.com/zh-TW/favorite')
    pairs = re.findall(r'href="/zh-TW/favorite/([a-z0-9-]+)"[^>]*>(.*?)</a>', html, re.S)
    result = {}
    for slug, inner in pairs:
        nk = norm_key(slug)
        if nk in result:
            continue
        # First text token before counts ("67 道具 ...")
        # Usually inside an h2/h3/span
        m_title = re.search(r'<(?:h[1-6]|span|div|p)[^>]*>([^<]+)</(?:h[1-6]|span|div|p)>', inner)
        name_zh = clean_text(m_title.group(1)) if m_title else clean_text(inner).split(' ')[0]
        # Strip trailing numbers if merged
        name_zh = re.sub(r'\s*\d+.*$', '', name_zh).strip()
        result[nk] = {'slug': slug, 'nameZh': name_zh}
    print(f'[GamerTW] Loaded {len(result)} zh-TW favorite attribute names')
    return result


def parse_gamertw_items():
    """Extract full zh-TW item metadata from GamerTW /zh-TW/item Next.js RSC payload."""
    html = fetch_url('https://pokopia.gamertw.com/zh-TW/item')
    rsc = extract_rsc_text(html)

    # Locate the JSON array of items starting with [{"id":...,"categories":
    items_by_norm = {}
    # Find each item object using JSONDecoder from every {"id":"...","categories":[
    decoder = json.JSONDecoder()
    pos = 0
    pattern = re.compile(r'\{"id":"[^"]+","categories":\[')
    while True:
        m = pattern.search(rsc, pos)
        if not m:
            break
        start = m.start()
        try:
            obj, end = decoder.raw_decode(rsc, start)
            pos = end
            if isinstance(obj, dict) and obj.get('id'):
                img_slug = norm_key(obj.get('imageSlug') or obj.get('id'))
                slug_norm = norm_key(obj.get('id'))
                cats = [c for c in (obj.get('categories') or []) if isinstance(c, str)]
                entry = {
                    'slug': obj.get('id', ''),
                    'imageSlug': obj.get('imageSlug', ''),
                    'nameZh': (obj.get('displayName') or '').strip(),
                    'categories': cats,
                    'descZh': (obj.get('description') or '').replace('\n', ' ').strip(),
                    'obtainZh': [s.strip() for s in (obj.get('obtain') or []) if isinstance(s, str) and s.strip()],
                    'recipeZh': [s.strip() for s in (obj.get('recipe') or []) if isinstance(s, str) and s.strip()],
                    'isNew': bool(obj.get('isNew')),
                }
                if img_slug:
                    items_by_norm[img_slug] = entry
                if slug_norm and slug_norm not in items_by_norm:
                    items_by_norm[slug_norm] = entry
        except Exception:
            pos = start + 1

    print(f'[GamerTW] Extracted {len(items_by_norm)} zh-TW item lookup entries')
    return items_by_norm


def parse_gamertw_pokemon():
    """Extract all 374 Pokémon zh-TW names & metadata from GamerTW /zh-TW/pokemon."""
    html = fetch_url('https://pokopia.gamertw.com/zh-TW/pokemon')
    cards = re.findall(r'<a[^>]*href="/zh-TW/pokemon/([a-z0-9-]+)"[^>]*>(.*?)</a>', html, re.S)
    pokes = {}
    for slug, body in cards:
        m_name = re.search(r'<h3[^>]*>(.*?)</h3>', body, re.S)
        name_zh = clean_text(m_name.group(1)) if m_name else ''
        m_img = re.search(r'src="(/images/pokemon/[^"]+)"', body)
        img_url = ('https://pokopia.gamertw.com' + m_img.group(1)) if m_img else ''
        nk = norm_key(slug)
        if name_zh:
            entry = {'slug': slug, 'nameZh': name_zh, 'img': img_url}
            pokes[nk] = entry
            # Also map form-word variants (e.g. frillishfemaleform -> frillishfemale)
            pokes[nk + 'form'] = entry
            # Base species fallback (e.g. gastrodon-east-sea -> gastrodoneastsea)
    print(f'[GamerTW] Extracted {len(cards)} zh-TW Pokémon cards')
    return pokes


def parse_serebii_pokedex_list(page_name):
    """Fetch a Serebii pokedex page and return set of normalized pokemon slugs."""
    try:
        html = fetch_url(f'https://www.serebii.net/pokemonpokopia/{page_name}')
        slugs = set(re.findall(r'pokedex/([a-z0-9-]+)\.shtml', html))
        return slugs
    except Exception as e:
        print(f'[Warn] Could not fetch {page_name}: {e}')
        return set()


def parse_serebii_furniture_set():
    """Fetch Serebii furniture.shtml to know core furniture item slugs."""
    html = fetch_url('https://www.serebii.net/pokemonpokopia/furniture.shtml')
    slugs = set(re.findall(r'(?:^|["\'])(?:/pokemonpokopia/)?items/([a-z0-9-]+)\.shtml', html))
    print(f'[Serebii] Core furniture.shtml items: {len(slugs)}')
    return slugs


def parse_serebii_single_favorite(attr_id):
    """
    Parse one Serebii favorite attribute page:
      - English attribute title
      - All items carrying this attribute (id, nameEn, img, descEn, funcTag)
      - All Pokémon liking this attribute (id, dex, nameEn, img)
    """
    url = f'https://www.serebii.net/pokemonpokopia/favorites/{attr_id}.shtml'
    html = fetch_url(url)

    # Attribute English name from <h1> or <h2>List of X Items</h2>
    m_title = re.search(r'List of\s+([^<]+?)\s+Items', html, re.I)
    name_en = clean_text(m_title.group(1)) if m_title else attr_id

    # Split page into Items section and Pokémon section
    split_match = re.search(r'List of Pok(?:&eacute;|é)mon that like', html, re.I)
    items_html = html[:split_match.start()] if split_match else html
    pokes_html = html[split_match.start():] if split_match else ''

    # Parse Items table rows
    items = []
    seen_items = set()
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', items_html, re.S):
        tds = re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)
        if len(tds) < 3:
            continue
        # Column 1 or 2 has /pokemonpokopia/items/<slug>.shtml
        m_link = re.search(r'/pokemonpokopia/items/([a-z0-9-]+)\.shtml[^>]*>(.*?)</a>', tds[1], re.S)
        if not m_link:
            continue
        item_id = m_link.group(1).strip().lower()
        if item_id in seen_items:
            continue
        seen_items.add(item_id)

        item_name_en = clean_text(m_link.group(2))
        m_img = re.search(r'src="(/pokemonpokopia/items/[^"]+)"', tds[0])
        img_url = ('https://www.serebii.net' + m_img.group(1)) if m_img else f'https://www.serebii.net/pokemonpokopia/items/{item_id}.png'
        desc_en = clean_text(tds[2])
        func_tag = clean_text(tds[3]) if len(tds) >= 4 else ''
        if func_tag in ('-', '—', ''):
            func_tag = ''

        items.append({
            'id': item_id,
            'nameEn': item_name_en,
            'img': img_url,
            'descEn': desc_en,
            'func': func_tag,
        })

    # Parse Pokémon table rows
    pokes = []
    seen_pokes = set()
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', pokes_html, re.S):
        tds = re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)
        if len(tds) < 3:
            continue
        m_plink = re.search(r'/pokemonpokopia/pokedex/([a-z0-9-]+)\.shtml[^>]*>(.*?)</a>', tds[2], re.S)
        if not m_plink:
            continue
        poke_id = m_plink.group(1).strip().lower()
        if poke_id in seen_pokes:
            continue
        seen_pokes.add(poke_id)

        dex = clean_text(tds[0])
        poke_name_en = clean_text(m_plink.group(2))
        m_pimg = re.search(r'src="(/pokemonpokopia/pokemon/[^"]+)"', tds[1])
        pimg_url = ('https://www.serebii.net' + m_pimg.group(1)) if m_pimg else ''
        ideal_hab = clean_text(tds[3]) if len(tds) >= 4 else ''

        pokes.append({
            'id': poke_id,
            'dex': dex,
            'nameEn': poke_name_en,
            'img': pimg_url,
            'idealHabitatEn': ideal_hab,
        })

    return {
        'id': attr_id,
        'nameEn': name_en,
        'items': items,
        'pokemon': pokes,
    }


def main():
    print('=== Building Pokémon Pokopia Furniture & Likes Dataset ===')

    # Fetch DLC item sets from Serebii Expansion Pass pages
    def parse_serebii_dlc_items(page_path):
        try:
            h = fetch_url(f'https://www.serebii.net/pokemonpokopia/{page_path}')
            return set(re.findall(r'items/([a-z0-9-]+)\.shtml', h))
        except Exception:
            return set()

    # 1. Fetch GamerTW zh-TW reference tables + Serebii index lists in parallel
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        f_gt_fav = ex.submit(parse_gamertw_favorites)
        f_gt_items = ex.submit(parse_gamertw_items)
        f_gt_pokes = ex.submit(parse_gamertw_pokemon)
        f_sb_fav_idx = ex.submit(fetch_url, 'https://www.serebii.net/pokemonpokopia/favorites.shtml')
        f_sb_furn = ex.submit(parse_serebii_furniture_set)
        f_sb_basin = ex.submit(parse_serebii_pokedex_list, 'basinpokedex.shtml')
        f_sb_dazzling = ex.submit(parse_serebii_pokedex_list, 'dazzlingpokedex.shtml')
        f_sb_event = ex.submit(parse_serebii_pokedex_list, 'eventpokedex.shtml')
        f_sb_dlc_basin_items = ex.submit(parse_serebii_dlc_items, 'expansionpass/bubblybasin.shtml')
        f_sb_dlc_dazzling_items = ex.submit(parse_serebii_dlc_items, 'expansionpass/dazzlingdecorations.shtml')

        gt_favs = f_gt_fav.result()
        gt_items = f_gt_items.result()
        gt_pokes = f_gt_pokes.result()
        sb_fav_html = f_sb_fav_idx.result()
        sb_furn_set = f_sb_furn.result()
        sb_basin_set = f_sb_basin.result()
        sb_dazzling_set = f_sb_dazzling.result()
        sb_event_set = f_sb_event.result()
        sb_dlc_items = f_sb_dlc_basin_items.result() | f_sb_dlc_dazzling_items.result()
    print(f'[Serebii] Expansion Pass DLC tagged items: {len(sb_dlc_items)}')

    # Discover all Serebii favorite attribute IDs
    attr_ids = sorted(set(re.findall(r'/pokemonpokopia/favorites/([a-z0-9-]+)\.shtml', sb_fav_html)))
    print(f'[Serebii] Scraping {len(attr_ids)} favorite attribute pages...')

    attr_results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futures = {ex.submit(parse_serebii_single_favorite, aid): aid for aid in attr_ids}
        for fut in concurrent.futures.as_completed(futures):
            aid = futures[fut]
            try:
                attr_results.append(fut.result())
            except Exception as e:
                print(f'  [ERR] Failed {aid}: {e}')

    attr_results.sort(key=lambda x: x['id'])

    # 2. Aggregate unique items & unique Pokémon across all 43 attributes
    items_map = {}
    pokes_map = {}
    attributes_out = []

    for ar in attr_results:
        aid = ar['id']
        gt_f = gt_favs.get(norm_key(aid), {})
        name_zh = gt_f.get('nameZh') or ar['nameEn']
        slug = gt_f.get('slug') or aid

        attributes_out.append({
            'id': aid,
            'slug': slug,
            'nameZh': name_zh,
            'nameEn': ar['nameEn'],
            'icon': ATTR_ICONS.get(aid, '🏷️'),
            'itemCount': len(ar['items']),
            'pokemonCount': len(ar['pokemon']),
        })

        for it in ar['items']:
            iid = it['id']
            if iid not in items_map:
                gt_it = gt_items.get(norm_key(iid)) or gt_items.get(norm_key(it['nameEn'])) or {}
                extra_it = EXTRA_ITEMS_ZH.get(iid)
                cats = list(gt_it.get('categories') or [])
                if not cats and extra_it:
                    cats = [extra_it[1]]
                if not cats and iid in sb_furn_set:
                    cats = ['Furniture']
                primary_cat = cats[0] if cats else ('Furniture' if iid in sb_furn_set else 'Misc')

                items_map[iid] = {
                    'id': iid,
                    'nameZh': gt_it.get('nameZh') or (extra_it[0] if extra_it else it['nameEn']),
                    'nameEn': it['nameEn'],
                    'img': it['img'],
                    'cat': primary_cat,
                    'catZh': CAT_ZH.get(primary_cat, primary_cat),
                    'cats': cats,
                    'isFurniture': (iid in sb_furn_set) or ('Furniture' in cats) or ('Outdoor' in cats),
                    'isNew': bool(gt_it.get('isNew')) or (iid in sb_dlc_items) or (extra_it is not None),
                    'func': it['func'],
                    'desc': gt_it.get('descZh') or it['descEn'],
                    'obtain': gt_it.get('obtainZh') or [],
                    'recipe': gt_it.get('recipeZh') or [],
                    'attrs': [],
                }
            if aid not in items_map[iid]['attrs']:
                items_map[iid]['attrs'].append(aid)
            if it['func'] and not items_map[iid]['func']:
                items_map[iid]['func'] = it['func']

        for pk in ar['pokemon']:
            pid = pk['id']
            if pid not in pokes_map:
                # Try multiple normalization matches against GamerTW & EXTRA_POKEMON_ZH
                nk = norm_key(pid)
                nk_no_form = re.sub(r'form$', '', nk)
                gt_pk = (
                    gt_pokes.get(nk)
                    or gt_pokes.get(nk_no_form)
                    or gt_pokes.get(norm_key(pk['nameEn']))
                    or {}
                )
                name_zh = gt_pk.get('nameZh') or EXTRA_POKEMON_ZH.get(nk) or EXTRA_POKEMON_ZH.get(nk_no_form) or ''
                # Handle regional / form suffixes cleanly if base species matches
                if not name_zh:
                    for base_k, base_zh in EXTRA_POKEMON_ZH.items():
                        if nk.startswith(base_k) and len(base_k) >= 4:
                            name_zh = base_zh
                            break
                if not name_zh:
                    # Also try GamerTW prefix match for forms like "vivillon..."
                    for gk, gval in gt_pokes.items():
                        if len(gk) >= 5 and nk.startswith(gk):
                            name_zh = gval['nameZh']
                            break
                if not name_zh:
                    name_zh = pk['nameEn']

                # DLC classification
                if pid in sb_dazzling_set:
                    dlc = 'dlc_dazzling'
                elif pid in sb_basin_set:
                    dlc = 'dlc_basin'
                elif pid in sb_event_set:
                    dlc = 'event'
                else:
                    dlc = 'base'

                pokes_map[pid] = {
                    'id': pid,
                    'dex': pk['dex'],
                    'nameZh': name_zh,
                    'nameEn': pk['nameEn'],
                    'img': pk['img'] or gt_pk.get('img', ''),
                    'dlc': dlc,
                    'attrs': [],
                }
            if aid not in pokes_map[pid]['attrs']:
                pokes_map[pid]['attrs'].append(aid)

    # Sort items: furniture first, then by number of attributes desc, then name
    items_out = sorted(
        items_map.values(),
        key=lambda x: (0 if x['isFurniture'] else 1, -len(x['attrs']), x['nameZh'])
    )

    # Sort Pokémon: base -> dlc_basin -> dlc_dazzling -> event, then numeric dex
    dlc_order = {'base': 0, 'dlc_basin': 1, 'dlc_dazzling': 2, 'event': 3}

    def dex_num(d):
        m = re.search(r'(\d+)', str(d or ''))
        return int(m.group(1)) if m else 9999

    pokes_out = sorted(
        pokes_map.values(),
        key=lambda x: (dlc_order.get(x['dlc'], 9), dex_num(x['dex']), x['id'])
    )

    # Sort attributes by itemCount desc so most useful appear prominently, or keep zh/logical order
    attributes_out.sort(key=lambda x: (-x['itemCount'], x['nameZh']))

    # Diagnostics
    zh_matched_items = sum(1 for x in items_out if x['nameZh'] != x['nameEn'])
    zh_matched_pokes = sum(1 for x in pokes_out if x['nameZh'] != x['nameEn'])
    dlc_counts = {}
    for p in pokes_out:
        dlc_counts[p['dlc']] = dlc_counts.get(p['dlc'], 0) + 1

    print(f'\n=== Dataset Summary ===')
    print(f'Attributes: {len(attributes_out)}')
    print(f'Items with attributes: {len(items_out)} (zh-TW matched: {zh_matched_items}/{len(items_out)})')
    print(f'  Core Furniture / Outdoor: {sum(1 for x in items_out if x["isFurniture"])}')
    print(f'Pokémon with likes: {len(pokes_out)} (zh-TW matched: {zh_matched_pokes}/{len(pokes_out)})')
    print(f'  DLC breakdown: {dlc_counts}')

    unmatched_pokes = [p['id'] + '(' + p['nameEn'] + ')' for p in pokes_out if p['nameZh'] == p['nameEn']]
    if unmatched_pokes:
        print(f'  Unmatched Pokémon zh-TW ({len(unmatched_pokes)}): {unmatched_pokes[:25]}')

    unmatched_items = [i['id'] + '(' + i['nameEn'] + ')' for i in items_out if i['nameZh'] == i['nameEn']]
    if unmatched_items:
        print(f'  Unmatched Items zh-TW ({len(unmatched_items)}): {unmatched_items[:20]}')

    payload = {
        'updatedAt': date.today().isoformat(),
        'sources': ['Serebii.net (Pokémon Pokopia Datamine)', 'Pokopia Wiki zh-TW (gamertw.com)'],
        'attributes': attributes_out,
        'items': items_out,
        'pokemon': pokes_out,
    }

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))

    size_kb = os.path.getsize(OUT_PATH) / 1024
    print(f'Saved {OUT_PATH} ({size_kb:.1f} KB)')


if __name__ == '__main__':
    main()
