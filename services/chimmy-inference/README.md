# Chimmy tools

The signed-in Chimmy composer in the drawer and full-page chat uses the same four controls. No companion, code, browser extension or model download is required. Each tap selects one action. The app sends only the chosen input to AllFantasy for processing. It does not submit the result to chat, drop players or change a lineup. The normal Send action still applies chat permissions and charges.

- **Voice note** asks for the microphone and records until Stop or 30 seconds. Whisper transcribes English. If microphone access fails, choose a recording instead.
- **Scan roster** reads the attached screenshot or opens a picker for a PNG, JPEG or WebP image. PaddleOCR reads up to 100 regions. Review names and numbers. Adding a scan replaces the original only if that same attachment is still present.
- **Find rules** searches the draft immediately, or waits for a question. MiniLM ranks up to 20 pasted rules, one per line. With no pasted rules it searches general tips, which can differ from league settings. It does not fetch a private rulebook.
- **Read aloud** plays the latest reply, falling back to the draft. Kokoro reads English in sections up to 300 characters. Use the player if playback is blocked. Read next part requests the next section. A compatible device voice can take over if synthesis is unavailable.

## Service

The web app authenticates and checks the existing Chimmy voice quota for speech and transcription. Search and image scanning share a separate quota under the same chat entitlement. Each submitted section counts as a request. Media is capped at 5 MiB. No chat cookies or account identifiers are forwarded to the worker. Keep the worker on the private Railway network with no public domain or TCP proxy.

The service runs independently of the web release. From this directory, build with Docker using a Linux x64 builder. The build verifies pinned Hugging Face revisions against models.json and runs all four smoke tests with synthetic inputs. No model downloads occur at request time. Deploy this directory only to the private chimmy-inference service in the app environment. Use port 8080, health path /health, 2 vCPUs and 2 GB of RAM. No app secrets, database access or migration are needed. The service accepts two concurrent jobs and rejects excess requests with 503. Job subprocesses time out and release native resources on exit.

Before release, run the Chimmy component and route tests, check the worker build logs for all four model checks and confirm /health passes. Check mobile and desktop layouts, microphone denial, scope changes and manual draft review. For rollback, restore the previous web deployment before retiring a worker it depends on. A worker-only rollback can use a previous compatible image.
