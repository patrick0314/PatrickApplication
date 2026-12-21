#!/usr/bin/env python3
"""
Pokémon Centers Worldwide (全世界寶可夢中心) Official Data Fetcher
Fetches all official permanent Pokémon Centers, Pokémon Stores, and Pokémon Cafes
worldwide directly from https://shop.pokemon.co.jp/ja/shop/
Outputs: js/data/pokecenters-data.json
"""

import concurrent.futures
import datetime
import html as html_lib
import json
import os
import re
import sys
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}

# Curated Traditional Chinese metadata, region grouping, mascot Pokémon, and verified coordinates fallback
STORE_META = {
    # --- 日本：北海道・東北 ---
    "pokemoncenter-sapporo": {
        "nameZh": "寶可夢中心 札幌",
        "country": "JP", "countryZh": "日本", "region": "jp_hokkaido_tohoku", "regionZh": "日本・北海道東北",
        "cityZh": "北海道 札幌市", "buildingZh": "大丸札幌店 8F", "mascots": "阿羅拉六尾・皮卡丘・木木梟"
    },
    "pokemoncenter-tohoku": {
        "nameZh": "寶可夢中心 東北",
        "country": "JP", "countryZh": "日本", "region": "jp_hokkaido_tohoku", "regionZh": "日本・北海道東北",
        "cityZh": "宮城縣 仙台市", "buildingZh": "仙台 PARCO 本館 3F", "mascots": "比克提尼・皮卡丘・厄鬼椪"
    },
    "pokemonstore-new-chitose-airport": {
        "nameZh": "寶可夢商店 新千歲機場店",
        "country": "JP", "countryZh": "日本", "region": "jp_hokkaido_tohoku", "regionZh": "日本・北海道東北",
        "cityZh": "北海道 千歲市", "buildingZh": "新千歲機場國內線航廈 2F", "mascots": "機長皮卡丘"
    },

    # --- 日本：關東 ---
    "pokemoncenter-megatokyo": {
        "nameZh": "寶可夢中心 MEGA TOKYO",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "東京都 池袋", "buildingZh": "太陽城 alpa 2F", "mascots": "密勒頓・皮卡丘・超級噴火龍Y"
    },
    "pokemoncenter-shibuya": {
        "nameZh": "寶可夢中心 澀谷",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "東京都 澀谷", "buildingZh": "澀谷 PARCO 6F", "mascots": "超夢・塗鴉皮卡丘"
    },
    "pokemoncenter-tokyodx": {
        "nameZh": "寶可夢中心 TOKYO DX",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "東京都 日本橋", "buildingZh": "日本橋高島屋 S.C. 東館 5F", "mascots": "卡比獸・皮卡丘・夢幻"
    },
    "pokemoncenter-skytreetown": {
        "nameZh": "寶可夢中心 晴空塔",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "東京都 墨田區", "buildingZh": "東京晴空街道 東館 5F", "mascots": "烈空坐・皮卡丘"
    },
    "pokemoncenter-tokyobay": {
        "nameZh": "寶可夢中心 TOKYO-BAY",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "千葉縣 船橋市", "buildingZh": "LaLaport TOKYO-BAY 西館 2F", "mascots": "皮卡丘・瑪力露・電龍"
    },
    "pokemoncenter-yokohama": {
        "nameZh": "寶可夢中心 橫濱",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "神奈川縣 橫濱市", "buildingZh": "丸井百貨橫濱 8F", "mascots": "蓋歐卡・皮卡丘・波加曼"
    },
    "pokemoncenter-yokohama-satellite": {
        "nameZh": "寶可夢中心 橫濱衛星店",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "神奈川縣 橫濱市", "buildingZh": "相鐵 JOINUS 2F", "mascots": "皮卡丘"
    },
    "pokemonstore-tokyo-station": {
        "nameZh": "寶可夢商店 東京車站店",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "東京都 千代田區", "buildingZh": "東京車站一番街 B1F", "mascots": "站長皮卡丘"
    },
    "pokemonstore-narita-airport": {
        "nameZh": "寶可夢商店 成田機場店",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "千葉縣 成田市", "buildingZh": "成田國際機場 第2航廈 4F", "mascots": "機長皮卡丘"
    },
    "pokemonstore-outlet-kisarazu": {
        "nameZh": "寶可夢商店 木更津 Outlet 店",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "千葉縣 木更津市", "buildingZh": "MITSUI OUTLET PARK 木更津", "mascots": "皮卡丘"
    },
    "pokemoncafe-tokyo": {
        "nameZh": "寶可夢咖啡廳 TOKYO",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "東京都 日本橋", "buildingZh": "日本橋高島屋 S.C. 東館 5F", "mascots": "廚師皮卡丘・伊布"
    },
    "pokemoncafe-pikachusweets": {
        "nameZh": "Pikachu Sweets 甜點外帶店",
        "country": "JP", "countryZh": "日本", "region": "jp_kanto", "regionZh": "日本・關東",
        "cityZh": "東京都 池袋", "buildingZh": "太陽城 alpa 2F", "mascots": "甜點師皮卡丘"
    },

    # --- 日本：中部・北陸 ---
    "pokemoncenter-nagoya": {
        "nameZh": "寶可夢中心 名古屋",
        "country": "JP", "countryZh": "日本", "region": "jp_chubu", "regionZh": "日本・中部北陸",
        "cityZh": "愛知縣 名古屋市", "buildingZh": "名古屋 PARCO 東館 2F", "mascots": "時拉比・皮卡丘・金色鯉魚王"
    },
    "pokemoncenter-kanazawa": {
        "nameZh": "寶可夢中心 金澤",
        "country": "JP", "countryZh": "日本", "region": "jp_chubu", "regionZh": "日本・中部北陸",
        "cityZh": "石川縣 金澤市", "buildingZh": "金澤 FORUS 5F", "mascots": "美納斯・皮卡丘・淚眼蜥"
    },
    "pokemonstore-gotemba": {
        "nameZh": "寶可夢商店 御殿場 Outlet 店",
        "country": "JP", "countryZh": "日本", "region": "jp_chubu", "regionZh": "日本・中部北陸",
        "cityZh": "靜岡縣 御殿場市", "buildingZh": "御殿場 Premium Outlets", "mascots": "皮卡丘"
    },

    # --- 日本：關西 ---
    "pokemoncenter-kyoto": {
        "nameZh": "寶可夢中心 京都",
        "country": "JP", "countryZh": "日本", "region": "jp_kansai", "regionZh": "日本・關西",
        "cityZh": "京都府 京都市", "buildingZh": "SUINA 室町 2F", "mascots": "鳳王・皮卡丘・舞伎皮卡丘"
    },
    "pokemoncenter-osaka": {
        "nameZh": "寶可夢中心 大阪",
        "country": "JP", "countryZh": "日本", "region": "jp_kansai", "regionZh": "日本・關西",
        "cityZh": "大阪府 梅田", "buildingZh": "大丸梅田店 / LUCUA South 13F", "mascots": "故勒頓・皮卡丘・喵喵"
    },
    "pokemoncenter-osakadx": {
        "nameZh": "寶可夢中心 大阪 DX",
        "country": "JP", "countryZh": "日本", "region": "jp_kansai", "regionZh": "日本・關西",
        "cityZh": "大阪府 心齋橋", "buildingZh": "大丸心齋橋店 本館 9F", "mascots": "火焰鳥・急凍鳥・閃電鳥・皮卡丘"
    },
    "pokemoncafe-osaka": {
        "nameZh": "寶可夢咖啡廳 OSAKA",
        "country": "JP", "countryZh": "日本", "region": "jp_kansai", "regionZh": "日本・關西",
        "cityZh": "大阪府 心齋橋", "buildingZh": "大丸心齋橋店 本館 9F", "mascots": "廚師皮卡丘"
    },

    # --- 日本：中國・四國・九州・沖繩 ---
    "pokemoncenter-hiroshima": {
        "nameZh": "寶可夢中心 廣島",
        "country": "JP", "countryZh": "日本", "region": "jp_west_south", "regionZh": "日本・中國四國九州",
        "cityZh": "廣島縣 廣島市", "buildingZh": "廣島車站 ekie 2F", "mascots": "紅色暴鯉龍・皮卡丘"
    },
    "pokemoncenter-kagawa": {
        "nameZh": "寶可夢中心 香川",
        "country": "JP", "countryZh": "日本", "region": "jp_west_south", "regionZh": "日本・中國四國九州",
        "cityZh": "香川縣 高松市", "buildingZh": "丸龜町 GREEN 東館 1F", "mascots": "呆呆獸・皮卡丘"
    },
    "pokemoncenter-fukuoka": {
        "nameZh": "寶可夢中心 福岡",
        "country": "JP", "countryZh": "日本", "region": "jp_west_south", "regionZh": "日本・中國四國九州",
        "cityZh": "福岡縣 福岡市", "buildingZh": "博多丸井 (Hakata Marui) 2F", "mascots": "拉帝亞斯・拉帝歐斯・皮卡丘"
    },
    "pokemoncenter-okinawa": {
        "nameZh": "寶可夢中心 沖繩",
        "country": "JP", "countryZh": "日本", "region": "jp_west_south", "regionZh": "日本・中國四國九州",
        "cityZh": "沖繩縣 北中城村", "buildingZh": "AEON MALL 沖繩來客夢 1F", "mascots": "風速狗・皮卡丘"
    },

    # --- 海外常設店（台灣・新加坡・泰國） ---
    "pokemoncenter-taipei": {
        "nameZh": "寶可夢中心 台北 (TAIPEI)",
        "country": "TW", "countryZh": "台灣", "region": "overseas_tw", "regionZh": "台灣",
        "cityZh": "台北市 信義區", "buildingZh": "新光三越台北信義新天地 A11 3F", "mascots": "快龍・皮卡丘",
        "overrideCoords": (25.03618, 121.56742)
    },
    "pokemoncenter-singapore": {
        "nameZh": "寶可夢中心 新加坡 (SINGAPORE)",
        "country": "SG", "countryZh": "新加坡", "region": "overseas_sg", "regionZh": "新加坡",
        "cityZh": "新加坡 樟宜", "buildingZh": "星耀樟宜 (Jewel Changi Airport) #04-201", "mascots": "拉普拉斯・時拉比・皮卡丘",
        "overrideCoords": (1.360208, 103.989757)
    },
    "pokemoncenter-bangkok": {
        "nameZh": "寶可夢中心 曼谷 (BANGKOK)",
        "country": "TH", "countryZh": "泰國", "region": "overseas_th", "regionZh": "泰國",
        "cityZh": "泰國 曼谷", "buildingZh": "centralwOrld 6F", "mascots": "皮卡丘・太陽伊布・月亮伊布"
    },
}


