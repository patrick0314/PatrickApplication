-- ============================================================
-- 寶可夢井蓋圖鑑 (Poké Lids) Supabase 資料表建立腳本
-- 請至 Supabase Dashboard -> SQL Editor 貼上並執行 (Run)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.pokelids_checkins (
  id TEXT PRIMARY KEY,
  lid_id TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT '玩家',
  status TEXT NOT NULL DEFAULT 'collected' CHECK (status IN ('collected', 'wishlist')),
  visited_date TEXT,
  photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 建立常用查詢索引
CREATE INDEX IF NOT EXISTS idx_pokelids_checkins_lid_id
  ON public.pokelids_checkins (lid_id);

CREATE INDEX IF NOT EXISTS idx_pokelids_checkins_status
  ON public.pokelids_checkins (status);

-- 開啟 RLS 並開放公開讀寫（與劇本殺 scripts/reviews 一致，供 App Publishable Key 存取）
ALTER TABLE public.pokelids_checkins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read pokelids_checkins" ON public.pokelids_checkins;
CREATE POLICY "Allow public read pokelids_checkins"
  ON public.pokelids_checkins FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow public insert pokelids_checkins" ON public.pokelids_checkins;
CREATE POLICY "Allow public insert pokelids_checkins"
  ON public.pokelids_checkins FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public update pokelids_checkins" ON public.pokelids_checkins;
CREATE POLICY "Allow public update pokelids_checkins"
  ON public.pokelids_checkins FOR UPDATE
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public delete pokelids_checkins" ON public.pokelids_checkins;
CREATE POLICY "Allow public delete pokelids_checkins"
  ON public.pokelids_checkins FOR DELETE
  USING (true);
