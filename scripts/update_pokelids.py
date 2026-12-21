#!/usr/bin/env python3
"""
Poké Lids (寶可夢井蓋 / ポケふた) Official Data Fetcher
Fetches all official Poké Lids from https://local.pokemon.jp/manhole/
and combines them with official Traditional Chinese / Japanese / English Pokémon names from PokeAPI.
Outputs: js/data/pokelids-data.json
"""

import concurrent.futures
import csv
import datetime
import html as html_lib
import io
import json
import os
import re
import sys
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}

# Area mapping (matching local.pokemon.jp/manhole/area/1..6, split Hokkaido/Tohoku & Chugoku/Shikoku cleanly)
PREF_META = {
    # 北海道
    "hokkaido":  ("hokkaido", "北海道", "北海道"),
    # 東北
    "aomori":    ("tohoku", "青森縣", "青森県"),
    "iwate":     ("tohoku", "岩手縣", "岩手県"),
    "miyagi":    ("tohoku", "宮城縣", "宮城県"),
    "akita":     ("tohoku", "秋田縣", "秋田県"),
    "yamagata":  ("tohoku", "山形縣", "山形県"),
    "fukushima": ("tohoku", "福島縣", "福島県"),
    # 關東
    "ibaraki":   ("kanto", "茨城縣", "茨城県"),
    "tochigi":   ("kanto", "栃木縣", "栃木県"),
    "gunma":     ("kanto", "群馬縣", "群馬県"),
    "saitama":   ("kanto", "埼玉縣", "埼玉県"),
    "chiba":     ("kanto", "千葉縣", "千葉県"),
    "tokyo":     ("kanto", "東京都", "東京都"),
    "kanagawa":  ("kanto", "神奈川縣", "神奈川県"),
    # 中部
    "niigata":   ("chubu", "新潟縣", "新潟県"),
    "toyama":    ("chubu", "富山縣", "富山県"),
    "ishikawa":  ("chubu", "石川縣", "石川県"),
    "fukui":     ("chubu", "福井縣", "福井県"),
    "yamanashi": ("chubu", "山梨縣", "山梨県"),
    "nagano":    ("chubu", "長野縣", "長野県"),
    "gifu":      ("chubu", "岐阜縣", "岐阜県"),
    "shizuoka":  ("chubu", "靜岡縣", "静岡県"),
    "aichi":     ("chubu", "愛知縣", "愛知県"),
    # 關西
    "mie":       ("kansai", "三重縣", "三重県"),
    "shiga":     ("kansai", "滋賀縣", "滋賀県"),
    "kyoto":     ("kansai", "京都府", "京都府"),
    "osaka":     ("kansai", "大阪府", "大阪府"),
    "hyogo":     ("kansai", "兵庫縣", "兵庫県"),
    "nara":      ("kansai", "奈良縣", "奈良県"),
    "wakayama":  ("kansai", "和歌山縣", "和歌山県"),
    # 中國
    "tottori":   ("chugoku", "鳥取縣", "鳥取県"),
    "shimane":   ("chugoku", "島根縣", "島根県"),
    "okayama":   ("chugoku", "岡山縣", "岡山県"),
    "hiroshima": ("chugoku", "廣島縣", "広島県"),
    "yamaguchi": ("chugoku", "山口縣", "山口県"),
    # 四國
    "tokushima": ("shikoku", "德島縣", "徳島県"),
    "kagawa":    ("shikoku", "香川縣", "香川県"),
    "ehime":     ("shikoku", "愛媛縣", "愛媛県"),
    "kochi":     ("shikoku", "高知縣", "高知県"),
    # 九州・沖繩
    "fukuoka":   ("kyushu", "福岡縣", "福岡県"),
    "saga":      ("kyushu", "佐賀縣", "佐賀県"),
    "nagasaki":  ("kyushu", "長崎縣", "長崎県"),
    "kumamoto":  ("kyushu", "熊本縣", "熊本県"),
    "oita":      ("kyushu", "大分縣", "大分県"),
    "miyazaki":  ("kyushu", "宮崎縣", "宮崎県"),
    "kagoshima": ("kyushu", "鹿兒島縣", "鹿児島県"),
    "okinawa":   ("kyushu", "沖繩縣", "沖縄県"),
}


