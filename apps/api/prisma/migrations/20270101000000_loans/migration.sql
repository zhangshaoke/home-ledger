-- Loans as debts. Nothing that is there changes.
-- CreateTable
CREATE TABLE "loans" (
    "accountId" TEXT NOT NULL PRIMARY KEY,
    "dueDay" INTEGER,
    "converted" BOOLEAN NOT NULL,
    "previousGroup" TEXT,
    "previousRepaymentDay" INTEGER
);

-- CreateTable
CREATE TABLE "loan_rates" (
    "loanId" TEXT NOT NULL,
    "from" TEXT NOT NULL,
    "rate" INTEGER NOT NULL,

    PRIMARY KEY ("loanId", "from")
);

-- CreateTable
CREATE TABLE "loan_rules" (
    "payee" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "loanId" TEXT NOT NULL,
    "fallsFrom" TEXT,

    PRIMARY KEY ("payee", "amountCents")
);

-- CreateTable
CREATE TABLE "loan_choices" (
    "transactionId" TEXT NOT NULL PRIMARY KEY,
    "loanId" TEXT
);

-- CreateTable
CREATE TABLE "loan_payments" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "loanId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "amountCents" BIGINT NOT NULL
);

