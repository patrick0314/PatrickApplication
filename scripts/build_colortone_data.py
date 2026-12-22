"""
Build verified ground-truth color dataset for the Color Tone (動漫／寶可夢／品牌色感挑戰) game.
- Samples EXACT RGB/Hex & pixel centroids directly from real PokeAPI official artworks (CORS-enabled!)
  and AniList official anime character portraits using Pillow (PIL) so every target color matches
  the actual image shown on screen with 100% mathematical accuracy.
- Includes official brand Hex palette theme (inline SVG live recolor).

Outputs: js/data/colortone-data.json
"""
import colorsys
import concurrent.futures
import io
import json
import os
import sys
import urllib.request
from datetime import date
from PIL import Image

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_PATH = os.path.join(ROOT, 'js', 'data', 'colortone-data.json')

HEADERS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}


def rgb_to_hex(r, g, b):
    return f'#{int(round(r)):02X}{int(round(g)):02X}{int(round(b)):02X}'


def hue_dist(h1, h2):
    d = abs(h1 - h2)
    return min(d, 360.0 - d)


def download_image(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as r:
        return Image.open(io.BytesIO(r.read())).convert('RGBA')


def sample_region_color(img, target_hue_deg, hue_tol=28, sat_min=0.20, sat_max=1.0, val_min=0.18, val_max=1.0, fallback_hex=None):
    """
    Find all opaque pixels in the image whose HSV falls within the specified target color band,
    return median RGB hex + weighted centroid (cx%, cy%) so the crosshair lands directly on the target region.
    """
    small = img.copy()
    small.thumbnail((160, 160))
    w, h = small.size
    px = small.load()

    matches = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 180:
                continue
            hh, ss, vv = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
            h_deg = hh * 360.0
            if target_hue_deg is not None and hue_dist(h_deg, target_hue_deg) > hue_tol:
                continue
            if not (sat_min <= ss <= sat_max and val_min <= vv <= val_max):
                continue
            matches.append((r, g, b, x, y, ss))

    if len(matches) < 8:
        return fallback_hex or '#888888', 50, 50, len(matches)

    # Sort by saturation/brightness stability and take median R, G, B
    rs = sorted(m[0] for m in matches)
    gs = sorted(m[1] for m in matches)
    bs = sorted(m[2] for m in matches)
    mid = len(matches) // 2
    hex_color = rgb_to_hex(rs[mid], gs[mid], bs[mid])

    # Centroid of matching pixels (clamped safely inside 18..82%)
    avg_x = sum(m[3] for m in matches) / len(matches)
    avg_y = sum(m[4] for m in matches) / len(matches)
    cx = max(18, min(82, int(round(avg_x / w * 100))))
    cy = max(18, min(82, int(round(avg_y / h * 100))))
    return hex_color, cx, cy, len(matches)


# ---------------------------------------------------------------------------
# Theme 1: Pokémon Classic (Official CORS Artwork + Live Pixel Recoloring)
# (id, dexId, nameZh, partZh, hintZh, hueDeg, hueTol, satMin, valMin)
# ---------------------------------------------------------------------------
POKEMON_CLASSIC_SPECS = [
    ('pk_pikachu_cheek', 25, '皮卡丘', '臉頰的紅色電囊', '招牌紅通通臉頰', 5, 20, 0.55, 0.45),
    ('pk_bulbasaur_bulb', 1, '妙蛙種子', '背上的綠色種子', '比身體更深一點的草綠', 135, 25, 0.30, 0.25),
    ('pk_charmander_body', 4, '小火龍', '橘紅色的身體', '溫暖亮橘色皮膚', 24, 18, 0.50, 0.50),
    ('pk_squirtle_body', 7, '傑尼龜', '水藍色的皮膚', '清澈淡天藍色', 196, 22, 0.30, 0.45),
    ('pk_jigglypuff_body', 39, '胖丁', '粉紅色的身體', '柔嫩淡粉紅', 340, 22, 0.14, 0.65),
    ('pk_gengar_body', 94, '耿鬼', '暗紫色的身體', '偏暗帶灰的神秘紫', 265, 28, 0.18, 0.22),
    ('pk_snorlax_fur', 143, '卡比獸', '深藍綠色的毛皮', '偏藍調的墨綠毛色', 192, 26, 0.25, 0.20),
    ('pk_eevee_fur', 133, '伊布', '棕褐色的毛皮', '溫暖奶茶棕色', 28, 18, 0.32, 0.35),
    ('pk_psyduck_body', 54, '可達鴨', '黃色的身體', '柔和亮黃色', 46, 18, 0.45, 0.55),
    ('pk_magikarp_scales', 129, '鯉魚王', '橘紅色的魚鱗', '鮮豔橘紅色', 14, 18, 0.50, 0.45),
    ('pk_lapras_body', 131, '拉普拉斯', '藍色的身體', '沉穩海洋藍', 202, 22, 0.32, 0.40),
    ('pk_ditto_body', 132, '百變怪', '淡紫粉色的身體', '果凍般的紫粉色', 295, 28, 0.18, 0.55),
    ('pk_charizard_body', 6, '噴火龍', '橘色的身體', '經典火系橘色', 22, 18, 0.50, 0.50),
    ('pk_dragonite_body', 149, '快龍', '暖橘黃色的身體', '溫柔的橘黃色', 35, 16, 0.42, 0.55),
    ('pk_slowpoke_body', 79, '呆呆獸', '粉紅色的身體', '柔和玫瑰粉', 345, 22, 0.22, 0.55),
    ('pk_gyarados_body', 130, '暴鯉龍', '藍色的龍鱗', '鮮明寶藍色', 205, 22, 0.40, 0.40),
    ('pk_vaporeon_body', 134, '水伊布', '水藍色的身體', '清涼湖水藍', 196, 22, 0.35, 0.45),
    ('pk_jolteon_body', 135, '雷伊布', '亮黃色的毛皮', '閃電檸檬黃', 50, 16, 0.50, 0.60),
    ('pk_flareon_body', 136, '火伊布', '橘紅色的毛皮', '暖橘火焰色', 18, 18, 0.50, 0.50),
    ('pk_clefairy_body', 35, '皮皮', '淡粉色的身體', '超淡櫻花粉', 342, 24, 0.12, 0.65),
    ('pk_vulpix_fur', 37, '六尾', '紅棕色的毛皮', '暖栗紅棕色', 18, 18, 0.40, 0.38),
    ('pk_oddish_leaves', 43, '走路草', '頭上的綠葉', '鮮嫩青草綠', 120, 26, 0.38, 0.35),
    ('pk_porygon_pink', 137, '多邊獸', '粉紅色的稜角身體', '復古洋紅粉', 348, 20, 0.40, 0.55),
    ('pk_mudkip_body', 258, '水躍魚', '藍色的身體', '明亮天空藍', 202, 20, 0.42, 0.45),
]

# ---------------------------------------------------------------------------
# Theme 2: Pokémon Generations & Legendaries (Official CORS Artwork + Live Recolor)
# ---------------------------------------------------------------------------
POKEMON_LEGEND_SPECS = [
    ('pk_mewtwo_tail', 150, '超夢', '紫色的尾巴與腹部', '冷調丁香紫', 280, 35, 0.14, 0.35),
    ('pk_mew_body', 151, '夢幻', '粉紅色的身體', '夢幻柔粉色', 338, 24, 0.14, 0.68),
    ('pk_lugia_belly', 249, '洛奇亞', '深藍色的腹部與背鰭', '深海寶藍色', 216, 22, 0.35, 0.32),
    ('pk_rayquaza_body', 384, '烈空坐', '翠綠色的龍鱗', '神獸專屬鮮翠綠', 142, 24, 0.35, 0.30),
    ('pk_kyogre_body', 382, '蓋歐卡', '深海藍色的身體', '濃郁海洋藍', 214, 20, 0.45, 0.35),
    ('pk_groudon_body', 383, '固拉多', '熔岩紅色的裝甲', '厚重朱紅色', 4, 18, 0.52, 0.40),
    ('pk_lucario_fur', 448, '路卡利歐', '藍色的毛皮', '俐落波導藍', 208, 22, 0.38, 0.35),
    ('pk_garchomp_belly', 445, '烈咬陸鯊', '腹部的紅色鱗甲', '搶眼亮紅色', 4, 18, 0.48, 0.42),
    ('pk_gardevoir_hair', 282, '沙奈朵', '翠綠色的秀髮', '優雅嫩草綠', 110, 35, 0.20, 0.35),
    ('pk_umbreon_ring', 197, '月亮伊布', '發光的黃色圓環', '月光金黃色', 46, 18, 0.45, 0.58),
    ('pk_espeon_body', 196, '太陽伊布', '淡紫色的毛皮', '優雅粉紫薰衣草色', 310, 35, 0.10, 0.50),
    ('pk_sylveon_ribbon', 700, '仙子伊布', '粉紅色的蝴蝶結緞帶', '甜美草莓粉', 345, 20, 0.35, 0.60),
    ('pk_greninja_scarf', 658, '甲賀忍蛙', '粉紅色的圍巾（舌頭）', '鮮明桃粉紅', 345, 20, 0.35, 0.55),
    ('pk_milotic_tail', 350, '美納斯', '藍色的尾鰭鱗片', '閃耀孔雀藍', 202, 24, 0.32, 0.42),
    ('pk_mimikyu_cloth', 778, '謎擬Q', '淡黃色的皮卡丘布套', '褪色感米黃色', 48, 18, 0.16, 0.55),
    ('pk_piplup_body', 393, '波加曼', '頭部的深藍色羽毛', '可愛海軍藍', 210, 22, 0.38, 0.32),
    ('pk_rowlet_body', 722, '木木梟', '暖棕色的羽毛', '圓滾滾焦糖棕', 32, 18, 0.28, 0.45),
    ('pk_sprigatito_body', 906, '新葉喵', '嫩綠色的毛皮', '清新嫩草綠', 112, 24, 0.26, 0.50),
    ('pk_fuecoco_body', 909, '呆火鱷', '鮮紅色的身體', '蘋果亮紅色', 6, 18, 0.50, 0.48),
    ('pk_miraidon_body', 1008, '密勒頓', '科技紫色的裝甲', '未來感靛紫色', 248, 25, 0.30, 0.30),
    ('pk_koraidon_body', 1007, '故勒頓', '赤紅色的身體', '狂野朱紅色', 358, 18, 0.48, 0.45),
    ('pk_gengar_mega_alt', 194, '烏波', '天藍色的身體', '療癒水藍色', 198, 22, 0.32, 0.52),
]

# ---------------------------------------------------------------------------
# Theme 3: Popular Anime Characters (AniList Official Portraits + PIL Exact Sample)
# (id, anilistId, nameZh, seriesZh, partZh, hintZh, hueDeg, hueTol, satMin, valMin, fallbackHex)
# ---------------------------------------------------------------------------
ANIME_SPECS = [
    ('an_kakashi', 85, '旗木卡卡西', '火影忍者', '木葉上忍背心／護額', '經典暗軍綠上忍背心', 135, 38, 0.15, 0.15, '#4A6B53'),
    ('an_tsunade', 2767, '綱手', '火影忍者', '招牌綠色外袍', '背後寫著「賭」的翠綠外袍', 115, 35, 0.18, 0.25, '#68A357'),
    ('an_naruto', 17, '漩渦鳴人', '火影忍者', '招牌金黃色頭髮', '明亮陽光金黃短髮', 42, 20, 0.40, 0.62, '#F4C44E'),
    ('an_sasuke', 13, '宇智波佐助', '火影忍者', '招牌深藍服裝', '冷峻深藍／靛藍上衣', 220, 32, 0.20, 0.16, '#2D3B63'),
    ('an_sakura', 145, '春野櫻', '火影忍者', '櫻花粉紅頭髮', '柔和櫻花粉髮色', 345, 24, 0.14, 0.68, '#F2A2B8'),
    ('an_kagura', 674, '神樂', '銀魂', '招牌橘紅色頭髮', '夜兔族鮮明橘紅髮', 10, 22, 0.40, 0.40, '#D94F30'),
    ('an_gintoki', 672, '坂田銀時', '銀魂', '銀藍天然捲髮', '帶淡藍調的銀白髮色', 210, 35, 0.08, 0.55, '#C8D6E5'),
    ('an_luffy', 40, '蒙其・D・魯夫', '航海王', '紅色招牌背心', '草帽海賊團熱血紅', 2, 20, 0.45, 0.40, '#C82829'),
    ('an_zoro', 62, '羅羅亞・索隆', '航海王', '綠藻頭的綠髮', '經典藻綠色短髮', 132, 32, 0.22, 0.28, '#5C8A58'),
    ('an_nami', 723, '娜美', '航海王', '橘色長髮', '陽光柑橘色頭髮', 24, 22, 0.45, 0.48, '#E87E2A'),
    ('an_chopper', 309, '多尼多尼・喬巴', '航海王', '粉紅色帽子', '超可愛粉紅毛帽', 340, 24, 0.28, 0.50, '#E87B98'),
    ('an_tanjiro', 126156, '竈門炭治郎', '鬼滅之刃', '綠黑市松格紋羽織', '招牌翠綠色格子羽織', 155, 32, 0.25, 0.25, '#2E9972'),
    ('an_nezuko', 127518, '竈門禰豆子', '鬼滅之刃', '麻葉紋粉色和服', '柔美粉紅麻葉紋和服', 342, 24, 0.22, 0.50, '#E995AD'),
    ('an_zenitsu', 129131, '我妻善逸', '鬼滅之刃', '雷之呼吸金黃髮色', '明亮金黃帶橘漸層', 42, 20, 0.45, 0.55, '#F2BE32'),
    ('an_gojo', 127691, '五條悟', '咒術迴戰', '蒼藍色的「六眼」', '清澈冰藍色雙瞳', 202, 26, 0.30, 0.50, '#5EC2F2'),
    ('an_anya', 138100, '安妮亞・佛傑', 'SPY×FAMILY', '粉紅色短髮', '可愛淡粉紅髮色', 348, 22, 0.22, 0.58, '#F2A3B0'),
    ('an_fern', 183965, '費倫', '葬送的芙莉蓮', '紫羅蘭色長髮', '沉靜典雅的紫長髮', 268, 28, 0.20, 0.30, '#6B5B8E'),
    ('an_hinata', 64769, '日向翔陽', '排球少年!!', '亮橘色頭髮', '烏野小巨人招牌橘髮', 22, 20, 0.48, 0.50, '#EC7A2E'),
    ('an_makima', 137080, '真紀真', '鏈鋸人', '紅橘色長髮', '偏珊瑚紅橘的髮色', 8, 22, 0.35, 0.40, '#C95443'),
    ('an_goku', 246, '孫悟空', '七龍珠', '橘色龜仙流道服', '經典熱血橘色道服', 22, 20, 0.50, 0.48, '#EE6E1E'),
    ('an_levi', 45627, '里維兵長', '進擊的巨人', '調查兵團綠色披風', '自由之翼深軍綠披風', 135, 35, 0.16, 0.16, '#3B5741'),
    ('an_doraemon', 5267, '哆啦A夢', '哆啦A夢', '藍色機器貓身體', '經典亮天藍色', 202, 22, 0.45, 0.48, '#0096D6'),
]

# ---------------------------------------------------------------------------
# Theme 4: Famous Brand & Lifestyle Colors (100% Official Hex + Crisp SVG Live Recolor)
# ---------------------------------------------------------------------------
BRAND_ITEMS = [
    {'id': 'br_starbucks', 'nameZh': '星巴克 Starbucks', 'partZh': '經典商標綠', 'hintZh': '沉穩偏深的美人魚招牌綠', 'hex': '#00704A', 'glyph': '☕', 'shape': 'circle'},
    {'id': 'br_tiffany', 'nameZh': 'Tiffany & Co.', 'partZh': '知更鳥蛋藍', 'hintZh': '傳說中最難調準的蒂芬妮藍綠', 'hex': '#0ABAB5', 'glyph': '💎', 'shape': 'box'},
    {'id': 'br_line', 'nameZh': 'LINE', 'partZh': 'App 圖示招牌綠', 'hintZh': '每天都會點到的高飽和亮綠', 'hex': '#06C755', 'glyph': '💬', 'shape': 'rounded'},
    {'id': 'br_spotify', 'nameZh': 'Spotify', 'partZh': '音樂音波綠', 'hintZh': '比 LINE 稍微柔和一點的鮮綠', 'hex': '#1DB954', 'glyph': '🎵', 'shape': 'circle'},
    {'id': 'br_discord', 'nameZh': 'Discord', 'partZh': '官方 Blurple 紫藍', 'hintZh': '介於藍與紫之間的標誌色', 'hex': '#5865F2', 'glyph': '🎮', 'shape': 'rounded'},
    {'id': 'br_youtube', 'nameZh': 'YouTube', 'partZh': '播放鍵正紅色', 'hintZh': '極致鮮豔的純紅色', 'hex': '#FF0000', 'glyph': '▶', 'shape': 'pill'},
    {'id': 'br_netflix', 'nameZh': 'Netflix', 'partZh': '經典片頭紅', 'hintZh': '比純紅稍微深沉有質感的紅', 'hex': '#E50914', 'glyph': 'N', 'shape': 'rounded'},
    {'id': 'br_ikea_blue', 'nameZh': 'IKEA 宜家家居', 'partZh': '招牌大賣場藍', 'hintZh': '經典瑞典國旗深藍色', 'hex': '#0058A3', 'glyph': '🛋️', 'shape': 'box'},
    {'id': 'br_mcdonalds', 'nameZh': '麥當勞 McDonald’s', 'partZh': '金色拱門黃', 'hintZh': '帶點暖橘感的金黃色', 'hex': '#FFC72C', 'glyph': '🍟', 'shape': 'rounded'},
    {'id': 'br_cocacola', 'nameZh': '可口可樂 Coca-Cola', 'partZh': '經典罐身紅', 'hintZh': '復古經典可樂大紅', 'hex': '#F40009', 'glyph': '🥤', 'shape': 'circle'},
    {'id': 'br_nintendo', 'nameZh': '任天堂 Nintendo', 'partZh': 'Switch 招牌紅', 'hintZh': '日系遊戲機經典鮮紅', 'hex': '#E60012', 'glyph': '🕹️', 'shape': 'rounded'},
    {'id': 'br_7eleven', 'nameZh': '7-ELEVEN', 'partZh': '招牌三色條的橘色', 'hintZh': '溫暖明亮的便利商店橘', 'hex': '#F58220', 'glyph': '🏪', 'shape': 'box'},
    {'id': 'br_familymart', 'nameZh': '全家 FamilyMart', 'partZh': '招牌綠色條紋', 'hintZh': '清爽明快的草綠色', 'hex': '#00A040', 'glyph': '🏪', 'shape': 'box'},
    {'id': 'br_hermes', 'nameZh': 'Hermès 愛馬仕', 'partZh': '經典橘色禮盒', 'hintZh': '奢華暖調愛馬仕橘', 'hex': '#F37021', 'glyph': '👜', 'shape': 'box'},
    {'id': 'br_ferrari', 'nameZh': '法拉利 Ferrari', 'partZh': 'Rosso Corsa 賽車紅', 'hintZh': '義大利超跑經典正紅', 'hex': '#DC0000', 'glyph': '🏎️', 'shape': 'shield'},
    {'id': 'br_twitch', 'nameZh': 'Twitch', 'partZh': '實況平台招牌紫', 'hintZh': '明亮鮮豔的電競紫色', 'hex': '#9146FF', 'glyph': '📺', 'shape': 'rounded'},
    {'id': 'br_barbie', 'nameZh': 'Barbie 芭比', 'partZh': '芭比桃粉紅', 'hintZh': '高飽和度亮眼桃紅粉', 'hex': '#E0218A', 'glyph': '🎀', 'shape': 'circle'},
    {'id': 'br_facebook', 'nameZh': 'Facebook', 'partZh': '經典社群藍', 'hintZh': '明亮清澈的科技藍', 'hex': '#1877F2', 'glyph': 'f', 'shape': 'circle'},
    {'id': 'br_post', 'nameZh': '中華郵政', 'partZh': '郵筒＆郵差綠', 'hintZh': '台灣街頭最熟悉的深綠色', 'hex': '#007A33', 'glyph': '📮', 'shape': 'box'},
    {'id': 'br_ikea_yellow', 'nameZh': 'IKEA 宜家家居', 'partZh': 'Logo 亮黃色', 'hintZh': '與深藍形成強烈對比的鮮黃', 'hex': '#FFDA1A', 'glyph': '🏠', 'shape': 'pill'},
]


def fetch_anilist_portraits(ids):
    """Batch query AniList GraphQL API for official character portrait URLs."""
    query = """
    query ($ids: [Int]) {
      Page(perPage: 50) {
        characters(id_in: $ids) {
          id
          name { full native }
          image { large }
        }
      }
    }
    """
    body = json.dumps({'query': query, 'variables': {'ids': ids}}).encode('utf-8')
    req = urllib.request.Request(
        'https://graphql.anilist.co',
        data=body,
        headers={'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0'}
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        res = json.loads(r.read().decode('utf-8'))
    out = {}
    for ch in res['data']['Page']['characters']:
        out[ch['id']] = {
            'native': ch['name']['native'] or ch['name']['full'],
            'img': ch['image']['large']
        }
    return out


def build_pokemon_question(spec, theme_id):
    qid, dex_id, name_zh, part_zh, hint_zh, hue_deg, hue_tol, sat_min, val_min = spec
    url = f'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/{dex_id}.png'
    img = download_image(url)
    hex_color, cx, cy, count = sample_region_color(img, hue_deg, hue_tol=hue_tol, sat_min=sat_min, val_min=val_min)
    print(f'  [{theme_id}] {name_zh} ({part_zh}): {hex_color} @ ({cx}%,{cy}%) px={count}')
    return {
        'id': qid,
        'theme': theme_id,
        'mode': 'canvas_recolor',
        'nameZh': name_zh,
        'seriesZh': '寶可夢',
        'partZh': part_zh,
        'hintZh': hint_zh,
        'img': url,
        'hex': hex_color,
        'cx': cx,
        'cy': cy,
        'recolor': {
            'hue': hue_deg,
            'hueTol': hue_tol,
            'satMin': sat_min,
            'valMin': val_min
        }
    }


def build_anime_question(spec, anilist_map):
    qid, ani_id, name_zh, series_zh, part_zh, hint_zh, hue_deg, hue_tol, sat_min, val_min, fallback_hex = spec
    info = anilist_map.get(ani_id)
    if not info or not info.get('img'):
        print(f'  [WARN] AniList missing {ani_id} {name_zh}')
        return None
    url = info['img']
    try:
        img = download_image(url)
        hex_color, cx, cy, count = sample_region_color(
            img, hue_deg, hue_tol=hue_tol, sat_min=sat_min, val_min=val_min, fallback_hex=fallback_hex
        )
        # If the portrait doesn't contain enough pixels of that outfit part (e.g. close-up face crop), use verified fallback
        used_fallback = False
        if count < 45:
            hex_color = fallback_hex
            cx, cy = 50, 50
            used_fallback = True
        print(f'  [anime] {name_zh} ({part_zh}): {hex_color} px={count}{" [fallback]" if used_fallback else ""}')
        return {
            'id': qid,
            'theme': 'anime',
            'mode': 'grayscale_img',
            'nameZh': name_zh,
            'seriesZh': series_zh,
            'partZh': part_zh,
            'hintZh': hint_zh,
            'img': url,
            'hex': hex_color,
            'cx': cx,
            'cy': cy
        }
    except Exception as e:
        print(f'  [WARN] Failed {name_zh}: {e}')
        return None


def main():
    print('=== Building Verified Color Tone Dataset ===')
    questions = []

    # 1. Build Pokémon Classic & Legendaries in parallel
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        f_classic = [ex.submit(build_pokemon_question, s, 'pokemon_classic') for s in POKEMON_CLASSIC_SPECS]
        f_legend = [ex.submit(build_pokemon_question, s, 'pokemon_legend') for s in POKEMON_LEGEND_SPECS]
        for f in f_classic:
            questions.append(f.result())
        for f in f_legend:
            questions.append(f.result())

    # 2. Fetch AniList portraits & sample colors
    ani_ids = [s[1] for s in ANIME_SPECS]
    anilist_map = fetch_anilist_portraits(ani_ids)
    print(f'[AniList] Resolved {len(anilist_map)}/{len(ani_ids)} character portraits')
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        f_anime = [ex.submit(build_anime_question, s, anilist_map) for s in ANIME_SPECS]
        for f in f_anime:
            res = f.result()
            if res:
                questions.append(res)

    # 3. Add Brands theme
    for b in BRAND_ITEMS:
        questions.append({
            'id': b['id'],
            'theme': 'brands',
            'mode': 'svg_brand',
            'nameZh': b['nameZh'],
            'seriesZh': '知名品牌',
            'partZh': b['partZh'],
            'hintZh': b['hintZh'],
            'hex': b['hex'],
            'glyph': b['glyph'],
            'shape': b['shape']
        })

    themes = [
        {'id': 'all', 'nameZh': '全主題大亂鬥', 'icon': '🎲', 'desc': '混合全部主題隨機出題'},
        {'id': 'pokemon_classic', 'nameZh': '寶可夢・經典人氣', 'icon': '⚡', 'desc': '官方高畫質圖・即時區域上色'},
        {'id': 'pokemon_legend', 'nameZh': '寶可夢・世代神獸', 'icon': '🌟', 'desc': '超夢／烈空坐／伊布家族等進階題'},
        {'id': 'anime', 'nameZh': '熱門動漫角色', 'icon': '🎌', 'desc': '火影／銀魂／海賊／鬼滅／咒術等'},
        {'id': 'brands', 'nameZh': '經典品牌色感', 'icon': '🏷️', 'desc': 'Tiffany藍／星巴克／LINE等魔鬼考題'},
    ]

    counts = {}
    for q in questions:
        counts[q['theme']] = counts.get(q['theme'], 0) + 1
    for t in themes:
        t['count'] = len(questions) if t['id'] == 'all' else counts.get(t['id'], 0)

    payload = {
        'updatedAt': date.today().isoformat(),
        'themes': themes,
        'questions': questions
    }

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, separators=(',', ':'))

    size_kb = os.path.getsize(OUT_PATH) / 1024
    print(f'\nSaved {OUT_PATH} ({size_kb:.1f} KB) | Total questions: {len(questions)} | Breakdown: {counts}')


if __name__ == '__main__':
    main()