def fetch_text(url, timeout=20):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="ignore")


def discover_slugs():
    html = fetch_text("https://shop.pokemon.co.jp/ja/shop/pokemoncenter-sapporo/")
    raw = sorted(set(re.findall(r'href="/ja/shop/((?:pokemoncenter|pokemonstore|pokemoncafe)-[a-z0-9-]+)/"', html)))
    return raw


def parse_store(slug):
    url = f"https://shop.pokemon.co.jp/ja/shop/{slug}/"
    html = fetch_text(url)

    # Category
    if slug.startswith("pokemoncenter-"):
        kind = "center"
    elif slug.startswith("pokemonstore-"):
        kind = "store"
    else:
        kind = "cafe"

    # Official title
    t_match = re.search(r'<title>(.*?)</title>', html, re.S)
    name_ja = html_lib.unescape(t_match.group(1).split("|")[0].strip()) if t_match else slug

    # Official JSON-LD
    street_addr = ""
    hero_img = ""
    country_code = "JP"
    ld_blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S)
    for blk in ld_blocks:
        try:
            obj = json.loads(blk.strip())
            if isinstance(obj, dict) and obj.get("@type") == "Store":
                addr_obj = obj.get("address") or {}
                street_addr = (addr_obj.get("streetAddress") or "").strip()
                country_code = (addr_obj.get("addressCountry") or "JP").strip()
                hero_img = (obj.get("image") or "").strip()
                break
        except Exception:
            pass

    # Logo (fallback to Yokohama logo for Yokohama Satellite)
    logo_m = re.search(r'(/images/logos/logo-[a-z0-9-]+\.(?:webp|png|jpg))', html)
    logo_url = f"https://shop.pokemon.co.jp{logo_m.group(1)}" if logo_m else ""
    if not logo_url and slug == "pokemoncenter-yokohama-satellite":
        logo_url = "https://shop.pokemon.co.jp/images/logos/logo-pokemoncenter-yokohama.webp"

    # Hero image fallback
    if not hero_img:
        mv_m = re.search(r'(/ja/shop/' + re.escape(slug) + r'/[^"\']*mv[^"\']+\.(?:webp|png|jpg))', html)
        if mv_m:
            hero_img = f"https://shop.pokemon.co.jp{mv_m.group(1)}"

    # Exact GPS coordinates from embedded Google Maps URL
    lat, lng = None, None
    # Prefer exact pin (!3dLAT!4dLNG) if present, else map center (!2dLNG!3dLAT)
    pin_m = re.search(r'!3d([-+]?\d+\.\d+)!4d([-+]?\d+\.\d+)', html)
    center_m = re.search(r'!2d([-+]?\d+\.\d+)!3d([-+]?\d+\.\d+)', html)
    if pin_m:
        lat = round(float(pin_m.group(1)), 6)
        lng = round(float(pin_m.group(2)), 6)
    elif center_m:
        lng = round(float(center_m.group(1)), 6)
        lat = round(float(center_m.group(2)), 6)

    meta = STORE_META.get(slug, {})
    if "overrideCoords" in meta:
        lat, lng = meta["overrideCoords"]

    # Extract opening hours if cleanly available
    hours = ""
    hrs_m = re.search(r'営業時間.*?<dd[^>]*>(.*?)</dd>', html, re.S)
    if hrs_m:
        raw_h = html_lib.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', hrs_m.group(1))).strip())
        hours = raw_h.split("※")[0].strip()[:80]

    return {
        "id": slug,
        "kind": kind,
        "nameZh": meta.get("nameZh", name_ja),
        "nameJa": name_ja,
        "country": meta.get("country", country_code),
        "countryZh": meta.get("countryZh", "日本" if country_code == "JP" else country_code),
        "region": meta.get("region", "jp_other"),
        "regionZh": meta.get("regionZh", "其他"),
        "cityZh": meta.get("cityZh", ""),
        "buildingZh": meta.get("buildingZh", ""),
        "mascots": meta.get("mascots", "皮卡丘"),
        "address": street_addr,
        "hours": hours,
        "lat": lat,
        "lng": lng,
        "logo": logo_url,
        "hero": hero_img,
        "officialUrl": url
    }


