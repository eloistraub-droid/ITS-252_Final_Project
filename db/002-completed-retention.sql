ALTER TABLE tasks ADD COLUMN completed_at timestamptz;

-- Give existing completed tasks the same seven-day window from this release.
UPDATE tasks
SET completed_at = now()
FROM board_columns
WHERE tasks.column_id = board_columns.id AND board_columns.position = 2;

CREATE FUNCTION track_task_completion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.column_id = OLD.column_id THEN
      RETURN NEW;
    END IF;
  END IF;

  NEW.completed_at := (
    SELECT CASE WHEN position = 2 THEN now() END
    FROM board_columns
    WHERE id = NEW.column_id
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER track_task_completion
BEFORE INSERT OR UPDATE OF column_id ON tasks
FOR EACH ROW EXECUTE FUNCTION track_task_completion();
