SELECT (SELECT user_version FROM pragma_user_version) = ?
   AND EXISTS(SELECT 1 FROM catalog_state WHERE id = 1 AND revision = ?)
   AND EXISTS(SELECT 1 FROM phone_catalog);