def main():
    slugs = discover_slugs()
    print(f"Discovered {len(slugs)} official Pokémon shops worldwide.")
    stores = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = {ex.submit(parse_store, s): s for s in slugs}
        for f in concurrent.futures.as_completed(futs):
            slug = futs[f]
            try:
                stores.append(f.result())
            except Exception as e:
                print(f"Error parsing {slug}: {e}")

    # Sort nicely: Centers first (Overseas Taiwan/SG/TH + Japan North->South), then Stores, then Cafes
    order_list = list(STORE_META.keys())
    stores.sort(key=lambda s: (order_list.index(s["id"]) if s["id"] in order_list else 999, s["id"]))

    out = {
        "updatedAt": datetime.date.today().isoformat(),
        "count": len(stores),
        "centers": stores
    }

    out_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "js", "data", "pokecenters-data.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as fp:
        json.dump(out, fp, ensure_ascii=False, indent=2)

    missing_coords = [s["id"] for s in stores if s["lat"] is None or s["lng"] is None]
    missing_logo = [s["id"] for s in stores if not s["logo"]]
    print(f"Saved {len(stores)} official locations to {out_path}")
    print(f"Missing coords: {missing_coords} | Missing logo: {missing_logo}")
    for s in stores:
        print(f"  [{s['kind']:6s}] {s['country']} | {s['nameZh']} | ({s['lat']}, {s['lng']}) | logo={'OK' if s['logo'] else 'NO'} | hero={'OK' if s['hero'] else 'NO'}")


if __name__ == "__main__":
    main()
