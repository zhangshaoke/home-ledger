-- Hiding takes the place of the permanent deletion, which left these marks.
DROP TABLE "deletion_marks";

-- A row with a date is not shown. Without one, the owner brought it back and automatic hiding leaves it alone.
CREATE TABLE "hidden_transactions" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "hiddenAt" DATETIME
);

CREATE TABLE "hidden_merchants" (
    "merchant" TEXT NOT NULL PRIMARY KEY
);
