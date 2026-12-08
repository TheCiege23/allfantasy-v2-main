# Managed tournament standings

AllFantasy provisions one private Google workbook when a native season tournament has an official standings report. Commissioners do not enter IDs, connect accounts, or create spreadsheets. Imported formats that do not produce native season standings continue to use their own standings screens.

## Commissioner-owned Drive

The optional Connect Google Drive action creates the workbook in the tournament owner’s My Drive. It uses Google’s file-only Drive scope and stores the tournament’s refresh token encrypted. AllFantasy checks the tournament owner before starting consent, when consent returns, and when publishing. The owner manages any direct sharing in Google. The automated exporter stops if the workbook has public or domain-wide access.

Register https://www.allfantasy.ai/api/tournament-google-drive/callback on the Web OAuth client already used by AllFantasy, keep the existing sign-in callback, and enable the Drive and Sheets APIs in that project. Deploy the additive connection-table migration before setting TOURNAMENT_SHEETS_OWNER_DRIVE_ENABLED=1 on the production web service. The application reuses its configured Google client ID, client secret, and league authentication encryption key.

In a native tournament’s Commissioner Hub, open Reports and assistant and choose Connect Google Drive. The next official publication creates the workbook. Google Drive remains optional, and managers keep their own league’s authenticated AllFantasy link. Disconnecting removes the app’s refresh token and preserves the Google-owned workbook. Reconnecting the same Google account to the same tournament preserves the workbook. A different account can be connected after disconnecting, and it receives its own workbook.

## AllFantasy-owned Shared Drive

1. Enable the Drive API and Sheets API in the Google Cloud project that owns the tournament publisher service account.
2. Create a dedicated folder in an AllFantasy Google Workspace Shared Drive. Grant the service account permission to create Sheets and manage individual file sharing there. Keep the folder private to the service account and individual Shared Drive organizers. Inherited groups, domain permissions, and public links cause the publisher to stop before writing.
3. On the production web service, set `TOURNAMENT_SHEETS_DRIVE_FOLDER_ID` to the folder ID, and seal the service account JSON in `TOURNAMENT_SHEETS_SERVICE_ACCOUNT`. Deploy the settings together. Existing `TOURNAMENT_SHEETS_TARGET` and `TOURNAMENT_SHEETS_TARGETS` destinations retain their current behavior. Those tournaments are excluded from automatic provisioning.

## Access and corrections

League chat links to the permanent AllFantasy page for that stage and week. Managers see their own league’s standings. Staff with tournament report access and a verified account email can open the workbook from that page. AllFantasy grants a 15-minute Google Drive viewer permission to the verified address used in AllFantasy. Google must be able to grant Drive access to that address. Staff can always read the authorized report in AllFantasy.

The front tab shows the latest official standings. Each week has its own tab. Corrections replace the data on that tab and only update the front tab when that week is still the latest. Once a staff grant is revoked in AllFantasy, the user cannot obtain another Google access window. Any existing Google permission expires at the time it was issued for.

The workbook binding and delivery receipts are recorded in the tournament audit log. If Google rejects a delivery, the week remains pending and retries after ten minutes. The chat and in-app standings continue to publish independently.
