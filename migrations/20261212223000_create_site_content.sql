-- Public band site content. These rows are the website, not private user data.
-- anon and authenticated may read every row. Only authenticated may write.
-- Sign-up is disabled in amplify.jsonc, so authenticated means an admin
-- account created with the Amplify CLI. using (true) is the public-content
-- rule, not a bypass for private rows.

create table public.shows (
  id uuid primary key default gen_random_uuid(),
  show_date text not null check (show_date ~ '^\d{4}-\d{2}-\d{2}$'),
  venue text not null check (char_length(venue) between 1 and 120),
  city text not null default '' check (char_length(city) <= 80),
  show_time text not null default '' check (char_length(show_time) <= 40),
  note text not null default '' check (char_length(note) <= 200),
  ticket_url text not null default '' check (
    ticket_url = ''
    or (char_length(ticket_url) <= 300 and ticket_url ~ '^https?://[^[:space:]]+$')
  )
);

create index shows_show_date_idx on public.shows (show_date);

alter table public.shows enable row level security;

create policy "shows_select_public" on public.shows
  for select to anon, authenticated
  using (true);

create policy "shows_insert_authenticated" on public.shows
  for insert to authenticated
  with check (true);

create policy "shows_update_authenticated" on public.shows
  for update to authenticated
  using (true)
  with check (true);

create policy "shows_delete_authenticated" on public.shows
  for delete to authenticated
  using (true);

grant select on public.shows to anon, authenticated;
grant insert, update, delete on public.shows to authenticated;

create table public.gallery_items (
  id uuid primary key default gen_random_uuid(),
  src text not null check (
    char_length(src) between 1 and 12000000
    and position('..' in src) = 0
    and (
      src ~ '^assets/images/[A-Za-z0-9_./-]+$'
      or src ~ '^https://[^[:space:]]+$'
      or src ~ '^data:image/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$'
    )
  ),
  alt text not null check (char_length(alt) between 1 and 300),
  width integer check (width is null or (width > 0 and width < 20000)),
  height integer check (height is null or (height > 0 and height < 20000)),
  sort_order integer not null check (sort_order >= 0)
);

create index gallery_items_sort_idx on public.gallery_items (sort_order);

alter table public.gallery_items enable row level security;

create policy "gallery_items_select_public" on public.gallery_items
  for select to anon, authenticated
  using (true);

create policy "gallery_items_insert_authenticated" on public.gallery_items
  for insert to authenticated
  with check (true);

create policy "gallery_items_update_authenticated" on public.gallery_items
  for update to authenticated
  using (true)
  with check (true);

create policy "gallery_items_delete_authenticated" on public.gallery_items
  for delete to authenticated
  using (true);

grant select on public.gallery_items to anon, authenticated;
grant insert, update, delete on public.gallery_items to authenticated;

insert into public.shows (show_date, venue, city, show_time, note, ticket_url) values
  ('2026-12-12', $fg$Venue TBC$fg$, $fg$Fitzroy, VIC$fg$, $fg$Doors 8pm$fg$, $fg$Placeholder date$fg$, ''),
  ('2027-01-23', $fg$Venue TBC$fg$, $fg$Brunswick, VIC$fg$, $fg$Doors 7:30pm$fg$, $fg$Placeholder date$fg$, ''),
  ('2027-02-20', $fg$Venue TBC$fg$, $fg$Collingwood, VIC$fg$, '', $fg$Placeholder date$fg$, ''),
  ('2026-09-19', $fg$bring what you're carrying$fg$, $fg$Carlton, VIC$fg$, '', '', '');

insert into public.gallery_items (src, alt, width, height, sort_order) values
  ('assets/images/live-01.jpg', $fg$Forest Green playing live to a packed room$fg$, 1024, 682, 0),
  ('assets/images/singer-spotlight.jpg', $fg$Singing under a green spotlight$fg$, 683, 1024, 1),
  ('assets/images/bw-notes-between-songs.jpg', $fg$A "notes between songs" card from bring what you're carrying$fg$, 682, 1024, 2),
  ('assets/images/shirt-back-green-light.jpg', $fg$Band shirt lit green on stage with the band playing behind$fg$, 1024, 682, 3),
  ('assets/images/bw-gear-and-crowd.jpg', $fg$Keys, guitars and pedals set up, with the crowd in Forest Green shirts$fg$, 682, 1024, 4),
  ('assets/images/pointing-up.jpg', $fg$Pointing skyward in warm stage light$fg$, 682, 1024, 5),
  ('assets/images/keys-shirt-back.jpg', $fg$Playing keys facing the crowd, shirt reading forest green, Sep 19th 2026, Carlton$fg$, 683, 1024, 6),
  ('assets/images/dancing-after-the-set.jpg', $fg$Dancing in Forest Green shirts$fg$, 682, 1024, 7),
  ('assets/images/bw-door-list.jpg', $fg$Clipboard in hand at the front counter$fg$, 682, 1024, 8),
  ('assets/images/bw-merch-table.jpg', $fg$The bring what you're carrying shirt at the merch table$fg$, 1024, 682, 9),
  ('assets/images/keys-head-down.jpg', $fg$Keys player with head down, deep in the song$fg$, 1024, 683, 10),
  ('assets/images/bw-singer-and-crowd.jpg', $fg$Singing to the seated crowd$fg$, 1024, 682, 11),
  ('assets/images/conducting-pink-light.jpg', $fg$Arms out, directing the band under pink light$fg$, 682, 1024, 12),
  ('assets/images/band-from-behind.jpg', $fg$The band from behind, facing the audience$fg$, 1024, 682, 13),
  ('assets/images/band-group-photo.jpg', $fg$The band and friends gathered behind the keys$fg$, 1024, 683, 14),
  ('assets/images/arms-raised-green-light.jpg', $fg$Arms raised to the band under green light$fg$, 682, 1024, 15),
  ('assets/images/bw-door-list-2.jpg', $fg$Checking the list at the front counter$fg$, 682, 1024, 16),
  ('assets/images/bw-merch-shirt.jpg', $fg$The show shirt draped over the merch table$fg$, 682, 1024, 17);
