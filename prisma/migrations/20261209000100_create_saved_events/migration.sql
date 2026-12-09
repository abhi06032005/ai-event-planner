CREATE TABLE "SavedEvent" (
    "owner" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "data" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("owner", "id")
);

CREATE INDEX "SavedEvent_owner_updatedAt_idx" ON "SavedEvent"("owner", "updatedAt");

