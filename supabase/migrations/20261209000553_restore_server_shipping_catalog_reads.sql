grant select (out_of_stock,packed_weight_oz,box_length_in,box_width_in,box_height_in,bagged_weight_oz) on public.products to service_role;
grant select on public.shipping_boxes to service_role;
