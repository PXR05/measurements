SELECT user_version, EXISTS(SELECT 1 FROM sqlite_master WHERE name = 'import_state')
FROM pragma_user_version;
