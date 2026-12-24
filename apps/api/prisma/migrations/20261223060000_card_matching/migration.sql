-- Set for rows whose possible or merged counterpart is a payment to a person.
ALTER TABLE "transactions" ADD COLUMN "aiPrivate" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "startup_tasks" (
    "name" TEXT NOT NULL PRIMARY KEY
);

-- Web startup matches and classifies the stored rows once, then removes this entry in the same transaction.
INSERT INTO "startup_tasks" ("name") VALUES ('rematch');
