CREATE TRIGGER unchanged BEFORE UPDATE ON phones
BEGIN
    SELECT RAISE(ABORT,'rewrote unchanged phone');
END;
