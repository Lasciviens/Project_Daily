-- 247: the size and hashes of a ROM file, as the Odin worked them out (the lead's reading, 24.12.2026, of the owner's
-- "Do all that will help" to "Also check screenscrapoer api configuration and the original api documentation").
--
-- A hash names a dump exactly: with it ScreenScraper finds a renamed file its file name lookup only guesses at
-- (docs/games/screenscraper-integration.md §2b). One nullable jsonb column on the variant, game_platforms:
--   esde_rom_hashes = { size, crc32, md5, sha1 [, content_size, content_crc32] }
--     size, crc32, md5, sha1        the file as it lies on the card (crc32/md5/sha1 in lower-case hex);
--     content_size, content_crc32   only for a ZIP that holds exactly one file: that file's, as the ZIP lists them.
-- null = not known (no hashes sent, a folder, a playlist, a disc image over the device's size limit).
--
-- Written by the esde-sync function (the device's secret), read by screenscraper-sync. No screen lists it: a
-- library's list never downloads it (src/features/games/api/gameColumns.ts); One game's search form reads one row's.
--
-- What someone controlling each input could do, and why it stays small:
--   * the device (or its stolen secret) - esde-sync checks the exact shape before writing; the CHECK below refuses it
--     again. A forged hash can only make ScreenScraper answer with another entry for that one game of this account.
--   * the browser (a stolen session) - may write the column like the rest of its own row (089's policy). So
--     screenscraper-sync never trusts it: it reads the row by account and game, checks every field again
--     (storedHashes) and uses the values only as query parameters of a fixed ScreenScraper address. They never choose
--     what is written or deleted: a wrong match fills that game's empty fields and is undone like any save.
--   * size - six short scalars and no other key: the column cannot carry text, a link or a big document.
--
-- A merge moves the variant's row (131/246), so its hashes go with it; Activity's Undo puts the column back like any
-- other. Its writes are audited with the row's (089's trg_audit), as every sync's are. Changes no row. Safe to re-run.

alter table public.game_platforms add column if not exists esde_rom_hashes jsonb;
comment on column public.game_platforms.esde_rom_hashes is
  'Size and hashes of this variant''s file as the Odin worked them out: {size, crc32, md5, sha1 [, content_size, content_crc32]}; null = not known. Input: check it again before use (the browser can write this table).';

-- CASE, not AND: only a CASE is sure to test the type first (`- text[]` and `->>` on a scalar would raise, not refuse).
-- coalesce(…, false): a missing key makes its test null, and a CHECK lets null pass.
alter table public.game_platforms drop constraint if exists game_platforms_esde_rom_hashes_shape;
alter table public.game_platforms add constraint game_platforms_esde_rom_hashes_shape check (
  case
    when esde_rom_hashes is null then true
    when jsonb_typeof(esde_rom_hashes) <> 'object' then false
    else coalesce(
      esde_rom_hashes - array['size', 'crc32', 'md5', 'sha1', 'content_size', 'content_crc32'] = '{}'::jsonb
      and jsonb_typeof(esde_rom_hashes -> 'size') = 'number' and esde_rom_hashes ->> 'size' ~ '^[0-9]{1,16}$'
      and jsonb_typeof(esde_rom_hashes -> 'crc32') = 'string' and esde_rom_hashes ->> 'crc32' ~ '^[0-9a-f]{8}$'
      and jsonb_typeof(esde_rom_hashes -> 'md5') = 'string' and esde_rom_hashes ->> 'md5' ~ '^[0-9a-f]{32}$'
      and jsonb_typeof(esde_rom_hashes -> 'sha1') = 'string' and esde_rom_hashes ->> 'sha1' ~ '^[0-9a-f]{40}$'
      -- The file inside a ZIP: both facts or neither.
      and case
        when esde_rom_hashes ? 'content_size' or esde_rom_hashes ? 'content_crc32' then
          jsonb_typeof(esde_rom_hashes -> 'content_size') = 'number' and esde_rom_hashes ->> 'content_size' ~ '^[0-9]{1,16}$'
          and jsonb_typeof(esde_rom_hashes -> 'content_crc32') = 'string' and esde_rom_hashes ->> 'content_crc32' ~ '^[0-9a-f]{8}$'
        else true
      end, false)
  end
);