def fetch_text(url, timeout=20):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def load_pokeapi_names():
    """Load official zh-Hant (4), en (9), ja (11) Pokémon species names from PokeAPI CSV."""
    url = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv"
    print("Fetching Pokémon multilingual names from PokeAPI...")
    text = fetch_text(url)
    names = {}
    reader = csv.DictReader(io.StringIO(text))
    # language_id: 4 = zh-Hant, 9 = en, 11 = ja (Katakana official)
    lang_map = {"4": "zh", "9": "en", "11": "ja"}
    for row in reader:
        lang = lang_map.get(row["local_language_id"])
        if not lang:
            continue
        sid = str(int(row["pokemon_species_id"]))
        if sid not in names:
            names[sid] = {}
        names[sid][lang] = row["name"].strip()
    print(f"Loaded {len(names)} Pokémon species names.")
    return names


def discover_prefectures():
    prefs = set()
    for area_num in range(1, 7):
        url = f"https://local.pokemon.jp/manhole/area/{area_num}/"
        html = fetch_text(url)
        found = re.findall(r'/manhole/([a-z]+)\.html', html)
        prefs.update(found)
    return sorted(prefs)


def fetch_prefecture_lids(pref_slug):
    url = f"https://local.pokemon.jp/manhole/{pref_slug}.html"
    html = fetch_text(url)
    ids = []
    seen = set()
    for m in re.findall(r'/manhole/desc/(\d+)/', html):
        if m not in seen:
            seen.add(m)
            ids.append(m)
    return pref_slug, ids


def fetch_lid_detail(lid_id, pref_slug):
    url = f"https://local.pokemon.jp/manhole/desc/{lid_id}/?is_modal=1"
    html = fetch_text(url)

    # Heading: <h1>鹿児島県/指宿市</h1>
    h1_match = re.search(r'<h1[^>]*>(.*?)</h1>', html, re.S)
    h1_text = html_lib.unescape(re.sub(r'<[^>]+>', '', h1_match.group(1)).strip()) if h1_match else ""
    pref_ja = ""
    city = h1_text
    if "/" in h1_text:
        parts = h1_text.split("/", 1)
        pref_ja = parts[0].strip()
        city = parts[1].strip()

    # Image hash: /img/p/manhole/1a0d76db2fb9b2cd5857ad3ee233e054_l.png
    img_match = re.search(r'/img/p/manhole/([a-f0-9]+)_l\.png', html)
    if not img_match:
        img_match = re.search(r'/img/p/manhole/([a-f0-9]+)_m\.png', html)
    img_hash = img_match.group(1) if img_match else ""

    # Pokémon list inside <div class="zukan">...</div>
    zukan_match = re.search(r'<div class="zukan">(.*?)</div>', html, re.S)
    pokemon_ids = []
    pokemon_ja_fallback = []
    if zukan_match:
        zukan_html = zukan_match.group(1)
        for li in re.findall(r'<li[^>]*>(.*?)</li>', zukan_html, re.S):
            dex_m = re.search(r'zukan\.pokemon\.co\.jp/detail/(\d+)', li)
            span_m = re.search(r'<span>(.*?)</span>', li, re.S)
            ja_name = html_lib.unescape(span_m.group(1).strip()) if span_m else ""
            if dex_m:
                pid = int(dex_m.group(1))
                if pid not in pokemon_ids:
                    pokemon_ids.append(pid)
            elif ja_name:
                pokemon_ja_fallback.append(ja_name)

    # Address inside <div class="block map">...<p>...</p>
    map_match = re.search(r'<div class="block map">(.*?)</div>\s*(?:<div class="link-btn"|</div>)', html, re.S)
    address = ""
    if map_match:
        p_match = re.search(r'<p[^>]*>(.*?)</p>', map_match.group(1), re.S)
        if p_match:
            address = html_lib.unescape(re.sub(r'<[^>]+>', '', p_match.group(1)).strip())

    # Coordinates: https://maps.google.com/maps?q=31.237194,130.642861
    coord_match = re.search(r'maps\.google\.com/maps\?q=([-+]?\d+\.\d+),\s*([-+]?\d+\.\d+)', html)
    lat = round(float(coord_match.group(1)), 6) if coord_match else None
    lng = round(float(coord_match.group(2)), 6) if coord_match else None

    # Fallback prefecture slug from link-btn if needed
    if not pref_slug:
        slug_m = re.search(r'/manhole/([a-z]+)\.html', html)
        if slug_m:
            pref_slug = slug_m.group(1)

    area, pref_zh, default_pref_ja = PREF_META.get(pref_slug, ("other", pref_ja or pref_slug, pref_ja))

    record = {
        "id": str(lid_id),
        "area": area,
        "prefSlug": pref_slug,
        "prefJa": pref_ja or default_pref_ja,
        "prefZh": pref_zh,
        "city": city,
        "address": address,
        "lat": lat,
        "lng": lng,
        "img": img_hash,
        "p": pokemon_ids,
    }
    if pokemon_ja_fallback:
        record["pExtra"] = pokemon_ja_fallback
    return record


