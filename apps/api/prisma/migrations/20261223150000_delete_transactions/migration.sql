-- What stays of a deleted row. Each value is a hash, so the same row is recognised in a later statement.
CREATE TABLE "deletion_marks" (
    "mark" TEXT NOT NULL PRIMARY KEY
);
