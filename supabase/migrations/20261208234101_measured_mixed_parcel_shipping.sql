alter table public.shipping_boxes
add column inner_length_in numeric,
add column inner_width_in numeric,
add column inner_height_in numeric,
add constraint shipping_boxes_inner_dimensions check (
  (inner_length_in is null and inner_width_in is null and inner_height_in is null)
  or (inner_length_in is not null and inner_width_in is not null and inner_height_in is not null
    and inner_length_in between 0.1 and length_in and inner_width_in between 0.1 and width_in
    and inner_height_in between 0.1 and height_in)
);
alter table public.live_orders add column parcel_labels jsonb not null default '[]'::jsonb
  check (jsonb_typeof(parcel_labels)='array' and jsonb_array_length(parcel_labels)<=8);