def main():
    all_names = load_pokeapi_names()

    print("Discovering active prefectures from local.pokemon.jp...")
    prefs = discover_prefectures()
    print(f"Found {len(prefs)} prefectures: {', '.join(prefs)}")

    lid_to_pref = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = [ex.submit(fetch_prefecture_lids, p) for p in prefs]
        for f in concurrent.futures.as_completed(futs):
            pref_slug, ids = f.result()
            for lid_id in ids:
                lid_to_pref[lid_id] = pref_slug

    print(f"Discovered {len(lid_to_pref)} unique Poké Lids. Fetching details...")

    lids = []
    errors = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
        fut_map = {
            ex.submit(fetch_lid_detail, lid_id, pref_slug): lid_id
            for lid_id, pref_slug in lid_to_pref.items()
        }
        done = 0
        for f in concurrent.futures.as_completed(fut_map):
            lid_id = fut_map[f]
            done += 1
            try:
                rec = f.result()
                lids.append(rec)
            except Exception as e:
                errors.append((lid_id, str(e)))
            if done % 50 == 0 or done == len(fut_map):
                print(f"  Progress: {done}/{len(fut_map)}")

    if errors:
        print(f"Warnings: {len(errors)} failed: {errors[:5]}")

    # Sort by numeric ID descending (newest first) or ascending; let's store ascending by numeric ID
    lids.sort(key=lambda x: int(x["id"]))

    # Build minimal pokemonMap containing only Pokémon that appear in Poké Lids
    used_pids = set()
    for rec in lids:
        used_pids.update(rec["p"])

    pokemon_map = {}
    for pid in sorted(used_pids):
        sid = str(pid)
        info = all_names.get(sid, {})
        pokemon_map[sid] = {
            "zh": info.get("zh", f"#{sid}"),
            "ja": info.get("ja", ""),
            "en": info.get("en", ""),
        }

    output = {
        "updatedAt": datetime.date.today().isoformat(),
        "count": len(lids),
        "pokemonMap": pokemon_map,
        "lids": lids,
    }

    out_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "js", "data", "pokelids-data.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as fp:
        json.dump(output, fp, ensure_ascii=False, separators=(",", ":"))

    size_kb = os.path.getsize(out_path) / 1024
    print(f"Saved {len(lids)} Poké Lids and {len(pokemon_map)} Pokémon names to {out_path} ({size_kb:.1f} KB)")

    # Quick sanity check
    no_coords = [x["id"] for x in lids if x["lat"] is None or x["lng"] is None]
    no_img = [x["id"] for x in lids if not x["img"]]
    print(f"Sanity check -> missing coords: {len(no_coords)}, missing img: {len(no_img)}")
    if lids:
        print("Sample first:", lids[0])
        print("Sample latest:", lids[-1])


if __name__ == "__main__":
    main()
