alter table public.exam_packages
  drop constraint if exists exam_packages_question_count_check,
  add constraint exam_packages_question_count_check check (question_count between 1 and 30);

alter table public.exam_package_slots
  drop constraint if exists exam_package_slots_position_check,
  add constraint exam_package_slots_position_check check (position between 1 and 30);

alter table public.exam_version_questions
  drop constraint if exists exam_version_questions_position_check,
  add constraint exam_version_questions_position_check check (position between 1 and 30);
