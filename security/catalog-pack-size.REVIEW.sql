-- REVIEW ONLY: production candidate; do not apply before approved release and verified backup.
-- Source: read-only deployed pg_get_functiondef on 2026-12-26. Preserve function grants.
CREATE OR REPLACE FUNCTION store_internal.catalog_pack_size(sku text, name text, category text, description text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case
  when not (concat_ws(' ', sku, name, category, description) ~* 'joint.?protect' or sku ~* '^jp[-_ ]') then 0
  when sku ~* '^jp-500$' then 500
  when sku ~* '^jp[-_ ]*1000$' or name ~* 'minimum purchase of 1000' then 1000
  else coalesce((regexp_match(name || ' ' || sku, '\m(50|100|150|200|300)[ -]*pack\M','i'))[1],
                (regexp_match(sku,'^jp[-_ ]?(50|100|150|200|300)$','i'))[1],'-1')::integer
 end
$function$
;
