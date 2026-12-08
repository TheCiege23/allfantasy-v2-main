# Managed tournament standings

AllFantasy provisions one private Google workbook when a native season tournament has an official standings report. Commissioners do not enter IDs, connect accounts, or create spreadsheets. Imported formats that do not produce native season standings continue to use their own standings screens.

## One-time platform setup

1. Enable the Drive API and Sheets API in the Google Cloud project that owns the tournament publisher service account.
2. Create a dedicated folder in an AllFantasy Google Workspace Shared Drive. Grant the service account permission to create Sheets and manage individual file sharing there. Keep the folder private to the service account and individual Shared Drive organizers. Inherited groups, domain permissions, and public links cause the publisher to stop before writing.
3. On the production web service, set `TOURNAMENT_SHEETS_DRIVE_FOLDER_ID` to the folder ID, and seal the service account JSON in `TOURNAMENT_SHEETS_SERVICE_ACCOUNT`. Deploy the settings together. Existing `TOURNAMENT_SHEETS_TARGET` and `TOURNAMENT_SHEETS_TARGETS` destinations retain their current behavior. Those tournaments are excluded from automatic provisioning.

## Access and corrections

League chat links to the permanent AllFantasy page for that stage and week. Managers see their own league’s standings. Staff with tournament report access and a verified account email can open the workbook from that page. AllFantasy grants a 15-minute Google Drive viewer permission to the verified address used in AllFantasy. Google must be able to grant Drive access to that address. Staff can always read the authorized report in AllFantasy.

The front tab shows the latest official standings. Each week has its own tab. Corrections replace the data on that tab and only update the front tab when that week is still the latest. Once a staff grant is revoked in AllFantasy, the user cannot obtain another Google access window. Any existing Google permission expires at the time it was issued for.

The workbook binding and delivery receipts are recorded in the tournament audit log. If Google rejects a delivery, the week remains pending and retries after ten minutes. The chat and in-app standings continue to publish independently.
