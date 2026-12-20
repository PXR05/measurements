SELECT revision, (SELECT count(*) FROM phone_catalog) FROM catalog_state;
