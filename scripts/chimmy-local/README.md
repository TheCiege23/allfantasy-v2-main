# Local tools in Chimmy

The private AllFantasy chat drawer and /chimmy/chat use the same controls. Open Local tools while signed in. The rest of chat works independently of these tools.

## Connect on Windows

Run G:\AI\AllFantasy-Chimmy.cmd on the machine with the four local models installed. Alternatively run node scripts/chimmy-local/bridge.mjs with Node 24 on that PC. It starts the existing AllFantasy Local service if needed. Paste the temporary code from the terminal into Local tools and select Connect. Allow local network access in your browser if prompted. Use the same computer for chat and the bridge. Keep the code private. Disconnect clears the current pairing. Ctrl+C in the bridge window invalidates the code. A separately started local server stays open.

- **Find rules** uses MiniLM to rank up to 20 pasted rules, one per line, or excerpts from the local project docs if the rules area is blank. Check the source before adding it.
- **Voice note** transcribes up to 30 seconds in English using Whisper. Select an audio file up to 12 MB.
- **Roster image** reads PNG, JPEG and WebP screenshots with PaddleOCR. You can also start with Chimmy's existing image attachment. Check names and numbers. Adding text from that attachment removes the original from the draft.
- **Read aloud** generates an English WAV from up to 300 characters using Kokoro. Edit the suggested excerpt before generating audio and press Play.

Text tools require review and an explicit Add to draft. They append to your existing draft. Only Send uses the regular Chimmy route with its normal permissions and charges. The local controls do not send messages, change rosters or fall back to paid providers. Switching account or league clears the tool state. Closing while a model is working discards the result but the local worker can finish.

## Local boundaries

The optional bridge binds to 127.0.0.1:18148. It accepts paired requests from the two AllFantasy HTTPS origins and loopback HTTP development origins. It targets only the existing local service on 127.0.0.1:18147. Never expose these ports to the network. The server depends on the preinstalled G-drive bundle and its model files, FFmpeg and Node. No app secrets, database writes, new production environment variables or hosted model downloads are needed.

Run node --test scripts/chimmy-local/bridge.test.mjs and the ChimmyLocalTools component tests before shipping. Check the drawer and full-page layouts with a real signed-in account. The app code needs to be built from this branch for Local tools to appear.
