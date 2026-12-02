begin;

-- One anonymous event per opened product detail. The event ID makes repeat
-- delivery idempotent without storing an account, IP address, or cookie.
create table public.product_views (
  id uuid primary key,
  product_id uuid not null references public.products(id) on delete cascade
);

create index product_views_product_idx on public.product_views(product_id);

alter table public.product_views enable row level security;
revoke all on public.product_views from public, anon, authenticated, service_role;
grant select, insert on public.product_views to service_role;

create view public.product_view_stats with (security_invoker = true) as
select product_id, count(*) as view_count
from public.product_views
group by product_id;

revoke all on public.product_view_stats from public, anon, authenticated, service_role;
grant select on public.product_view_stats to service_role;

create function public.record_product_view(view_id uuid, listing_id uuid)
returns void language sql security invoker set search_path = ''
as $$
  insert into public.product_views (id, product_id)
  select view_id, p.id
  from public.products p
  join public.forum_posts listing on listing.id = p.listing_id
  where listing.id = record_product_view.listing_id
    and listing.kind = 'show_and_tell'
    and listing.hidden = false
  on conflict (id) do nothing;
$$;

revoke all on function public.record_product_view(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_product_view(uuid, uuid) to service_role;

notify pgrst, 'reload schema';

commit;
