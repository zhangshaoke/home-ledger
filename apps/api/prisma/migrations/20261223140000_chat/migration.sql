-- The owner agreed to send questions and the figures for them to DeepSeek.
ALTER TABLE "dashboard_settings" ADD COLUMN "chatEnabled" BOOLEAN NOT NULL DEFAULT false;
