# Legacy Windows bridge

This standalone development utility is optional. The AllFantasy chat UI no longer pairs with a PC or calls the loopback service. For customer controls, test instructions and the hosted service, see [Chimmy tools](../../services/chimmy-inference/README.md).

The legacy bridge binds to 127.0.0.1 on port 18148 and requires the preinstalled local runtime. Keep the temporary code private. Never expose the bridge or local worker to the network. Run `node --test scripts/chimmy-local/bridge.test.mjs` when changing the legacy bridge.
