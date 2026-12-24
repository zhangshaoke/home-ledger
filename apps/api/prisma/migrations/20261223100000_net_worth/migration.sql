-- Web startup reads deposit rows again and assigns the transfers whose other account is clear.
INSERT OR IGNORE INTO "startup_tasks" ("name") VALUES ('rematch');
