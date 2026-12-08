CREATE TABLE "tournament_google_drive_connections" (
    "tournamentId" TEXT NOT NULL,
    "commissionerId" TEXT NOT NULL,
    "googlePermissionId" TEXT NOT NULL,
    "refreshTokenEncrypted" TEXT,
    "spreadsheetId" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "tournament_google_drive_connections_pkey" PRIMARY KEY ("tournamentId"),
    CONSTRAINT "tournament_google_drive_connections_tournamentId_fkey"
      FOREIGN KEY ("tournamentId") REFERENCES "tournament_shells"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
