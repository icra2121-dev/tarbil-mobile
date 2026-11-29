alter table public.standalone_detection_reports
  drop constraint if exists standalone_detection_reports_coordinate_points_check;

alter table public.standalone_detection_reports
  add constraint standalone_detection_reports_coordinate_points_check
  check (
    jsonb_typeof(coordinate_points) = 'array'
    and jsonb_array_length(coordinate_points) between 0 and 8
  );
